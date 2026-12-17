import "server-only";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "../db";
import { config } from "../config";
import type { EntityInfo } from "../entities";
import { getEntities } from "../entity-service";
import { getOverview } from "../overview";
import { activePeriod, FIRST_PERIOD, latestPeriod, mriPeriod, parsePeriodId, periodId } from "../period";
import { safePid } from "../ui";
import { isAdmin } from "../users";
import { accountEntries, trialBalance } from "../statements";
import { refsPosted, searchGl } from "../gl-search";
import { jeCents, listJes, type Je } from "../je/service";
import {
  bookCashTxnDetailed,
  getCashFeed,
  listGlAccounts,
  listJobCodes,
  plaidEnabled,
  setManualBooked,
  suggestForTxn,
  type CashTxnRow,
} from "../plaid";

// The Claude connector's tools. Each handler calls the SAME service function
// the screen calls — there is no second implementation of any rule here, so a
// guard the Cash & Banks page enforces (lines must total the bank movement,
// no booking a pending line, no booking twice) is enforced for Claude by the
// same line of code.
//
// The verbs stay distinct everywhere: a booking is DRAFTED here, APPROVED and
// EXPORTED (as an MRI upload file) by a person in the app, and POSTED only by
// MRI when that file is uploaded. Nothing here approves, exports or posts.

export interface ToolCtx {
  email: string;
  /** True in local dev (auth off) and for app_users admins. */
  admin: boolean;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  /** Changes app state. Write calls are audit-logged. */
  write?: boolean;
  handler: (args: never, ctx: ToolCtx) => Promise<unknown>;
}

/** A refusal the caller should read, not a crash. */
export class ToolError extends Error {}

function def<S extends z.ZodObject>(
  t: Omit<ToolDef, "input" | "handler"> & {
    input: S;
    handler: (args: z.infer<S>, ctx: ToolCtx) => Promise<unknown>;
  },
): ToolDef {
  return t as unknown as ToolDef;
}

// ---------- shared argument shapes ----------

const zPeriod = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM, e.g. 2026-09")
  .optional()
  .describe(
    "Accounting period as YYYY-MM. Omit for the active close month (the prior calendar month until the 16th, ET).",
  );
const ENTITY_HELP =
  "MRI entity: its code (e.g. L0605) or a unique part of its name. There are many entities — use list_entities to find one.";
const zEntity = z.string().trim().min(1).max(120).describe(ENTITY_HELP);
const zAccount = z.string().trim().min(1).max(20).describe("MRI GL account number, e.g. 1035-0000.");
const zTxnId = z.string().trim().min(1).max(200).describe("Bank transaction id (txnId from list_bank_transactions).");

// ---------- helpers ----------

const r2 = (n: number) => Math.round(n * 100) / 100;
const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** Resolve an entity argument: exact code (any case), else a name / code
 *  fragment that matches exactly one entity. Ambiguity is refused with the
 *  candidates, never guessed. */
async function resolveEntityArg(arg: string): Promise<EntityInfo> {
  const list = await getEntities();
  const a = arg.trim().toLowerCase();
  const exact = list.find((e) => e.code.toLowerCase() === a) ?? list.find((e) => e.name.toLowerCase() === a);
  if (exact) return exact;
  const hits = list.filter((e) => e.code.toLowerCase().includes(a) || e.name.toLowerCase().includes(a));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new ToolError(`No entity matches "${arg}". Use list_entities to search.`);
  const shown = hits.slice(0, 15).map((e) => `${e.code}${e.name ? ` (${e.name})` : ""}`);
  throw new ToolError(
    `"${arg}" matches ${hits.length} entities: ${shown.join(", ")}${hits.length > 15 ? ", …" : ""}. Pass the exact code.`,
  );
}

/** A period the app covers, or a refusal — silently answering about a
 *  different month would be a wrong answer. */
function openPeriod(p?: string): string {
  if (!p) return periodId(activePeriod());
  parsePeriodId(p);
  if (safePid(p) !== p) {
    throw new ToolError(
      `Period ${p} is out of range — the app covers ${periodId(FIRST_PERIOD)} through ${periodId(latestPeriod())}.`,
    );
  }
  return p;
}

/** "2026-06" or "06/26" → 202606 (the GL's period_key). */
function toKey(s?: string): number | undefined {
  if (!s) return undefined;
  const iso = /^(\d{4})-(\d{2})$/.exec(s);
  if (iso) return Number(iso[1]) * 100 + Number(iso[2]);
  const mri = /^(\d{2})\/(\d{2})$/.exec(s);
  if (mri) return (2000 + Number(mri[2])) * 100 + Number(mri[1]);
  throw new ToolError(`Bad period "${s}" — use YYYY-MM.`);
}

function txnView(t: CashTxnRow) {
  return {
    txnId: t.txnId,
    date: t.date,
    name: t.name,
    amount: r2(t.inflow),
    status: t.status,
    detail: t.detail,
    pending: t.pending,
    entity: t.entity,
    accountId: t.accountId,
    account: t.accountLabel,
    glCashAccount: t.glAccount,
    defaultOffset: t.defaultOffset || null,
    glMatch: t.match ?? null,
    receipts: (t.receipts ?? []).map((x) => ({ id: x.id, name: x.name, type: x.mime, bytes: x.size })),
  };
}

function jeView(j: Je) {
  const debits = j.lines.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
  const netCents = j.lines.reduce((s, l) => s + jeCents(l.amount), 0);
  return {
    id: j.id,
    ref: j.ref,
    status: j.status,
    period: j.period,
    entity: j.entity,
    date: isoDate(j.entryDate),
    memo: j.memo,
    debits: r2(debits),
    net: netCents / 100,
    balanced: netCents === 0,
    lines: j.lines.map((l) => ({
      account: l.account,
      job: l.job,
      description: l.description,
      amount: r2(l.amount),
    })),
  };
}

const refreshCash = () => {
  revalidatePath("/cash");
  revalidatePath("/entries");
  revalidatePath("/");
};

/** Plaid reports positive = money out; the app and this connector use the GL
 *  sign (positive = cash in). */
async function txnRow(txnId: string) {
  const db = await getDb();
  const [txn] = await db.select().from(schema.plaidTxns).where(eq(schema.plaidTxns.txnId, txnId));
  if (!txn) throw new ToolError(`No bank transaction ${txnId}.`);
  const [acct] = await db
    .select()
    .from(schema.plaidAccounts)
    .where(eq(schema.plaidAccounts.accountId, txn.accountId));
  return { txn, acct: acct ?? null, inflow: r2(-txn.amount) };
}

function mustOk(r: { ok: boolean; message: string }) {
  if (!r.ok) throw new ToolError(r.message || "Refused.");
  return r;
}

// ---------- the tools ----------

export const TOOLS: ToolDef[] = [
  // ===== orientation =====
  def({
    name: "get_overview",
    title: "Overview",
    description:
      "Start here. Who you are acting as, how current the GL is (last MRI export load), the active period, cash per GL by " +
      "entity (accounts 1000–1099, debit-positive), monthly GL activity, entities missing opening balances, the number of " +
      "draft bookings, and — when the bank feed is connected — bank balances and open (unbooked) transactions by entity.",
    input: z.object({}),
    handler: async (_a, ctx) => {
      const o = await getOverview();
      return {
        actingAs: ctx.email,
        role: ctx.admin ? "admin" : "member",
        activePeriod: periodId(activePeriod()),
        latestPeriod: periodId(latestPeriod()),
        bankFeedConnected: plaidEnabled(),
        gl: o.gl,
        cashGl: r2(o.cashGl),
        cashByEntity: o.cashByEntity.map((c) => ({ ...c, cash: r2(c.cash) })),
        monthlyActivity: o.months.map((m) => ({
          period: `${String(m.key).slice(0, 4)}-${String(m.key).slice(4)}`,
          entries: m.entries,
          debitVolume: r2(m.volume),
        })),
        entitiesMissingOpeningBalances: o.missingOpening,
        draftBookings: o.drafts,
        bank: o.bank && {
          ...o.bank,
          balance: r2(o.bank.balance),
          openByEntity: o.bank.openByEntity.map((x) => ({ ...x, amount: r2(x.amount) })),
        },
      };
    },
  }),
  def({
    name: "list_entities",
    title: "Find entities",
    description:
      "Search the MRI entities (there can be hundreds) by code or name. Returns code + display name. Omit query to list them all (up to limit).",
    input: z.object({
      query: z.string().trim().max(120).optional().describe("Part of an entity code or name, case-insensitive."),
      limit: z.number().int().min(1).max(1000).optional().describe("Max rows (default 100)."),
    }),
    handler: async ({ query, limit }) => {
      const all = await getEntities();
      const q = (query ?? "").toLowerCase();
      const hits = q ? all.filter((e) => e.code.toLowerCase().includes(q) || e.name.toLowerCase().includes(q)) : all;
      const n = limit ?? 100;
      return { total: hits.length, entities: hits.slice(0, n), truncated: hits.length > n };
    },
  }),

  // ===== ledger (read-only, from the MRI export) =====
  def({
    name: "get_trial_balance",
    title: "Trial balance",
    description:
      "An entity's trial balance for a period, from the MRI GL export. GL sign: debit positive, credit negative. " +
      "balance = MRI's balance for balance-sheet accounts / fiscal-YTD activity for P&L accounts; activity = this period; " +
      "priorBalance = the same measure one period earlier. Zero rows are left out unless include_zero.",
    input: z.object({
      entity: zEntity,
      period: zPeriod,
      include_zero: z.boolean().optional(),
    }),
    handler: async ({ entity, period, include_zero }) => {
      const e = await resolveEntityArg(entity);
      const pid = openPeriod(period);
      const rows = await trialBalance(pid, e.code);
      const nz = (n: number) => Math.abs(n) >= 0.005;
      const kept = include_zero ? rows : rows.filter((r) => nz(r.balance) || nz(r.activity) || nz(r.priorBalance));
      return {
        entity: e.code,
        entityName: e.name,
        period: pid,
        mriPeriod: mriPeriod(parsePeriodId(pid)),
        accounts: kept.map((r) => ({
          account: r.account,
          name: r.name,
          priorBalance: r2(r.priorBalance),
          activity: r2(r.activity),
          balance: r2(r.balance),
          ytd: r2(r.ytd),
        })),
        totals: {
          activity: r2(rows.reduce((s, r) => s + r.activity, 0)),
          balance: r2(rows.reduce((s, r) => s + r.balance, 0)),
        },
      };
    },
  }),
  def({
    name: "search_gl",
    title: "Search the GL",
    description:
      "Search the MRI general ledger across entities and periods. Results come back as complete batches (entity + REF), " +
      "every line included; hit=true marks lines that matched. Line amount = debit − credit (debit positive). " +
      "Give at least one filter. query matches REF (prefix), description, job, account number or account name.",
    input: z.object({
      query: z.string().trim().max(200).optional(),
      entity: zEntity.optional(),
      account: zAccount.optional(),
      job: z.string().trim().max(20).optional().describe("MRI job code, exact."),
      source: z.string().trim().max(10).optional().describe("MRI source code (e.g. CC, AP, CR), exact."),
      amount: z.number().optional().describe("Match a debit or credit of this size (sign ignored)."),
      amount_tolerance: z.number().min(0).max(1_000_000).optional().describe("Default 0.005."),
      from_period: z.string().optional().describe("Earliest period, YYYY-MM."),
      to_period: z.string().optional().describe("Latest period, YYYY-MM."),
      limit: z.number().int().min(1).max(100).optional().describe("Max batches (default 25)."),
    }),
    handler: async (a) => {
      const entity = a.entity ? (await resolveEntityArg(a.entity)).code : undefined;
      const q = {
        q: a.query || undefined,
        account: a.account,
        job: a.job,
        src: a.source,
        entity,
        amount: a.amount,
        amountTol: a.amount_tolerance,
        fromKey: toKey(a.from_period),
        toKey: toKey(a.to_period),
        limit: a.limit ?? 25,
      };
      if (!(q.q || q.account || q.job || q.src || q.amount != null || q.fromKey || q.toKey)) {
        throw new ToolError("Give at least one filter (query, account, job, source, amount or a period range).");
      }
      const r = await searchGl(q);
      return {
        totalHits: r.totalHits,
        truncated: r.truncated,
        batches: r.batches.map((b) => ({
          entity: b.entity,
          ref: b.ref,
          source: b.src,
          periods: b.periods,
          date: isoDate(b.date),
          totalDebit: r2(b.totalDebit),
          net: r2(b.net),
          balanced: b.balanced,
          lines: b.lines.map((l) => ({
            account: l.account,
            accountName: l.accountName,
            period: l.mriPeriod,
            date: isoDate(l.entryDate),
            job: l.job,
            description: l.description,
            amount: r2(l.debit - l.credit),
            hit: l.hit,
          })),
        })),
      };
    },
  }),
  def({
    name: "get_account_entries",
    title: "Account detail",
    description:
      "Every GL line posted to one account of one entity in one period (from the MRI export). amount = debit − credit (debit positive).",
    input: z.object({ entity: zEntity, account: zAccount, period: zPeriod }),
    handler: async ({ entity, account, period }) => {
      const e = await resolveEntityArg(entity);
      const pid = openPeriod(period);
      const lines = await accountEntries(pid, account, e.code);
      return {
        entity: e.code,
        entityName: e.name,
        account,
        period: pid,
        count: lines.length,
        net: r2(lines.reduce((s, l) => s + l.debit - l.credit, 0)),
        lines: lines.slice(0, 1000).map((l) => ({
          date: isoDate(l.entryDate),
          source: l.src,
          ref: l.ref,
          job: l.job,
          description: l.description,
          amount: r2(l.debit - l.credit),
        })),
        truncated: lines.length > 1000,
      };
    },
  }),
  def({
    name: "list_gl_accounts",
    title: "Chart of accounts",
    description:
      "GL accounts each entity's ledger carries (plus accounts added on the COA page). cash=true marks cash accounts (10xx/11xx). " +
      "Use it to pick valid offset accounts before book_bank_transaction — an entity can only book to its own accounts.",
    input: z.object({
      entity: zEntity.optional(),
      query: z.string().trim().max(100).optional().describe("Part of an account number or name."),
      cash_only: z.boolean().optional(),
      limit: z.number().int().min(1).max(2000).optional().describe("Max rows (default 300)."),
    }),
    handler: async ({ entity, query, cash_only, limit }) => {
      const code = entity ? (await resolveEntityArg(entity)).code : null;
      const q = (query ?? "").toLowerCase();
      const rows = (await listGlAccounts()).filter(
        (r) =>
          (!code || r.entity === code) &&
          (!cash_only || r.cash) &&
          (!q || r.account.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)),
      );
      const n = limit ?? 300;
      return { total: rows.length, accounts: rows.slice(0, n), truncated: rows.length > n };
    },
  }),
  def({
    name: "list_job_codes",
    title: "Job codes",
    description: "MRI job codes with their names, searchable by code or name. Jobs go on booking lines (optional).",
    input: z.object({
      query: z.string().trim().max(100).optional(),
      limit: z.number().int().min(1).max(2000).optional().describe("Max rows (default 200)."),
    }),
    handler: async ({ query, limit }) => {
      const q = (query ?? "").toLowerCase();
      const rows = (await listJobCodes()).filter(
        (j) => !q || j.code.toLowerCase().includes(q) || j.name.toLowerCase().includes(q),
      );
      const n = limit ?? 200;
      return { total: rows.length, jobs: rows.slice(0, n), truncated: rows.length > n };
    },
  }),

  // ===== bank feed =====
  def({
    name: "get_bank_accounts",
    title: "Bank accounts",
    description:
      "Connected bank accounts (Plaid) with their mapping: entity, GL cash account, default offset account, ignored flag, " +
      "and the bank's balances (bank sign: current balance as the bank reports it). An account with no glAccount is unmapped " +
      "and its transactions cannot be booked until someone maps it on Cash & Banks.",
    input: z.object({ entity: zEntity.optional() }),
    handler: async ({ entity }) => {
      if (!plaidEnabled()) return { connected: false, accounts: [] };
      const code = entity ? (await resolveEntityArg(entity)).code : null;
      const feed = await getCashFeed(1);
      const accounts = feed.accounts.filter((a) => !code || a.entity === code);
      return {
        connected: true,
        lastSync: feed.lastSync,
        accounts: accounts.map((a) => ({
          accountId: a.accountId,
          institution: a.institution,
          name: a.name,
          officialName: a.officialName,
          mask: a.mask,
          subtype: a.subtype,
          entity: a.entity,
          glAccount: a.glAccount || null,
          offsetAccount: a.offsetAccount || null,
          ignored: a.ignored,
          balanceCurrent: a.balanceCurrent,
          balanceAvailable: a.balanceAvailable,
          balanceAt: a.balanceAt,
        })),
      };
    },
  }),
  def({
    name: "list_bank_transactions",
    title: "Bank transactions",
    description:
      "Bank-feed transactions, each matched against the GL. amount is GL-signed: positive = cash in, negative = cash out. " +
      "status: open = not in the GL and no draft yet (needs booking); drafted = a ReckIt booking exists (detail has its status/REF); " +
      "booked = matched to a GL posting; cleared = manually marked as already booked; unmapped = its bank account has no GL cash account.",
    input: z.object({
      entity: zEntity.optional(),
      status: z.enum(["open", "drafted", "booked", "cleared", "unmapped"]).optional(),
      days: z.number().int().min(1).max(365).optional().describe("Look-back window in days (default 30)."),
      account_id: z.string().optional().describe("Only this bank account (accountId from get_bank_accounts)."),
      query: z.string().trim().max(100).optional().describe("Part of the bank description."),
      limit: z.number().int().min(1).max(1000).optional().describe("Max rows (default 200)."),
      has_receipt: z.boolean().optional().describe("true = only lines with a receipt attached; false = only lines missing one."),
    }),
    handler: async ({ entity, status, days, account_id, query, limit, has_receipt }) => {
      if (!plaidEnabled()) return { connected: false, transactions: [] };
      const code = entity ? (await resolveEntityArg(entity)).code : null;
      const feed = await getCashFeed(days ?? 30);
      const q = (query ?? "").toLowerCase();
      const scoped = feed.txns.filter(
        (t) =>
          (!code || t.entity === code) &&
          (!account_id || t.accountId === account_id) &&
          (!q || t.name.toLowerCase().includes(q)) &&
          (has_receipt == null || (t.receipts?.length ?? 0) > 0 === has_receipt),
      );
      const counts = { open: 0, drafted: 0, booked: 0, cleared: 0, unmapped: 0 };
      for (const t of scoped) counts[t.status]++;
      const rows = scoped.filter((t) => !status || t.status === status);
      const n = limit ?? 200;
      return {
        connected: true,
        days: feed.days,
        lastSync: feed.lastSync,
        counts,
        total: rows.length,
        transactions: rows.slice(0, n).map(txnView),
        truncated: rows.length > n,
      };
    },
  }),
  def({
    name: "suggest_booking",
    title: "How was money like this booked before",
    description:
      "For one bank transaction: the offset account / job / description that earlier similar entries used (drafts made in " +
      "ReckIt for the same payee, and matching GL history). Advisory — confirm with the user before booking. " +
      "Also returns offsetsMustTotal: the sum the booking's offset lines must equal (the opposite of the cash movement).",
    input: z.object({ txn_id: zTxnId }),
    handler: async ({ txn_id }) => {
      const { txn, acct, inflow } = await txnRow(txn_id);
      return {
        txnId: txn.txnId,
        date: txn.date,
        name: txn.name,
        amount: inflow,
        entity: acct?.entity ?? "",
        glCashAccount: acct?.glAccount || null,
        defaultOffset: acct?.offsetAccount || null,
        offsetsMustTotal: r2(-inflow),
        suggestions: await suggestForTxn(txn_id),
      };
    },
  }),

  // ===== bookings (drafts made in ReckIt) =====
  def({
    name: "list_bookings",
    title: "Bookings",
    description:
      "Journal entries drafted in ReckIt for a period (optionally one entity). status: Draft → Approved → Exported (an MRI " +
      "upload file was produced). landedInGl=true when an exported batch's REF has since appeared in the MRI GL export, i.e. " +
      "MRI posted it. Line amounts are signed: debit positive, credit negative; a booking must net to zero.",
    input: z.object({
      period: zPeriod,
      entity: zEntity.optional(),
      status: z.enum(["Draft", "Approved", "Exported"]).optional(),
    }),
    handler: async ({ period, entity, status }) => {
      const pid = openPeriod(period);
      const code = entity ? (await resolveEntityArg(entity)).code : undefined;
      const jes = (await listJes(pid, code)).filter((j) => !status || j.status === status);
      const exported = jes.filter((j) => j.status === "Exported");
      const landed = await refsPosted(exported.map((j) => ({ ref: j.ref, entity: j.entity })));
      return {
        period: pid,
        count: jes.length,
        bookings: jes.map((j) => ({
          ...jeView(j),
          ...(j.status === "Exported" ? { landedInGl: landed.has(j.ref.toUpperCase()) } : {}),
        })),
      };
    },
  }),

  // ===== writes =====
  def({
    name: "book_bank_transaction",
    title: "Draft the booking for a bank transaction",
    description:
      "Create a DRAFT journal entry for one bank transaction, exactly as the Book button on Cash & Banks does. The cash line is " +
      "fixed by the bank (the account's GL cash account, amount = the cash movement); you supply the offset line(s) — one, or " +
      "several to split. Offset amounts are GL-signed (debit positive, credit negative) and must total the opposite of the cash " +
      "movement (see offsetsMustTotal from suggest_booking): money OUT of $100 → offsets total +100 (e.g. expense debit); money " +
      "IN of $100 → offsets total −100. Accounts must exist on the bank account's entity (list_gl_accounts). Creates a Draft only — " +
      "a person approves and exports it in ReckIt; nothing is posted to MRI. Confirm accounts and amounts with the user first.",
    input: z.object({
      txn_id: zTxnId,
      lines: z
        .array(
          z.object({
            account: zAccount,
            job: z.string().trim().max(20).optional().describe("MRI job code, or omit for none."),
            description: z.string().trim().max(50).optional().describe("Line description (MRI caps it at 50 characters)."),
            amount: z.number().refine((n) => n !== 0, "Amount cannot be zero.").describe("Signed: debit positive, credit negative."),
          }),
        )
        .min(1)
        .max(50),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
        .optional()
        .describe("GL date, if different from the bank date (sets the period)."),
      memo: z.string().trim().max(120).optional(),
      cash_job: z.string().trim().max(20).optional().describe("Job on the cash line, when the deal's cash carries one."),
    }),
    write: true,
    handler: async ({ txn_id, lines, date, memo, cash_job }) => {
      const { txn, acct } = await txnRow(txn_id);
      if (!acct?.glAccount) {
        throw new ToolError("This bank account is not mapped to a GL cash account yet — map it on Cash & Banks first.");
      }
      // The page's pickers only offer the entity's own accounts and known job
      // codes; a model can type anything, so the same limits are checked here.
      const known = new Set(
        (await listGlAccounts()).filter((r) => r.entity === acct.entity).map((r) => r.account),
      );
      const badAcct = lines.map((l) => l.account).filter((a) => !known.has(a));
      if (badAcct.length) {
        throw new ToolError(
          `Not an account on ${acct.entity}'s ledger: ${[...new Set(badAcct)].join(", ")}. Use list_gl_accounts with entity ${acct.entity}.`,
        );
      }
      const jobsUsed = [...lines.map((l) => l.job ?? ""), cash_job ?? ""].filter(Boolean);
      if (jobsUsed.length) {
        const jobs = new Set((await listJobCodes()).map((j) => j.code));
        const badJob = jobsUsed.filter((j) => !jobs.has(j));
        if (badJob.length) throw new ToolError(`Unknown job code: ${[...new Set(badJob)].join(", ")}. Use list_job_codes.`);
      }
      const r = mustOk(
        await bookCashTxnDetailed(txn_id, {
          date: date ?? "",
          memo: memo ?? "",
          cashJob: cash_job ?? "",
          lines: lines.map((l) => ({
            account: l.account,
            job: l.job ?? "",
            description: l.description || txn.name.slice(0, 50),
            amount: l.amount,
          })),
        }),
      );
      refreshCash();
      const db = await getDb();
      const [after] = await db.select().from(schema.plaidTxns).where(eq(schema.plaidTxns.txnId, txn_id));
      let booking = null;
      if (after?.jeId != null) {
        const [je] = await db.select().from(schema.journalEntries).where(eq(schema.journalEntries.id, after.jeId));
        if (je) booking = { id: je.id, ref: je.ref, status: je.status, period: je.period, entity: je.entity };
      }
      return { ok: true, message: r.message, booking };
    },
  }),
  def({
    name: "mark_bank_transaction_cleared",
    title: "Mark a bank transaction as already booked",
    description:
      "Flag a bank transaction as already in the GL when amount+date matching cannot find it (e.g. an AP check that cleared " +
      "days after its GL date). It then shows as 'cleared'. Reversible with undo_bank_transaction_cleared. No entry is drafted.",
    input: z.object({
      txn_id: zTxnId,
      note: z.string().trim().max(120).optional().describe("Why — e.g. the GL REF or check number it matches."),
    }),
    write: true,
    handler: async ({ txn_id, note }) => {
      await txnRow(txn_id);
      const r = mustOk(await setManualBooked(txn_id, true, note ?? ""));
      refreshCash();
      return r;
    },
  }),
  def({
    name: "undo_bank_transaction_cleared",
    title: "Undo a manual clear",
    description: "Remove the 'cleared' (already booked) flag from a bank transaction, so it is matched against the GL again.",
    input: z.object({ txn_id: zTxnId }),
    write: true,
    handler: async ({ txn_id }) => {
      await txnRow(txn_id);
      const r = mustOk(await setManualBooked(txn_id, false, ""));
      refreshCash();
      return r;
    },
  }),
];

export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export async function ctxFor(email: string): Promise<ToolCtx> {
  return { email, admin: !config.authEnabled || (await isAdmin(email)) };
}
