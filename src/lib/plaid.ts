import { receiptsFor, type ReceiptInfo } from "@/lib/receipts";
import { and, desc, eq, gte, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import { createJe } from "./je/service";
import { BRAND } from "./brand";
import { DEFAULT_ENTITY } from "./entities";
import { getEntities } from "./entity-service";
import SEED from "./bank-map-seed.json";

const { plaidItems, plaidAccounts, plaidTxns, glEntries, journalEntries, journalLines, coaAccounts, jobCodes } = schema;

// Plaid bank feed — the cash side of the close: what the banks actually did,
// which of it is already in the GL, and one click to book what isn't.
//
// Env (Vercel → Settings → Environment Variables):
//   PLAID_CLIENT_ID  — dashboard.plaid.com → Team Settings → Keys
//   PLAID_SECRET     — the secret for the environment below
//   PLAID_ENV        — "production" (default) | "sandbox"
//
// Sign convention (Plaid): amount POSITIVE = money OUT of the bank account,
// NEGATIVE = money IN. Everything below works in GL sign instead — signed
// cash movement, DR positive — so `inflow = -plaidAmount`.
//
// HARD RULE: no page render may call Plaid. Balances are stored at sync time
// and read from the database; a slow or failing bank call can therefore never
// take the page down (it did — the live balance call in the first version).

const HOST: Record<string, string> = {
  production: "https://production.plaid.com",
  sandbox: "https://sandbox.plaid.com",
};

const PLAID_TIMEOUT_MS = 20_000;

export function plaidEnabled(): boolean {
  return Boolean(process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET);
}

async function plaid<T>(
  path: string,
  body: Record<string, unknown>,
  timeoutMs = PLAID_TIMEOUT_MS,
): Promise<T> {
  const env = process.env.PLAID_ENV ?? "production";
  const res = await fetch(`${HOST[env] ?? HOST.production}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: process.env.PLAID_CLIENT_ID,
      secret: process.env.PLAID_SECRET,
      ...body,
    }),
    cache: "no-store",
    // Bounded: a bank that never answers must fail this call, not hang the
    // whole serverless invocation until the platform kills it.
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json()) as T & { error_code?: string; error_message?: string };
  if (!res.ok || json.error_code) {
    throw new Error(`Plaid ${path}: ${json.error_code ?? res.status} ${json.error_message ?? ""}`.trim());
  }
  return json;
}

// ---------- connect flow ----------

export async function createLinkToken(): Promise<string> {
  const r = await plaid<{ link_token: string }>("/link/token/create", {
    client_name: BRAND.name,
    user: { client_user_id: BRAND.slug },
    products: ["transactions"],
    // The most history Plaid will pull for a NEW login (it defaults to 90
    // days, and an existing login keeps whatever it got at link time).
    transactions: { days_requested: 730 },
    country_codes: ["US"],
    language: "en",
  });
  return r.link_token;
}

interface PlaidAccount {
  account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  subtype: string | null;
  balances: { available: number | null; current: number | null };
}

/** Upsert the account list for an item, balances included. */
async function saveAccounts(itemId: string, accounts: PlaidAccount[]): Promise<void> {
  const db = await getDb();
  const now = new Date();
  for (const a of accounts) {
    const common = {
      name: a.name ?? "",
      officialName: a.official_name ?? "",
      mask: a.mask ?? "",
      subtype: a.subtype ?? "",
      balanceCurrent: a.balances?.current ?? null,
      balanceAvailable: a.balances?.available ?? null,
      balanceAt: now,
      updatedAt: now,
    };
    await db
      .insert(plaidAccounts)
      .values({ itemId, accountId: a.account_id, ...common })
      .onConflictDoUpdate({ target: plaidAccounts.accountId, set: common });
  }
}

export async function exchangePublicToken(publicToken: string, institution: string): Promise<void> {
  const ex = await plaid<{ access_token: string; item_id: string }>("/item/public_token/exchange", {
    public_token: publicToken,
  });
  const db = await getDb();
  await db
    .insert(plaidItems)
    .values({ itemId: ex.item_id, accessToken: ex.access_token, institution })
    .onConflictDoUpdate({
      target: plaidItems.itemId,
      set: { accessToken: ex.access_token, institution, updatedAt: new Date() },
    });
  const acc = await plaid<{ accounts: PlaidAccount[] }>("/accounts/get", {
    access_token: ex.access_token,
  });
  await saveAccounts(ex.item_id, acc.accounts);
}

/** Refresh stored balances for every item (called by sync, never by render).
 *
 *  /accounts/balance/get forces a LIVE call out to the bank — for a login
 *  with a dozen accounts that regularly runs past twenty seconds, which is
 *  what left every balance blank on the first production sync. So: a generous
 *  budget, and on failure fall back to /accounts/get, which returns Plaid's
 *  cached balances immediately. A stale balance beats no balance. */
export async function refreshBalances(): Promise<string[]> {
  const db = await getDb();
  const items = await db.select().from(plaidItems);
  const errors: string[] = [];
  for (const item of items) {
    let saved = false;
    try {
      const r = await plaid<{ accounts: PlaidAccount[] }>(
        "/accounts/balance/get",
        { access_token: item.accessToken },
        60_000,
      );
      await saveAccounts(item.itemId, r.accounts);
      saved = true;
    } catch {
      // fall through to the cached endpoint
    }
    if (saved) continue;
    try {
      const r = await plaid<{ accounts: PlaidAccount[] }>("/accounts/get", {
        access_token: item.accessToken,
      });
      await saveAccounts(item.itemId, r.accounts);
    } catch (e) {
      errors.push(`${item.institution || item.itemId} balances: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return errors;
}

// ---------- transactions sync ----------

interface PlaidTxn {
  transaction_id: string;
  account_id: string;
  date: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  pending: boolean;
}

/** Pull new/changed/removed transactions for every item (cursor-based) and
 *  refresh stored balances. Returns counts for the toast. */
export async function syncTransactions(): Promise<{
  added: number;
  modified: number;
  removed: number;
  errors: string[];
}> {
  const db = await getDb();
  const items = await db.select().from(plaidItems);
  let added = 0;
  let modified = 0;
  let removed = 0;
  const errors: string[] = [];
  for (const item of items) {
    try {
      let cursor = item.cursor;
      for (let page = 0; page < 20; page++) {
        const r = await plaid<{
          added: PlaidTxn[];
          modified: PlaidTxn[];
          removed: { transaction_id: string }[];
          next_cursor: string;
          has_more: boolean;
        }>("/transactions/sync", {
          access_token: item.accessToken,
          cursor: cursor || undefined,
          count: 250,
        });
        for (const t of [...r.added, ...r.modified]) {
          const vals = {
            date: t.date,
            name: t.merchant_name || t.name || "",
            amount: t.amount,
            pending: t.pending,
          };
          await db
            .insert(plaidTxns)
            .values({ accountId: t.account_id, txnId: t.transaction_id, ...vals })
            .onConflictDoUpdate({ target: plaidTxns.txnId, set: vals });
        }
        added += r.added.length;
        modified += r.modified.length;
        for (const t of r.removed) {
          await db.delete(plaidTxns).where(eq(plaidTxns.txnId, t.transaction_id));
          removed++;
        }
        cursor = r.next_cursor;
        if (!r.has_more) break;
      }
      await db
        .update(plaidItems)
        .set({ cursor, lastSyncedAt: new Date(), updatedAt: new Date() })
        .where(eq(plaidItems.id, item.id));
    } catch (e) {
      errors.push(`${item.institution || item.itemId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  errors.push(...(await refreshBalances()));
  return { added, modified, removed, errors };
}

// ---------- the cash feed (what the page renders) ----------

export type CashStatus = "booked" | "cleared" | "drafted" | "open" | "unmapped";

/** How money like this was booked before — offered, never assumed. */
export interface BookSuggestion {
  account: string;
  job: string;
  description: string;
  /** Provenance, shown as the chip's tooltip: which prior entry says so. */
  why: string;
  /** Deal wires book the job on the CASH line too — set when known. */
  cashJob?: string;
}

export interface CashTxnRow {
  txnId: string;
  accountId: string;
  accountLabel: string;
  entity: string;
  glAccount: string;
  date: string;
  name: string;
  /** GL sign: positive = cash in (DR cash), negative = cash out. */
  inflow: number;
  pending: boolean;
  status: CashStatus;
  /** Evidence for a matched GL posting / drafted batch / manual clear. */
  detail: string;
  /** Manually cleared, so the row can offer "undo" rather than "clear". */
  manualBooked: boolean;
  defaultOffset: string;
  /** The GL posting behind "booked", or the same-amount lead behind a
   *  possible match, so the row can show exactly which entry it means. */
  match?: GlMatch;
  /** Receipts attached to this bank line (metadata only). */
  receipts: ReceiptInfo[];
}

export interface GlMatch {
  kind: "booked" | "possible";
  ref: string;
  date: string;
  description: string;
  job: string;
  amount: number;
  account: string;
  entity: string;
  /** Days between the GL date and the bank date. */
  daysOff: number;
}

export interface CashAccountRow {
  accountId: string;
  itemId: string;
  institution: string;
  /** What to show: the controller's nickname when set, else the bank's name. */
  name: string;
  /** The nickname alone, so the rename box can render empty rather than
   *  pre-filled with a bank name the controller never chose. */
  nickname: string;
  /** The bank's own name for the account, kept visible as provenance. */
  bankName: string;
  /** The bank's legal name for the account, as Plaid reports it — often
   *  the fastest way to tell WHICH entity an account belongs to. */
  officialName: string;
  mask: string;
  subtype: string;
  entity: string;
  glAccount: string;
  offsetAccount: string;
  ignored: boolean;
  balanceCurrent: number | null;
  balanceAvailable: number | null;
  balanceAt: string | null;
}

export interface CashFeed {
  accounts: CashAccountRow[];
  glAccounts: GlAccountRow[];
  /** Job codes with their deal names, for the job pickers. */
  jobs: JobCodeRow[];
  txns: CashTxnRow[];
  items: { itemId: string; institution: string }[];
  lastSync: string | null;
  days: number;
  /** First day of the window (YYYY-MM-DD). */
  since: string;
  /** Status counts over the entity scope — before the account / text /
   *  amount / status filters, so the header stats don't move as you search. */
  counts: { booked: number; cleared: number; drafted: number; open: number; unmapped: number };
  /** Rows in the entity scope before those filters; `txns` is after. */
  scopedTotal: number;
  /** Oldest stored bank line per account (YYYY-MM-DD) — where the bank's
   *  history starts, for "Load more". */
  historyStart: Record<string, string>;
  /** When each bank login was linked (ISO), by itemId. */
  linkedAt: Record<string, string>;
}

/** Server-side filters for the transaction list (and the Claude connector).
 *  All optional; they combine. */
export interface CashTxnFilter {
  /** Only bank accounts mapped to this entity. */
  entity?: string;
  /** Only these bank accounts. */
  accountIds?: string[];
  /** Payee/description words, or an amount ("1,250", "1250.00", "$-412.33"). */
  q?: string;
  /** Absolute-amount range, inclusive. */
  min?: number;
  max?: number;
  /** One status, or "tobook" (= not booked / cleared). */
  status?: CashStatus | "tobook";
}

/** Does a bank line pass the text / amount / status filters? */
function passes(r: CashTxnRow, f: CashTxnFilter): boolean {
  const abs = Math.abs(r.inflow);
  if (f.min != null && Number.isFinite(f.min) && abs < f.min - 0.005) return false;
  if (f.max != null && Number.isFinite(f.max) && abs > f.max + 0.005) return false;
  if (f.status === "tobook" ? r.status === "booked" || r.status === "cleared" : f.status && r.status !== f.status) {
    return false;
  }
  const q = (f.q ?? "").trim();
  if (!q) return true;
  // An amount? "1,250" matches 1,250.xx; "1250.00" matches to the cent.
  const m = /^\(?\$?\s*-?\s*\$?([\d,]+)(\.(\d{1,2}))?\)?$/.exec(q);
  if (m) {
    const whole = Number(m[1].replace(/,/g, ""));
    const hit = m[2] != null ? Math.abs(abs - Number(`${whole}.${m[3]}`)) < 0.005 : Math.floor(abs + 1e-9) === whole;
    if (hit) return true;
  }
  const hay = `${r.name} ${r.accountLabel} ${r.detail}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Whatever the driver hands back for a timestamp (Date or string) → ISO. */
function toIso(v: unknown): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// --- payee-name similarity, for "how was money like this booked before" ---
// Bank strings are noisy ("ORIG CO NAME:HARTFORD  DES:INS PREM  ID:123").
// Keep the words that identify the payee; drop rails vocabulary and numbers.
const NAME_NOISE = new Set([
  "ACH", "WIRE", "CHECK", "DEBIT", "CREDIT", "PENDING", "ORIG", "NAME", "DES",
  "PMT", "PMTS", "PAYMENT", "PAYMENTS", "TRANSFER", "XFER", "ONLINE", "BANKING",
  "CCD", "PPD", "WEB", "TEL", "ENTRY", "MEMO", "REF", "BILL", "BILLPAY", "EPAY",
  "THE", "AND", "FOR", "LLC", "INC", "CORP", "COMPANY", "IDN", "INDN", "TRN",
]);
function nameTokens(s: string): Set<string> {
  return new Set(
    s
      .toUpperCase()
      .replace(/[^A-Z]+/g, " ")
      .split(" ")
      .filter((w) => w.length >= 3 && !NAME_NOISE.has(w)),
  );
}
/** Share of the smaller token set found in the larger — containment, not
 *  Jaccard, because a short bank string must be able to match a long GL
 *  description (and vice versa). */
function nameOverlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let hit = 0;
  for (const t of small) if (big.has(t)) hit++;
  return hit / small.size;
}

/**
 * Every bank transaction in the window, each tagged with whether the GL
 * already has it.
 *
 * Matching a bank line to the ledger: same mapped cash account, same signed
 * amount to the cent, and a date within a few days (MRI's posting date can
 * lag the bank's by a day or two, and month-end batches post on the 1st).
 * When the ledger row carries no date we fall back to the same accounting
 * month. Amount+account+near-date is deliberately strict — a false "booked"
 * would hide a missing entry, which is the one error this page exists to
 * prevent.
 */
export async function getCashFeed(days = 30, filter: CashTxnFilter = {}): Promise<CashFeed> {
  const db = await getDb();
  const since = new Date();
  since.setDate(since.getDate() - days);
  const sinceStr = iso(since);

  const [items, accounts, starts] = await Promise.all([
    db.select().from(plaidItems),
    db.select().from(plaidAccounts),
    db
      .select({ accountId: plaidTxns.accountId, first: sql<string>`min(${plaidTxns.date})` })
      .from(plaidTxns)
      .groupBy(plaidTxns.accountId),
  ]);
  const instOf = new Map(items.map((i) => [i.itemId, i.institution]));
  const acctOf = new Map(accounts.map((a) => [a.accountId, a]));

  // Ignored accounts (other entities' books under the same bank login) stay
  // out of the feed entirely — otherwise 11 accounts of noise bury the work.
  // The entity scope is applied in the query: GL matching never crosses
  // entities, so leaving other entities' lines out cannot change a status.
  const liveIds = accounts
    .filter((a) => !a.ignored && (!filter.entity || a.entity === filter.entity))
    .map((a) => a.accountId);
  const txns = liveIds.length
    ? await db
        .select()
        .from(plaidTxns)
        .where(and(gte(plaidTxns.date, sinceStr), inArray(plaidTxns.accountId, liveIds)))
        .orderBy(desc(plaidTxns.date), desc(plaidTxns.id))
    : [];

  // --- the GL side: one query over the mapped cash accounts in the window ---
  // (entity, account) pairs — NOT account alone. The same 1035-xxxx number
  // exists on more than one entity's books, so matching by number would let
  // an L2031 posting "prove" an L0605 bank line.
  const mapped = accounts.filter(
    (a) => !a.ignored && a.glAccount && (!filter.entity || a.entity === filter.entity),
  );
  const cashAccounts = [...new Set(mapped.map((a) => a.glAccount))];
  const cashEntities = [...new Set(mapped.map((a) => a.entity))];
  const sinceKey = since.getFullYear() * 100 + (since.getMonth() + 1);
  const glRows = cashAccounts.length
    ? await db
        .select({
          account: glEntries.account,
          entity: glEntries.entity,
          entryDate: glEntries.entryDate,
          periodKey: glEntries.periodKey,
          description: glEntries.description,
          ref: glEntries.ref,
          job: glEntries.job,
          debit: glEntries.debit,
          credit: glEntries.credit,
        })
        .from(glEntries)
        .where(
          and(
            inArray(glEntries.account, cashAccounts),
            inArray(glEntries.entity, cashEntities),
            eq(glEntries.isOpening, false),
            gte(glEntries.periodKey, sinceKey),
          ),
        )
    : [];

  // --- app-side drafts: batches this page created, still in the app ---
  const linkedIds = [...new Set(txns.map((t) => t.jeId).filter((n): n is number => n != null))];
  const jes = linkedIds.length
    ? await db.select().from(journalEntries).where(inArray(journalEntries.id, linkedIds))
    : [];
  const jeOf = new Map(jes.map((j) => [j.id, j]));

  const DAY = 86_400_000;
  const MATCH_DAYS = 6;
  const used = new Set<number>(); // a GL row backs at most ONE bank line

  const rows: CashTxnRow[] = txns.map((t) => {
    const acct = acctOf.get(t.accountId);
    const inflow = Math.round(-t.amount * 100) / 100;
    const nameOf = (a: typeof acct) => (a ? a.nickname || a.name : "");
    const label = acct ? `${nameOf(acct)}${acct.mask ? ` …${acct.mask}` : ""}` : t.accountId.slice(0, 10);
    const base = {
      txnId: t.txnId,
      accountId: t.accountId,
      accountLabel: label,
      entity: acct?.entity ?? "",
      glAccount: acct?.glAccount ?? "",
      date: t.date,
      name: t.name,
      inflow,
      pending: t.pending,
      manualBooked: t.manualBooked,
      defaultOffset: acct?.offsetAccount ?? "",
      receipts: [] as ReceiptInfo[],
    };

    if (!acct?.glAccount) {
      return { ...base, status: "unmapped" as const, detail: "map this bank account to a GL account" };
    }

    // 1) Already in the ledger?
    const txnTime = new Date(`${t.date}T00:00:00Z`).getTime();
    const txnKey = Number(t.date.slice(0, 4)) * 100 + Number(t.date.slice(5, 7));
    let hitIdx = -1;
    for (let i = 0; i < glRows.length; i++) {
      if (used.has(i)) continue;
      const g = glRows[i];
      if (g.account !== acct.glAccount || g.entity !== acct.entity) continue;
      const signed = Math.round(((g.debit ?? 0) - (g.credit ?? 0)) * 100) / 100;
      if (Math.abs(signed - inflow) > 0.005) continue;
      const near = g.entryDate
        ? Math.abs(new Date(g.entryDate).getTime() - txnTime) <= MATCH_DAYS * DAY
        : g.periodKey === txnKey;
      if (!near) continue;
      hitIdx = i;
      break;
    }
    const matchOf = (g: (typeof glRows)[number], kind: GlMatch["kind"]): GlMatch => ({
      kind,
      ref: g.ref ?? "",
      date: g.entryDate ? iso(new Date(g.entryDate)) : String(g.periodKey),
      description: g.description ?? "",
      job: g.job ?? "",
      amount: Math.round(((g.debit ?? 0) - (g.credit ?? 0)) * 100) / 100,
      account: g.account,
      entity: g.entity,
      daysOff: g.entryDate ? Math.round(Math.abs(new Date(g.entryDate).getTime() - txnTime) / DAY) : 0,
    });
    if (hitIdx >= 0) {
      used.add(hitIdx);
      const g = glRows[hitIdx];
      const when = g.entryDate ? iso(new Date(g.entryDate)) : String(g.periodKey);
      return {
        ...base,
        status: "booked" as const,
        match: matchOf(g, "booked"),
        detail: `GL ${g.ref || "—"} ${when}${g.description ? ` · ${g.description.slice(0, 40)}` : ""}`,
      };
    }

    // 2) Manually cleared? An AP check clears the bank days after the GL
    //    entry was cut, so no date window will ever match it — the
    //    controller's word is the evidence, and it is reversible.
    if (t.manualBooked) {
      const on = toIso(t.manualAt)?.slice(0, 10) ?? "";
      return {
        ...base,
        status: "cleared" as const,
        detail: t.manualNote ? `${t.manualNote}${on ? ` · ${on}` : ""}` : `marked booked${on ? ` ${on}` : ""}`,
      };
    }

    // 3) Drafted here but not yet in the ledger?
    const je = t.jeId != null ? jeOf.get(t.jeId) : undefined;
    if (je) {
      return { ...base, status: "drafted" as const, detail: `${je.status} · ${je.ref}` };
    }

    // 4) Still open — but is the same amount sitting in the ledger OUTSIDE
    //    the date window? That is exactly what an AP check looks like: cut
    //    and booked on the 12th, presented at the bank on the 22nd. Report
    //    it as a lead, never as a match: the row stays red, and the
    //    controller decides whether it is the same money.
    let hint = "";
    let lead: GlMatch | undefined;
    let bestOff = Infinity;
    for (let i = 0; i < glRows.length; i++) {
      if (used.has(i)) continue;
      const g = glRows[i];
      if (g.account !== acct.glAccount || g.entity !== acct.entity) continue;
      const signed = Math.round(((g.debit ?? 0) - (g.credit ?? 0)) * 100) / 100;
      if (Math.abs(signed - inflow) > 0.005) continue;
      const off = g.entryDate
        ? Math.round(Math.abs(new Date(g.entryDate).getTime() - txnTime) / DAY)
        : 0;
      // Nearest wins: the closest same-amount posting is the likeliest to
      // be this money.
      if (off >= bestOff) continue;
      bestOff = off;
      const when = g.entryDate ? iso(new Date(g.entryDate)) : String(g.periodKey);
      hint = `possible GL match: ${g.ref || "—"} ${when}${off ? ` · ${off} days off` : ""}`;
      lead = matchOf(g, "possible");
    }

    return { ...base, status: "open" as const, detail: hint, match: lead };
  });

  const counts = { booked: 0, cleared: 0, drafted: 0, open: 0, unmapped: 0 };
  for (const r of rows) counts[r.status]++;
  // Account / text / amount / status filters run AFTER matching: a GL row
  // backs one bank line, so which line claims it must not depend on what
  // the user is searching for.
  const wantAcct = filter.accountIds?.length ? new Set(filter.accountIds) : null;
  const shown = rows.filter((r) => (!wantAcct || wantAcct.has(r.accountId)) && passes(r, filter));
  const rec = await receiptsFor(shown.map((r) => r.txnId));
  for (const r of shown) r.receipts = rec.get(r.txnId) ?? [];

  const lastSync = items.reduce<string | null>((best, i) => {
    const t = toIso(i.lastSyncedAt);
    return t && (!best || t > best) ? t : best;
  }, null);

  const [glAccounts, jobs] = await Promise.all([listGlAccounts(), listJobCodes()]);
  return {
    glAccounts,
    jobs,
    accounts: accounts.map((a) => ({
      accountId: a.accountId,
      itemId: a.itemId,
      institution: instOf.get(a.itemId) ?? "",
      name: a.nickname || a.name,
      nickname: a.nickname,
      bankName: a.name,
      officialName: a.officialName,
      mask: a.mask,
      subtype: a.subtype,
      entity: a.entity,
      glAccount: a.glAccount,
      offsetAccount: a.offsetAccount,
      ignored: a.ignored,
      balanceCurrent: a.balanceCurrent ?? null,
      balanceAvailable: a.balanceAvailable ?? null,
      balanceAt: toIso(a.balanceAt),
    })),
    txns: shown,
    items: items.map((i) => ({ itemId: i.itemId, institution: i.institution })),
    lastSync,
    days,
    since: sinceStr,
    counts,
    scopedTotal: rows.length,
    historyStart: Object.fromEntries(starts.map((r) => [r.accountId, String(r.first)])),
    linkedAt: Object.fromEntries(items.map((i) => [i.itemId, toIso(i.createdAt) ?? ""])),
  };
}

// ---------- "booked before as" (fetched when the Book form opens) ----------

/**
 * How prior months booked money like this bank line. Two sources, in order
 * of trust:
 *   A. entries the controller drafted from THIS page (plaid_txns with a
 *      jeId) — their own past choice for the same payee;
 *   B. the ledger itself — a history cash line whose description resembles
 *      the bank string (or whose amount matches to the cent), and the
 *      offset lines of its batch.
 * Advisory only, and deliberately NOT part of the feed: the page renders
 * without any of these queries, and the cost is paid per click, for one
 * transaction, when someone actually opens the form.
 */
export async function suggestForTxn(txnId: string): Promise<BookSuggestion[]> {
  const db = await getDb();
  const [txn] = await db.select().from(plaidTxns).where(eq(plaidTxns.txnId, txnId));
  if (!txn) return [];
  const [acct] = await db.select().from(plaidAccounts).where(eq(plaidAccounts.accountId, txn.accountId));
  if (!acct?.glAccount) return [];

  const inflow = Math.round(-txn.amount * 100) / 100;
  const toks = nameTokens(txn.name);
  const signedOf = (g: { debit: number | null; credit: number | null }) =>
    Math.round(((g.debit ?? 0) - (g.credit ?? 0)) * 100) / 100;
  const cand: { score: number; sug: BookSuggestion }[] = [];

  // Pool A: previously drafted bank lines on this entity's accounts, any
  // age — the payee that recurs monthly is exactly the one outside the
  // 30-day feed window.
  const sibs = await db.select().from(plaidAccounts).where(eq(plaidAccounts.entity, acct.entity));
  const sibIds = sibs.map((a) => a.accountId);
  const glOfSib = new Map(sibs.map((a) => [a.accountId, a.glAccount]));
  const linked = sibIds.length
    ? (
        await db
          .select()
          .from(plaidTxns)
          .where(and(isNotNull(plaidTxns.jeId), inArray(plaidTxns.accountId, sibIds)))
      ).filter((t) => t.txnId !== txnId && t.jeId != null)
    : [];
  const linkedLines = linked.length
    ? await db
        .select()
        .from(journalLines)
        .where(inArray(journalLines.jeId, [...new Set(linked.map((t) => t.jeId as number))]))
    : [];
  const linesByJe = new Map<number, typeof linkedLines>();
  for (const l of linkedLines) {
    const arr = linesByJe.get(l.jeId) ?? [];
    arr.push(l);
    linesByJe.set(l.jeId, arr);
  }
  for (const pt of linked) {
    const sim = nameOverlap(toks, nameTokens(pt.name));
    const exact = Math.abs(-pt.amount - inflow) <= 0.005;
    if (sim < 0.5 && !exact) continue;
    const offs = (linesByJe.get(pt.jeId as number) ?? []).filter(
      (l) => l.account !== glOfSib.get(pt.accountId),
    );
    for (const o of offs.slice(0, 2)) {
      cand.push({
        // Own drafts outrank ledger inference — the controller already
        // decided this once. The date nudge prefers the latest one.
        score: sim * 2 + (exact ? 1 : 0) + 2 + Number(pt.date.slice(0, 7).replace("-", "")) / 1e7,
        sug: {
          account: o.account,
          job: o.job ?? "",
          description: (o.description ?? "").slice(0, 50),
          why: `you drafted "${pt.name.slice(0, 40)}" (${pt.date}) to ${o.account}`,
        },
      });
    }
  }

  // Pool B, step 1: this one account's cash-line history, nine months deep.
  const hist = new Date();
  hist.setMonth(hist.getMonth() - 9);
  const histKey = hist.getFullYear() * 100 + (hist.getMonth() + 1);
  const glHist = await db
    .select({
      account: glEntries.account,
      entity: glEntries.entity,
      entryDate: glEntries.entryDate,
      periodKey: glEntries.periodKey,
      description: glEntries.description,
      ref: glEntries.ref,
      job: glEntries.job,
      debit: glEntries.debit,
      credit: glEntries.credit,
    })
    .from(glEntries)
    .where(
      and(
        eq(glEntries.entity, acct.entity),
        eq(glEntries.account, acct.glAccount),
        eq(glEntries.isOpening, false),
        gte(glEntries.periodKey, histKey),
      ),
    );
  type GlHistRow = (typeof glHist)[number];
  const scored: { score: number; g: GlHistRow }[] = [];
  for (const g of glHist) {
    if (!g.ref) continue;
    const sim = nameOverlap(toks, nameTokens(g.description ?? ""));
    const exact = Math.abs(signedOf(g) - inflow) <= 0.005;
    if (sim < 0.5 && !exact) continue;
    // The periodKey nudge breaks ties toward the most recent booking — a
    // payee booked every month should cite last month, not November.
    scored.push({ score: sim * 2 + (exact ? 1 : 0) + g.periodKey / 1e7, g });
  }
  scored.sort((a, b) => b.score - a.score);
  const picks = scored.slice(0, 3);

  // Pool B, step 2: fetch the full batches, so the OTHER side of each
  // entry is in hand.
  const glKey = (g: { entity: string; ref: string; periodKey: number }) =>
    `${g.entity}|${g.ref}|${g.periodKey}`;
  const wantBatch = new Map<string, GlHistRow>();
  for (const { g } of picks) wantBatch.set(glKey(g), g);
  const batchKeys = [...wantBatch.values()];
  const batchLines = batchKeys.length
    ? await db
        .select({
          account: glEntries.account,
          entity: glEntries.entity,
          periodKey: glEntries.periodKey,
          description: glEntries.description,
          ref: glEntries.ref,
          job: glEntries.job,
          debit: glEntries.debit,
          credit: glEntries.credit,
        })
        .from(glEntries)
        .where(
          and(
            eq(glEntries.isOpening, false),
            or(
              ...batchKeys.map((k) =>
                and(
                  eq(glEntries.entity, k.entity),
                  eq(glEntries.ref, k.ref),
                  eq(glEntries.periodKey, k.periodKey),
                ),
              ),
            ),
          ),
        )
    : [];
  const batchOf = new Map<string, typeof batchLines>();
  for (const l of batchLines) {
    const arr = batchOf.get(glKey(l)) ?? [];
    arr.push(l);
    batchOf.set(glKey(l), arr);
  }

  for (const { score, g } of picks) {
    const lines = (batchOf.get(glKey(g)) ?? []).filter((l) => l.account !== acct.glAccount);
    if (!lines.length) continue;
    // Which line of the batch offsets THIS cash line? Prefer the exact
    // opposite amount (a batch can hold many checks), then a similar
    // description, then just the largest.
    const cash = signedOf(g);
    let offs = lines.filter((l) => Math.abs(signedOf(l) + cash) <= 0.005);
    if (!offs.length) {
      const gt = nameTokens(g.description ?? "");
      offs = lines.filter((l) => nameOverlap(gt, nameTokens(l.description ?? "")) >= 0.5);
    }
    if (!offs.length) {
      offs = [...lines].sort((a, b) => Math.abs(signedOf(b)) - Math.abs(signedOf(a)));
    }
    const when = g.entryDate ? iso(new Date(g.entryDate)) : String(g.periodKey);
    // The cash line names the payment ("268 06-04-2026 Procurement Advisors
    // NY LLC" — minus MRI's check-number/date prefix, which would be stale
    // in a new entry). An A/P relief line usually does not ("A/P Total
    // Payables for 06/26"), so the offset's own text is used only when it
    // shares a word with the cash line's.
    const cashDesc = (g.description ?? "").replace(/^\s*\d+\s+\d{2}-\d{2}-\d{4}\s+/, "").trim();
    for (const o of offs.slice(0, 2)) {
      const oDesc = (o.description ?? "").trim();
      const generic =
        cashDesc.length > 0 &&
        nameOverlap(nameTokens(oDesc), nameTokens(g.description ?? "")) === 0;
      cand.push({
        score,
        sug: {
          account: o.account,
          job: o.job ?? "",
          description: ((!oDesc || generic) && cashDesc ? cashDesc : oDesc).slice(0, 50),
          why: `GL ${g.ref} ${when} — "${(g.description ?? "").slice(0, 40)}" → ${o.account}`,
        },
      });
    }
  }

  // Pool C — deal accruals. A borrower's interest wire equals what was
  // accrued for that deal the month before; JLJ's wire out to a participant
  // equals the accrued payable. So: net the recent months' GL by
  // (account, job), and when a group's net matches this wire's signed
  // amount — or the bank string names the deal — offer that account AND
  // its job, with the job on the cash line too, which is how wires book
  // here. Cash accounts are excluded: a cash-to-cash match is a transfer,
  // not an accrual relief.
  {
    const glList = await listGlAccounts();
    const cashAccts = new Set(
      glList.filter((g) => g.cash && g.entity === acct.entity).map((g) => g.account),
    );
    const now = new Date();
    const key = (d: Date) => d.getFullYear() * 100 + (d.getMonth() + 1);
    const m1 = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const m2 = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    const keys = [key(now), key(m1), key(m2)];
    const accrRows = await db
      .select({
        account: glEntries.account,
        job: glEntries.job,
        periodKey: glEntries.periodKey,
        entryDate: glEntries.entryDate,
        description: glEntries.description,
        debit: glEntries.debit,
        credit: glEntries.credit,
      })
      .from(glEntries)
      .where(
        and(
          eq(glEntries.entity, acct.entity),
          eq(glEntries.isOpening, false),
          inArray(glEntries.periodKey, keys),
          ne(glEntries.job, ""),
        ),
      );
    interface Grp { account: string; job: string; periodKey: number; net: number; desc: string; at: number }
    const groups = new Map<string, Grp>();
    for (const r of accrRows) {
      if (cashAccts.has(r.account) || r.account === acct.glAccount) continue;
      const k = `${r.account}|${r.job}|${r.periodKey}`;
      const g = groups.get(k) ?? { account: r.account, job: r.job, periodKey: r.periodKey, net: 0, desc: "", at: 0 };
      g.net = Math.round((g.net + signedOf(r)) * 100) / 100;
      const at = r.entryDate ? new Date(r.entryDate).getTime() : 0;
      if (at >= g.at) {
        g.at = at;
        g.desc = r.description ?? "";
      }
      groups.set(k, g);
    }
    const mmYy = (pk: number) => `${String(pk % 100).padStart(2, "0")}/${String(Math.floor(pk / 100) % 100)}`;
    const push = (g: Grp, score: number, approx: boolean) =>
      cand.push({
        score: score + g.periodKey / 1e7,
        sug: {
          account: g.account,
          job: g.job,
          cashJob: g.job,
          description: g.desc.slice(0, 50),
          why: `accrued ${g.net.toFixed(2)} on ${g.account} · ${g.job} in ${mmYy(g.periodKey)}${approx ? " (≈ this wire)" : ""}`,
        },
      });

    // Mode 1 — the amount says which deal: same sign, same money.
    for (const g of groups.values()) {
      if (Math.abs(g.net) < 0.01 || g.net * inflow <= 0) continue;
      const diff = Math.abs(g.net - inflow);
      if (diff <= 0.01) push(g, 3.2, false);
      else if (diff <= Math.max(0.01, Math.min(100, Math.abs(inflow) * 0.01))) push(g, 2.2, true);
    }

    // Mode 2 — the bank string names the deal: an explicit job code, or a
    // deal-name token match. Rank that job's sign-aligned groups by how
    // close their nets come to this wire.
    const jobsNamed = new Set<string>((txn.name.toUpperCase().match(/B\d{5}/g) ?? []).map((j) => j));
    if (jobsNamed.size === 0) {
      const deals = (await db.select().from(jobCodes)).map((j) => ({
        dealCode: j.code,
        dealName: j.name,
      }));
      const seenDeal = new Set<string>();
      for (const d of deals) {
        if (!d.dealName || seenDeal.has(d.dealCode)) continue;
        seenDeal.add(d.dealCode);
        if (nameOverlap(toks, nameTokens(d.dealName)) >= 0.5) jobsNamed.add(d.dealCode);
        if (jobsNamed.size >= 2) break;
      }
    }
    for (const job of jobsNamed) {
      const aligned = [...groups.values()]
        .filter((g) => g.job === job && Math.abs(g.net) >= 0.01 && g.net * inflow > 0)
        .sort((a, b) => Math.abs(a.net - inflow) - Math.abs(b.net - inflow));
      for (const g of aligned.slice(0, 2)) {
        const rel = Math.abs(g.net - inflow) / Math.max(1, Math.abs(inflow));
        push(g, 1.6 + 0.5 / (1 + rel * 10), Math.abs(g.net - inflow) > 0.01);
      }
    }

    // Amex payments clear against the Amex card accounts — the rule is the
    // controller's, and it outranks inference.
    if (/(^|[^a-z])(amex|american express)([^a-z]|$)/i.test(txn.name)) {
      const amex = glList
        .filter((g) => g.entity === acct.entity && /amex/i.test(g.name) && g.account !== acct.glAccount)
        .sort((a, b) => {
          // A literal exchange/clearing account leads if one exists.
          const ax = /exchange/i.test(a.name) ? 0 : 1;
          const bx = /exchange/i.test(b.name) ? 0 : 1;
          return ax - bx || a.account.localeCompare(b.account);
        });
      amex.forEach((g, i) =>
        cand.push({
          score: 5 - i * 0.01,
          sug: {
            account: g.account,
            job: "",
            description: "",
            why: `Amex payment → ${g.account} ${g.name}`,
          },
        }),
      );
    }
  }

  // Rank, drop the cash account itself, dedupe by account+job, cap 3.
  cand.sort((a, b) => b.score - a.score);
  const out: BookSuggestion[] = [];
  const seen = new Set<string>();
  for (const c of cand) {
    if (!c.sug.account || c.sug.account === acct.glAccount) continue;
    const k = `${c.sug.account}|${c.sug.job}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c.sug);
    if (out.length >= 3) break;
  }
  return out;
}

// ---------- mapping + item management ----------

export async function updatePlaidAccountMapping(
  accountId: string,
  patch: Partial<{ glAccount: string; offsetAccount: string; ignored: boolean; entity: string; nickname: string }>,
): Promise<void> {
  const db = await getDb();
  await db
    .update(plaidAccounts)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(plaidAccounts.accountId, accountId));
}

export async function removePlaidItem(itemId: string): Promise<void> {
  const db = await getDb();
  // Try to invalidate the token at Plaid too; local removal must not depend
  // on it (the token may already be dead).
  const [item] = await db.select().from(plaidItems).where(eq(plaidItems.itemId, itemId));
  if (item) {
    try {
      await plaid("/item/remove", { access_token: item.accessToken });
    } catch {
      // token already invalid — fine
    }
  }
  const accounts = await db.select().from(plaidAccounts).where(eq(plaidAccounts.itemId, itemId));
  for (const a of accounts) {
    await db.delete(plaidTxns).where(eq(plaidTxns.accountId, a.accountId));
  }
  await db.delete(plaidAccounts).where(eq(plaidAccounts.itemId, itemId));
  await db.delete(plaidItems).where(eq(plaidItems.itemId, itemId));
}

export interface GlAccountRow {
  entity: string;
  account: string;
  name: string;
  cash: boolean;
}

/** The accounts the ledger actually carries, PER ENTITY, for the mapping
 *  pickers — so nobody types a number by hand and no picker offers an
 *  account that entity does not have. `cash` marks the 10xx/11xx cash
 *  accounts, which is what a bank account can BE; anything can be an
 *  offset. */
export async function listGlAccounts(entity?: string): Promise<GlAccountRow[]> {
  const db = await getDb();
  const rows = await db
    .selectDistinct({
      entity: glEntries.entity,
      account: glEntries.account,
      name: glEntries.accountName,
    })
    .from(glEntries)
    .where(entity ? eq(glEntries.entity, entity) : undefined)
    .orderBy(glEntries.account);
  const seen = new Map<string, GlAccountRow>();
  for (const r of rows) {
    const key = `${r.entity}|${r.account}`;
    if (seen.has(key)) continue;
    seen.set(key, {
      entity: r.entity,
      account: r.account,
      name: r.name ?? "",
      cash: /^1[01]/.test(r.account) || /cash/i.test(r.name ?? ""),
    });
  }
  // Accounts added on the COA & Job Codes page (or its chart upload) ahead
  // of their first posting. Once the ledger carries an account, its own row
  // has already claimed the key above and the reference row is inert.
  const added = await db
    .select()
    .from(coaAccounts)
    .where(entity ? eq(coaAccounts.entity, entity) : undefined);
  for (const extra of added) {
    const key = `${extra.entity}|${extra.account}`;
    if (!seen.has(key)) {
      seen.set(key, {
        entity: extra.entity,
        account: extra.account,
        name: extra.name,
        cash: /^1[01]/.test(extra.account) || /cash/i.test(extra.name),
      });
    }
  }
  return [...seen.values()].sort((a, b) => a.account.localeCompare(b.account));
}

export interface JobCodeRow {
  code: string;
  name: string;
}

/** Every job code with its deal name — the workbook's Lookup_Jobs, plus
 *  names off the Deals inputs, plus any code the ledger carries that
 *  neither list knows (name blank rather than guessed). Powers the job
 *  pickers, searchable by code AND name — nobody remembers that Raleigh
 *  is B25101. */
export async function listJobCodes(): Promise<JobCodeRow[]> {
  const db = await getDb();
  const byCode = new Map<string, string>();
  // The COA & Job Codes page's rows: new codes, and name overrides — the
  // controller's word beats the embedded workbook list.
  const table = await db.select().from(jobCodes);
  for (const j of table) byCode.set(j.code, j.name);
  const ledger = await db
    .selectDistinct({ job: glEntries.job })
    .from(glEntries)
    .where(ne(glEntries.job, ""));
  for (const r of ledger) if (!byCode.has(r.job)) byCode.set(r.job, "");
  return [...byCode.entries()]
    .map(([code, name]) => ({ code, name }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Mark a bank line as already booked (or undo it). The reconciliation
 *  escape hatch: an AP check hits the bank days after the GL entry was cut,
 *  so amount+date matching cannot find it and never will. */
export async function setManualBooked(
  txnId: string,
  booked: boolean,
  note = "",
): Promise<{ ok: boolean; message: string }> {
  const db = await getDb();
  const [txn] = await db.select().from(plaidTxns).where(eq(plaidTxns.txnId, txnId));
  if (!txn) return { ok: false, message: "Transaction not found." };
  await db
    .update(plaidTxns)
    .set({
      manualBooked: booked,
      manualNote: booked ? note.slice(0, 120) : "",
      manualAt: booked ? new Date() : null,
    })
    .where(eq(plaidTxns.txnId, txnId));
  return { ok: true, message: booked ? "Marked booked." : "Cleared flag removed." };
}

// ---------- booking ----------

export interface BookLineInput {
  account: string;
  job: string;
  description: string;
  amount: number; // GL sign: DR positive
}

/** Book a bank line as a full entry: the cash side is fixed by the bank (the
 *  one thing not up for debate), and the caller supplies the offset lines —
 *  one, or several to split a payment across jobs and accounts. Date and
 *  memo are editable because an AP check's GL date is not its bank date. */
export async function bookCashTxnDetailed(
  txnId: string,
  input: { date?: string; memo?: string; cashJob?: string; lines: BookLineInput[] },
): Promise<{ ok: boolean; message: string }> {
  const db = await getDb();
  const [txn] = await db.select().from(plaidTxns).where(eq(plaidTxns.txnId, txnId));
  if (!txn) return { ok: false, message: "Transaction not found." };
  if (txn.pending) return { ok: false, message: "Still pending at the bank — book it once it posts." };
  const [acct] = await db.select().from(plaidAccounts).where(eq(plaidAccounts.accountId, txn.accountId));
  if (!acct) return { ok: false, message: "Bank account not found." };
  if (!acct.glAccount) return { ok: false, message: "Map this bank account to a GL cash account first." };
  if (txn.jeId != null) {
    const [existing] = await db.select().from(journalEntries).where(eq(journalEntries.id, txn.jeId));
    if (existing) return { ok: false, message: `Already drafted as ${existing.ref}.` };
  }

  const lines = input.lines
    .map((l) => ({
      account: l.account.trim().split(" ")[0],
      job: l.job.trim(),
      description: l.description.trim().slice(0, 50),
      amount: Math.round(l.amount * 100) / 100,
    }))
    .filter((l) => l.account && l.amount !== 0);
  if (!lines.length) return { ok: false, message: "Add at least one offset line with an account and an amount." };

  // The cash account offsetting itself with the same job is a no-op that
  // reads as booked — the exact failure this page exists to prevent. A
  // different job is a legitimate reclass and passes.
  const cashJobNorm = input.cashJob?.trim() ?? "";
  const noop = lines.find((l) => l.account === acct.glAccount && l.job === cashJobNorm);
  if (noop) {
    return {
      ok: false,
      message: `${noop.account} is this bank account's own cash account — pick the account the money is for (or give the lines different jobs for a reclass).`,
    };
  }

  const cash = Math.round(-txn.amount * 100) / 100; // Plaid: positive = outflow
  const offsetSum = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  // The split must consume the whole bank movement — a half-booked cash line
  // is worse than none, because it looks done.
  if (Math.abs(cash + offsetSum) > 0.005) {
    return {
      ok: false,
      message: `Lines are out by ${(cash + offsetSum).toFixed(2)} — they must total ${(-cash).toFixed(2)}.`,
    };
  }

  const dateStr = (input.date || txn.date).slice(0, 10);
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return { ok: false, message: `Bad date: ${dateStr}` };
  // A mistyped year ("0026") would trigger a full period bootstrap —
  // checklist seeding, deal discovery — for a month that will never exist.
  // Refuse it in milliseconds instead.
  if (y < 2020 || y > 2035) {
    return { ok: false, message: `The GL date's year looks wrong: ${dateStr}` };
  }
  const pid = `${y}-${String(m).padStart(2, "0")}`;

  const shown = acct.nickname || acct.name;
  const label = acct.mask ? `${shown} …${acct.mask}` : shown;
  const memo = (input.memo || `Cash — ${label} ${m}/${d}`).slice(0, 120);
  const cashDesc = (input.memo || txn.name).slice(0, 50);
  const jeId = await createJe(
    pid,
    memo,
    [
      { account: acct.glAccount, job: input.cashJob?.trim() ?? "", description: cashDesc, amount: cash },
      ...lines,
    ],
    { entryDate: new Date(y, m - 1, d), entity: acct.entity || DEFAULT_ENTITY },
  );
  await db.update(plaidTxns).set({ jeId }).where(eq(plaidTxns.txnId, txnId));
  return {
    ok: true,
    message: `Drafted on ${acct.entity || DEFAULT_ENTITY} — ${lines.length + 1} lines, review on Bookings.`,
  };
}

// ---------- diagnostics (/api/version?check=plaid) ----------

/** What the feed can see, without ever exposing a token. */
export async function plaidDiagnostics(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {
    env: process.env.PLAID_ENV ?? "(default: production)",
    clientId: process.env.PLAID_CLIENT_ID ? "set" : "MISSING",
    secret: process.env.PLAID_SECRET ? "set" : "MISSING",
    enabled: plaidEnabled(),
  };
  try {
    const db = await getDb();
    const [items, accounts] = await Promise.all([
      db.select().from(plaidItems),
      db.select().from(plaidAccounts),
    ]);
    const n = await db.select({ c: sql<number>`count(*)::int` }).from(plaidTxns);
    out.items = items.map((i) => ({
      institution: i.institution,
      lastSync: toIso(i.lastSyncedAt),
      hasCursor: Boolean(i.cursor),
    }));
    out.accounts = accounts.map((a) => ({
      name: `${a.nickname || a.name}${a.mask ? ` …${a.mask}` : ""}`,
      bankName: a.name,
      officialName: a.officialName || "(none)",
      entity: a.entity,
      hidden: a.ignored,
      gl: a.glAccount || "(unmapped)",
      offset: a.offsetAccount || "(none)",
      balance: a.balanceCurrent,
      balanceAt: toIso(a.balanceAt),
    }));
    out.txnCount = Number(n[0]?.c ?? 0);
  } catch (e) {
    out.dbError = e instanceof Error ? e.message : String(e);
  }
  try {
    const feed = await getCashFeed(30);
    out.feed = { rows: feed.txns.length, counts: feed.counts, lastSync: feed.lastSync };
  } catch (e) {
    out.feedError = e instanceof Error ? `${e.message}` : String(e);
  }
  return out;
}

// ---------- mapping a bank login's accounts to entity + GL cash account ----------

/** An account's GL accounts, for validating a mapping server-side. */
export async function glAccountsFor(entity: string): Promise<GlAccountRow[]> {
  if (!entity) return [];
  return listGlAccounts(entity);
}

/** Where a mapping suggestion came from — shown on the chip. */
export type MappingSource = "epiq" | "gl-name" | "gl-activity";

/** A proposed entity (+ GL cash account) for one bank account. Offered with
 *  a one-click "Use"; never applied on its own. */
export interface MappingSuggestion {
  entity: string;
  /** "" = entity-only: the evidence names the entity, but no GL cash
   *  account it names exists on that entity's books. */
  glAccount: string;
  glName: string;
  source: MappingSource;
  label: string;
  why: string;
  /** One clear winner from a trusted source — eligible for "Apply all". */
  confident: boolean;
}

interface SeedRow {
  entity: string;
  bank: string;
  mask: string;
  accountName: string;
  gl: string;
}

// EPIQ's bank-account map (exported once, no balances): the other system
// already knows which entity and GL account most of these accounts belong
// to. Plaid account_ids differ between apps, so matching is bank + mask.
const EPIQ_MAP = SEED as SeedRow[];

// "Bank of America, N.A." / "BOA" / "Bank of America" → one key.
const BANK_STOP = new Set([
  "bank", "banks", "na", "n", "a", "the", "of", "co", "company", "corp", "inc", "fsb",
  "national", "association", "financial", "group", "trust", "usa", "us",
]);
const BANK_ALIAS: Record<string, string> = {
  boa: "america",
  bofa: "america",
  "jpmorgan chase": "chase",
  "jp morgan chase": "chase",
  nycb: "new york community",
};
export function normBank(s: string): string {
  const raw = s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (BANK_ALIAS[raw]) return BANK_ALIAS[raw];
  // "City National Bank of Florida" keeps "national"-less "city florida":
  // stop words go, the distinctive words stay.
  const words = raw.split(" ").filter((w) => w && !BANK_STOP.has(w));
  const key = words.join(" ");
  return BANK_ALIAS[key] ?? key;
}
function sameBank(a: string, b: string): boolean {
  const x = normBank(a);
  const y = normBank(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // "ocean" ↔ "oceanfirst", "webster" ↔ "webster", "chase" ↔ "jpmorgan chase"
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  if (s.length >= 4 && l.startsWith(s)) return true;
  const lw = new Set(l.split(" "));
  return s.split(" ").every((w) => lw.has(w)) && s.length >= 4;
}
const sameMask = (a: string, b: string) =>
  /^\d+$/.test(a) && /^\d+$/.test(b) && Number(a) === Number(b);

/** EPIQ records for a Plaid account: same bank + mask; several → the one(s)
 *  whose account name best overlaps the bank's names for it. */
function epiqMatches(institution: string, mask: string, names: string[]): { rows: SeedRow[]; tie: boolean } {
  if (!mask) return { rows: [], tie: false };
  const hits = EPIQ_MAP.filter((r) => r.entity && sameMask(r.mask, mask) && sameBank(r.bank, institution));
  if (hits.length <= 1) return { rows: hits, tie: false };
  const mine = nameTokens(names.join(" "));
  const scored = hits.map((r) => ({ r, s: r.accountName ? nameOverlap(nameTokens(r.accountName), mine) : 0 }));
  const best = Math.max(...scored.map((x) => x.s));
  const top = scored.filter((x) => x.s === best).map((x) => x.r);
  // Two records that agree on entity + GL are one answer, not a tie.
  const distinct = new Set(top.map((r) => `${r.entity}|${r.gl}`));
  return { rows: top, tie: distinct.size > 1 };
}

/**
 * Suggested entity + GL cash account for each unmapped (or given) bank
 * account, best evidence first:
 *   1. EPIQ's map (bank + mask), validated against the entity's GL;
 *   2. a 10xx/11xx GL account whose name carries the mask (and ideally the
 *      bank's name);
 *   3. a GL cash account whose recent postings match this account's bank
 *      transactions to the cent within a few days.
 * Advisory: the page asks for these when the mapping panel opens; nothing
 * here writes.
 */
export async function suggestAccountMappings(accountIds?: string[]): Promise<Record<string, MappingSuggestion[]>> {
  const db = await getDb();
  const [items, accounts, gl, ents] = await Promise.all([
    db.select().from(plaidItems),
    db.select().from(plaidAccounts),
    listGlAccounts(),
    getEntities(),
  ]);
  const known = new Set(ents.map((e) => e.code));
  const instOf = new Map(items.map((i) => [i.itemId, i.institution]));
  const targets = accounts.filter((a) =>
    accountIds ? accountIds.includes(a.accountId) : !a.ignored && (!a.entity || !a.glAccount),
  );
  if (!targets.length) return {};

  const glKey = new Map(gl.map((g) => [`${g.entity}|${g.account}`, g]));
  const cashGl = gl.filter((g) => g.cash);
  // A GL cash account another live bank account already uses is a weak
  // suggestion for this one — skip it outside EPIQ (which says so itself).
  const taken = new Map(
    accounts
      .filter((a) => !a.ignored && a.entity && a.glAccount)
      .map((a) => [`${a.entity}|${a.glAccount}`, a.nickname || a.name]),
  );

  // Recent bank lines of the targets, for the activity match.
  const since = new Date();
  since.setDate(since.getDate() - 90);
  const sinceStr = iso(since);
  const sinceKey = since.getFullYear() * 100 + (since.getMonth() + 1);
  const ids = targets.map((a) => a.accountId);
  const bankLines = await db
    .select({ accountId: plaidTxns.accountId, date: plaidTxns.date, amount: plaidTxns.amount })
    .from(plaidTxns)
    .where(and(inArray(plaidTxns.accountId, ids), gte(plaidTxns.date, sinceStr), eq(plaidTxns.pending, false)));
  const amounts = [...new Set(bankLines.map((t) => Math.round(Math.abs(t.amount) * 100) / 100))].filter((n) => n > 0);
  const glHits = amounts.length
    ? await db
        .select({
          entity: glEntries.entity,
          account: glEntries.account,
          entryDate: glEntries.entryDate,
          periodKey: glEntries.periodKey,
          debit: glEntries.debit,
          credit: glEntries.credit,
        })
        .from(glEntries)
        .where(
          and(
            or(sql`${glEntries.account} like '10%'`, sql`${glEntries.account} like '11%'`),
            eq(glEntries.isOpening, false),
            gte(glEntries.periodKey, sinceKey),
            or(inArray(glEntries.debit, amounts), inArray(glEntries.credit, amounts)),
          ),
        )
    : [];

  const out: Record<string, MappingSuggestion[]> = {};
  for (const a of targets) {
    const inst = instOf.get(a.itemId) ?? "";
    const list: MappingSuggestion[] = [];
    const seen = new Set<string>();
    const push = (s: MappingSuggestion) => {
      const k = `${s.entity}|${s.glAccount}`;
      if (seen.has(k)) return;
      seen.add(k);
      list.push(s);
    };

    // 1. EPIQ
    const ep = epiqMatches(inst, a.mask, [a.name, a.officialName]);
    for (const r of ep.rows) {
      if (!known.has(r.entity)) continue; // an entity this ledger doesn't carry
      const g = r.gl ? glKey.get(`${r.entity}|${r.gl}`) : undefined;
      const usedBy = g ? taken.get(`${r.entity}|${g.account}`) : undefined;
      push({
        entity: r.entity,
        glAccount: g?.account ?? "",
        glName: g?.name ?? "",
        source: "epiq",
        label: "from EPIQ",
        why:
          `EPIQ maps ${r.bank} …${r.mask}${r.accountName ? ` (${r.accountName})` : ""} to ${r.entity}` +
          (r.gl ? ` ${r.gl}` : "") +
          (r.gl && !g ? ` — but ${r.entity}'s GL has no ${r.gl}, so only the entity is offered` : "") +
          (!r.gl ? " (no GL account on record there)" : "") +
          (ep.tie ? " · EPIQ has more than one record for this bank + mask" : "") +
          (usedBy ? ` · already used by “${usedBy}”` : ""),
        confident: !ep.tie,
      });
    }

    // 2. GL account names carrying the mask
    if (a.mask && a.mask.length >= 3) {
      const re = new RegExp(`(^|[^0-9])0*${Number(a.mask)}([^0-9]|$)`);
      const named = cashGl.filter((g) => re.test(g.name) && !taken.has(`${g.entity}|${g.account}`));
      const bankWord = normBank(inst).split(" ")[0] ?? "";
      const withBank = named.filter((g) => bankWord && g.name.toLowerCase().includes(bankWord));
      const pick = withBank.length ? withBank : named;
      if (pick.length && pick.length <= 3) {
        for (const g of pick) {
          push({
            entity: g.entity,
            glAccount: g.account,
            glName: g.name,
            source: "gl-name",
            label: "GL name",
            why: `${g.entity} ${g.account} is named “${g.name}” — it carries …${a.mask}${withBank.length ? ` and ${inst}` : ""}`,
            confident: false,
          });
        }
      }
    }

    // 3. GL cash activity matching this account's bank lines
    const mine = bankLines.filter((t) => t.accountId === a.accountId);
    if (mine.length >= 3) {
      const score = new Map<string, Set<number>>();
      mine.forEach((t, i) => {
        const inflow = Math.round(-t.amount * 100) / 100;
        const tt = new Date(`${t.date}T00:00:00Z`).getTime();
        for (const g of glHits) {
          const signed = Math.round(((g.debit ?? 0) - (g.credit ?? 0)) * 100) / 100;
          if (Math.abs(signed - inflow) > 0.005) continue;
          if (g.entryDate && Math.abs(new Date(g.entryDate).getTime() - tt) > 6 * 86_400_000) continue;
          const k = `${g.entity}|${g.account}`;
          if (!score.has(k)) score.set(k, new Set());
          score.get(k)!.add(i);
        }
      });
      const ranked = [...score.entries()]
        .map(([k, s]) => ({ k, n: s.size }))
        .filter((x) => !taken.has(x.k))
        .sort((x, y) => y.n - x.n);
      const best = ranked[0];
      // Good evidence only: several lines, a fair share of them, and a
      // clear lead over the runner-up.
      if (best && best.n >= 3 && best.n / mine.length >= 0.3 && (!ranked[1] || best.n >= ranked[1].n * 2)) {
        const g = glKey.get(best.k);
        if (g) {
          push({
            entity: g.entity,
            glAccount: g.account,
            glName: g.name,
            source: "gl-activity",
            label: "GL activity",
            why: `${best.n} of ${mine.length} recent bank lines match postings on ${g.entity} ${g.account} (same amount, within 6 days)`,
            confident: false,
          });
        }
      }
    }
    if (list.length) out[a.accountId] = list.slice(0, 4);
  }
  return out;
}

/** Stored mappings, for the server actions' validation (no Plaid call). */
export async function listPlaidAccountMappings(): Promise<
  { accountId: string; mask: string; entity: string; glAccount: string; offsetAccount: string }[]
> {
  const db = await getDb();
  return db
    .select({
      accountId: plaidAccounts.accountId,
      mask: plaidAccounts.mask,
      entity: plaidAccounts.entity,
      glAccount: plaidAccounts.glAccount,
      offsetAccount: plaidAccounts.offsetAccount,
    })
    .from(plaidAccounts);
}
