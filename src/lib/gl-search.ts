import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./db";

// GL search, built around how the close actually gets worked:
//   • "did my batch land?"  — look up the REF you uploaded and see the whole
//     entry, whether it balances, and which periods it hit.
//   • "what is this number?" — hunt by amount, description, job or account and
//     get back the FULL batch each hit belongs to, not an orphaned line.
//
// Results are therefore grouped by (entity, ref): that is the unit MRI posts,
// the unit you reverse, and the unit an auditor asks about. A batch can span
// periods (a correction dated into the prior month), so periods are reported
// per batch rather than assumed.

export interface SearchLine {
  id: number;
  entity: string;
  account: string;
  accountName: string;
  mriPeriod: string;
  periodKey: number;
  entryDate: Date | null;
  src: string;
  ref: string;
  job: string;
  description: string;
  debit: number;
  credit: number;
  /** True when this specific line matched the query (vs. being a sibling). */
  hit: boolean;
}

export interface SearchBatch {
  entity: string;
  ref: string;
  src: string;
  periods: string[];
  date: Date | null;
  lines: SearchLine[];
  totalDebit: number;
  totalCredit: number;
  /** Debits − credits. Non-zero means the batch does not balance on its own. */
  net: number;
  balanced: boolean;
  hitCount: number;
  jobs: string[];
  accounts: string[];
}

export interface SearchQuery {
  /** Free text: REF (exact or prefix), description, account code, or job. */
  q?: string;
  account?: string;
  job?: string;
  src?: string;
  entity?: string; // "" = all entities
  /** Match a debit or credit of this magnitude (sign-insensitive). */
  amount?: number;
  amountTol?: number;
  /** Inclusive MRI period bounds as yyyymm keys. */
  fromKey?: number;
  toKey?: number;
  /** Max batches returned. */
  limit?: number;
}

export interface SearchResult {
  batches: SearchBatch[];
  totalHits: number;
  truncated: boolean;
}

type Row = Record<string, unknown>;
function rowsOf(res: unknown): Row[] {
  if (Array.isArray(res)) return res as Row[];
  return ((res as { rows?: Row[] })?.rows ?? []) as Row[];
}
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "0"));
  return Number.isFinite(n) ? n : 0;
};

/** Is the free-text term shaped like a REF? (MRI batch codes are 6 chars.) */
function looksLikeRef(t: string): boolean {
  return /^[A-Z0-9]{4,8}$/i.test(t) && !/^\d{4}-\d{4}$/.test(t);
}

export async function searchGl(query: SearchQuery): Promise<SearchResult> {
  const db = await getDb();
  const limit = Math.min(query.limit ?? 50, 200);

  const conds: SQL[] = [sql`NOT is_opening`];
  if (query.entity) conds.push(sql`entity = ${query.entity}`);
  if (query.account) conds.push(sql`account = ${query.account}`);
  if (query.job) conds.push(sql`job = ${query.job}`);
  if (query.src) conds.push(sql`src = ${query.src}`);
  if (query.fromKey) conds.push(sql`period_key >= ${query.fromKey}`);
  if (query.toKey) conds.push(sql`period_key <= ${query.toKey}`);

  if (query.amount != null && Number.isFinite(query.amount)) {
    const a = Math.abs(query.amount);
    const tol = query.amountTol ?? 0.005;
    conds.push(
      sql`(ABS(debit - ${a}) <= ${tol} OR ABS(credit - ${a}) <= ${tol})`,
    );
  }

  const term = (query.q ?? "").trim();
  if (term) {
    const like = `%${term.toLowerCase()}%`;
    const parts: SQL[] = [
      sql`LOWER(description) LIKE ${like}`,
      sql`LOWER(job) LIKE ${like}`,
      sql`account LIKE ${`%${term}%`}`,
      sql`LOWER(account_name) LIKE ${like}`,
    ];
    // A REF-shaped term should match the batch code exactly-ish and rank first.
    if (looksLikeRef(term)) parts.push(sql`UPPER(ref) LIKE ${`${term.toUpperCase()}%`}`);
    conds.push(sql`(${sql.join(parts, sql` OR `)})`);
  }

  const where = sql.join(conds, sql` AND `);

  // Step 1: find matching batches (entity+ref), newest first.
  const batchRes = await db.execute(sql`
    SELECT entity, ref,
           COUNT(*)        AS hits,
           MAX(period_key) AS newest
    FROM gl_entries
    WHERE ${where}
    GROUP BY entity, ref
    ORDER BY MAX(period_key) DESC, MAX(seq) DESC
    LIMIT ${limit + 1}
  `);
  const batchRows = rowsOf(batchRes);
  const truncated = batchRows.length > limit;
  const keep = batchRows.slice(0, limit);
  if (!keep.length) return { batches: [], totalHits: 0, truncated: false };

  // Step 2: pull EVERY line of those batches (not just the matching ones) so
  // the entry can be read and reversed as a whole.
  const pairs = sql.join(
    keep.map((b) => sql`(${String(b.entity)}, ${String(b.ref)})`),
    sql`, `,
  );
  const lineRes = await db.execute(sql`
    SELECT id, entity, account, account_name, mri_period, period_key, entry_date,
           src, ref, job, description, debit, credit
    FROM gl_entries
    WHERE NOT is_opening AND (entity, ref) IN (${pairs})
    ORDER BY entity, ref, period_key, seq
  `);

  // Which line ids actually matched, so the UI can highlight them. Scoped to
  // the batches we are rendering — unbounded, this returns every matching row
  // in a 55k-row ledger and can tie up a pooled connection for seconds.
  const hitRes = await db.execute(sql`
    SELECT id FROM gl_entries
    WHERE ${where} AND (entity, ref) IN (${pairs})
  `);
  const hitIds = new Set(rowsOf(hitRes).map((r) => Number(r.id)));

  const byBatch = new Map<string, SearchBatch>();
  for (const r of rowsOf(lineRes)) {
    const entity = String(r.entity);
    const ref = String(r.ref ?? "");
    const key = `${entity}|${ref}`;
    const line: SearchLine = {
      id: Number(r.id),
      entity,
      account: String(r.account),
      accountName: String(r.account_name ?? ""),
      mriPeriod: String(r.mri_period),
      periodKey: Number(r.period_key ?? 0),
      entryDate: r.entry_date ? new Date(r.entry_date as string) : null,
      src: String(r.src ?? ""),
      ref,
      job: String(r.job ?? ""),
      description: String(r.description ?? ""),
      debit: num(r.debit),
      credit: num(r.credit),
      hit: hitIds.has(Number(r.id)),
    };
    let b = byBatch.get(key);
    if (!b) {
      b = {
        entity,
        ref,
        src: line.src,
        periods: [],
        date: line.entryDate,
        lines: [],
        totalDebit: 0,
        totalCredit: 0,
        net: 0,
        balanced: true,
        hitCount: 0,
        jobs: [],
        accounts: [],
      };
      byBatch.set(key, b);
    }
    b.lines.push(line);
    b.totalDebit += line.debit;
    b.totalCredit += line.credit;
    if (line.hit) b.hitCount++;
    if (line.mriPeriod && !b.periods.includes(line.mriPeriod)) b.periods.push(line.mriPeriod);
    if (line.job && !b.jobs.includes(line.job)) b.jobs.push(line.job);
    if (!b.accounts.includes(line.account)) b.accounts.push(line.account);
    if (!b.date && line.entryDate) b.date = line.entryDate;
  }

  const order = new Map(keep.map((b, i) => [`${String(b.entity)}|${String(b.ref)}`, i]));
  const batches = [...byBatch.values()]
    .map((b) => {
      b.net = Math.round((b.totalDebit - b.totalCredit) * 100) / 100;
      b.balanced = Math.abs(b.net) < 0.005;
      b.periods.sort();
      return b;
    })
    .sort(
      (a, z) =>
        (order.get(`${a.entity}|${a.ref}`) ?? 0) - (order.get(`${z.entity}|${z.ref}`) ?? 0),
    );

  return {
    batches,
    totalHits: keep.reduce((s, b) => s + Number(b.hits ?? 0), 0),
    truncated,
  };
}

/** One batch by REF — used by the reverse-batch flow and deep links. */
export async function getBatch(entity: string, ref: string): Promise<SearchBatch | null> {
  const r = await searchGl({ entity, q: ref, limit: 5 });
  return r.batches.find((b) => b.ref.toUpperCase() === ref.toUpperCase()) ?? null;
}

/** Distinct source codes present, for the filter dropdown. */
export async function glSources(): Promise<string[]> {
  const db = await getDb();
  const res = await db.execute(sql`
    SELECT src, COUNT(*) AS n FROM gl_entries
    WHERE src <> '' GROUP BY src ORDER BY n DESC LIMIT 20
  `);
  return rowsOf(res).map((r) => String(r.src));
}

/**
 * Did these REFs post? Used to close the upload loop: the app exports a UL CSV
 * carrying its own REFs, so once MRI has posted it the same REFs appear in the
 * next GL export.
 *
 * Each batch is looked up on ITS OWN entity, because the upload file writes
 * ENTITYID per batch — the IC generator's receivable side exports under L2031.
 * Asking the L0605 slice of the ledger about an L2031 batch answers "never
 * posted" no matter how long ago it landed: the Journal Entries page showed it
 * as still awaiting upload forever, and deleteJe's "it's in the GL, reverse it
 * instead" guard let a posted batch be deleted outright.
 */
export async function refsPosted(
  batches: { ref: string; entity: string }[],
): Promise<Map<string, { lines: number; debit: number; credit: number; periods: string[] }>> {
  const out = new Map<string, { lines: number; debit: number; credit: number; periods: string[] }>();
  if (!batches.length) return out;
  const db = await getDb();
  const pairs = sql.join(
    batches.map((b) => sql`(${b.entity}, ${b.ref.toUpperCase()})`),
    sql`, `,
  );
  const res = await db.execute(sql`
    SELECT UPPER(ref) AS ref, COUNT(*) AS lines,
           SUM(debit) AS debit, SUM(credit) AS credit,
           STRING_AGG(DISTINCT mri_period, ',') AS periods
    FROM gl_entries
    WHERE NOT is_opening AND (entity, UPPER(ref)) IN (${pairs})
    GROUP BY UPPER(ref)
  `);
  for (const r of rowsOf(res)) {
    out.set(String(r.ref), {
      lines: Number(r.lines ?? 0),
      debit: num(r.debit),
      credit: num(r.credit),
      periods: String(r.periods ?? "").split(",").filter(Boolean).sort(),
    });
  }
  return out;
}
