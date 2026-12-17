"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { downloadUploadFile } from "@/lib/je/download";
import {
  actionCreateJe,
  actionDeleteJe,
  actionSetJeStatus,
  actionUpdateJeLines,
} from "../actions";
import {
  DetailPane,
  Empty,
  MasterColumn,
  MasterGroup,
  MasterLink,
  Page,
  PageHeader,
  Segmented,
  Stats,
  Workbench,
} from "../ui/shell";

interface Line {
  account: string;
  job: string;
  description: string;
  amount: number;
}

interface JeView {
  id: number;
  ref: string;
  status: string;
  entity: string;
  entryDate: string;
  memo: string;
  lines: Line[];
}

interface Lookup {
  accounts: { account: string; name: string }[];
  jobs: { code: string; name: string }[];
  entities: { code: string; name: string }[];
}

interface PostingRow {
  id: number;
  ref: string;
  memo: string;
  posted: boolean;
  lines: number;
  draftedLines: number;
  debit: number;
  draftedDebit: number;
  periods: string[];
  matches: boolean;
}

interface PostedLine {
  account: string;
  job: string;
  description: string;
  debit: number;
  credit: number;
}

interface PostedJe {
  ref: string;
  date: string;
  total: number;
  lines: PostedLine[];
}

const fmt = (n: number) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** A line that rounds to zero in exported cents — a figure nobody filled in.
 *  The server refuses to approve a batch carrying one; the UI mirrors that. */
const isZero = (l: Line) => Math.round(Math.abs(l.amount) * 100) === 0;

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  Draft: { label: "Draft", cls: "pill-warn" },
  Approved: { label: "Staged", cls: "pill-navy" },
  Exported: { label: "Exported", cls: "pill-good" },
};

const emptyLine = (): Line => ({
  account: "",
  job: "",
  description: "",
  amount: 0,
});

function EntityChip({ entity }: { entity: string }) {
  if (!entity) return null;
  return (
    <span
      className="chip font-mono"
      style={{ background: "var(--line-row)", color: "var(--secondary)" }}
      title="Books to this MRI entity (ENTITYID in the upload file)"
    >
      {entity}
    </span>
  );
}

export function EntriesClient({
  pid,
  entity,
  jes,
  accounts,
  jobs,
  entities,
  postingStatus,
  src,
  posted,
}: {
  pid: string;
  /** The sidebar's entity — the list, the exports and new drafts follow it. */
  entity: string;
  jes: JeView[];
  accounts: { account: string; name: string }[];
  jobs: { code: string; name: string }[];
  entities: { code: string; name: string }[];
  postingStatus: PostingRow[];
  src: string;
  posted: PostedJe[];
}) {
  const lookup: Lookup = { accounts, jobs, entities };
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [msg, setMsg] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, startTransition] = useTransition();

  const tab = sp.get("tab") === "posted" ? "posted" : "batches";

  // Links keep ?p= / ?e= and whatever else is in the URL; `patch` overrides.
  const href = (patch: Record<string, string | null>) => {
    const params = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) params.delete(k);
      else params.set(k, v);
    }
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  const drafts = jes
    .filter((j) => j.status === "Draft")
    .sort((a, b) => a.id - b.id);
  const staged = jes
    .filter((j) => j.status === "Approved")
    .sort((a, b) => a.id - b.id);
  const exported = jes.filter((j) => j.status === "Exported");
  const approvedCount = staged.length;
  const exportedCount = exported.length;
  const postingById = new Map(postingStatus.map((r) => [r.id, r]));
  const landed = postingStatus.filter((r) => r.posted).length;

  // Work first: drafts (needing review), then staged, then the exported record.
  const ordered = [...drafts, ...staged, ...exported];
  const jeParam = Number(sp.get("je"));
  const selected = ordered.find((j) => j.id === jeParam) ?? ordered[0];
  const plParam = sp.get("pl");
  const selectedPosted = posted.find((p) => p.ref === plParam) ?? posted[0];

  // Exporting flips Approved -> Exported, so it is a mutation: fetch the file,
  // then re-read the page. A plain link would leave these counts (and the
  // status badges below) describing the moment before the download.
  const exportCsv = (redo: boolean) =>
    startTransition(async () => {
      const r = await downloadUploadFile(
        `/api/je-export?p=${pid}&e=${encodeURIComponent(entity)}${redo ? "&redo=1" : ""}`,
        {
          redo,
        },
      );
      setMsg(r.message);
      router.refresh();
    });

  const reviewCsv = () =>
    startTransition(async () => {
      const r = await downloadUploadFile(
        `/api/je-export?p=${pid}&e=${encodeURIComponent(entity)}&preview=1`,
        { redo: false },
      );
      setMsg(
        r.message.startsWith("Nothing")
          ? r.message
          : "Review copy downloaded — same bytes as the export, nothing locked.",
      );
    });

  const openNew = () => {
    setCreating(true);
    if (tab !== "batches") router.push(href({ tab: null }));
  };

  const actions = (
    <>
      <Link
        href={`/search?e=${encodeURIComponent(entity)}`}
        className="btn"
        title="Find a past batch in GL Search and hit “Copy as new entry” — accounts, jobs, descriptions and amounts come with it"
      >
        ⧉ From a past entry
      </Link>
      <button type="button" className="btn" onClick={openNew}>
        + New entry
      </button>
      <button
        type="button"
        className="btn-good"
        onClick={reviewCsv}
        disabled={busy || approvedCount === 0}
        title="Download the exact upload CSV for Excel review WITHOUT marking anything Exported — export for real once it reads right"
      >
        Review in Excel
      </button>
      <button
        type="button"
        className="btn-export"
        onClick={() => exportCsv(false)}
        disabled={busy || approvedCount === 0}
        title="The real thing: downloads the upload CSV and marks these batches Exported (locked)"
      >
        Export {approvedCount} approved → MRI CSV
      </button>
      {exportedCount > 0 && (
        <button
          type="button"
          className="btn"
          onClick={() => exportCsv(true)}
          disabled={busy}
          title="Re-download the CSV including already-exported JEs"
        >
          ↻ Re-download CSV ({exportedCount + approvedCount})
        </button>
      )}
    </>
  );

  return (
    <Page>
      <PageHeader
        title="Bookings"
        subtitle={`${entity ? `${entity} · ` : ""}Draft → Approve → Export to the MRI upload CSV · book from Cash, or start from a past entry`}
        stats={
          <Stats
            items={[
              { value: drafts.length, label: "drafts" },
              { value: staged.length, label: "staged" },
              { value: exported.length, label: "exported" },
            ]}
          />
        }
        actions={actions}
        pid={pid}
      />
      <Workbench>
        <MasterColumn max={340}>
          <div className="px-3 pb-2 pt-3">
            <Segmented
              className="w-full [&>a]:flex-1 [&>a]:text-center"
              options={[
                {
                  href: href({ tab: null, je: null, pl: null }),
                  label: "Batches",
                  on: tab === "batches",
                },
                {
                  href: href({ tab: "posted", je: null, pl: null }),
                  label: "In MRI GL (read-only)",
                  on: tab === "posted",
                },
              ]}
            />
          </div>

          {tab === "batches" ? (
            <>
              {jes.length === 0 && (
                <p className="px-[22px] py-3 text-xs text-[var(--faint)]">
                  No entries for this period yet — book from Cash, copy a past
                  entry, or create one manually.
                </p>
              )}
              <BatchGroup
                title="Drafts · need review"
                items={drafts}
                selectedId={selected?.id}
                href={href}
              />
              <BatchGroup
                title="Staged · in next upload"
                items={staged}
                selectedId={selected?.id}
                href={href}
              />
              <BatchGroup
                title="Exported · in upload files"
                items={exported}
                selectedId={selected?.id}
                href={href}
                posting={postingById}
                note={
                  postingStatus.length
                    ? `${landed} of ${postingStatus.length} posted`
                    : undefined
                }
              />
            </>
          ) : (
            <>
              <MasterGroup>
                <span className="flex justify-between">
                  <span>Entries posted in MRI · SRC {src}</span>
                  <span className="font-mono tracking-normal">
                    {posted.length}
                  </span>
                </span>
              </MasterGroup>
              <p className="px-[22px] pb-2 text-[11px] leading-4 text-[var(--faint)]">
                Journal entries MRI has posted under your SRC ({src}) for this
                entity and month, read from this morning&apos;s GL export (not
                made in ReckIt). Change your SRC in{" "}
                <a className="underline" href="/account">
                  your profile
                </a>
                . Whoever uploaded them to MRI (another app or a person), they
                are MRI&apos;s posted entries. Use one as a template for a new
                booking.
              </p>
              {posted.length === 0 && (
                <p className="px-[22px] py-3 text-xs text-[var(--faint)]">
                  Nothing posted in this period yet.
                </p>
              )}
              {posted.map((p) => (
                <MasterLink
                  key={p.ref}
                  href={href({ tab: "posted", pl: p.ref })}
                  selected={selectedPosted?.ref === p.ref}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold">
                      {p.ref}
                    </span>
                    <span className="ml-auto font-mono text-[11px] text-[var(--secondary)]">
                      {fmt(p.total)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex gap-2 text-[11px] text-[var(--faint)]">
                    <span className="flex-1 truncate">
                      {p.lines[0]?.description}
                    </span>
                    <span>{p.date}</span>
                  </div>
                </MasterLink>
              ))}
            </>
          )}
        </MasterColumn>

        <DetailPane>
          <div className="flex max-w-[1080px] flex-col gap-4">
            {msg && (
              <p className="rounded-lg bg-[var(--line-row)] px-3 py-2 text-xs text-[var(--secondary)]">
                {msg}
              </p>
            )}
            {creating ? (
              <JeEditor
                key="new"
                title="New entry"
                initial={{
                  memo: "",
                  entity,
                  lines: [emptyLine(), emptyLine()],
                }}
                lookup={lookup}
                onCancel={() => setCreating(false)}
                onSave={async (memo, lines, entity) => {
                  const r = await actionCreateJe(pid, memo, lines, entity);
                  if (r.ok) {
                    setCreating(false);
                    // A push to a dynamic page renders it fresh already.
                    router.push(href({ tab: null, je: null }));
                  }
                  return r;
                }}
              />
            ) : tab === "posted" ? (
              selectedPosted ? (
                <PostedDetail p={selectedPosted} lookup={lookup} />
              ) : (
                <Empty>Nothing posted in this period yet.</Empty>
              )
            ) : selected ? (
              <JeDetail
                key={selected.id}
                je={selected}
                lookup={lookup}
                posting={postingById.get(selected.id)}
                onDone={() => router.refresh()}
              />
            ) : (
              <Empty>
                No entries for this period yet — book from Cash, copy a past
                entry, or create one manually.
              </Empty>
            )}
          </div>
        </DetailPane>
      </Workbench>
    </Page>
  );
}

function BatchGroup({
  title,
  items,
  selectedId,
  href,
  posting,
  note,
}: {
  title: string;
  items: JeView[];
  selectedId?: number;
  href: (patch: Record<string, string | null>) => string;
  posting?: Map<number, PostingRow>;
  note?: string;
}) {
  if (items.length === 0) return null;
  return (
    <>
      <MasterGroup>
        <span className="flex justify-between">
          <span>{title}</span>
          <span className="font-mono tracking-normal">
            {note ?? items.length}
          </span>
        </span>
      </MasterGroup>
      {items.map((j) => {
        const debits = j.lines
          .filter((l) => l.amount > 0)
          .reduce((s, l) => s + l.amount, 0);
        const net = j.lines.reduce((s, l) => s + l.amount, 0);
        let flag = "";
        let flagFg = "var(--warn)";
        if (j.status === "Draft" && j.lines.some(isZero)) flag = "zero amount";
        else if (Math.abs(net) >= 0.005) {
          flag = "out of balance";
          flagFg = "var(--bad)";
        } else if (j.status === "Exported") {
          const r = posting?.get(j.id);
          if (r) {
            if (!r.posted) flag = "awaiting upload";
            else if (r.matches) {
              flag = "posted ✓";
              flagFg = "var(--good)";
            } else {
              flag = "differs — check";
              flagFg = "var(--bad)";
            }
          }
        }
        return (
          <MasterLink
            key={j.id}
            href={href({ tab: null, je: String(j.id) })}
            selected={selectedId === j.id}
          >
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold">{j.ref}</span>
              <EntityChip entity={j.entity} />
              <span className="ml-auto font-mono text-[11px] text-[var(--secondary)]">
                {fmt(debits)}
              </span>
            </div>
            <div className="mt-0.5 flex gap-2 text-[11px] text-[var(--faint)]">
              <span className="flex-1 truncate">{j.memo}</span>
              {flag && <span style={{ color: flagFg }}>{flag}</span>}
            </div>
          </MasterLink>
        );
      })}
    </>
  );
}

function JeDetail({
  je,
  lookup,
  posting,
  onDone,
}: {
  je: JeView;
  lookup: Lookup;
  posting?: PostingRow;
  onDone: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState("");
  const [pending, startTransition] = useTransition();

  const debits = je.lines
    .filter((l) => l.amount > 0)
    .reduce((s, l) => s + l.amount, 0);
  const credits = je.lines
    .filter((l) => l.amount < 0)
    .reduce((s, l) => s - l.amount, 0);
  const net = je.lines.reduce((s, l) => s + l.amount, 0);
  const balanced = Math.abs(net) < 0.005;
  const hasZero = je.lines.some(isZero);
  const st = STATUS_LABEL[je.status] ?? { label: je.status, cls: "pill-muted" };
  const acctName = (a: string) =>
    lookup.accounts.find((x) => x.account === a)?.name ?? "";

  if (editing) {
    return (
      <JeEditor
        title={`Edit ${je.ref}`}
        initial={{
          memo: je.memo,
          entity: je.entity,
          lines: je.lines.length ? je.lines : [emptyLine()],
        }}
        lookup={lookup}
        onCancel={() => setEditing(false)}
        onSave={async (memo, lines, entity) => {
          const r = await actionUpdateJeLines(je.id, lines, memo, entity);
          if (r.ok) {
            setEditing(false);
            onDone();
          }
          return r;
        }}
      />
    );
  }

  const del = (confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    startTransition(async () => {
      try {
        const r = await actionDeleteJe(je.id);
        setErr(r.ok ? "" : (r.message ?? "delete failed"));
        onDone();
      } catch {
        setErr("Delete failed — check the connection and retry.");
      }
    });
  };

  // The action's revalidatePath ships the re-read page back with its response,
  // so no router.refresh() on top — that was a second full reload per click.
  const setStatus = (status: "Draft" | "Approved") =>
    startTransition(async () => {
      try {
        const r = await actionSetJeStatus(je.id, status);
        setErr(r.ok ? "" : (r.message ?? "failed"));
      } catch {
        setErr("Didn't go through — check the connection and retry.");
      }
    });

  const foot =
    hasZero && je.status === "Draft"
      ? "Some amounts are still zero — fill them from the trackers. A batch with a zero line can't be approved."
      : je.status === "Draft"
        ? "Approving stages this batch for the single upload file. MRI books it only when you upload that file."
        : je.status === "Approved"
          ? "Staged is not posted: until the file is exported, a batch can still be pulled back out."
          : "The UL CSV carries the app's own REFs, so the next GL export is the receipt.";

  return (
    <>
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`pill ${st.cls}`}>{st.label}</span>
            <EntityChip entity={je.entity} />
            {je.entryDate && (
              <span
                className="text-xs text-[var(--faint)]"
                title="Entry date (drives the UL PERIOD column)"
              >
                Entry date {je.entryDate}
              </span>
            )}
          </div>
          <h2 className="m-0 mt-1.5 font-mono text-2xl font-semibold tracking-[-0.01em]">
            {je.ref}
          </h2>
          <div className="mt-0.5 text-sm text-[var(--muted)]">{je.memo}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {err && <span className="text-xs text-[var(--bad)]">{err}</span>}
          {je.status === "Draft" && (
            <>
              <button
                type="button"
                disabled={pending}
                onClick={() => del()}
                className="h-8 px-3 text-[13px] text-[var(--bad)] hover:underline disabled:opacity-40"
              >
                {pending ? "…" : "Delete"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setEditing(true)}
              >
                Edit
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={pending || hasZero}
                title={
                  hasZero
                    ? "A zero-amount line blocks approval — fill the figures first"
                    : undefined
                }
                onClick={() => setStatus("Approved")}
              >
                {pending ? "Staging…" : "Approve & stage"}
              </button>
            </>
          )}
          {je.status === "Approved" && (
            <button
              type="button"
              className="btn"
              disabled={pending}
              onClick={() => setStatus("Draft")}
            >
              {pending ? "…" : "Unstage"}
            </button>
          )}
          {je.status === "Exported" && (
            <>
              {posting &&
                (!posting.posted ? (
                  <span
                    className="pill pill-warn rounded-md text-xs"
                    title="Not in the ledger yet — upload it to MRI, or wait for tomorrow's GL"
                  >
                    Awaiting upload — not in the ledger yet
                  </span>
                ) : posting.matches ? (
                  <span className="pill pill-good rounded-md text-xs">
                    Posted ✓ · {posting.lines}/{posting.draftedLines} lines ·{" "}
                    {fmt(posting.debit)}
                  </span>
                ) : (
                  <span
                    className="pill pill-bad rounded-md text-xs"
                    title={`Posted ${posting.lines} lines / ${fmt(posting.debit)} vs drafted ${posting.draftedLines} lines / ${fmt(posting.draftedDebit)}`}
                  >
                    Differs — check ({posting.lines}/{posting.draftedLines}{" "}
                    lines)
                  </span>
                ))}
              <Link
                href={`/search?q=${encodeURIComponent(je.ref)}`}
                className="text-[13px]"
              >
                View in GL
              </Link>
              {posting && !posting.posted && (
                <button
                  type="button"
                  disabled={pending}
                  title="Never posted in MRI — safe to remove (a posted batch can only be reversed, not deleted)"
                  onClick={() =>
                    del(
                      `Delete exported batch ${je.ref}?\n\nIt never posted in the GL, so nothing is lost — this removes the test/abandoned export from the period.`,
                    )
                  }
                  className="h-8 px-2 text-[13px] text-[var(--bad)] hover:underline disabled:opacity-40"
                >
                  Delete
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="card">
        <table className="tbl min-w-[620px]">
          <thead>
            <tr>
              <th className="w-[110px]">Account</th>
              <th className="w-[200px]">Name</th>
              <th className="w-[84px]">Job</th>
              <th>
                Description{" "}
                <span className="text-[var(--disabled)]">(50 max)</span>
              </th>
              <th className="num w-[130px]">Debit</th>
              <th className="num w-[130px]">Credit</th>
            </tr>
          </thead>
          <tbody>
            {je.lines.map((l, i) => {
              const zero = je.status === "Draft" && isZero(l);
              return (
                <tr
                  key={i}
                  style={zero ? { background: "var(--warn-bg)" } : undefined}
                >
                  <td className="font-mono text-xs">{l.account}</td>
                  <td className="text-xs text-[var(--secondary)]">
                    {acctName(l.account)}
                  </td>
                  <td className="font-mono text-xs">{l.job}</td>
                  <td className="text-[var(--secondary)]">{l.description}</td>
                  <td className="num">
                    {l.amount > 0 ? fmt(l.amount) : zero ? "0.00" : ""}
                  </td>
                  <td className="num">{l.amount < 0 ? fmt(-l.amount) : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <BalanceFooter
          debits={debits}
          credits={credits}
          net={net}
          balanced={balanced}
        />
      </div>
      <p className="m-0 text-xs text-[var(--faint)]">{foot}</p>
    </>
  );
}

function BalanceFooter({
  debits,
  credits,
  net,
  balanced,
  children,
}: {
  debits: number;
  credits: number;
  net: number;
  balanced: boolean;
  children?: React.ReactNode;
}) {
  // The workbook's BALANCE row: Debits / Credits / Net (must = 0)
  return (
    <div
      className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2.5 text-xs font-medium"
      style={{
        background: balanced ? "var(--good-bg)" : "var(--bad-bg)",
        color: balanced ? "var(--good)" : "var(--bad)",
      }}
    >
      {children}
      <span className="ml-auto font-mono">Debits {fmt(debits)}</span>
      <span className="font-mono">Credits {fmt(credits)}</span>
      <span>{balanced ? "✓ Balanced" : `⚠ Out of balance by ${fmt(net)}`}</span>
    </div>
  );
}

/** Editable batch: debit / credit are kept as the TYPED STRINGS while editing —
 *  parsing per keystroke through a number round-trip made decimals untypeable
 *  ("0.5" collapsed to 5 because the intermediate "0." re-rendered as ""). */
interface EditLine {
  account: string;
  job: string;
  description: string;
  drStr: string;
  crStr: string;
}

const parseAmount = (s: string): number => parseFloat(s.replace(/,/g, "")) || 0;
const lineAmount = (l: EditLine) => parseAmount(l.drStr) - parseAmount(l.crStr);

function JeEditor({
  title,
  initial,
  lookup,
  onSave,
  onCancel,
}: {
  title: string;
  initial: { memo: string; entity: string; lines: Line[] };
  lookup: Lookup;
  onSave: (
    memo: string,
    lines: Line[],
    entity: string,
  ) => Promise<{ ok: boolean; message?: string }>;
  onCancel: () => void;
}) {
  const [memo, setMemo] = useState(initial.memo);
  const [entity, setEntity] = useState(
    initial.entity || (lookup.entities[0]?.code ?? ""),
  );
  const [err, setErr] = useState("");
  const [saving, startTransition] = useTransition();
  const [lines, setLines] = useState<EditLine[]>(
    initial.lines.map((l) => ({
      account: l.account,
      job: l.job,
      description: l.description,
      drStr: l.amount > 0 ? String(l.amount) : "",
      crStr: l.amount < 0 ? String(-l.amount) : "",
    })),
  );
  const amounts = lines.map(lineAmount);
  const net = amounts.reduce((s, a) => s + a, 0);
  const debits = amounts.reduce((s, a) => s + Math.max(a, 0), 0);
  const credits = amounts.reduce((s, a) => s + Math.max(-a, 0), 0);
  const balanced = Math.abs(net) < 0.005;

  const set = (i: number, patch: Partial<EditLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const acctName = (account: string) =>
    account
      ? (lookup.accounts.find((a) => a.account === account)?.name ?? "")
      : "";
  const jobName = (code: string) =>
    code ? (lookup.jobs.find((j) => j.code === code)?.name ?? "") : "";

  const save = () =>
    startTransition(async () => {
      try {
        const r = await onSave(
          memo,
          lines
            .filter((l) => l.account)
            .map((l) => ({
              account: l.account,
              job: l.job,
              description: l.description,
              amount: lineAmount(l),
            })),
          entity,
        );
        setErr(r.ok ? "" : (r.message ?? "Save failed"));
      } catch {
        setErr("Save failed — check the connection and retry.");
      }
    });

  const cell =
    "input-cell w-full rounded px-1.5 py-1 outline-none focus:ring-1 focus:ring-[var(--navy)]";

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="eyebrow">{title}</div>
          <input
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="memo…"
            className="field mt-1 w-full max-w-[560px]"
          />
        </div>
        <label className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
          Entity
          <select
            value={entity}
            onChange={(e) => setEntity(e.target.value)}
            title="MRI ENTITYID the batch books to (the upload file carries it per batch)"
            className="field font-mono text-xs"
          >
            {lookup.entities.map((e) => (
              <option key={e.code} value={e.code}>
                {e.code}
                {e.name ? ` — ${e.name}` : ""}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-2">
          {err && <span className="text-xs text-[var(--bad)]">{err}</span>}
          <button
            type="button"
            className="btn"
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={save}
            disabled={saving}
          >
            {saving ? "Saving…" : "Save draft"}
          </button>
        </div>
      </div>

      {/* Shared datalists for the account / job dropdowns (Lookup_Accounts / Lookup_Jobs) */}
      <datalist id="je-accounts">
        {lookup.accounts.map((a) => (
          <option key={a.account} value={a.account}>
            {a.name}
          </option>
        ))}
      </datalist>
      <datalist id="je-jobs">
        {lookup.jobs.map((j) => (
          <option key={j.code} value={j.code}>
            {j.name}
          </option>
        ))}
      </datalist>

      <div className="card">
        <table className="tbl min-w-[760px]">
          <thead>
            <tr>
              <th className="w-[120px]">Account</th>
              <th className="w-[180px]">Name</th>
              <th className="w-[100px]">Job</th>
              <th>
                Description{" "}
                <span className="text-[var(--disabled)]">(50 max)</span>
              </th>
              <th className="num w-[130px]">Debit</th>
              <th className="num w-[130px]">Credit</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const overLimit = l.description.length > 50;
              const name = acctName(l.account);
              return (
                <tr key={i}>
                  <td>
                    <input
                      value={l.account}
                      list="je-accounts"
                      onChange={(e) => set(i, { account: e.target.value })}
                      placeholder="1919-1500"
                      className={`${cell} font-mono text-xs`}
                    />
                  </td>
                  <td
                    className={`text-xs ${name ? "text-[var(--secondary)]" : "text-[var(--disabled)]"}`}
                    title={
                      name || (l.account ? "(not found in the ledger)" : "")
                    }
                  >
                    {name || (l.account ? "(not found)" : "")}
                  </td>
                  <td>
                    <input
                      value={l.job}
                      list="je-jobs"
                      onChange={(e) => set(i, { job: e.target.value })}
                      placeholder="job"
                      title={jobName(l.job)}
                      className={`${cell} font-mono text-xs`}
                    />
                    {jobName(l.job) && (
                      <div className="truncate px-1.5 text-[10px] text-[var(--faint)]">
                        {jobName(l.job)}
                      </div>
                    )}
                  </td>
                  <td>
                    <div className="flex items-center gap-1.5">
                      <input
                        value={l.description}
                        maxLength={50}
                        onChange={(e) =>
                          set(i, { description: e.target.value.slice(0, 50) })
                        }
                        placeholder="description"
                        title={
                          overLimit
                            ? `${l.description.length} chars — MRI caps DESCRPN at 50; shorten it before saving`
                            : "50 characters max (MRI's DESCRPN field)"
                        }
                        className={`${cell} text-xs ${overLimit ? "ring-1 ring-[var(--bad)]" : ""}`}
                      />
                      {/* Live budget once it gets tight — legacy over-limit rows
                          (written before the cap) show red until shortened. */}
                      {l.description.length >= 40 && (
                        <span
                          className={`w-10 shrink-0 text-right font-mono text-[10px] ${
                            overLimit
                              ? "font-bold text-[var(--bad)]"
                              : l.description.length >= 48
                                ? "text-[var(--warn)]"
                                : "text-[var(--faint)]"
                          }`}
                        >
                          {l.description.length}/50
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    <input
                      value={l.drStr}
                      onChange={(e) => set(i, { drStr: e.target.value })}
                      placeholder="debit"
                      className={`${cell} num`}
                    />
                  </td>
                  <td>
                    <input
                      value={l.crStr}
                      onChange={(e) => set(i, { crStr: e.target.value })}
                      placeholder="credit"
                      className={`${cell} num`}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() =>
                        setLines((ls) => ls.filter((_, j) => j !== i))
                      }
                      className="px-1 text-xs text-[var(--faint)] hover:text-[var(--bad)]"
                      title="Remove line"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <BalanceFooter
          debits={debits}
          credits={credits}
          net={net}
          balanced={balanced}
        >
          <button
            type="button"
            onClick={() =>
              setLines((ls) => [
                ...ls,
                { account: "", job: "", description: "", drStr: "", crStr: "" },
              ])
            }
            className="cursor-pointer text-[var(--navy)] hover:underline"
          >
            + add line
          </button>
        </BalanceFooter>
      </div>
    </>
  );
}

/** A manual JE already posted in MRI (Src CC), from the daily GL. */
function PostedDetail({ p, lookup }: { p: PostedJe; lookup: Lookup }) {
  const debits = p.lines.reduce((s, l) => s + l.debit, 0);
  const credits = p.lines.reduce((s, l) => s + l.credit, 0);
  const net = debits - credits;
  const acctName = (a: string) =>
    lookup.accounts.find((x) => x.account === a)?.name ?? "";
  return (
    <>
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="pill pill-muted">Posted in MRI</span>
            {p.date && (
              <span className="text-xs text-[var(--faint)]">
                Entry date {p.date}
              </span>
            )}
          </div>
          <h2 className="m-0 mt-1.5 font-mono text-2xl font-semibold tracking-[-0.01em]">
            {p.ref}
          </h2>
          <div className="mt-0.5 text-sm text-[var(--muted)]">
            {p.lines[0]?.description}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="pill pill-muted rounded-md text-xs">
            From the daily GL
          </span>
          <Link
            href={`/search?q=${encodeURIComponent(p.ref)}`}
            className="text-[13px]"
          >
            View in GL
          </Link>
        </div>
      </div>
      <div className="card">
        <table className="tbl min-w-[620px]">
          <thead>
            <tr>
              <th className="w-[110px]">Account</th>
              <th className="w-[200px]">Name</th>
              <th className="w-[84px]">Job</th>
              <th>Description</th>
              <th className="num w-[130px]">Debit</th>
              <th className="num w-[130px]">Credit</th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l, i) => (
              <tr key={i}>
                <td className="font-mono text-xs">{l.account}</td>
                <td className="text-xs text-[var(--secondary)]">
                  {acctName(l.account)}
                </td>
                <td className="font-mono text-xs">{l.job}</td>
                <td className="text-[var(--secondary)]">{l.description}</td>
                <td className="num">{l.debit ? fmt(l.debit) : ""}</td>
                <td className="num">{l.credit ? fmt(l.credit) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <BalanceFooter
          debits={debits}
          credits={credits}
          net={net}
          balanced={Math.abs(net) < 0.005}
        />
      </div>
      <p className="m-0 text-xs text-[var(--faint)]">
        Manual JEs (Src CC) already posted in MRI this period — from the daily
        GL.
      </p>
    </>
  );
}
