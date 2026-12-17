import { sql } from "drizzle-orm";
import { DEFAULT_ENTITY } from "./entities";
import { getDb } from "./db";
import { mriPeriod, parsePeriodId, type Period } from "./period";

// THE balance rule, derived entirely from the GL (the single source of truth).
//
// Why this exists: the MRI export restates every prior year's ending balance
// as an "Opening Balance for Year" row at each fiscal-year boundary, and MRI's
// running Balance column RESETS to that row rather than adding it. Summing
// debit − credit from inception therefore double-counts all history — it
// reported 1919-1000 as $307,968,366.67 instead of the true $48,865,806.
//
// Rules (validated 74/74 to the penny against the June 2026 package TB):
//   • Balance-sheet accounts (prefix < 4000): the balance is MRI's own printed
//     Balance on the LAST row at or before the period, per entity × account.
//   • P&L accounts (prefix >= 4000): the value is fiscal-year-to-date activity
//     (Σ debit − credit), EXCLUDING opening rows.
//   • Month activity (any account): Σ debit − credit for that period only,
//     excluding opening rows.

export const BS_MAX_PREFIX = 4000;

export function isPl(account: string): boolean {
  return Number(account.slice(0, 4)) >= BS_MAX_PREFIX;
}

export function periodKey(p: Period): number {
  return p.year * 100 + p.month;
}

/** First period of the fiscal year containing p (calendar fiscal year). */
export function fyStartKey(p: Period): number {
  return p.year * 100 + 1;
}

export interface AccountBalance {
  account: string;
  name: string;
  /** Closing balance (BS: MRI printed balance; P&L: FY-to-date activity). */
  value: number;
  /** Same measure one period earlier — the "prior" column. */
  prior: number;
  /** This period's activity (debits − credits). */
  activity: number;
  /** Fiscal-year-to-date activity (debits − credits). */
  ytd: number;
  /** MRI printed running balance, whatever the account type. */
  mriBalance: number;
}

type Row = Record<string, unknown>;

function rowsOf(res: unknown): Row[] {
  if (Array.isArray(res)) return res as Row[];
  const r = (res as { rows?: Row[] })?.rows;
  return r ?? [];
}

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "0"));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Every account with any presence for the entity through the period, with
 * balances computed by the rule above. One round trip.
 */
export async function accountBalances(
  pid: string,
  entity = DEFAULT_ENTITY,
): Promise<AccountBalance[]> {
  const db = await getDb();
  const p = parsePeriodId(pid);
  const pk = periodKey(p);
  const priorP = p.month === 1 ? { year: p.year - 1, month: 12 } : { year: p.year, month: p.month - 1 };
  const priorPk = periodKey(priorP);
  const fy = fyStartKey(p);
  const priorFy = fyStartKey(priorP);
  const mp = mriPeriod(p);

  const res = await db.execute(sql`
    WITH scoped AS (
      SELECT * FROM gl_entries
      WHERE entity = ${entity}
        AND account ~ '^[0-9]{4}-[0-9]{4}$'
        AND period_key <= ${pk}
    ),
    bal AS (   -- MRI's printed running balance on the newest row per account
      SELECT DISTINCT ON (account) account, balance
      FROM scoped
      WHERE balance IS NOT NULL
      ORDER BY account, period_key DESC, seq DESC
    ),
    bal_prior AS (
      SELECT DISTINCT ON (account) account, balance
      FROM scoped
      WHERE balance IS NOT NULL AND period_key <= ${priorPk}
      ORDER BY account, period_key DESC, seq DESC
    ),
    agg AS (
      SELECT account,
             MAX(account_name) FILTER (WHERE account_name <> '') AS name,
             SUM(CASE WHEN NOT is_opening AND mri_period = ${mp}
                      THEN debit - credit ELSE 0 END) AS activity,
             SUM(CASE WHEN NOT is_opening AND period_key >= ${fy}
                      THEN debit - credit ELSE 0 END) AS ytd,
             SUM(CASE WHEN NOT is_opening AND period_key >= ${priorFy}
                          AND period_key <= ${priorPk}
                      THEN debit - credit ELSE 0 END) AS ytd_prior
      FROM scoped
      GROUP BY account
    )
    SELECT a.account,
           COALESCE(a.name, '') AS name,
           a.activity, a.ytd, a.ytd_prior,
           COALESCE(b.balance, 0) AS mri_balance,
           COALESCE(bp.balance, 0) AS mri_balance_prior
    FROM agg a
    LEFT JOIN bal b ON b.account = a.account
    LEFT JOIN bal_prior bp ON bp.account = a.account
    ORDER BY a.account
  `);

  return rowsOf(res)
    .map((r) => {
      const account = String(r.account);
      const pl = isPl(account);
      const mriBalance = num(r.mri_balance);
      return {
        account,
        name: String(r.name ?? ""),
        value: pl ? num(r.ytd) : mriBalance,
        prior: pl ? num(r.ytd_prior) : num(r.mri_balance_prior),
        activity: num(r.activity),
        ytd: num(r.ytd),
        mriBalance,
      };
    })
    .filter(
      (a) =>
        Math.abs(a.value) > 0.005 ||
        Math.abs(a.activity) > 0.005 ||
        Math.abs(a.prior) > 0.005,
    );
}

/** Lookup helper: account -> balance for the period/entity. */
export async function balanceMap(pid: string, entity = DEFAULT_ENTITY): Promise<Map<string, number>> {
  const rows = await accountBalances(pid, entity);
  return new Map(rows.map((r) => [r.account, r.value]));
}

/**
 * One account's balance and period activity — for the schedule tie-outs
 * (prepaid, intercompany) that reconcile a computed schedule to its GL
 * account. Same rule as everywhere else, and entity-scoped: several of these
 * accounts exist on more than one entity's book, so an unfiltered SUM would
 * quietly blend them.
 */
export async function accountBalanceOf(
  pid: string,
  account: string,
  entity = DEFAULT_ENTITY,
): Promise<{ balance: number; activity: number; hasGl: boolean }> {
  const db = await getDb();
  const p = parsePeriodId(pid);
  const pk = periodKey(p);
  const mp = mriPeriod(p);

  const res = await db.execute(sql`
    WITH scoped AS (
      SELECT * FROM gl_entries
      WHERE entity = ${entity} AND account = ${account} AND period_key <= ${pk}
    )
    SELECT
      (SELECT balance FROM scoped WHERE balance IS NOT NULL
        ORDER BY period_key DESC, seq DESC LIMIT 1) AS bal,
      (SELECT COALESCE(SUM(debit - credit), 0) FROM scoped
        WHERE NOT is_opening AND mri_period = ${mp}) AS activity,
      (SELECT COUNT(*) FROM gl_entries) AS total_rows
  `);
  const r = rowsOf(res)[0] ?? {};
  const pl = isPl(account);
  // P&L accounts have no carried balance — fiscal-year activity is the measure.
  let balance = num(r.bal);
  if (pl) {
    const ytdRes = await db.execute(sql`
      SELECT COALESCE(SUM(debit - credit), 0) AS ytd FROM gl_entries
      WHERE entity = ${entity} AND account = ${account} AND NOT is_opening
        AND period_key >= ${fyStartKey(p)} AND period_key <= ${pk}
    `);
    balance = num(rowsOf(ytdRes)[0]?.ytd);
  }
  return { balance, activity: num(r.activity), hasGl: num(r.total_rows) > 0 };
}

/**
 * One account's balance and period activity for a SINGLE job — inception-to-
 * date sum of that job's rows (MRI's year-restatement rows carry no job code,
 * so the job-coded rows alone carry the job's balance; same rule as the
 * deposit tracker). Use this, not accountBalanceOf, whenever an account is
 * shared by several deals: 2115-5012 carries Auburn's Seth B-2 accrual AND
 * the Savannah/Brunswick GAA accruals, so the account total is not Auburn's.
 */
export async function jobAccountBalanceOf(
  pid: string,
  account: string,
  job: string,
  entity = DEFAULT_ENTITY,
): Promise<{ balance: number; activity: number }> {
  const db = await getDb();
  const p = parsePeriodId(pid);
  const pk = periodKey(p);
  const mp = mriPeriod(p);
  const res = await db.execute(sql`
    SELECT COALESCE(SUM(debit - credit), 0) AS bal,
           COALESCE(SUM(CASE WHEN mri_period = ${mp} THEN debit - credit ELSE 0 END), 0) AS activity
    FROM gl_entries
    WHERE entity = ${entity} AND account = ${account} AND job = ${job}
      AND NOT is_opening AND period_key <= ${pk}
  `);
  const r = rowsOf(res)[0] ?? {};
  return { balance: num(r.bal), activity: num(r.activity) };
}

/**
 * Closing balances for specific entity × account pairs, in one round trip.
 *
 * Same balance-sheet rule as everywhere else — MRI's printed Balance on the
 * last row at or before the period. It exists because the bank-rec card spans
 * THREE entities (L0605, L2025, L2031) and accountBalances() is scoped to one:
 * calling it per entity would be three scans of the whole ledger to read a
 * dozen cash accounts.
 *
 * A pair with no ledger row comes back absent rather than as 0.00 — "the app
 * doesn't carry this account" and "this account is empty" are different
 * answers, and a bank rec must not be shown the wrong one.
 */
export async function balancesFor(
  pid: string,
  pairs: { entity: string; account: string }[],
): Promise<Map<string, { name: string; balance: number }>> {
  const out = new Map<string, { name: string; balance: number }>();
  const wanted = pairs.filter((p) => p.entity && p.account);
  if (!wanted.length) return out;

  const db = await getDb();
  const pk = periodKey(parsePeriodId(pid));
  const tuples = sql.join(
    wanted.map((p) => sql`(${p.entity}, ${p.account})`),
    sql`, `,
  );

  const res = await db.execute(sql`
    WITH scoped AS (
      SELECT entity, account, account_name, balance, period_key, seq
      FROM gl_entries
      WHERE period_key <= ${pk} AND (entity, account) IN (${tuples})
    ),
    bal AS (
      SELECT DISTINCT ON (entity, account) entity, account, balance
      FROM scoped
      WHERE balance IS NOT NULL
      ORDER BY entity, account, period_key DESC, seq DESC
    ),
    nm AS (
      SELECT entity, account,
             MAX(account_name) FILTER (WHERE account_name <> '') AS name
      FROM scoped GROUP BY entity, account
    )
    SELECT nm.entity, nm.account, COALESCE(nm.name, '') AS name,
           COALESCE(b.balance, 0) AS balance
    FROM nm LEFT JOIN bal b ON b.entity = nm.entity AND b.account = nm.account
  `);

  for (const r of rowsOf(res)) {
    out.set(`${String(r.entity)}|${String(r.account)}`, {
      name: String(r.name ?? ""),
      balance: num(r.balance),
    });
  }
  return out;
}

/** Entities actually present in the loaded ledger, in report order. */
export async function ledgerEntities(): Promise<string[]> {
  const db = await getDb();
  const res = await db.execute(sql`
    SELECT entity, COUNT(*) AS n FROM gl_entries GROUP BY entity ORDER BY n DESC
  `);
  return rowsOf(res).map((r) => String(r.entity));
}
