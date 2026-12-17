import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const glRefreshes = pgTable("gl_refreshes", {
  id: serial("id").primaryKey(),
  period: text("period").notNull().unique(),
  sourceFile: text("source_file").notNull(),
  sourceModified: timestamp("source_modified"),
  entryCount: integer("entry_count").notNull(),
  refreshedAt: timestamp("refreshed_at").notNull().defaultNow(),
});

export const glEntries = pgTable(
  "gl_entries",
  {
    id: serial("id").primaryKey(),
    entity: text("entity").notNull().default(""), // L0605 | L2025 | L2031
    account: text("account").notNull(), // "1919-1500"
    accountName: text("account_name").notNull().default(""),
    mriPeriod: text("mri_period").notNull(), // "06/26"
    periodKey: integer("period_key").notNull().default(0), // 202606 — sortable
    seq: integer("seq").notNull().default(0), // file order (running balance needs it)
    entryDate: timestamp("entry_date"),
    src: text("src").notNull().default(""),
    ref: text("ref").notNull().default(""),
    job: text("job").notNull().default(""),
    description: text("description").notNull().default(""),
    debit: doublePrecision("debit").notNull().default(0),
    credit: doublePrecision("credit").notNull().default(0),
    // MRI's printed running balance — authoritative for BS balances.
    balance: doublePrecision("balance"),
    // "Opening Balance for Year" restatement row: excluded from all sums.
    isOpening: boolean("is_opening").notNull().default(false),
  },
  (t) => [
    index("gl_entries_account").on(t.account),
    index("gl_entries_period").on(t.mriPeriod),
    index("gl_entries_bal").on(t.entity, t.account, t.seq),
    index("gl_entries_ent_period").on(t.entity, t.periodKey),
  ],
);

export const journalEntries = pgTable("journal_entries", {
  id: serial("id").primaryKey(),
  period: text("period").notNull(), // "2026-07"
  ref: text("ref").notNull(), // 6-char batch code, e.g. "2AXKQS"
  status: text("status").notNull().default("Draft"), // Draft | Approved | Exported
  entryDate: timestamp("entry_date").notNull(),
  // MRI ENTITYID the batch books to. L0605 is the close entity; the workbook's
  // JE form carries a Default Entity for the odd batch that books elsewhere.
  entity: text("entity").notNull().default(""),
  memo: text("memo").notNull().default(""), // where the JE came from (generator name / manual)
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const journalLines = pgTable(
  "journal_lines",
  {
    id: serial("id").primaryKey(),
    jeId: integer("je_id").notNull(),
    lineNo: integer("line_no").notNull(),
    account: text("account").notNull(),
    job: text("job").notNull().default(""),
    description: text("description").notNull().default(""),
    amount: doublePrecision("amount").notNull().default(0), // signed: DR +, CR -
  },
  (t) => [index("journal_lines_je").on(t.jeId)],
);

export const plaidItems = pgTable("plaid_items", {
  id: serial("id").primaryKey(),
  itemId: text("item_id").notNull().unique(),
  accessToken: text("access_token").notNull(),
  institution: text("institution").notNull().default(""),
  /** transactions/sync cursor — empty string = never synced */
  cursor: text("cursor").notNull().default(""),
  lastSyncedAt: timestamp("last_synced_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const plaidAccounts = pgTable("plaid_accounts", {
  id: serial("id").primaryKey(),
  itemId: text("item_id").notNull(),
  accountId: text("account_id").notNull().unique(),
  name: text("name").notNull().default(""),
  officialName: text("official_name").notNull().default(""),
  /** The controller's own name for the account. The bank's name is whatever
   *  the bank felt like ("BUSINESS ANALYSIS"); this is what the account is
   *  actually called around here. Survives every sync — saveAccounts writes
   *  only bank-supplied columns. Blank means "use the bank's name". */
  nickname: text("nickname").notNull().default(""),
  mask: text("mask").notNull().default(""),
  subtype: text("subtype").notNull().default(""),
  /** Which MRI entity's books this bank account belongs to — one bank login
   *  can hold accounts for several entities, and the GL match must not cross
   *  them (the same 1035-xxxx number exists on more than one entity). */
  entity: text("entity").notNull().default(""),
  glAccount: text("gl_account").notNull().default(""),
  offsetAccount: text("offset_account").notNull().default(""),
  // Balances are STORED at sync time, never fetched during a page render —
  // a page must not depend on a third-party API call to paint.
  /** Not L0605's book (another entity's account at the same login) — its
   *  transactions stay out of the feed until someone un-ignores it. */
  ignored: boolean("ignored").notNull().default(false),
  balanceCurrent: doublePrecision("balance_current"),
  balanceAvailable: doublePrecision("balance_available"),
  balanceAt: timestamp("balance_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const plaidTxns = pgTable(
  "plaid_txns",
  {
    id: serial("id").primaryKey(),
    accountId: text("account_id").notNull(),
    txnId: text("txn_id").notNull().unique(),
    date: text("date").notNull(), // "YYYY-MM-DD" as Plaid reports it
    name: text("name").notNull().default(""),
    amount: doublePrecision("amount").notNull().default(0),
    pending: boolean("pending").notNull().default(false),
    jeId: integer("je_id"),
    /** "I know this is booked" — for AP checks and anything else whose GL
     *  date can't line up with the bank date, so date-window matching will
     *  never find it. Reversible; carries a note and a timestamp. */
    manualBooked: boolean("manual_booked").notNull().default(false),
    manualNote: text("manual_note").notNull().default(""),
    manualAt: timestamp("manual_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("plaid_txns_account_date").on(t.accountId, t.date)],
);

// ---------- reference data (chart of accounts + job codes) ----------
// The pickers everywhere are LEDGER-derived, which is right for accounts MRI
// already carries — and blind to a brand-new account or job until its first
// posting arrives. These two tables hold what the controller adds by hand
// (or by uploading the MRI chart export): rows the ledger doesn't know yet,
// and name overrides for job codes. Ledger rows always win once they exist.

export const coaAccounts = pgTable(
  "coa_accounts",
  {
    id: serial("id").primaryKey(),
    entity: text("entity").notNull().default(""),
    account: text("account").notNull(), // "1919-1999"
    name: text("name").notNull().default(""),
    addedBy: text("added_by").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("coa_accounts_key").on(t.entity, t.account)],
);

export const jobCodes = pgTable("job_codes", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(), // "B25101"
  name: text("name").notNull().default(""),
  addedBy: text("added_by").notNull().default(""),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const appUsers = pgTable("app_users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(), // stored lowercased
  role: text("role").notNull().default("member"), // 'admin' | 'member'
  addedBy: text("added_by").notNull().default(""),
  lastLoginAt: timestamp("last_login_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  /** MRI source code (SRC) for this user's export files; default CC. */
  src: text("src").notNull().default("CC"),
});

// ---------- Claude connector (MCP) ----------
//
// The app is its own OAuth authorization server for exactly one resource: the
// MCP endpoint at /api/mcp. Supabase Auth still proves who someone is (the
// consent screen at /oauth/authorize needs a normal sign-in); these tables
// record which MCP client they let act for them. Tokens and codes are stored
// as SHA-256 hashes only — a database read never yields a usable credential.

/** A registered MCP client (dynamic client registration, RFC 7591). Public
 *  clients only: no secret, PKCE is the proof. */
export const mcpClients = pgTable("mcp_clients", {
  id: serial("id").primaryKey(),
  clientId: text("client_id").notNull().unique(),
  name: text("name").notNull().default(""),
  redirectUris: text("redirect_uris").notNull().default("[]"), // JSON string[]
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** One-time authorization codes (5-minute life, single use). */
export const mcpAuthCodes = pgTable("mcp_auth_codes", {
  id: serial("id").primaryKey(),
  codeHash: text("code_hash").notNull().unique(),
  clientId: text("client_id").notNull(),
  email: text("email").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** One row per CONNECTION (a user's grant to a client). Refreshing rotates
 *  both hashes in place, so revoking the row ends the connection. */
export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    id: serial("id").primaryKey(),
    clientId: text("client_id").notNull(),
    email: text("email").notNull(),
    accessHash: text("access_hash").notNull().unique(),
    refreshHash: text("refresh_hash").notNull().unique(),
    accessExpiresAt: timestamp("access_expires_at").notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at").notNull(),
    revoked: boolean("revoked").notNull().default(false),
    lastUsedAt: timestamp("last_used_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("mcp_tokens_email").on(t.email)],
);

/** Every WRITE a connector makes: who, through which client, which tool,
 *  with what arguments, and how it ended. Reads are not logged. */
export const mcpAudit = pgTable(
  "mcp_audit",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at").notNull().defaultNow(),
    email: text("email").notNull(),
    clientId: text("client_id").notNull().default(""),
    tool: text("tool").notNull(),
    args: text("args").notNull().default("{}"), // JSON, truncated
    ok: boolean("ok").notNull(),
    message: text("message").notNull().default(""),
  },
  (t) => [index("mcp_audit_at").on(t.at)],
);

// Entities (MRI ENTITYIDs) the ledger carries. Rows are added automatically
// on every GL ingest; the display name is editable on Settings.
export const entities = pgTable("entities", {
  code: text("code").primaryKey(), // "L0605"
  name: text("name").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v)),
});

/** A receipt on a bank transaction (plaid_txns.txn_id). */
export const receipts = pgTable(
  "receipts",
  {
    id: serial("id").primaryKey(),
    txnId: text("txn_id").notNull(),
    name: text("name").notNull().default(""),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
    uploadedBy: text("uploaded_by").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("receipts_txn").on(t.txnId)],
);
