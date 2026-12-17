"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import Link from "next/link";
import { actionCopyBatch, actionReverseBatch } from "../actions";
import { Empty, PageBody } from "../ui/shell";

interface Line {
  account: string;
  accountName: string;
  mriPeriod: string;
  date: string;
  job: string;
  description: string;
  debit: number;
  credit: number;
  hit: boolean;
}

interface Batch {
  entity: string;
  ref: string;
  src: string;
  periods: string[];
  date: string;
  totalDebit: number;
  totalCredit: number;
  net: number;
  balanced: boolean;
  hitCount: number;
  jobs: string[];
  lines: Line[];
}

const fmt = (n: number) =>
  n === 0 ? "" : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const SRC_LABEL: Record<string, string> = {
  CC: "manual batch",
  AP: "accounts payable",
};

const EMPTY = { q: "", account: "", job: "", src: "", e: "", amount: "", tol: "", from: "", to: "" };

/** A filter chip: label + inline control. Navy outline once it carries a value. */
function Chip({ label, active, children }: { label: string; active: boolean; children: React.ReactNode }) {
  return (
    <label
      className="flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs text-[var(--secondary)]"
      style={{
        borderColor: active ? "var(--navy)" : "var(--control)",
        background: active ? "var(--navy-soft)" : "#fff",
      }}
    >
      {label}
      {children}
    </label>
  );
}

const chipInput =
  "min-w-0 border-0 bg-transparent p-0 font-mono text-xs font-medium text-[var(--ink)] outline-none placeholder:font-sans placeholder:font-normal placeholder:text-[var(--disabled)]";

export function SearchClient({
  initial,
  sources,
  entities,
  result,
  hasQuery,
  activePid,
}: {
  initial: Record<string, string>;
  sources: string[];
  entities: { code: string; name: string }[];
  hasQuery: boolean;
  activePid: string;
  result: { batches: Batch[]; totalHits: number; truncated: boolean };
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const [f, setF] = useState({ ...EMPTY, ...initial });
  const [pending, startTransition] = useTransition();
  const pParam = sp.get("p");

  const push = (params: URLSearchParams) => {
    if (pParam) params.set("p", pParam);
    const qs = params.toString();
    startTransition(() => router.push(qs ? `/search?${qs}` : "/search"));
  };

  const submit = (overrides: Record<string, string> = {}) => {
    const merged: Record<string, string> = { ...f, ...overrides };
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) if (v?.trim()) params.set(k, v.trim());
    push(params);
  };

  const set = (k: string, v: string) => setF((prev) => ({ ...prev, [k]: v }));
  const clear = () => {
    setF(EMPTY);
    push(new URLSearchParams());
  };

  const lineCount = result.batches.reduce((s, b) => s + b.lines.length, 0);

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex shrink-0 flex-col gap-2.5 border-b border-[var(--line)] bg-[var(--master)] px-4 py-4 md:px-7"
      >
        <div className="flex items-center gap-2 rounded-[10px] border border-[var(--control)] bg-white px-3.5 py-[7px]">
          <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-[var(--faint)]" fill="currentColor" aria-hidden>
            <path d="M11 4a7 7 0 1 0 4.9 12l3.05 3.05 1.4-1.4L17.3 14.6A7 7 0 0 0 11 4zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10z" />
          </svg>
          <input
            value={f.q}
            onChange={(e) => set("q", e.target.value)}
            placeholder="REF (e.g. 2AXKQS), description, account, or job…"
            autoFocus
            className="min-w-0 flex-1 border-0 bg-transparent py-1 text-[15px] outline-none"
          />
          {hasQuery && result.batches.length > 0 && (
            <span className="hidden whitespace-nowrap text-xs text-[var(--faint)] sm:inline">
              {result.totalHits} line{result.totalHits === 1 ? "" : "s"} in {result.batches.length}{" "}
              entr{result.batches.length === 1 ? "y" : "ies"}
            </span>
          )}
          <button type="submit" disabled={pending} className="btn-primary btn-sm">
            {pending ? "Searching…" : "Search"}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Chip label="Entity" active={Boolean(f.e)}>
            <select value={f.e} onChange={(e) => set("e", e.target.value)} className={`${chipInput} cursor-pointer`}>
              <option value="">any</option>
              {entities.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.code}{x.name ? ` — ${x.name}` : ""}
                </option>
              ))}
            </select>
          </Chip>
          <Chip label="Account" active={Boolean(f.account.trim())}>
            <input
              value={f.account}
              onChange={(e) => set("account", e.target.value)}
              placeholder="1919-1500"
              className={`${chipInput} w-[84px]`}
            />
          </Chip>
          <Chip label="Job" active={Boolean(f.job.trim())}>
            <input
              value={f.job}
              onChange={(e) => set("job", e.target.value)}
              placeholder="B25401"
              className={`${chipInput} w-[60px]`}
            />
          </Chip>
          <Chip label="Src" active={Boolean(f.src)}>
            <select value={f.src} onChange={(e) => set("src", e.target.value)} className={`${chipInput} cursor-pointer`}>
              <option value="">any</option>
              {sources.map((s) => (
                <option key={s} value={s}>
                  {s}
                  {SRC_LABEL[s] ? ` — ${SRC_LABEL[s]}` : ""}
                </option>
              ))}
            </select>
          </Chip>
          <Chip label="Amount ±" active={Boolean(f.amount.trim())}>
            <input
              value={f.amount}
              onChange={(e) => set("amount", e.target.value)}
              placeholder="any"
              className={`${chipInput} w-[80px]`}
            />
            <input
              value={f.tol}
              onChange={(e) => set("tol", e.target.value)}
              placeholder="tol"
              title="Tolerance around the amount"
              className={`${chipInput} w-[36px] border-l border-[var(--control)] pl-1.5`}
            />
          </Chip>
          <Chip label="From" active={Boolean(f.from.trim())}>
            <input
              value={f.from}
              onChange={(e) => set("from", e.target.value)}
              placeholder="2026-01"
              className={`${chipInput} w-[64px]`}
            />
          </Chip>
          <Chip label="To" active={Boolean(f.to.trim())}>
            <input
              value={f.to}
              onChange={(e) => set("to", e.target.value)}
              placeholder="2026-07"
              className={`${chipInput} w-[64px]`}
            />
          </Chip>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--faint)]">
          <span>Quick:</span>
          <button
            type="button"
            onClick={() => submit({ src: "CC", from: activePid, to: activePid, q: "", amount: "" })}
            className="btn-ghost border border-[var(--line)] bg-white"
          >
            this period&apos;s manual batches
          </button>
          <button
            type="button"
            onClick={() => submit({ q: "reversal", src: "", amount: "" })}
            className="btn-ghost border border-[var(--line)] bg-white"
          >
            reversals
          </button>
          {hasQuery && (
            <button type="button" onClick={clear} className="btn-ghost ml-auto">
              clear all
            </button>
          )}
        </div>
      </form>

      <PageBody className="flex flex-col gap-3.5">
        {!hasQuery ? (
          <Empty>
            Enter a REF to confirm a batch posted, or an amount/description to trace a number back to its
            journal entry.
          </Empty>
        ) : result.batches.length === 0 ? (
          <p className="rounded-[10px] border border-dashed border-[var(--amber)] bg-[#fffcef] p-8 text-center text-[13px] text-[var(--warn)]">
            Nothing in the ledger matches. If you just uploaded the batch to MRI, it will appear after the next
            daily GL refresh.
          </p>
        ) : (
          <>
            <p className="m-0 text-xs text-[var(--muted)]">
              {result.batches.length} batch{result.batches.length === 1 ? "" : "es"} · {result.totalHits} matching
              line{result.totalHits === 1 ? "" : "s"} · {lineCount} lines shown
              {result.truncated && " · showing the newest 50 — narrow the search to see more"}
            </p>
            {result.batches.map((b) => (
              <BatchCard key={`${b.entity}-${b.ref}`} batch={b} activePid={activePid} />
            ))}
          </>
        )}
      </PageBody>
    </>
  );
}

function BatchCard({ batch: b, activePid }: { batch: Batch; activePid: string }) {
  const [open, setOpen] = useState(b.lines.length <= 8);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <section className="card shrink-0">
      <header className="flex flex-wrap items-center gap-2.5 border-b border-[var(--line-head)] px-4 py-2.5">
        <button
          onClick={() => setOpen((o) => !o)}
          className="font-mono text-[13px] font-semibold hover:underline"
        >
          {open ? "▾" : "▸"} {b.ref}
        </button>
        <span className="chip font-mono" style={{ background: "var(--line-row)", color: "var(--secondary)" }}>
          {b.src}
        </span>
        <span
          className="chip font-mono"
          style={
            { background: "var(--line-row)", color: "var(--secondary)" }
          }
        >
          {b.entity}
        </span>
        <span className="text-xs text-[var(--faint)]">
          {b.date} · period {b.periods.join(", ")}
          {SRC_LABEL[b.src] ? ` · ${SRC_LABEL[b.src]}` : ""} · {b.hitCount} of {b.lines.length} lines match
        </span>
        {b.jobs.slice(0, 4).map((j) => (
          <span key={j} className="chip font-mono" style={{ background: "var(--line-row)", color: "var(--muted)" }}>
            {j}
          </span>
        ))}
        <span className="ml-auto flex items-center gap-3">
          <span className="font-mono text-xs">DR {fmt(b.totalDebit)}</span>
          {b.balanced ? (
            <span className="chip font-semibold" style={{ background: "var(--good-bg)", color: "var(--good)" }}>
              balanced
            </span>
          ) : (
            <span
              className="chip font-semibold"
              style={{ background: "var(--bad-bg)", color: "var(--bad)" }}
              title="Debits and credits do not net to zero across this batch"
            >
              out {fmt(b.net)}
            </span>
          )}
          <button
            onClick={() =>
              startTransition(async () => {
                const r = await actionReverseBatch(activePid, b.entity, b.ref);
                setMsg({ ok: r.ok, text: r.message });
              })
            }
            disabled={pending}
            title="Draft the mirror-image reversing entry into Bookings"
            className="btn btn-sm"
          >
            ↺ Reverse
          </button>
          <button
            onClick={() =>
              startTransition(async () => {
                const r = await actionCopyBatch(activePid, b.entity, b.ref);
                setMsg({ ok: r.ok, text: r.message });
              })
            }
            disabled={pending}
            title="Start a new draft entry with this batch's accounts, jobs, descriptions and amounts — then edit"
            className="btn btn-sm"
          >
            ⧉ Copy as new entry
          </button>
        </span>
      </header>

      {msg && (
        <p
          className="m-0 border-b border-[var(--line-head)] px-4 py-1.5 text-xs"
          style={{ color: msg.ok ? "var(--good)" : "var(--bad)" }}
        >
          {msg.text}{" "}
          {msg.ok && (
            <Link href={`/entries?p=${activePid}&e=${b.entity}`} className="underline">
              open Bookings
            </Link>
          )}
        </p>
      )}

      {open && (
        <table className="tbl min-w-[620px] text-xs">
          <thead>
            <tr>
              <th className="w-1 !pr-0" />
              <th>Account</th>
              <th>Name</th>
              <th>Job</th>
              <th>Description</th>
              <th>Period</th>
              <th className="num">Debit</th>
              <th className="num">Credit</th>
            </tr>
          </thead>
          <tbody>
            {b.lines.map((l, i) => (
              <tr key={i} style={l.hit ? { background: "#fffcef" } : undefined}>
                <td className="w-1 !pr-0">
                  <span
                    className="block h-4 w-[3px] rounded-sm"
                    style={{ background: l.hit ? "var(--amber)" : "transparent" }}
                  />
                </td>
                <td className="font-mono">
                  <Link
                    href={`/trial-balance?p=${activePid}&e=${b.entity}&acct=${l.account}#drill`}
                    className="text-[var(--navy)] hover:underline"
                  >
                    {l.account}
                  </Link>
                </td>
                <td className="text-[var(--secondary)]">{l.accountName}</td>
                <td className="font-mono text-[var(--muted)]">{l.job}</td>
                <td className="text-[var(--secondary)]">{l.description}</td>
                <td className="font-mono text-[var(--faint)]">{l.mriPeriod}</td>
                <td className="num">{fmt(l.debit)}</td>
                <td className="num text-[var(--muted)]">{fmt(l.credit)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className="!pl-4" colSpan={6}>
                {b.lines.length} lines
              </td>
              <td className="num">{fmt(b.totalDebit)}</td>
              <td className="num">{fmt(b.totalCredit)}</td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  );
}
