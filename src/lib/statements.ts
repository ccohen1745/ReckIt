import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { mriPeriod, parsePeriodId } from "./period";
import { accountBalances } from "./gl-balances";
import { DEFAULT_ENTITY } from "./entities";
import { stamped } from "./stamped";

// Trial balance over the full GL (gl_entries). GL balances are
// debit-positive. Balances come from gl-balances.ts: MRI's printed running
// Balance for balance-sheet accounts and fiscal-year activity for P&L
// accounts — summing the export from inception double-counts history, since
// MRI restates each prior year as an "Opening Balance for Year" row.

export interface AccountRow {
  account: string;
  name: string;
  priorBalance: number; // same measure one period earlier
  activity: number; // this period
  balance: number; // BS: MRI balance · P&L: fiscal-YTD activity
  ytd: number; // fiscal-year-to-date activity
}

export async function trialBalance(pid: string, entity = DEFAULT_ENTITY): Promise<AccountRow[]> {
  return stamped(`tb|${entity}`, pid, () => trialBalanceImpl(pid, entity), ["gl"]);
}
async function trialBalanceImpl(pid: string, entity: string): Promise<AccountRow[]> {
  const rows = await accountBalances(pid, entity);
  return rows.map((r) => ({
    account: r.account,
    name: r.name,
    balance: r.value,
    activity: r.activity,
    priorBalance: r.prior,
    ytd: r.ytd,
  }));
}

export interface GlLine {
  account: string;
  mriPeriod: string;
  entryDate: Date | null;
  src: string;
  ref: string;
  job: string;
  description: string;
  debit: number;
  credit: number;
}

/** Entries for one account in one period (drill-down). */
export async function accountEntries(
  pid: string,
  account: string,
  entity = DEFAULT_ENTITY,
): Promise<GlLine[]> {
  const db = await getDb();
  const mp = mriPeriod(parsePeriodId(pid));
  const res = (await db.execute(sql`
    SELECT account, mri_period, entry_date, src, ref, job, description, debit, credit
    FROM gl_entries
    WHERE entity = ${entity} AND account = ${account} AND mri_period = ${mp}
      AND NOT is_opening
    ORDER BY seq
  `)) as unknown as { rows?: Record<string, unknown>[] };
  const list = (Array.isArray(res) ? res : (res.rows ?? [])) as Record<string, unknown>[];
  return list.map((r) => ({
    account: String(r.account),
    mriPeriod: String(r.mri_period),
    entryDate: r.entry_date ? new Date(r.entry_date as string) : null,
    src: String(r.src ?? ""),
    ref: String(r.ref ?? ""),
    job: String(r.job ?? ""),
    description: String(r.description ?? ""),
    debit: Number(r.debit ?? 0),
    credit: Number(r.credit ?? 0),
  }));
}

// ---------- income statement ----------

export interface PostedJe {
  ref: string;
  date: Date | null;
  lines: GlLine[];
  total: number; // sum of debits
}

export async function postedJeLog(pid: string, entity = DEFAULT_ENTITY, src = "CC"): Promise<PostedJe[]> {
  return stamped(`jelog|${entity}|${src}`, pid, () => postedJeLogImpl(pid, entity, src), ["gl"]);
}
async function postedJeLogImpl(pid: string, entity: string, src: string): Promise<PostedJe[]> {
  const db = await getDb();
  const mp = mriPeriod(parsePeriodId(pid));
  const res = (await db.execute(sql`
    SELECT account, mri_period, entry_date, src, ref, job, description, debit, credit
    FROM gl_entries
    WHERE entity = ${entity} AND mri_period = ${mp} AND src = ${src}
    ORDER BY ref, seq
  `)) as unknown as { rows?: Record<string, unknown>[] };
  const list = (Array.isArray(res) ? res : (res.rows ?? [])) as Record<string, unknown>[];

  const byRef = new Map<string, GlLine[]>();
  for (const r of list) {
    const line: GlLine = {
      account: String(r.account),
      mriPeriod: String(r.mri_period),
      entryDate: r.entry_date ? new Date(r.entry_date as string) : null,
      src: String(r.src ?? ""),
      ref: String(r.ref ?? ""),
      job: String(r.job ?? ""),
      description: String(r.description ?? ""),
      debit: Number(r.debit ?? 0),
      credit: Number(r.credit ?? 0),
    };
    if (!byRef.has(line.ref)) byRef.set(line.ref, []);
    byRef.get(line.ref)!.push(line);
  }
  return [...byRef.entries()].map(([ref, lines]) => ({
    ref,
    date: lines[0]?.entryDate ?? null,
    lines,
    total: lines.reduce((s, l) => s + l.debit, 0),
  }));
}

/** Can this entity's balance sheet be trusted from the export alone?
 *
 *  The MRI AUTOMATED EXPORT is a rolling window (roughly the last 13 months),
 *  not full history. A balance-sheet account is only present if it had
 *  activity inside the window OR MRI wrote an "Opening Balance for Year" row
 *  for it. Entities whose year MRI has not rolled have no opening rows, so
 *  dormant accounts (retained earnings, old prepaids, equity) are missing.
 *  When opening rows exist they must net to zero across all accounts. */
export async function openingCoverage(
  pid: string,
  entity: string,
): Promise<{ firstPeriod: string | null; openingRows: number; openingNet: number }> {
  const p = parsePeriodId(pid);
  const fyStart = p.year * 100 + 1;
  const db = await getDb();
  const res = (await db.execute(sql`
    SELECT
      (SELECT mri_period FROM gl_entries WHERE entity = ${entity} ORDER BY period_key, seq LIMIT 1) AS first_period,
      COUNT(*)::int AS n,
      COALESCE(SUM(balance), 0)::float8 AS net
    FROM gl_entries
    WHERE entity = ${entity} AND is_opening AND period_key = ${fyStart}
  `)) as unknown as { rows?: Record<string, unknown>[] } | Record<string, unknown>[];
  const r = (Array.isArray(res) ? res : (res.rows ?? []))[0] ?? {};
  return {
    firstPeriod: (r.first_period as string | null) ?? null,
    openingRows: Number(r.n ?? 0),
    openingNet: Number(r.net ?? 0),
  };
}
