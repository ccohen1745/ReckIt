"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

export type TbRow = {
  account: string;
  name: string;
  priorBalance: number;
  activity: number;
  balance: number;
  /** P&L accounts carry fiscal-YTD activity in the balance column. */
  pl: boolean;
};

const fmt = (n: number) =>
  Math.abs(n) < 0.005
    ? "—"
    : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Filter = "all" | "bs" | "pl";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["bs", "Balance sheet"],
  ["pl", "P&L"],
];

export function TbTable({ rows, acct }: { rows: TbRow[]; acct?: string }) {
  const sp = useSearchParams();
  const [q, setQ] = useState("");
  const [f, setF] = useState<Filter>("all");

  const href = (account: string) => {
    const params = new URLSearchParams(sp);
    params.set("acct", account);
    return `/trial-balance?${params}`;
  };

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (f === "all" || (f === "pl" ? r.pl : !r.pl)) &&
        (!needle || r.account.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle)),
    );
  }, [rows, q, f]);

  const totals = shown.reduce(
    (t, r) => ({ prior: t.prior + r.priorBalance, activity: t.activity + r.activity, balance: t.balance + r.balance }),
    { prior: 0, activity: 0, balance: 0 },
  );

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2.5">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter accounts…"
          aria-label="Filter accounts"
          className="field w-full max-w-[260px]"
        />
        <div className="flex shrink-0 overflow-hidden whitespace-nowrap rounded-lg border border-[var(--control)] text-xs font-medium">
          {FILTERS.map(([k, l]) => (
            <button
              key={k}
              type="button"
              aria-pressed={f === k}
              onClick={() => setF(k)}
              className={`border-l border-[var(--line)] px-3 py-[7px] first:border-l-0 ${
                f === k ? "bg-[var(--navy)] text-white" : "bg-white text-[var(--secondary)] hover:bg-[#f6f5f1]"
              }`}
            >
              {l}
            </button>
          ))}
        </div>
        <span className="ml-auto text-xs text-[var(--faint)]">Click an account for its period entries</span>
      </div>

      <div className="card">
        <table className="tbl min-w-[560px]">
          <thead>
            <tr>
              <th className="w-[100px]">Account</th>
              <th>Name</th>
              <th className="num">Prior</th>
              <th className="num">Period activity</th>
              <th className="num">Balance / YTD</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr
                key={r.account}
                className={`hover:bg-[#f6f8fc] ${acct === r.account ? "bg-[var(--navy-soft)]" : ""}`}
              >
                <td className="font-mono text-xs">
                  <Link href={href(r.account)} scroll={false} className="text-[var(--navy)]">
                    {r.account}
                  </Link>
                </td>
                <td className="text-[var(--secondary)]">{r.name}</td>
                <td className="num">{fmt(r.priorBalance)}</td>
                <td className={`num ${Math.abs(r.activity) > 0.005 ? "font-semibold" : "text-[var(--faint)]"}`}>
                  {fmt(r.activity)}
                </td>
                {/* P&L rows carry fiscal-YTD activity here, not a balance — MRI never
                    closes income into equity, so the two measures share the column. */}
                <td className="num">
                  {fmt(r.balance)}
                  {/* fixed width so the digits stay column-aligned whether or not
                      the row is tagged */}
                  <span className="ml-1 inline-block w-[26px] text-left font-sans text-[9px] uppercase tracking-[0.05em] text-[var(--faint)]">
                    {r.pl ? "ytd" : ""}
                  </span>
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={5} className="py-6 text-center text-[var(--faint)]">
                  No accounts match.
                </td>
              </tr>
            )}
            <tr className="border-t border-[var(--control)] bg-[var(--master)] font-semibold">
              <td colSpan={2} className="!py-2.5">
                Total ({shown.length} accounts) · footing check
              </td>
              <td className="num">{fmt(totals.prior)}</td>
              <td className="num">{fmt(totals.activity)}</td>
              <td className="num">{fmt(totals.balance)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2.5 text-xs leading-[18px] text-[var(--faint)]">
        Balance-sheet rows show MRI&apos;s printed balance as of period end; rows tagged
        <span className="mx-1 font-sans uppercase">ytd</span>
        are P&amp;L accounts showing fiscal-year-to-date activity. The total mixes both
        measures, so it is a footing check, not a balance.
      </p>
    </>
  );
}
