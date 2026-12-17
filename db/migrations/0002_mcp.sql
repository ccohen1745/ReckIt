-- Claude connector (MCP): OAuth clients, one-time codes, per-connection
-- token rows and the write audit log. Codes and tokens are stored as SHA-256
-- hashes only.

CREATE TABLE IF NOT EXISTS mcp_clients (
  id serial PRIMARY KEY,
  client_id text NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  redirect_uris text NOT NULL DEFAULT '[]',
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_auth_codes (
  id serial PRIMARY KEY,
  code_hash text NOT NULL UNIQUE,
  client_id text NOT NULL,
  email text NOT NULL,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  expires_at timestamp NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_tokens (
  id serial PRIMARY KEY,
  client_id text NOT NULL,
  email text NOT NULL,
  access_hash text NOT NULL UNIQUE,
  refresh_hash text NOT NULL UNIQUE,
  access_expires_at timestamp NOT NULL,
  refresh_expires_at timestamp NOT NULL,
  revoked boolean NOT NULL DEFAULT false,
  last_used_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mcp_tokens_email ON mcp_tokens (email);

CREATE TABLE IF NOT EXISTS mcp_audit (
  id serial PRIMARY KEY,
  at timestamp NOT NULL DEFAULT now(),
  email text NOT NULL,
  client_id text NOT NULL DEFAULT '',
  tool text NOT NULL,
  args text NOT NULL DEFAULT '{}',
  ok boolean NOT NULL,
  message text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS mcp_audit_at ON mcp_audit (at);

ALTER TABLE mcp_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE mcp_auth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE mcp_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE mcp_audit ENABLE ROW LEVEL SECURITY;
