"use client";

import Link from "next/link";
import Script from "next/script";
import { useRouter, useSearchParams } from "next/navigation";
import { ReceiptToggle, ReceiptsPanel } from "./receipts";
import { useEffect, useMemo, useState, useTransition } from "react";
import type { EntityInfo } from "@/lib/entities";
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
import type {
  BookSuggestion,
  CashAccountRow,
  CashFeed,
  CashStatus,
  CashTxnRow,
  GlAccountRow,
  MappingSuggestion,
} from "@/lib/plaid";
import { EntityCombo, SearchCombo, type ComboOption } from "../search-combo";
import {
  actionBookDetailed,
  actionMapAccounts,
  actionMarkBooked,
  actionSuggestMappings,
  actionSuggest,
  actionRemovePlaidItem,
  actionSyncTransactions,
  actionUpdateMapping,
} from "./actions";

const fmt = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n: number) => (n < 0 ? `(${fmt(-n)})` : fmt(n));
const when = (s: string | null) =>
  s ? new Date(s).toLocaleString("en-US", { timeZone: "America/New_York" }) + " ET" : null;

// A deploy rotates the server-action ids a tab loaded before it — the next
// click then rejects with one of these, which looks like the app crashing
// mid-entry. Same pattern (and same reload guard key) as app/error.tsx; kept
// deliberately narrow so plain connectivity failures still show as messages.
const STALE_DEPLOY =
  /failed to find server action|server action .* was not found|connection closed/i;

/** Turn a rejected server-action call into a message. On the stale-deploy
 *  signature, reload once to pick up the current build — the caller may
 *  stash in-progress work first via the draft stash below. */
function caughtAction(e: unknown, beforeReload?: () => void): { ok: false; message: string } {
  const text = e instanceof Error ? e.message : String(e);
  if (STALE_DEPLOY.test(text)) {
    try {
      const KEY = "reckit-stale-reload-at";
      const last = Number(sessionStorage.getItem(KEY) ?? 0);
      if (Date.now() - last >= 30_000) {
        sessionStorage.setItem(KEY, String(Date.now()));
        beforeReload?.();
        window.location.reload();
        return { ok: false, message: "The app was updated — reloading this tab…" };
      }
    } catch {
      // sessionStorage unavailable — fall through to the plain message
    }
    return { ok: false, message: "This tab is on an old version — refresh the page, then retry." };
  }
  return { ok: false, message: text };
}

// The entry someone had typed when a stale-deploy reload hit: stashed just
// before the reload, restored (once) when the page comes back, so "the app
// updated underneath you" costs a reload and not the work.
interface DraftStash {
  txnId: string;
  date: string;
  memo: string;
  cashJob: string;
  lines: { account: string; job: string; description: string; amount: string }[];
}
const STASH_KEY = "reckit-cash-draft";
function stashDraft(d: DraftStash) {
  try {
    sessionStorage.setItem(STASH_KEY, JSON.stringify(d));
  } catch {
    // best effort
  }
}
/** Is there a stashed draft for this transaction? Peek only — TxnCard/TxnRow
 *  use it to auto-open the form after the reload, and the form then consumes
 *  the stash itself. */
function hasStashedDraft(txnId: string): boolean {
  try {
    const raw = sessionStorage.getItem(STASH_KEY);
    return raw != null && (JSON.parse(raw) as DraftStash).txnId === txnId;
  } catch {
    return false;
  }
}
/** Read without consuming: the phone card and the table row both mount a
 *  form for the same transaction (CSS hides one), and each must see the
 *  stash. It is cleared explicitly on cancel or a successful draft. */
function readStashedDraft(txnId: string): DraftStash | null {
  try {
    const raw = sessionStorage.getItem(STASH_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as DraftStash;
    return d.txnId === txnId && Array.isArray(d.lines) ? d : null;
  } catch {
    return null;
  }
}
function clearStashedDraft() {
  try {
    sessionStorage.removeItem(STASH_KEY);
  } catch {
    // nothing to clear
  }
}

const STATUS: Record<CashStatus, { label: string; cls: string }> = {
  booked: { label: "in GL ✓", cls: "bg-[var(--good-bg)] text-[var(--good)]" },
  cleared: { label: "cleared ✓", cls: "bg-[var(--good-bg)] text-[var(--good)]" },
  drafted: { label: "drafted", cls: "bg-[var(--navy-soft)] text-[var(--navy)]" },
  open: { label: "not in GL", cls: "bg-[var(--warn-bg)] text-[var(--warn)]" },
  unmapped: { label: "unmapped", cls: "bg-[var(--bad-bg)] text-[var(--bad)]" },
};

declare global {
  interface Window {
    Plaid?: {
      create(opts: {
        token: string;
        onSuccess: (
          publicToken: string,
          metadata: { institution?: { name?: string }; accounts?: { id?: string }[] },
        ) => void;
        onExit?: () => void;
      }): { open: () => void };
    };
  }
}

/** Still needs a decision: no entity, or no GL cash account. Hidden
 *  accounts were decided ("not ours"), so they never count. */
const needsMap = (a: CashAccountRow) => !a.ignored && (!a.entity || !a.glAccount);

/** Narrow the feed's account list to one entity's bank accounts. The
 *  transactions (and counts) already arrive scoped — the server filters them.
 *  Accounts with no entity yet are NOT mixed in — they live in the
 *  "Unmapped accounts" banner, visible from every entity. */
function scopeFeed(feed: CashFeed, entity: string): CashFeed {
  if (!entity) return feed;
  return { ...feed, accounts: feed.accounts.filter((a) => a.entity === entity) };
}

/** GL accounts as picker options: the entity's cash accounts (10xx/11xx)
 *  first, then everything else it carries. */
function glOptions(rows: GlAccountRow[]): ComboOption[] {
  const cash = rows.filter((g) => g.cash);
  const other = rows.filter((g) => !g.cash);
  return [
    ...cash.map((g) => ({ value: g.account, code: g.account, label: g.name, section: `Cash accounts (${cash.length})` })),
    ...other.map((g) => ({ value: g.account, code: g.account, label: g.name, section: `Other accounts (${other.length})` })),
  ];
}

type SaveField = "glAccount" | "offsetAccount" | "ignored" | "entity" | "nickname";

export function CashClient({
  feed: all,
  entity: sidebarEntity,
  entities,
}: {
  feed: CashFeed;
  /** The sidebar's entity: only bank accounts mapped to it, and their
   *  transactions, are shown — unless ?scope=all asks for every entity. */
  entity: string;
  entities: EntityInfo[];
}) {
  const ENTITY_LIST = entities.map((e) => e.code);
  const ENTITY_LABEL: Record<string, string> = Object.fromEntries(
    entities.map((e) => [e.code, e.name]),
  );
  const router = useRouter();
  const sp = useSearchParams();
  const allScope = sp.get("scope") === "all";
  const entity = allScope ? "" : sidebarEntity;
  const feed = scopeFeed(all, entity);
  const [msg, setMsg] = useState("");
  const [busy, startTransition] = useTransition();
  const [connecting, setConnecting] = useState(false);

  const [showHidden, setShowHidden] = useState(false);
  const [onlyUnmapped, setOnlyUnmapped] = useState(false);

  // Every entity's GL accounts, grouped once — the pickers are scoped to
  // the bank account's OWN entity (offering L0605 accounts for an L2031
  // bank account is how a mis-booking starts).
  const glByEntity = useMemo(() => {
    const m = new Map<string, GlAccountRow[]>();
    for (const g of all.glAccounts) {
      if (!m.has(g.entity)) m.set(g.entity, []);
      m.get(g.entity)!.push(g);
    }
    return m;
  }, [all.glAccounts]);
  const glOptsByEntity = useMemo(
    () => new Map([...glByEntity.entries()].map(([e, rows]) => [e, glOptions(rows)])),
    [glByEntity],
  );
  const glOptsFor = (e: string): ComboOption[] => glOptsByEntity.get(e) ?? [];

  // Hidden accounts are OUT of sight, not just greyed: no master entry, no
  // transactions (the feed already drops them), and folded away in mapping.
  const visible = feed.accounts.filter((a) => !a.ignored);
  const hidden = feed.accounts.filter((a) => a.ignored);
  // What still needs mapping, as this view sees it: accounts with no entity
  // (from any view — they belong to nobody yet) plus this entity's own
  // accounts that still lack a GL cash account.
  const unmappedAll = all.accounts.filter(
    (a) => needsMap(a) && (allScope || !entity || !a.entity || a.entity === entity),
  );
  const noEntity = unmappedAll.filter((a) => !a.entity);
  const mappedVisible = visible.filter((a) => !needsMap(a));
  const unmappedVisible = visible.filter(needsMap);
  const mappingRowsAll = showHidden ? [...visible, ...hidden] : visible;
  const mappingRows = onlyUnmapped ? mappingRowsAll.filter(needsMap) : mappingRowsAll;

  // Selection is URL state. ?acct= scopes the list to one bank account
  // (absent or unknown = all of them) and ?only=open is the "needs booking"
  // toggle. ?map=1 opens the mapping panel; ?scope=all shows every entity.
  // ?p= / ?e= ride along untouched.
  // Transaction filters — all URL state, all applied on the server, so they
  // survive Load more, refresh and a shared link.
  const acctIds = (sp.get("acct") ?? "").split(",").filter(Boolean);
  const selected = acctIds.length === 1 ? (visible.find((a) => a.accountId === acctIds[0]) ?? null) : null;
  const statusParam = sp.get("status") ?? (sp.get("only") === "open" ? "tobook" : "");
  const anyFilter =
    acctIds.length > 0 || !!sp.get("q") || !!sp.get("min") || !!sp.get("max") || !!statusParam;
  const panelOpen = sp.get("map") === "1";
  const hrefWith = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v == null) n.delete(k);
      else n.set(k, v);
    }
    const q = n.toString();
    return q ? `?${q}` : "?";
  };

  // The mapping panel's rows: a snapshot of ids taken when it opened (so a
  // row doesn't vanish the moment it is mapped — you see it turn green),
  // or, after a bank login, exactly that login's accounts.
  const [panel, setPanel] = useState<{ ids: string[]; before: string[] | null; title: string } | null>(() =>
    // Opened by URL (a reload, a shared link): snapshot what is unmapped now.
    panelOpen ? { ids: unmappedAll.map((a) => a.accountId), before: null, title: "" } : null,
  );
  const panelAccounts: CashAccountRow[] = (() => {
    if (!panelOpen) return [];
    if (!panel) return unmappedAll;
    if (panel.ids.length || !panel.before) {
      const want = new Set(panel.ids);
      return all.accounts.filter((a) => want.has(a.accountId));
    }
    // Link gave no account ids — the login's accounts are the ones that
    // weren't here before it.
    const before = new Set(panel.before);
    return all.accounts.filter((a) => !before.has(a.accountId));
  })();
  const openPanel = (ids: string[] | null, title = "") => {
    setPanel({ ids: ids ?? unmappedAll.map((a) => a.accountId), before: null, title });
    router.push(hrefWith({ map: "1" }), { scroll: false });
  };
  const closePanel = () => {
    setPanel(null);
    router.push(hrefWith({ map: null }), { scroll: false });
  };

  const rows = feed.txns;
  // "Load more": how far back the bank's stored history goes for the
  // accounts in view — past that, another 30 days would show nothing new.
  const inView = acctIds.length ? visible.filter((a) => acctIds.includes(a.accountId)) : visible;
  const starts = inView.map((a) => feed.historyStart[a.accountId]).filter(Boolean).sort();
  const historyStart = starts[0] ?? "";
  const exhausted = !historyStart || feed.since <= historyStart;
  // A login linked before we asked Plaid for two years got ~90 days.
  const shortHistory = inView.some((a) => {
    const first = feed.historyStart[a.accountId];
    const linked = feed.linkedAt[a.itemId];
    if (!first || !linked) return false;
    const span = (new Date(linked).getTime() - new Date(`${first}T00:00:00Z`).getTime()) / 86_400_000;
    return span < 100;
  });
  const toBook = (t: CashTxnRow) => t.status === "open" || t.status === "unmapped";
  const toBookFor = (id: string) => feed.txns.filter((t) => t.accountId === id && toBook(t)).length;
  const totalBalance = visible.reduce((s, a) => s + (a.balanceCurrent ?? 0), 0);
  const byEntity = [
    ...ENTITY_LIST,
    ...Array.from(new Set(mappedVisible.map((a) => a.entity))).filter((e) => !ENTITY_LIST.includes(e)),
  ]
    .map((e) => ({ entity: e, accts: mappedVisible.filter((a) => a.entity === e) }))
    .filter((g) => g.accts.length > 0);

  const save = (accountId: string, field: SaveField, v: string) =>
    startTransition(async () => {
      const r = await actionUpdateMapping(accountId, field, v).catch((err) => caughtAction(err));
      setMsg(r.message);
    });
  const mapMany = (maps: { accountId: string; entity: string; glAccount: string }[]) =>
    startTransition(async () => {
      const r = await actionMapAccounts(maps).catch((err) => caughtAction(err));
      setMsg(r.message);
    });

  const connect = async () => {
    setConnecting(true);
    setMsg("");
    const before = all.accounts.map((a) => a.accountId);
    try {
      const r = await fetch("/api/plaid/link-token", { method: "POST" });
      const body = (await r.json()) as { ok: boolean; link_token?: string; error?: string };
      if (!body.ok || !body.link_token) throw new Error(body.error ?? "link token failed");
      if (!window.Plaid) throw new Error("Plaid Link is still loading — try again in a second.");
      window.Plaid
        .create({
          token: body.link_token,
          onSuccess: (publicToken, metadata) => {
            setMsg("Connecting accounts…");
            const institution = metadata.institution?.name ?? "";
            const linked = (metadata.accounts ?? []).map((a) => a.id ?? "").filter(Boolean);
            void (async () => {
              const res = await fetch("/api/plaid/exchange", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ public_token: publicToken, institution }),
              });
              const b = (await res.json()) as { ok: boolean; error?: string };
              setConnecting(false);
              if (!b.ok) {
                setMsg(b.error ?? "exchange failed");
                return;
              }
              setMsg(`${institution || "Bank"} connected — now map its accounts.`);
              // Straight into mapping: the new login's accounts, from every
              // entity's point of view.
              setPanel({ ids: linked, before, title: institution });
              router.push(hrefWith({ map: "1", scope: "all", acct: null }), { scroll: false });
              router.refresh();
            })();
          },
          onExit: () => setConnecting(false),
        })
        .open();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setConnecting(false);
    }
  };

  const scopeLabel = allScope
    ? "All entities"
    : entity
      ? `${entity}${ENTITY_LABEL[entity] ? ` · ${ENTITY_LABEL[entity]}` : ""}`
      : "";

  return (
    <Page>
      <Script src="https://cdn.plaid.com/link/v2/stable/link-initialize.js" strategy="afterInteractive" />
      {/* Datalists for the entities in view — the offset boxes and the
          entry form autocomplete off the entity that owns the bank account. */}
      {Array.from(new Set(all.accounts.map((a) => a.entity).filter(Boolean))).map((e) => (
        <datalist key={e} id={`gl-accounts-${e}`}>
          {(glByEntity.get(e) ?? []).map((g) => (
            <option key={g.account} value={g.account}>
              {g.name}
            </option>
          ))}
        </datalist>
      ))}
      {/* Job codes with their deal names — the picker matches on either, so
          "Raleigh" finds B25101 without anyone remembering the code. */}
      <datalist id="job-codes">
        {feed.jobs.map((j) => (
          <option key={j.code} value={j.code}>
            {j.name}
          </option>
        ))}
      </datalist>

      <PageHeader
        title="Cash & Banks"
        subtitle={
          <>
            {scopeLabel ? `${scopeLabel} · ` : ""}
            Last {feed.days} days
            {feed.lastSync ? ` · synced ${when(feed.lastSync)} via Plaid` : ""}
          </>
        }
        stats={
          <Stats
            items={[
              { value: feed.counts.booked + feed.counts.cleared, label: "in the GL", tone: "var(--good)" },
              { value: feed.counts.open + feed.counts.unmapped, label: "to book", tone: "var(--warn)" },
              ...(unmappedAll.length
                ? [{ value: unmappedAll.length, label: "accounts to map", tone: "var(--bad)" }]
                : []),
            ]}
          />
        }
        actions={
          <>
            {msg && <span className="max-w-md text-xs text-[var(--muted)]">{msg}</span>}
            <Segmented
              options={[
                {
                  href: hrefWith({ scope: null, acct: null }),
                  label: entity || sidebarEntity || "Entity",
                  on: !allScope,
                  title: "Only bank accounts mapped to the sidebar's entity",
                },
                { href: hrefWith({ scope: "all", acct: null }), label: "All entities", on: allScope },
              ]}
            />
            {feed.items.length > 0 && (
              <button
                onClick={() =>
                  startTransition(async () => {
                    const r = await actionSyncTransactions().catch((e) => caughtAction(e));
                    setMsg(r.message);
                  })
                }
                disabled={busy}
                className="btn"
              >
                ↻ Sync now
              </button>
            )}
            <button onClick={connect} disabled={connecting} className="btn-primary">
              + Connect a bank
            </button>
          </>
        }
      />
      <Workbench>
        <MasterColumn max={300}>
          {/* Balances (stored at sync — never a live call on render). A
              master entry IS the filter — the natural gesture when you want
              to know what moved through one account is to point at it. */}
          <MasterLink
            href={hrefWith({ acct: null })}
            selected={acctIds.length === 0}
            className="!mb-2 !mt-3 flex items-baseline justify-between"
          >
            <span className="text-[13px] font-semibold">
              {allScope ? "All accounts" : entity ? `All ${entity} accounts` : "All accounts"}
            </span>
            <span className="font-mono text-xs">{fmt(totalBalance)}</span>
          </MasterLink>
          {unmappedAll.length > 0 && (
            <button
              onClick={() => openPanel(null)}
              className="mx-3 mb-1 flex items-center gap-2 rounded-lg border border-[#f0b4bc] bg-[var(--bad-bg)]/50 px-3 py-2 text-left text-xs text-[var(--bad)] hover:bg-[var(--bad-bg)]"
            >
              <span className="rounded-full bg-[var(--bad)] px-1.5 font-mono text-[11px] font-semibold text-white">
                {unmappedAll.length}
              </span>
              <span className="flex-1 font-medium">
                Unmapped account{unmappedAll.length === 1 ? "" : "s"}
                {noEntity.length > 0 && noEntity.length < unmappedAll.length && (
                  <span className="block font-normal opacity-80">{noEntity.length} with no entity yet</span>
                )}
              </span>
              <span aria-hidden>Map →</span>
            </button>
          )}
          {visible.length === 0 && (
            <p className="px-[22px] py-2 text-xs text-[var(--faint)]">
              {all.items.length === 0
                ? "No banks connected yet."
                : entity
                  ? `No bank account is mapped to ${entity} yet.`
                  : "Every account is hidden."}
            </p>
          )}
          {unmappedVisible.length > 0 && (
            <div>
              <MasterGroup>
                <span className="text-[var(--bad)]">Needs mapping</span>
              </MasterGroup>
              {unmappedVisible.map((a) => (
                <MasterLink
                  key={a.accountId}
                  href={hrefWith({ acct: a.accountId })}
                  selected={selected?.accountId === a.accountId}
                  className="!py-2"
                >
                  <span className="flex items-baseline gap-2">
                    <span className="flex-1 truncate text-[13px] font-medium">
                      {a.name}
                      {a.mask ? ` …${a.mask}` : ""}
                    </span>
                    <span className="font-mono text-xs">{a.balanceCurrent == null ? "—" : fmt(a.balanceCurrent)}</span>
                  </span>
                  <span className="flex gap-2 text-[11px]">
                    <span className="chip bg-[var(--bad-bg)] text-[10px] text-[var(--bad)]">not mapped</span>
                    <span className="truncate text-[var(--faint)]">
                      {a.entity || "no entity"} · {a.institution}
                    </span>
                  </span>
                </MasterLink>
              ))}
            </div>
          )}
          {byEntity.map((g) => (
            <div key={g.entity}>
              <MasterGroup>
                {g.entity}
                {ENTITY_LABEL[g.entity] ? ` · ${ENTITY_LABEL[g.entity]}` : ""}
              </MasterGroup>
              {g.accts.map((a) => {
                const n = toBookFor(a.accountId);
                return (
                  <MasterLink
                    key={a.accountId}
                    href={hrefWith({ acct: a.accountId })}
                    selected={selected?.accountId === a.accountId}
                    className="!py-2"
                  >
                    <span
                      className="flex items-baseline gap-2"
                      title={a.balanceAvailable != null ? `available ${fmt(a.balanceAvailable)}` : undefined}
                    >
                      <span className="flex-1 truncate text-[13px] font-medium">
                        {a.name}
                        {a.mask ? ` …${a.mask}` : ""}
                      </span>
                      <span className="font-mono text-xs">
                        {a.balanceCurrent == null ? "—" : fmt(a.balanceCurrent)}
                      </span>
                    </span>
                    <span className="flex gap-2 text-[11px] text-[var(--faint)]">
                      <span className="font-mono">{a.glAccount}</span>
                      <span className="truncate">{a.institution}</span>
                      {n > 0 && <span className="ml-auto whitespace-nowrap text-[var(--warn)]">{n} to book</span>}
                    </span>
                  </MasterLink>
                );
              })}
            </div>
          ))}
        </MasterColumn>

        <DetailPane className="flex flex-col gap-3.5">
          {panelOpen && (
            <MapPanel
              accounts={panelAccounts}
              title={panel?.title ?? ""}
              fresh={!!panel?.before}
              entities={entities}
              entityLabel={ENTITY_LABEL}
              glOptsFor={glOptsFor}
              glByEntity={glByEntity}
              busy={busy}
              save={save}
              mapMany={mapMany}
              onClose={closePanel}
            />
          )}

          {!panelOpen && unmappedAll.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-[#f0b4bc] bg-[#fff5f6] px-4 py-3 text-[13px]">
              <span className="rounded-full bg-[var(--bad)] px-2 py-0.5 font-mono text-xs font-semibold text-white">
                {unmappedAll.length}
              </span>
              <span className="min-w-0 flex-1 text-[var(--bad)]">
                <b>Unmapped accounts.</b>{" "}
                {noEntity.length > 0 && `${noEntity.length} have no entity yet`}
                {noEntity.length > 0 && unmappedAll.length > noEntity.length && " · "}
                {unmappedAll.length > noEntity.length &&
                  `${unmappedAll.length - noEntity.length} need a GL cash account`}
                . Their transactions can&rsquo;t be checked against the GL until they&rsquo;re mapped.
              </span>
              <button onClick={() => openPanel(null)} className="btn-primary btn-sm">
                Map {unmappedAll.length} account{unmappedAll.length === 1 ? "" : "s"}
              </button>
            </div>
          )}

          {/* Transactions with GL status */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="m-0 text-lg font-semibold">
              {selected ? `${selected.name}${selected.mask ? ` …${selected.mask}` : ""}` : "Transactions"}
              <span className="ml-2 text-[13px] font-normal text-[var(--faint)]">last {feed.days} days</span>
            </h2>
            <span className="text-[13px] text-[var(--faint)]">
              {anyFilter ? `${rows.length} of ${feed.scopedTotal}` : rows.length}
            </span>
          </div>
          <TxnFilters
            key={sp.toString()}
            accounts={visible}
            acctIds={acctIds}
            q={sp.get("q") ?? ""}
            min={sp.get("min") ?? ""}
            max={sp.get("max") ?? ""}
            status={statusParam}
            anyFilter={anyFilter}
            go={(patch) => router.replace(hrefWith(patch), { scroll: false })}
          />
          {rows.length === 0 ? (
            <Empty>
              {all.items.length === 0
                ? "No banks connected yet — use “Connect a bank” above."
                : anyFilter
                  ? // The feed has rows; this filter just does not.
                    "Nothing matches the current filter."
                  : visible.length === 0 && entity
                    ? `No bank account is mapped to ${entity} yet — map one above, or switch to All entities.`
                    : feed.txns.length === 0
                      ? // Plaid prepares an item's history asynchronously AFTER
                        // linking, so the sync at connect time can legitimately
                        // return nothing. Say so rather than looking broken.
                        "Connected, but no transactions yet. Plaid prepares history in the background just after a bank is linked — hit “Sync now” (it also runs automatically each morning)."
                      : "Everything in the window is already in the GL. ✓"}
              {anyFilter && (
                <Link
                  href={hrefWith({ acct: null, only: null, q: null, min: null, max: null, status: null })}
                  scroll={false}
                  className="ml-2 font-medium text-[var(--navy)] hover:underline"
                >
                  Clear filters
                </Link>
              )}
            </Empty>
          ) : (
            <>
              {/* Phone: one card per transaction — a six-column table on a
                  375px screen is unreadable however much it scrolls. */}
              <div className="space-y-2 md:hidden">
                {rows.map((t) => (
                  <TxnCard
                    key={t.txnId}
                    t={t}
                    glAccounts={feed.glAccounts}
                    jobs={feed.jobs}
                    busy={busy}
                    onMsg={setMsg}
                    start={startTransition}
                    onMap={() => openPanel([t.accountId])}
                  />
                ))}
              </div>
              <div className="card hidden md:block">
                <table className="tbl min-w-[560px]">
                  <thead>
                    <tr>
                      <th className="w-[70px]">Date</th>
                      <th>Account</th>
                      <th>Description</th>
                      <th className="num">In / (Out)</th>
                      <th>In the GL?</th>
                      <th>Book it</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((t) => (
                      <TxnRow
                        key={t.txnId}
                        t={t}
                        glAccounts={feed.glAccounts}
                        jobs={feed.jobs}
                        busy={busy}
                        onMsg={setMsg}
                        start={startTransition}
                        onMap={() => openPanel([t.accountId])}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {all.items.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-3 py-1 text-xs text-[var(--muted)]">
              {exhausted || feed.days >= 730 ? (
                <span>
                  {historyStart
                    ? `No older transactions from the bank (history starts ${historyStart}).`
                    : "No transactions stored for these accounts yet."}
                  {shortHistory &&
                    " This login was linked when Plaid gave about 90 days of history; logins connected from now on get up to two years — reconnect the bank to pull more."}
                </span>
              ) : (
                <Link
                  href={hrefWith({ days: String(Math.min(feed.days + 30, 730)) })}
                  scroll={false}
                  className="btn hover:no-underline"
                >
                  Load more (30 more days)
                </Link>
              )}
              {feed.days > 30 && (
                <Link href={hrefWith({ days: null })} scroll={false} className="text-[var(--faint)] hover:underline">
                  back to 30 days
                </Link>
              )}
            </div>
          )}
          <p className="m-0 text-xs leading-[18px] text-[var(--faint)]">
            &ldquo;In the GL&rdquo; matches on the mapped entity and cash account, the exact amount, and a date
            within a few days — deliberately strict, since a false ✓ would hide a missing entry. Booking drafts a
            balanced batch on Bookings; nothing posts to MRI from here.
          </p>

      {/* Account mapping */}
      {feed.accounts.length > 0 && (
        <section className="mt-2">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="m-0 mr-auto text-sm font-semibold">
              Bank accounts{entity ? ` mapped to ${entity}` : ""} — name them, and map each to its entity and GL
              cash account
            </h2>
            {unmappedVisible.length > 0 && (
              <button
                onClick={() => setOnlyUnmapped((v) => !v)}
                aria-pressed={onlyUnmapped}
                className={`btn btn-sm ${onlyUnmapped ? "!border-[var(--bad)] !text-[var(--bad)]" : ""}`}
              >
                {onlyUnmapped ? "Show all" : `Only unmapped (${unmappedVisible.length})`}
              </button>
            )}
            {hidden.length > 0 && (
              <button
                onClick={() => setShowHidden((v) => !v)}
                className="btn btn-sm"
              >
                {showHidden ? "Hide" : "Show"} {hidden.length} hidden
              </button>
            )}
          </div>
          <div className="card hidden md:block">
            <table className="tbl min-w-[760px]">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Entity</th>
                  <th>GL cash account</th>
                  <th>Default offset account</th>
                  <th className="text-right">Hide / disconnect</th>
                </tr>
              </thead>
              <tbody>
                {mappingRows.map((a) => {
                  const off = needsMap(a);
                  return (
                    <tr
                      key={a.accountId}
                      className={a.ignored ? "opacity-45" : off ? "bg-[#fff8f9] [&>td:first-child]:shadow-[inset_3px_0_0_var(--bad)]" : ""}
                    >
                      <td>
                        {/* Editable: "BUSINESS ANALYSIS" is the bank's idea of
                            a name, not the controller's. Blank falls back to
                            the bank's, so the box is never wrong, only unset. */}
                        <input
                          defaultValue={a.nickname}
                          disabled={a.ignored}
                          placeholder={a.bankName}
                          title="Your name for this account — clear it to go back to the bank's name"
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            if (v !== a.nickname) save(a.accountId, "nickname", v);
                          }}
                          className="w-52 field input-cell h-7 px-2 text-xs disabled:opacity-50"
                        />
                        {/* What the bank calls it, kept as provenance — its
                            legal name usually says which entity owns it. */}
                        <div className="mt-0.5 max-w-[16rem] text-[11px] text-[var(--faint)]">
                          {a.institution && `${a.institution} · `}
                          {a.mask ? `…${a.mask} · ` : ""}
                          {a.subtype}
                          {a.nickname && ` · ${a.bankName}`}
                          {a.officialName && a.officialName !== a.bankName && ` · ${a.officialName}`}
                        </div>
                      </td>
                      <td>
                        <EntityCombo
                          entities={entities}
                          value={a.entity}
                          disabled={a.ignored}
                          tone="missing"
                          ariaLabel={`Entity for ${a.name}`}
                          onPick={(v) => save(a.accountId, "entity", v)}
                          className="w-48"
                        />
                      </td>
                      <td>
                        {/* Picked from the ledger, never typed — a mistyped
                            account number would silently break GL matching. */}
                        <SearchCombo
                          options={glOptsFor(a.entity)}
                          value={a.glAccount}
                          disabled={a.ignored || !a.entity}
                          placeholder={a.entity ? "Choose GL account…" : "choose entity first"}
                          searchPlaceholder={`Search ${a.entity}'s accounts by number or name…`}
                          clearLabel="— not mapped —"
                          emptyText={`${a.entity} has no accounts in the GL yet.`}
                          tone={a.entity ? "missing" : undefined}
                          ariaLabel={`GL cash account for ${a.name}`}
                          onPick={(v) => save(a.accountId, "glAccount", v)}
                          className="w-60"
                        />
                      </td>
                      <td>
                        <input
                          list={`gl-accounts-${a.entity}`}
                          defaultValue={a.offsetAccount}
                          disabled={a.ignored || !a.entity}
                          placeholder="type or pick"
                          onBlur={(e) => {
                            const v = e.target.value.trim().split(" ")[0];
                            if (v === a.offsetAccount) return;
                            save(a.accountId, "offsetAccount", v);
                          }}
                          className="w-36 field input-cell h-7 px-2 font-mono text-xs disabled:opacity-50"
                        />
                      </td>
                      <td className="text-right">
                        <label className="mr-3 inline-flex cursor-pointer items-center gap-1 text-xs text-[var(--muted)]">
                          <input
                            type="checkbox"
                            checked={a.ignored}
                            onChange={(e) => save(a.accountId, "ignored", String(e.target.checked))}
                            className="h-3.5 w-3.5 accent-[var(--navy)]"
                          />
                          hide
                        </label>
                        <button
                          onClick={() => {
                            if (!window.confirm(`Disconnect ${a.institution || a.name}? Every account on that bank login, and their synced transactions, are removed.`)) return;
                            startTransition(async () => {
                              const r = await actionRemovePlaidItem(a.itemId).catch((e) => caughtAction(e));
                              setMsg(r.message);
                            });
                          }}
                          className="text-xs text-[var(--bad)] hover:underline"
                        >
                          remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Phone mapping: stacked, full-width controls. */}
          <div className="space-y-2 md:hidden">
            {mappingRows.map((a) => (
              <div
                key={a.accountId}
                className={`rounded-[10px] border bg-white p-3 ${
                  a.ignored ? "border-[var(--line)] opacity-50" : needsMap(a) ? "border-[#f0b4bc]" : "border-[var(--line)]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <input
                      defaultValue={a.nickname}
                      disabled={a.ignored}
                      placeholder={a.bankName}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v !== a.nickname) save(a.accountId, "nickname", v);
                      }}
                      className="field input-cell block w-full px-2 text-sm font-medium disabled:opacity-50"
                    />
                    <div className="mt-0.5 text-[11px] text-[var(--faint)]">
                      {a.institution && `${a.institution} · `}
                      {a.mask ? `…${a.mask} · ` : ""}
                      {a.subtype}
                      {a.nickname && ` · ${a.bankName}`}
                      {a.officialName && a.officialName !== a.bankName && ` · ${a.officialName}`}
                    </div>
                  </div>
                  <label className="flex shrink-0 cursor-pointer items-center gap-1 text-xs text-[var(--muted)]">
                    <input
                      type="checkbox"
                      checked={a.ignored}
                      onChange={(e) => save(a.accountId, "ignored", String(e.target.checked))}
                      className="h-4 w-4 accent-[var(--navy)]"
                    />
                    hide
                  </label>
                </div>
                <div className="mt-2 space-y-2">
                  <div className="eyebrow">
                    Entity
                    <EntityCombo
                      entities={entities}
                      value={a.entity}
                      disabled={a.ignored}
                      tone="missing"
                      ariaLabel={`Entity for ${a.name}`}
                      onPick={(v) => save(a.accountId, "entity", v)}
                      className="mt-0.5 !h-9 w-full normal-case tracking-normal"
                    />
                  </div>
                  <div className="eyebrow">
                    GL cash account
                    <SearchCombo
                      options={glOptsFor(a.entity)}
                      value={a.glAccount}
                      disabled={a.ignored || !a.entity}
                      placeholder={a.entity ? "Choose GL account…" : "choose entity first"}
                      searchPlaceholder="Search by number or name…"
                      clearLabel="— not mapped —"
                      tone={a.entity ? "missing" : undefined}
                      ariaLabel={`GL cash account for ${a.name}`}
                      onPick={(v) => save(a.accountId, "glAccount", v)}
                      className="mt-0.5 !h-9 w-full normal-case tracking-normal"
                    />
                  </div>
                  <label className="block eyebrow">
                    Default offset
                    <input
                      list={`gl-accounts-${a.entity}`}
                      defaultValue={a.offsetAccount}
                      disabled={a.ignored || !a.entity}
                      placeholder="type or pick"
                      onBlur={(e) => {
                        const v = e.target.value.trim().split(" ")[0];
                        if (v !== a.offsetAccount) save(a.accountId, "offsetAccount", v);
                      }}
                      className="field input-cell mt-0.5 block w-full px-2 font-mono text-xs disabled:opacity-50"
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </DetailPane>
      </Workbench>
    </Page>
  );
}

/** "Map N new accounts": every account of a bank login (or everything still
 *  unmapped) with an entity picker, a GL cash account picker, an ignore
 *  toggle, and evidence-backed suggestions offered with a one-click "Use".
 *  Nothing is applied without a click. */
function MapPanel({
  accounts,
  title,
  fresh,
  entities,
  entityLabel,
  glOptsFor,
  glByEntity,
  busy,
  save,
  mapMany,
  onClose,
}: {
  accounts: CashAccountRow[];
  title: string;
  /** Opened straight after a bank login (vs. "everything unmapped"). */
  fresh: boolean;
  entities: EntityInfo[];
  entityLabel: Record<string, string>;
  glOptsFor: (entity: string) => ComboOption[];
  glByEntity: Map<string, GlAccountRow[]>;
  busy: boolean;
  save: (accountId: string, field: SaveField, v: string) => void;
  mapMany: (maps: { accountId: string; entity: string; glAccount: string }[]) => void;
  onClose: () => void;
}) {
  // Suggestions are asked for when the panel opens (and when its account
  // set changes) — the page render itself never pays for them.
  const key = accounts.map((a) => a.accountId).sort().join(",");
  const [sugg, setSugg] = useState<{ key: string; data: Record<string, MappingSuggestion[]> } | null>(null);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    actionSuggestMappings(key.split(","))
      .then((r) => {
        if (alive) setSugg({ key, data: r.suggestions });
      })
      .catch(() => {
        if (alive) setSugg({ key, data: {} });
      });
    return () => {
      alive = false;
    };
  }, [key]);
  const loading = !!key && sugg?.key !== key;
  const suggestions = sugg?.data ?? {};

  const todo = accounts.filter(needsMap);
  const done = accounts.filter((a) => !a.ignored && !needsMap(a));
  // "Apply all": confident EPIQ suggestions with a GL account that is on
  // the entity's books, for accounts not yet mapped that way.
  const bulk = todo
    .map((a) => ({ a, s: (suggestions[a.accountId] ?? []).find((s) => s.source === "epiq" && s.confident && s.glAccount) }))
    .filter((x): x is { a: CashAccountRow; s: MappingSuggestion } => !!x.s);

  return (
    <section className="rounded-[12px] border-2 border-[var(--navy)] bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line-head)] px-4 py-3">
        <div className="mr-auto min-w-0">
          <h2 className="m-0 text-base font-semibold">
            {fresh
              ? `Map ${accounts.length} new account${accounts.length === 1 ? "" : "s"}${title ? ` — ${title}` : ""}`
              : `Accounts to map (${accounts.length})`}
          </h2>
          <p className="m-0 mt-0.5 text-xs text-[var(--muted)]">
            Pick the entity that owns each account and its GL cash account. Matching checks only that entity&rsquo;s
            account. Not one of ours? Ignore it.{" "}
            <span className="font-medium text-[var(--secondary)]">
              {done.length} mapped · {todo.length} to go
            </span>
          </p>
        </div>
        {bulk.length > 1 && (
          <button
            disabled={busy}
            onClick={() =>
              mapMany(bulk.map(({ a, s }) => ({ accountId: a.accountId, entity: s.entity, glAccount: s.glAccount })))
            }
            title={bulk.map(({ a, s }) => `…${a.mask} → ${s.entity} ${s.glAccount}`).join("\n")}
            className="btn-primary"
          >
            Apply {bulk.length} EPIQ suggestions
          </button>
        )}
        <button onClick={onClose} className="btn">
          {todo.length === 0 ? "Done" : "Close"}
        </button>
      </div>
      {accounts.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-[var(--faint)]">
          {fresh ? "Loading the new accounts…" : "Every account is mapped. ✓"}
        </p>
      ) : (
        <ul className="m-0 list-none divide-y divide-[var(--line-row)] p-0">
          {accounts.map((a) => (
            <MapRow
              key={a.accountId}
              a={a}
              suggestions={suggestions[a.accountId] ?? []}
              loading={loading}
              entities={entities}
              entityLabel={entityLabel}
              glOptions={glOptsFor(a.entity)}
              glByEntity={glByEntity}
              busy={busy}
              save={save}
              mapMany={mapMany}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function MapRow({
  a,
  suggestions,
  loading,
  entities,
  entityLabel,
  glOptions: opts,
  glByEntity,
  busy,
  save,
  mapMany,
}: {
  a: CashAccountRow;
  suggestions: MappingSuggestion[];
  loading: boolean;
  entities: EntityInfo[];
  entityLabel: Record<string, string>;
  glOptions: ComboOption[];
  glByEntity: Map<string, GlAccountRow[]>;
  busy: boolean;
  save: (accountId: string, field: SaveField, v: string) => void;
  mapMany: (maps: { accountId: string; entity: string; glAccount: string }[]) => void;
}) {
  const mapped = !a.ignored && !needsMap(a);
  const glName = (glByEntity.get(a.entity) ?? []).find((g) => g.account === a.glAccount)?.name ?? "";
  // A suggestion already in place isn't a suggestion any more.
  const offers = a.ignored
    ? []
    : suggestions.filter((s) => !(s.entity === a.entity && (s.glAccount === a.glAccount || !s.glAccount)));
  const SRC: Record<MappingSuggestion["source"], string> = {
    epiq: "bg-[var(--violet-bg)] text-[var(--violet)]",
    "gl-name": "bg-[var(--navy-soft)] text-[var(--navy)]",
    "gl-activity": "bg-[var(--warn-bg)] text-[var(--warn)]",
  };

  return (
    <li
      className={`grid grid-cols-1 gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start ${
        a.ignored ? "opacity-50" : mapped ? "bg-[#f6fbf4]" : ""
      }`}
    >
      {/* The bank's own words — the official/legal name usually says which
          entity owns the account. */}
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 break-words text-sm font-semibold leading-5" title={a.officialName || a.bankName}>
            {a.officialName || a.bankName || "Account"}
          </span>
          <span className="shrink-0 font-mono text-xs">{a.balanceCurrent == null ? "—" : fmt(a.balanceCurrent)}</span>
        </div>
        <div className="mt-0.5 text-[11px] text-[var(--muted)]">
          {a.institution || "Bank"}
          {a.mask && <span className="font-mono"> · …{a.mask}</span>}
          {a.subtype && ` · ${a.subtype}`}
          {a.officialName && a.bankName && a.officialName !== a.bankName && ` · ${a.bankName}`}
          {a.nickname && ` · “${a.nickname}”`}
        </div>
        <div className="mt-1">
          {a.ignored ? (
            <span className="chip bg-[var(--line-row)] text-[10px] text-[var(--muted)]">ignored</span>
          ) : mapped ? (
            <span className="chip bg-[var(--good-bg)] text-[10px] text-[var(--good)]">
              mapped ✓ {a.entity} {a.glAccount}
            </span>
          ) : (
            <span className="chip bg-[var(--bad-bg)] text-[10px] text-[var(--bad)]">
              {a.entity ? "needs a GL cash account" : "unmapped"}
            </span>
          )}
        </div>
      </div>
      <div className="min-w-0">
        <div className="eyebrow mb-0.5 text-[10px]">Entity</div>
        <EntityCombo
          entities={entities}
          value={a.entity}
          disabled={a.ignored}
          tone="missing"
          ariaLabel={`Entity for ${a.officialName || a.bankName}`}
          onPick={(v) => save(a.accountId, "entity", v)}
          className="!h-8 w-full"
        />
        {a.entity && entityLabel[a.entity] && (
          <div className="mt-0.5 truncate text-[11px] text-[var(--faint)]">{entityLabel[a.entity]}</div>
        )}
      </div>
      <div className="min-w-0">
        <div className="eyebrow mb-0.5 text-[10px]">GL cash account</div>
        <SearchCombo
          options={opts}
          value={a.glAccount}
          disabled={a.ignored || !a.entity}
          placeholder={a.entity ? "Choose GL account…" : "choose entity first"}
          searchPlaceholder={`Search ${a.entity}'s accounts by number or name…`}
          clearLabel="— not mapped —"
          emptyText={`${a.entity} has no accounts in the GL yet.`}
          tone={a.entity ? "missing" : undefined}
          ariaLabel={`GL cash account for ${a.officialName || a.bankName}`}
          onPick={(v) => save(a.accountId, "glAccount", v)}
          className="!h-8 w-full"
        />
        {glName && <div className="mt-0.5 truncate text-[11px] text-[var(--faint)]">{glName}</div>}
      </div>
      <label className="flex cursor-pointer items-center gap-1.5 self-center text-xs text-[var(--muted)] md:mt-4">
        <input
          type="checkbox"
          checked={a.ignored}
          onChange={(e) => save(a.accountId, "ignored", String(e.target.checked))}
          className="h-4 w-4 accent-[var(--navy)]"
        />
        Ignore
      </label>

      {(offers.length > 0 || (loading && !mapped && !a.ignored)) && (
        <div className="flex flex-wrap items-center gap-1.5 md:col-span-4">
          <span className="text-[11px] text-[var(--muted)]">Suggested</span>
          {loading && offers.length === 0 ? (
            <span className="text-[11px] text-[var(--faint)]">checking EPIQ and the GL…</span>
          ) : (
            offers.map((s) => (
              <span
                key={`${s.entity}|${s.glAccount}|${s.source}`}
                title={s.why}
                className="flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md border border-[var(--blue-2)] bg-white py-0.5 pl-1.5 pr-0.5 text-xs"
              >
                <span className={`chip text-[10px] font-semibold ${SRC[s.source]}`}>{s.label}</span>
                <span className="font-mono font-semibold text-[var(--navy)]">{s.entity}</span>
                <span className="max-w-[12rem] truncate text-[var(--secondary)]">{entityLabel[s.entity] || ""}</span>
                {s.glAccount ? (
                  <>
                    <span className="whitespace-nowrap font-mono">{s.glAccount}</span>
                    <span className="max-w-[12rem] truncate text-[var(--faint)]">{s.glName}</span>
                  </>
                ) : (
                  <span className="text-[11px] italic text-[var(--faint)]">entity only</span>
                )}
                <button
                  disabled={busy}
                  onClick={() => mapMany([{ accountId: a.accountId, entity: s.entity, glAccount: s.glAccount }])}
                  className="btn-primary btn-sm !h-6 !px-2 !text-[11px]"
                >
                  Use
                </button>
              </span>
            ))
          )}
        </div>
      )}
    </li>
  );
}

/** The entry form a bank line opens into: date, memo, and one or more offset
 *  lines with account / job / description / amount. The cash side is fixed by
 *  the bank; everything else is the controller's to shape, because a payment
 *  often splits across jobs and an AP check's GL date is not its bank date. */
function BookForm({
  t,
  glAccounts,
  jobs,
  busy,
  onMsg,
  start,
  onDone,
}: {
  t: CashTxnRow;
  glAccounts: CashFeed["glAccounts"];
  jobs: CashFeed["jobs"];
  busy: boolean;
  onMsg: (s: string) => void;
  start: (fn: () => void) => void;
  onDone: () => void;
}) {
  // Restore what was typed if a stale-deploy reload interrupted this exact
  // transaction; otherwise start fresh. Lazy initializers so the stash is
  // read (and consumed) exactly once.
  const [stash] = useState(() => readStashedDraft(t.txnId));
  const [date, setDate] = useState(stash?.date ?? t.date);
  const [memo, setMemo] = useState(stash?.memo ?? t.name.slice(0, 50));
  const [cashJob, setCashJob] = useState(stash?.cashJob ?? "");
  // The seed offset must never be the cash account itself — the bank side is
  // already drawn from the bank, so prefilling the same account invites a
  // DR X / CR X no-op that looks booked. Blank asks the question instead.
  const seedOffset = t.defaultOffset && t.defaultOffset !== t.glAccount ? t.defaultOffset : "";
  const [lines, setLines] = useState<
    { account: string; job: string; description: string; amount: string }[]
  >(
    stash?.lines.length
      ? stash.lines
      : [
          {
            account: seedOffset,
            job: "",
            description: t.name.slice(0, 50),
            amount: (-t.inflow).toFixed(2),
          },
        ],
  );

  // The ledger's accounts for THIS entity — a typed account that isn't among
  // them is a typo, and a typo'd account is a JE that MRI will reject after
  // the controller has already moved on.
  const known = new Set(glAccounts.filter((g) => g.entity === t.entity).map((g) => g.account));
  const jobName = (j: string) => jobs.find((x) => x.code === j.trim())?.name ?? "";
  const unknownAccount = (a: string) => {
    const v = a.trim().split(" ")[0];
    return v.length > 0 && !known.has(v);
  };
  // The cash account offsetting itself with the same job books nothing —
  // it would net to zero while reading as done. A different job is a real
  // reclass and stays allowed; the server enforces the same line.
  const selfCash = (l: { account: string; job: string }) =>
    l.account.trim().split(" ")[0] === t.glAccount && l.job.trim() === cashJob.trim();
  const hasNoop = lines.some(selfCash);

  const target = Math.round(-t.inflow * 100) / 100; // what the offsets must total
  const sum = Math.round(lines.reduce((s, l) => s + (parseFloat(l.amount) || 0), 0) * 100) / 100;
  const outBy = Math.round((sum - target) * 100) / 100;
  const balanced = Math.abs(outBy) < 0.005;

  const set = (i: number, patch: Partial<(typeof lines)[number]>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  // "Booked before as" is fetched when the form opens — per click, for one
  // transaction — so rendering the page costs none of the history queries.
  // null = still checking; [] = checked, nothing to offer.
  const [suggest, setSuggest] = useState<BookSuggestion[] | null>(null);
  useEffect(() => {
    let alive = true;
    actionSuggest(t.txnId)
      .then((r) => {
        if (alive) setSuggest(r.suggestions);
      })
      .catch(() => {
        if (alive) setSuggest([]);
      });
    return () => {
      alive = false;
    };
  }, [t.txnId]);

  // A chip fills the first line that still has no account (or the first
  // line, if all are filled) — account, job, and description; the amount
  // stays whatever the split says. Filling is all it does: the entry is
  // still the controller's to balance and submit.
  const applySuggestion = (sg: BookSuggestion) => {
    setLines((ls) => {
      const blank = ls.findIndex((l) => !l.account.trim());
      const i = blank >= 0 ? blank : 0;
      return ls.map((l, j) =>
        j === i
          ? { ...l, account: sg.account, job: sg.job, description: sg.description || l.description }
          : l,
      );
    });
    // A deal wire books its job on the cash line too — that is how wires
    // post here (the deal's cash flows must roll up by job).
    if (sg.cashJob && !cashJob.trim()) setCashJob(sg.cashJob);
  };

  // Draft-in-flight, for THIS form only (busy is page-wide): the button
  // must read "Drafting…" rather than sit frozen while the server works.
  const [drafting, setDrafting] = useState(false);



  return (
    <div className="rounded-[10px] border border-[var(--control)] bg-white p-3.5">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="text-[11px] text-[var(--muted)]">
          GL date
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="field input-cell mt-0.5 block h-8 w-full min-w-0 px-2 text-xs"
          />
          <span className="mt-0.5 block font-normal normal-case text-[var(--faint)]">
            bank date {t.date}
          </span>
        </label>
        <label className="text-[11px] text-[var(--muted)] sm:col-span-2">
          <span className="flex items-baseline justify-between">
            <span>Memo (the batch name — also the cash line&rsquo;s description)</span>
            {memo.length >= 40 && (
              <span className={`font-mono normal-case ${memo.length >= 50 ? "font-semibold text-[var(--bad)]" : "text-[var(--faint)]"}`}>
                {memo.length}/50
              </span>
            )}
          </span>
          <input
            value={memo}
            maxLength={50}
            onChange={(e) => setMemo(e.target.value.slice(0, 50))}
            title="50 characters max (MRI's DESCRPN field)"
            className="field input-cell mt-0.5 block h-8 w-full min-w-0 px-2 text-xs"
          />
        </label>
      </div>

      {/* The cash side — shown, not editable: the bank already decided it. */}
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-[var(--line)] bg-[var(--master)] px-2 py-1.5 text-xs">
        <span className="chip bg-[var(--line-row)] font-mono text-[10px] font-semibold text-[var(--secondary)]">
          {t.entity}
        </span>
        <span className="font-mono">{t.glAccount}</span>
        <span className="text-[var(--faint)]">cash — from the bank</span>
        <input
          list="job-codes"
          value={cashJob}
          onChange={(e) => setCashJob(e.target.value)}
          placeholder="job (optional)"
          title={jobName(cashJob) || undefined}
          className="field input-cell h-7 w-28 px-1.5 font-mono text-[11px]"
        />
        {jobName(cashJob) && <span className="text-[10px] text-[var(--faint)]">{jobName(cashJob)}</span>}
        <span className={`ml-auto font-mono font-semibold ${t.inflow < 0 ? "text-[var(--bad)]" : ""}`}>
          {t.inflow >= 0 ? "DR " : "CR "}
          {money(t.inflow)}
        </span>
      </div>

      {/* How prior months booked money like this — click to fill. Shown
          while checking, then chips or nothing. */}
      {(suggest === null || suggest.length > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--muted)]">
            Booked before as
          </span>
          {suggest === null ? (
            <span className="text-[11px] text-[var(--faint)]">checking prior months…</span>
          ) : (
            suggest.map((sg, i) => (
              <button
                key={i}
                onClick={() => applySuggestion(sg)}
                title={sg.why}
                className="flex max-w-full items-center gap-1.5 rounded-md border border-[var(--blue-2)] bg-white px-2 py-1 text-xs hover:bg-[var(--navy-soft)]"
              >
                <span className="font-mono font-semibold text-[var(--navy)]">{sg.account}</span>
                {sg.job && <span className="font-mono text-[10px] text-[var(--muted)]">{sg.job}</span>}
                {sg.description && (
                  <span className="max-w-[14rem] truncate text-[var(--secondary)]">{sg.description}</span>
                )}
              </button>
            ))
          )}
        </div>
      )}

      {/* Offset lines — add as many as the payment needs. */}
      <div className="mt-2 space-y-2">
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-12 gap-1.5">
            <input
              list={`gl-accounts-${t.entity}`}
              value={l.account}
              onChange={(e) => set(i, { account: e.target.value })}
              placeholder="account"
              title={
                unknownAccount(l.account)
                  ? `${t.entity} has no such account`
                  : selfCash(l)
                    ? "This is the cash account itself — pick the account the money is for (or give it a different job for a reclass)"
                    : undefined
              }
              className={`field input-cell h-8 min-w-0 col-span-7 px-2 font-mono text-xs sm:col-span-3 ${
                unknownAccount(l.account)
                  ? "!border-[var(--bad)]"
                  : selfCash(l)
                    ? "!border-[var(--amber)]"
                    : ""
              }`}
            />
            <input
              list="job-codes"
              value={l.job}
              onChange={(e) => set(i, { job: e.target.value })}
              placeholder="job"
              title={jobName(l.job) || undefined}
              className="field input-cell h-8 min-w-0 col-span-5 px-2 font-mono text-xs sm:col-span-2"
            />
            <input
              value={l.description}
              maxLength={50}
              onChange={(e) => set(i, { description: e.target.value.slice(0, 50) })}
              placeholder="description"
              title={
                l.description.length >= 40
                  ? `${l.description.length}/50 — MRI caps descriptions at 50`
                  : "50 characters max (MRI's DESCRPN field)"
              }
              className="field input-cell h-8 min-w-0 col-span-7 px-2 text-xs sm:col-span-4"
            />
            <input
              value={l.amount}
              onChange={(e) => set(i, { amount: e.target.value })}
              inputMode="decimal"
              placeholder="0.00"
              className="field input-cell h-8 min-w-0 col-span-4 px-2 text-right font-mono text-xs sm:col-span-2"
            />
            <button
              onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : ls))}
              disabled={lines.length === 1}
              title="Remove this line"
              className="col-span-1 rounded-md text-xs text-[var(--faint)] hover:text-[var(--bad)] disabled:opacity-30"
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          onClick={() =>
            setLines((ls) => [
              ...ls,
              // A new split line starts at whatever is still unallocated.
              { account: "", job: "", description: memo.slice(0, 50), amount: (-outBy).toFixed(2) },
            ])
          }
          className="btn btn-sm"
        >
          + Split line
        </button>
        <span className={`text-xs font-medium ${balanced ? "text-[var(--good)]" : "text-[var(--bad)]"}`}>
          {balanced ? "balanced" : `out by ${outBy.toFixed(2)}`}
        </span>
        {lines.some((l) => unknownAccount(l.account)) && (
          <span className="text-xs font-medium text-[var(--bad)]">
            · account not on {t.entity}
          </span>
        )}
        {hasNoop && (
          <span className="text-xs font-medium text-[var(--warn)]">
            · that line is the cash account itself — it would book nothing
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={() => {
              clearStashedDraft();
              onDone();
            }}
            className="btn-ghost"
          >
            cancel
          </button>
          <button
            onClick={() =>
              start(async () => {
                setDrafting(true);
                // A draft that outlives this deadline is not necessarily
                // dead — the server may still land it — so the message says
                // to CHECK, not to retry blind. A blind retry is safe
                // anyway: the server refuses a second draft of the same
                // bank line ("Already drafted as …").
                const timeout = new Promise<{ ok: false; message: string }>((resolve) =>
                  setTimeout(
                    () =>
                      resolve({
                        ok: false,
                        message:
                          "Still working after 45s — check Bookings: if the draft landed, this row shows it after a refresh; if not, Draft entry again (duplicates are refused).",
                      }),
                    45_000,
                  ),
                );
                const r = await Promise.race([
                  actionBookDetailed(t.txnId, {
                    date,
                    memo,
                    cashJob,
                    lines: lines.map((l) => ({
                      account: l.account,
                      job: l.job,
                      description: l.description,
                      amount: parseFloat(l.amount) || 0,
                    })),
                  }).catch((e) =>
                    caughtAction(e, () => stashDraft({ txnId: t.txnId, date, memo, cashJob, lines })),
                  ),
                  timeout,
                ]);
                setDrafting(false);
                onMsg(r.message);
                if (r.ok) {
                  clearStashedDraft();
                  onDone();
                }
              })
            }
            disabled={busy || !balanced || hasNoop}
            title={
              !balanced
                ? "Lines must total the cash amount"
                : hasNoop
                  ? "An offset line is the cash account itself — pick the real account"
                  : "Draft this entry"
            }
            className="btn-primary btn-sm"
          >
            {drafting ? "Drafting…" : "Draft entry"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The GL entry behind a row: the posting that booked it, or — for an open
 *  row — the same-amount posting outside the date window that might be the
 *  same money. Click to see the entry; confirm it to clear the row. */
function MatchNote({
  t,
  busy,
  onMsg,
  start,
}: {
  t: CashTxnRow;
  busy: boolean;
  onMsg: (s: string) => void;
  start: (fn: () => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const m = t.match!;
  const possible = m.kind === "possible";
  const search = `/search?${new URLSearchParams({ e: m.entity, account: m.account, amount: String(m.amount) })}`;
  return (
    <div className="text-[11px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`inline-flex items-center gap-1 rounded px-1 text-left hover:underline ${possible ? "font-medium text-[var(--warn)]" : "text-[var(--faint)]"}`}
      >
        <span aria-hidden>{open ? "▾" : "▸"}</span>
        {possible ? "Possible GL match" : "GL"} · {m.date}
        {m.daysOff ? ` · ${m.daysOff}d off` : ""}
      </button>
      {open && (
        <div className="mt-1 w-[19rem] max-w-full rounded-lg border border-[var(--line)] bg-[var(--canvas)] p-2.5 text-xs text-[var(--ink)]">
          <dl className="grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-1">
            <dt className="text-[var(--muted)]">GL date</dt>
            <dd className="font-mono">{m.date}{m.daysOff ? <span className="ml-1 font-sans text-[var(--muted)]">({m.daysOff} days from bank)</span> : null}</dd>
            <dt className="text-[var(--muted)]">Amount</dt>
            <dd className="font-mono">{money(m.amount)}</dd>
            <dt className="text-[var(--muted)]">Description</dt>
            <dd className="break-words">{m.description || "—"}</dd>
            <dt className="text-[var(--muted)]">Reference</dt>
            <dd className="font-mono">{m.ref || "—"}</dd>
            <dt className="text-[var(--muted)]">Account</dt>
            <dd className="font-mono">{m.entity} · {m.account}{m.job ? ` · ${m.job}` : ""}</dd>
          </dl>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {possible && (
              <button
                type="button"
                disabled={busy}
                className="btn btn-sm"
                onClick={() =>
                  start(async () => {
                    const note = `Matched GL ${m.ref || "—"} ${m.date}`;
                    const r = await actionMarkBooked(t.txnId, true, note).catch((e) => caughtAction(e));
                    onMsg(r.message);
                  })
                }
              >
                ✓ Same money — mark booked
              </button>
            )}
            <a href={search} className="text-[var(--brand)] hover:underline">
              Open in GL search
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

/** "Booked, just not findable" — the reconciliation escape hatch, with a
 *  reason so next month's reader knows why the row is clear. */
function ClearButton({
  t,
  busy,
  onMsg,
  start,
}: {
  t: CashTxnRow;
  busy: boolean;
  onMsg: (s: string) => void;
  start: (fn: () => void) => void;
}) {
  if (t.manualBooked) {
    return (
      <button
        onClick={() =>
          start(async () => {
            const r = await actionMarkBooked(t.txnId, false, "").catch((e) => caughtAction(e));
            onMsg(r.message);
          })
        }
        disabled={busy}
        className="text-[11px] text-[var(--faint)] hover:text-[var(--ink)] hover:underline disabled:opacity-40"
      >
        undo clear
      </button>
    );
  }
  return (
    <button
      onClick={() => {
        const note = window.prompt(
          "Mark as already booked (it won't match by date — e.g. an AP check).\n\nOptional note:",
          "AP check — booked on a different date",
        );
        if (note === null) return;
        start(async () => {
          const r = await actionMarkBooked(t.txnId, true, note).catch((e) => caughtAction(e));
          onMsg(r.message);
        });
      }}
      disabled={busy}
      title="Already in the GL under a different date — clear it from the list"
      className="btn btn-sm"
    >
      ✓ Mark booked
    </button>
  );
}

/** One transaction as a phone card: the figure and the status lead; booking
 *  expands the full entry form in place. */
function TxnCard({
  t,
  glAccounts,
  jobs,
  busy,
  onMsg,
  start,
  onMap,
}: {
  t: CashTxnRow;
  glAccounts: CashFeed["glAccounts"];
  jobs: CashFeed["jobs"];
  busy: boolean;
  onMsg: (s: string) => void;
  start: (fn: () => void) => void;
  onMap: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Reopen after mount when a stale-deploy reload stashed this row's
  // half-typed entry — the form restores it. An effect, not a lazy
  // initializer: sessionStorage doesn't exist server-side, and a different
  // first render is a hydration mismatch.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is client-only, so this can't be a lazy initializer without a hydration mismatch; it fires for at most one row, once, after a stale-deploy reload
    if (hasStashedDraft(t.txnId)) setOpen(true);
  }, [t.txnId]);
  const ui = STATUS[t.status];
  const bookable = t.status === "open" && !t.pending;
  const [rOpen, setROpen] = useState(false);

  return (
    <div className="rounded-[10px] border border-[var(--line)] bg-white p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{t.name}</div>
          <div className="mt-0.5 text-xs text-[var(--muted)]">
            {t.date} · {t.accountLabel}
            {t.entity && <span className="ml-1 font-mono text-[10px] text-[var(--faint)]">{t.entity}</span>}
          </div>
        </div>
        <div className={`shrink-0 font-mono text-sm font-semibold ${t.inflow < 0 ? "text-[var(--bad)]" : ""}`}>
          {money(t.inflow)}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className={`chip ${ui.cls}`}>{ui.label}</span>
        {t.pending && (
          <span className="chip bg-[var(--warn-bg)] text-[10px] font-semibold text-[var(--warn)]">pending</span>
        )}
        {t.match ? (
          <MatchNote t={t} busy={busy} onMsg={onMsg} start={start} />
        ) : (
          t.detail && <span className="truncate text-[10px] text-[var(--faint)]">{t.detail}</span>
        )}
      </div>
      {t.status === "unmapped" && (
        <button onClick={onMap} className="btn btn-sm mt-2 !border-[var(--bad)] !text-[var(--bad)]">
          Map this account…
        </button>
      )}
      <div className="mt-2 flex items-center gap-2">
        {bookable && (
          <button
            onClick={() => setOpen((v) => !v)}
            className="btn-primary btn-sm"
          >
            {open ? "Close" : "Book…"}
          </button>
        )}
        {(bookable || t.manualBooked) && <ClearButton t={t} busy={busy} onMsg={onMsg} start={start} />}
        <ReceiptToggle count={t.receipts.length} open={rOpen} onClick={() => setROpen((v) => !v)} />
      </div>
      {rOpen && (
        <div className="mt-2">
          <ReceiptsPanel txnId={t.txnId} receipts={t.receipts} onMsg={onMsg} />
        </div>
      )}
      {open && bookable && (
        <div className="mt-2">
          <BookForm
            t={t}
            glAccounts={glAccounts}
            jobs={jobs}
            busy={busy}
            onMsg={onMsg}
            start={start}
            onDone={() => setOpen(false)}
          />
        </div>
      )}
    </div>
  );
}

/** One bank line on the desktop table; "Book…" opens the entry form as a
 *  full-width row underneath, so the split has room to breathe. */
function TxnRow({
  t,
  glAccounts,
  jobs,
  busy,
  onMsg,
  start,
  onMap,
}: {
  t: CashTxnRow;
  glAccounts: CashFeed["glAccounts"];
  jobs: CashFeed["jobs"];
  busy: boolean;
  onMsg: (s: string) => void;
  start: (fn: () => void) => void;
  onMap: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Reopen after mount when a stale-deploy reload stashed this row's
  // half-typed entry — the form restores it. An effect, not a lazy
  // initializer: sessionStorage doesn't exist server-side, and a different
  // first render is a hydration mismatch.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is client-only, so this can't be a lazy initializer without a hydration mismatch; it fires for at most one row, once, after a stale-deploy reload
    if (hasStashedDraft(t.txnId)) setOpen(true);
  }, [t.txnId]);
  const ui = STATUS[t.status];
  const bookable = t.status === "open" && !t.pending;
  const [rOpen, setROpen] = useState(false);

  return (
    <>
      <tr className={open && bookable ? "bg-[var(--master)]" : undefined}>
        <td className="whitespace-nowrap font-mono text-xs">{t.date}</td>
        <td className="whitespace-nowrap text-xs text-[var(--muted)]">
          {t.accountLabel}
          {t.entity && <span className="ml-1 font-mono text-[10px] text-[var(--faint)]">{t.entity}</span>}
        </td>
        <td className="max-w-xs truncate" title={t.name}>
          {t.name}
          {t.pending && (
            <span className="ml-1.5 chip bg-[var(--warn-bg)] text-[10px] font-semibold text-[var(--warn)]">pending</span>
          )}
        </td>
        <td className={`num ${t.inflow < 0 ? "text-[var(--bad)]" : ""}`}>
          {money(t.inflow)}
        </td>
        <td>
          <span className={`chip ${ui.cls}`}>{ui.label}</span>
          {t.match ? (
            <div className="mt-0.5">
              <MatchNote t={t} busy={busy} onMsg={onMsg} start={start} />
            </div>
          ) : (
            t.detail && (
              <div className="mt-0.5 max-w-[200px] truncate text-[10px] text-[var(--faint)]" title={t.detail}>
                {t.detail}
              </div>
            )
          )}
        </td>
        <td>
          {t.status === "unmapped" ? (
            <button onClick={onMap} className="btn btn-sm !border-[var(--bad)] !text-[var(--bad)]">
              Map…
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              {bookable && (
                <button
                  onClick={() => setOpen((v) => !v)}
                  className="btn-primary btn-sm"
                >
                  {open ? "Close" : "Book…"}
                </button>
              )}
              {(bookable || t.manualBooked) && <ClearButton t={t} busy={busy} onMsg={onMsg} start={start} />}
              <ReceiptToggle count={t.receipts.length} open={rOpen} onClick={() => setROpen((v) => !v)} />
            </div>
          )}
        </td>
      </tr>
      {rOpen && (
        <tr className="bg-[var(--canvas)]">
          <td colSpan={6} className="!py-3">
            <div className="w-0 min-w-full">
              <ReceiptsPanel txnId={t.txnId} receipts={t.receipts} onMsg={onMsg} />
            </div>
          </td>
        </tr>
      )}
      {open && bookable && (
        <tr className="bg-[var(--master)]">
          {/* w-0 + min-w-full: the form must not widen the table. Without it
              the grid's intrinsic width becomes the table's, and every row
              above inherits a horizontal scrollbar. */}
          <td colSpan={6} className="!pb-4">
            <div className="w-0 min-w-full">
              <BookForm
                t={t}
                glAccounts={glAccounts}
                jobs={jobs}
                busy={busy}
                onMsg={onMsg}
                start={start}
                onDone={() => setOpen(false)}
              />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "Any status" },
  { value: "tobook", label: "Needs booking" },
  { value: "open", label: "Not in GL" },
  { value: "unmapped", label: "Unmapped account" },
  { value: "drafted", label: "Drafted" },
  { value: "booked", label: "In GL ✓" },
  { value: "cleared", label: "Cleared ✓" },
];

/** The transaction query bar: bank accounts (searchable, several at once),
 *  payee / amount search, an amount range and a status. Everything lands in
 *  the URL and the server does the filtering. */
function TxnFilters({
  accounts,
  acctIds,
  q: q0,
  min: min0,
  max: max0,
  status,
  anyFilter,
  go,
}: {
  accounts: CashAccountRow[];
  acctIds: string[];
  q: string;
  min: string;
  max: string;
  status: string;
  anyFilter: boolean;
  go: (patch: Record<string, string | null>) => void;
}) {
  const [q, setQ] = useState(q0);
  const [min, setMin] = useState(min0);
  const [max, setMax] = useState(max0);
  const label = (a: CashAccountRow) => `${a.name}${a.mask ? ` …${a.mask}` : ""}`;
  const options: ComboOption[] = accounts
    .filter((a) => !acctIds.includes(a.accountId))
    .map((a) => ({
      value: a.accountId,
      code: a.mask ? `…${a.mask}` : "",
      label: a.name,
      hint: [a.entity, a.institution, a.officialName !== a.name ? a.officialName : "", a.bankName !== a.name ? a.bankName : ""]
        .filter(Boolean)
        .join(" · "),
    }));
  const submit = () =>
    go({
      q: q.trim() || null,
      min: min.trim() || null,
      max: max.trim() || null,
    });
  const field = "field input-cell h-8 px-2 text-xs";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex flex-wrap items-center gap-2"
    >
      {acctIds.map((id) => {
        const a = accounts.find((x) => x.accountId === id);
        return (
          <span
            key={id}
            className="flex h-8 items-center gap-1 rounded-lg border border-[var(--blue-2)] bg-[var(--navy-soft)] pl-2 pr-1 text-xs text-[var(--navy)]"
          >
            {a ? label(a) : "account not in view"}
            <button
              type="button"
              aria-label="Remove account filter"
              onClick={() => go({ acct: acctIds.filter((x) => x !== id).join(",") || null })}
              className="px-1 text-[var(--muted)] hover:text-[var(--bad)]"
            >
              ✕
            </button>
          </span>
        );
      })}
      {options.length > 0 && (
        <SearchCombo
          options={options}
          value=""
          placeholder={acctIds.length ? "+ account" : "All bank accounts"}
          searchPlaceholder="Search name, bank, official name or last 4…"
          ariaLabel="Filter by bank account"
          onPick={(v) => v && go({ acct: [...acctIds, v].join(",") })}
          className="!h-8 w-44"
        />
      )}
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onBlur={() => q.trim() !== q0 && submit()}
        placeholder="Search payee or amount (1,250.00)"
        aria-label="Search payee, description or amount"
        className={`${field} w-56`}
      />
      <input
        value={min}
        onChange={(e) => setMin(e.target.value)}
        onBlur={() => min.trim() !== min0 && submit()}
        inputMode="decimal"
        placeholder="min $"
        aria-label="Minimum amount"
        className={`${field} w-20 text-right font-mono`}
      />
      <input
        value={max}
        onChange={(e) => setMax(e.target.value)}
        onBlur={() => max.trim() !== max0 && submit()}
        inputMode="decimal"
        placeholder="max $"
        aria-label="Maximum amount"
        className={`${field} w-20 text-right font-mono`}
      />
      <select
        value={status}
        onChange={(e) => go({ status: e.target.value || null, only: null })}
        aria-label="Status"
        className={`${field} w-36`}
      >
        {STATUS_FILTERS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      <button type="submit" className="btn btn-sm">
        Search
      </button>
      {anyFilter && (
        <button
          type="button"
          onClick={() => go({ acct: null, q: null, min: null, max: null, status: null, only: null })}
          className="text-xs text-[var(--faint)] hover:text-[var(--ink)] hover:underline"
        >
          clear
        </button>
      )}
    </form>
  );
}
