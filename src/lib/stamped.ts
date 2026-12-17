import { cache } from "react";
import { sql } from "drizzle-orm";
import { getDb } from "./db";

// Cross-request memo for the expensive read models (balance sheet, income
// statement, tie-out, package data). React's cache() only spans ONE request;
// these pages were re-paying multi-second builds on every visit, and on a
// shared instance every other tab queued behind them — the QA round measured
// deal-tab flips degrading from ~300ms to 2-4s while /package rendered.
//
// The key is a DATA VERSION stamp: one cheap aggregate query over every table
// the read models depend on (max updated_at + row count per table, so both
// edits and deletes move it). Same stamp → serve the memoized value; any
// write anywhere → stamp moves → rebuild. Values are treated as immutable by
// all callers (render-only); never hand one to code that mutates it.

/** What a read model depends on. A deal-cell edit must not throw away the
 *  balance sheet (it never reads deal_inputs) — with one period-wide stamp
 *  every keystroke-blur on the Deals tab forced the NEXT visit to any report
 *  (and the sidebar's close-board badge) to rebuild from the raw ledger. */
export type DataDep = "gl" | "je";

const DEP_COLS: Record<DataDep, string[]> = {
  gl: ["gl_at", "gl_n"],
  je: ["je_at", "je_n"],
};
const ALL_DEPS = Object.keys(DEP_COLS) as DataDep[];

export const dataVersion = cache(async (pid: string): Promise<Record<string, string>> => {
  const db = await getDb();
  const res = (await db.execute(sql`SELECT
    (SELECT COALESCE(MAX(refreshed_at)::text, '') FROM gl_refreshes) AS gl_at,
    (SELECT COUNT(*)::text FROM gl_entries) AS gl_n,
    (SELECT COALESCE(MAX(updated_at)::text, '') FROM journal_entries WHERE period = ${pid}) AS je_at,
    (SELECT COUNT(*)::text FROM journal_entries WHERE period = ${pid}) AS je_n
  `)) as unknown as Record<string, unknown>[] | { rows?: Record<string, unknown>[] };
  const row = (Array.isArray(res) ? res[0] : res.rows?.[0]) ?? {};
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v ?? "")]));
});

const MEMO_MAX = 48; // pages × entities × a few periods — bounded, per instance

const memo = new Map<string, { stamp: string; value: unknown }>();

/** Serve `fn()`'s last result while the period's data version is unchanged.
 *  `key` must name the builder AND its non-pid parameters (e.g. "tb|<entity>").
 *  `deps` narrows the stamp to the tables the builder actually reads; leave
 *  it out (everything) when unsure — a too-wide stamp is only slower, a
 *  too-narrow one serves stale figures. */
export async function stamped<T>(
  key: string,
  pid: string,
  fn: () => Promise<T>,
  deps: DataDep[] = ALL_DEPS,
): Promise<T> {
  const v = await dataVersion(pid);
  const stamp = deps.flatMap((d) => DEP_COLS[d].map((c) => v[c] ?? "")).join("|");
  const k = `${key}|${pid}`;
  const hit = memo.get(k);
  if (hit && hit.stamp === stamp) return hit.value as T;
  const value = await fn();
  memo.set(k, { stamp, value });
  if (memo.size > MEMO_MAX) {
    const oldest = memo.keys().next().value;
    if (oldest !== undefined) memo.delete(oldest);
  }
  return value;
}
