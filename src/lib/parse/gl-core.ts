import { mriPeriodLte, type Period } from "../period";

// The xlsx-FREE half of the GL module: the entry shape and the pure
// aggregations every page needs. Kept apart from parse/gl.ts deliberately —
// that file imports the xlsx library (~1 MB), and importing it transitively
// put xlsx into the server bundle of every page, which is cold-start money
// spent on code only the ingest path runs.

export interface GlEntry {
  entity: string; // "L0605" | "L2025" | "L2031" — the export carries all three
  account: string; // "1919-1500"
  accountName: string;
  period: string; // MRI period "06/26"
  periodKey: number; // sortable: year*100 + month, e.g. 202606
  seq: number; // file order — MRI's running Balance only makes sense in order
  entryDate?: Date;
  src: string;
  ref: string;
  job: string; // job code, e.g. "B23106"
  description: string;
  debit: number;
  credit: number;
  /** MRI's own printed running balance for the account after this row.
   *  AUTHORITATIVE for balance-sheet balances — see isOpening. */
  balance: number | null;
  /** "Opening Balance for Year" row. MRI restates each prior year's ending
   *  balance at every fiscal-year boundary and RESETS its running balance to
   *  it, so these rows must never be summed with the detail rows above them
   *  (doing so double-counts all history — it reported 1919-1000 as
   *  $307.9M instead of $48.9M). They carry no job code, which is why
   *  job-scoped sums were always correct. */
  isOpening: boolean;
}

/** year*100 + month from an MRI "MM/YY" period string. */
export function periodKeyOf(mriPeriod: string): number {
  const mm = Number(mriPeriod.slice(0, 2));
  const yy = Number(mriPeriod.slice(3, 5));
  return (2000 + yy) * 100 + mm;
}

// Re-exported for existing server-side callers; the definitions live in
// lib/entities.ts so client components can import them without pulling this
// module into the browser bundle.
import { DEFAULT_ENTITY } from "../entities";

/**
 * Cumulative balance (debits - credits) through the given period,
 * per account x job code, restricted to the given accounts
 * (null = every account — the full-ledger snapshot).
 */
export function balancesByAccountJob(
  entries: GlEntry[],
  accounts: Set<string> | null,
  through: Period,
  entity = DEFAULT_ENTITY,
): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of entries) {
    if (e.entity !== entity) continue;
    if (e.isOpening) continue; // never sum year-restatement rows
    if (accounts && !accounts.has(e.account)) continue;
    if (!mriPeriodLte(e.period, through)) continue;
    const key = `${e.account}|${e.job}`;
    m.set(key, (m.get(key) ?? 0) + e.debit - e.credit);
  }
  return m;
}

/** Monthly activity (debits - credits) for one MRI period, per account x job
 *  (accounts: null = every account). */
export function activityByAccountJob(
  entries: GlEntry[],
  accounts: Set<string> | null,
  mriPeriodStr: string,
  entity = DEFAULT_ENTITY,
): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of entries) {
    if (e.entity !== entity) continue;
    if (e.isOpening) continue;
    if (accounts && !accounts.has(e.account)) continue;
    if (e.period !== mriPeriodStr) continue;
    const key = `${e.account}|${e.job}`;
    m.set(key, (m.get(key) ?? 0) + e.debit - e.credit);
  }
  return m;
}
