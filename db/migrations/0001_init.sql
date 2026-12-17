-- ReckIt schema. The app talks to Postgres directly (server-side, via the
-- pooler URL); nothing is exposed through the Supabase Data API, so every
-- table has RLS enabled and NO policies: anon/authenticated keys read nothing.

CREATE TABLE IF NOT EXISTS gl_refreshes (
  id serial PRIMARY KEY,
  period text NOT NULL UNIQUE,
  source_file text NOT NULL,
  source_modified timestamp,
  entry_count integer NOT NULL,
  refreshed_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gl_entries (
  id serial PRIMARY KEY,
  entity text NOT NULL DEFAULT '',
  account text NOT NULL,
  account_name text NOT NULL DEFAULT '',
  mri_period text NOT NULL,
  period_key integer NOT NULL DEFAULT 0,
  seq integer NOT NULL DEFAULT 0,
  entry_date timestamp,
  src text NOT NULL DEFAULT '',
  ref text NOT NULL DEFAULT '',
  job text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  debit double precision NOT NULL DEFAULT 0,
  credit double precision NOT NULL DEFAULT 0,
  balance double precision,
  is_opening boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS gl_entries_account ON gl_entries (account);
CREATE INDEX IF NOT EXISTS gl_entries_period ON gl_entries (mri_period);
CREATE INDEX IF NOT EXISTS gl_entries_bal ON gl_entries (entity, account, seq);
CREATE INDEX IF NOT EXISTS gl_entries_ent_period ON gl_entries (entity, period_key);
CREATE INDEX IF NOT EXISTS gl_entries_ent_job ON gl_entries (entity, job);

CREATE TABLE IF NOT EXISTS journal_entries (
  id serial PRIMARY KEY,
  period text NOT NULL,
  ref text NOT NULL,
  status text NOT NULL DEFAULT 'Draft',
  entry_date timestamp NOT NULL,
  entity text NOT NULL DEFAULT '',
  memo text NOT NULL DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id serial PRIMARY KEY,
  je_id integer NOT NULL,
  line_no integer NOT NULL,
  account text NOT NULL,
  job text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  amount double precision NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS journal_lines_je ON journal_lines (je_id);

CREATE TABLE IF NOT EXISTS plaid_items (
  id serial PRIMARY KEY,
  item_id text NOT NULL UNIQUE,
  access_token text NOT NULL,
  institution text NOT NULL DEFAULT '',
  cursor text NOT NULL DEFAULT '',
  last_synced_at timestamp,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plaid_accounts (
  id serial PRIMARY KEY,
  item_id text NOT NULL,
  account_id text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  official_name text NOT NULL DEFAULT '',
  nickname text NOT NULL DEFAULT '',
  mask text NOT NULL DEFAULT '',
  subtype text NOT NULL DEFAULT '',
  entity text NOT NULL DEFAULT '',
  gl_account text NOT NULL DEFAULT '',
  offset_account text NOT NULL DEFAULT '',
  ignored boolean NOT NULL DEFAULT false,
  balance_current double precision,
  balance_available double precision,
  balance_at timestamp,
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plaid_txns (
  id serial PRIMARY KEY,
  account_id text NOT NULL,
  txn_id text NOT NULL UNIQUE,
  date text NOT NULL,
  name text NOT NULL DEFAULT '',
  amount double precision NOT NULL DEFAULT 0,
  pending boolean NOT NULL DEFAULT false,
  je_id integer,
  manual_booked boolean NOT NULL DEFAULT false,
  manual_note text NOT NULL DEFAULT '',
  manual_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plaid_txns_account_date ON plaid_txns (account_id, date);

CREATE TABLE IF NOT EXISTS coa_accounts (
  id serial PRIMARY KEY,
  entity text NOT NULL DEFAULT '',
  account text NOT NULL,
  name text NOT NULL DEFAULT '',
  added_by text NOT NULL DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS coa_accounts_key ON coa_accounts (entity, account);

CREATE TABLE IF NOT EXISTS job_codes (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  added_by text NOT NULL DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_users (
  id serial PRIMARY KEY,
  email text NOT NULL UNIQUE,
  role text NOT NULL DEFAULT 'member',
  added_by text NOT NULL DEFAULT '',
  last_login_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS entities (
  code text PRIMARY KEY,
  name text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now()
);

ALTER TABLE gl_refreshes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gl_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE journal_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE plaid_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE plaid_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE plaid_txns ENABLE ROW LEVEL SECURITY;
ALTER TABLE coa_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE entities ENABLE ROW LEVEL SECURITY;
