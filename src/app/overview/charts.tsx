"use client";

import { useState } from "react";

// Two single-series charts for the summary page. One series each, so no
// legend; the brand teal carries the data, text stays in text inks. Every
// mark has a hover tooltip with its exact value, and the hit area is the
// whole column/row, not just the bar.

const money = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
const compact = (n: number) =>
  n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 });
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const monthLabel = (key: number) =>
  `${MONTHS[(key % 100) - 1] ?? "?"} ${String(Math.floor(key / 100)).slice(2)}`;

/** GL entries posted per month — vertical columns, baseline-anchored. */
export function MonthlyActivity({
  months,
}: {
  months: { key: number; entries: number; volume: number }[];
}) {
  const [hi, setHi] = useState<number | null>(null);
  if (!months.length)
    return <p className="text-sm text-[var(--muted)]">No GL loaded yet.</p>;
  const max = Math.max(...months.map((m) => m.entries), 1);
  const ticks = [max, max / 2, 0];
  const last = months.length - 1;
  return (
    <div className="relative">
      <div className="flex h-48 gap-3">
        <div className="flex w-10 flex-col justify-between text-right text-[10px] text-[var(--faint)]">
          {ticks.map((t, i) => (
            <span key={i}>{compact(t)}</span>
          ))}
        </div>
        <div className="relative flex flex-1 items-end gap-[2px] border-b border-[var(--line)]">
          {[0.5, 1].map((f) => (
            <div
              key={f}
              className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[var(--line-row)]"
              style={{ bottom: `${f * 100}%` }}
            />
          ))}
          {months.map((m, i) => (
            <div
              key={m.key}
              className="relative flex h-full flex-1 items-end"
              onMouseEnter={() => setHi(i)}
              onMouseLeave={() => setHi(null)}
            >
              <div
                className="mx-auto w-full max-w-[44px] rounded-t-[4px] transition-opacity"
                style={{
                  height: `${Math.max((m.entries / max) * 100, 1)}%`,
                  background: "var(--brand)",
                  opacity: hi === null || hi === i ? 1 : 0.45,
                }}
              />
              {hi === i && (
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-[var(--ink)] px-2.5 py-1.5 text-[11px] text-white shadow-lg">
                  <div className="font-semibold">{monthLabel(m.key)}</div>
                  <div>{m.entries.toLocaleString()} entries</div>
                  <div>{money(m.volume)} debits</div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="ml-[3.25rem] mt-1 flex gap-[2px]">
        {months.map((m, i) => (
          <span
            key={m.key}
            className="flex-1 text-center text-[10px] text-[var(--faint)]"
          >
            {i % 2 === last % 2 ? monthLabel(m.key) : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Cash per GL by entity — horizontal bars, largest first. */
export function CashByEntity({
  rows,
  hrefBase = "/trial-balance?e=",
}: {
  rows: { code: string; name: string; cash: number }[];
  /** Link prefix; the row's code is appended. */
  hrefBase?: string;
}) {
  const [hi, setHi] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (!rows.length)
    return (
      <p className="text-sm text-[var(--muted)]">No cash accounts in the GL.</p>
    );
  const max = Math.max(...rows.map((r) => Math.abs(r.cash)), 1);
  const shown = all ? rows : rows.slice(0, 15);
  return (
    <>
      <ul className="space-y-[2px]">
        {shown.map((r) => (
          <li key={r.code}>
            <a
              href={`${hrefBase}${encodeURIComponent(r.code)}`}
              onMouseEnter={() => setHi(r.code)}
              onMouseLeave={() => setHi(null)}
              title={`${r.code} · ${r.name}: ${money(r.cash)}`}
              className={`grid grid-cols-[minmax(0,11rem)_1fr_6.5rem] items-center gap-3 rounded-md px-1.5 py-1 text-[12px] ${hi === r.code ? "bg-[var(--navy-soft)]" : ""}`}
            >
              <span className="truncate">
                <span className="font-mono text-[11px] text-[var(--faint)]">
                  {r.code}
                </span>{" "}
                <span className="text-[var(--secondary)]">{r.name || ""}</span>
              </span>
              <span className="h-3.5">
                <span
                  className="block h-full rounded-r-[4px]"
                  style={{
                    width: `${Math.max((Math.abs(r.cash) / max) * 100, 0.8)}%`,
                    background: r.cash < 0 ? "var(--bad)" : "var(--brand)",
                  }}
                />
              </span>
              <span className="text-right font-mono text-[12px] text-[var(--ink)]">
                {money(r.cash)}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {rows.length > 15 && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-3 text-xs text-[var(--navy)] underline"
        >
          {all ? "Show top 15" : `Show all ${rows.length}`}
        </button>
      )}
    </>
  );
}
