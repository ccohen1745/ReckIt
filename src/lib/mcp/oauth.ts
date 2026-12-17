import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, lt, notInArray, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import { config } from "../config";
import { isAllowed } from "../users";

const { mcpClients, mcpAuthCodes, mcpTokens, mcpAudit } = schema;

// OAuth 2.1 for the Claude connector — the app is the authorization server for
// one resource, its own MCP endpoint.
//
// The shape is the one MCP clients (claude.ai, Claude Code, Claude Desktop)
// expect: discovery documents under /.well-known, dynamic client registration,
// authorization code + PKCE (S256, public clients), rotating refresh tokens.
//
// WHO someone is still comes from Supabase Auth: the consent screen at
// /oauth/authorize needs the normal sign-in, so a token can only ever be
// minted for a signed-in, allowlisted user — and every request re-checks the
// allowlist, so removing a user on Settings cuts their connector off too.

const ACCESS_TTL_MS = 60 * 60_000; // 1 hour
const REFRESH_TTL_MS = 60 * 24 * 60 * 60_000; // 60 days, sliding with each refresh
const CODE_TTL_MS = 5 * 60_000;

export const MCP_PATH = "/api/mcp";
export const AUTHORIZE_PATH = "/oauth/authorize";
export const TOKEN_PATH = "/api/mcp/oauth/token";
export const REGISTER_PATH = "/api/mcp/oauth/register";

/** The identity local dev runs as, where Supabase is off and the app is open. */
export const DEV_EMAIL = "dev@localhost";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const randomToken = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;

/** The app's public origin, for every absolute URL the connector hands out
 *  (discovery documents, the issuer, redirects). APP_BASE_URL pins it —
 *  behind the Vercel pass-through the request's own origin is the Railway
 *  backend. Host / X-Forwarded-* headers are never trusted. Same rule as
 *  publicOrigin() in lib/public-url.ts, for a plain Request. */
export function baseUrl(req: Request): string {
  const base = process.env.APP_BASE_URL?.trim();
  if (base) {
    try {
      return new URL(base).origin;
    } catch {
      // fall through
    }
  }
  return new URL(req.url).origin;
}

export class OAuthError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

// ---------- clients ----------

const CLAUDE_HOSTS = ["claude.ai", "claude.com", ...(process.env.MCP_REDIRECT_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean)];

function validRedirect(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.username || u.password) return false;
  // Registration is open (that is what "dynamic" means), so the redirect is
  // what stops a stranger's "client" from collecting someone's consent: only
  // Claude's own callbacks, or loopback for native clients (Claude Code).
  if (u.protocol === "https:") return CLAUDE_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  if (u.protocol === "http:") return ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  return false;
}

export async function registerClient(input: {
  client_name?: unknown;
  redirect_uris?: unknown;
}): Promise<{ clientId: string; name: string; redirectUris: string[] }> {
  const uris = Array.isArray(input.redirect_uris) ? input.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 10 || uris.some((u) => u.length > 500 || !validRedirect(u))) {
    throw new OAuthError(
      "invalid_redirect_uri",
      "redirect_uris must be 1–10 Claude callback URLs (claude.ai / claude.com) or http loopback URLs.",
    );
  }
  const name = String(input.client_name ?? "").trim().slice(0, 80) || "MCP client";
  const clientId = `reckit_${randomBytes(16).toString("hex")}`;
  const db = await getDb();
  // Registration is open by design (that is what "dynamic" means), so sweep
  // registrations that never completed a sign-in rather than let them pile up.
  await db
    .delete(mcpClients)
    .where(
      and(
        lt(mcpClients.createdAt, new Date(Date.now() - 24 * 60 * 60_000)),
        notInArray(mcpClients.clientId, db.select({ c: mcpTokens.clientId }).from(mcpTokens)),
      ),
    )
    .catch(() => {});
  await db.insert(mcpClients).values({ clientId, name, redirectUris: JSON.stringify(uris) });
  return { clientId, name, redirectUris: uris };
}

export async function getClient(
  clientId: string,
): Promise<{ clientId: string; name: string; redirectUris: string[] } | null> {
  if (!clientId) return null;
  const db = await getDb();
  const [row] = await db.select().from(mcpClients).where(eq(mcpClients.clientId, clientId));
  if (!row) return null;
  let redirectUris: string[] = [];
  try {
    redirectUris = JSON.parse(row.redirectUris) as string[];
  } catch {
    // unreadable row — treated as a client with no valid redirect
  }
  return { clientId: row.clientId, name: row.name, redirectUris };
}

/** Loopback redirects may use any port (RFC 8252 §7.3): native clients pick
 *  an ephemeral one per run. Everything else must match exactly. */
export function redirectAllowed(registered: string[], uri: string): boolean {
  if (registered.includes(uri)) return true;
  try {
    const u = new URL(uri);
    if (u.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return false;
    return registered.some((r) => {
      const ru = new URL(r);
      return ru.protocol === "http:" && ru.hostname === u.hostname && ru.pathname === u.pathname;
    });
  } catch {
    return false;
  }
}

// ---------- authorization code ----------

export interface AuthorizeParams {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
}

/** Validate an authorization request. Throws when the client or redirect is
 *  not trustworthy — in which case the caller must NOT redirect anywhere. */
export async function checkAuthorizeRequest(p: {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
}): Promise<{ params: AuthorizeParams; clientName: string }> {
  const client = await getClient(p.client_id ?? "");
  if (!client) throw new OAuthError("invalid_client", "Unknown client — reconnect from Claude to register again.");
  const redirectUri = p.redirect_uri ?? "";
  if (!redirectAllowed(client.redirectUris, redirectUri)) {
    throw new OAuthError("invalid_request", "The redirect address does not match the one this client registered.");
  }
  if (p.response_type !== "code") throw new OAuthError("unsupported_response_type", "Only the authorization-code flow is supported.");
  if (!p.code_challenge || (p.code_challenge_method ?? "S256") !== "S256") {
    throw new OAuthError("invalid_request", "PKCE with S256 is required.");
  }
  return {
    params: {
      clientId: client.clientId,
      redirectUri,
      codeChallenge: p.code_challenge,
      state: p.state ?? "",
    },
    clientName: client.name,
  };
}

export async function createAuthCode(p: AuthorizeParams, email: string): Promise<string> {
  const code = randomToken("rk_code");
  const db = await getDb();
  await db.delete(mcpAuthCodes).where(lt(mcpAuthCodes.expiresAt, new Date())).catch(() => {});
  await db.insert(mcpAuthCodes).values({
    codeHash: sha256(code),
    clientId: p.clientId,
    email: email.trim().toLowerCase(),
    redirectUri: p.redirectUri,
    codeChallenge: p.codeChallenge,
    expiresAt: new Date(Date.now() + CODE_TTL_MS),
  });
  return code;
}

// ---------- tokens ----------

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export const SCOPE = "reckit";

function freshPair() {
  const access = randomToken("rk_at");
  const refresh = randomToken("rk_rt");
  const now = Date.now();
  return {
    access,
    refresh,
    row: {
      accessHash: sha256(access),
      refreshHash: sha256(refresh),
      accessExpiresAt: new Date(now + ACCESS_TTL_MS),
      refreshExpiresAt: new Date(now + REFRESH_TTL_MS),
    },
  };
}

const respond = (access: string, refresh: string): TokenResponse => ({
  access_token: access,
  token_type: "Bearer",
  expires_in: Math.floor(ACCESS_TTL_MS / 1000),
  refresh_token: refresh,
  scope: SCOPE,
});

export async function exchangeCode(p: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<TokenResponse> {
  const db = await getDb();
  // DELETE … RETURNING makes the code single-use even under a race: only one
  // caller gets the row back.
  const [row] = await db
    .delete(mcpAuthCodes)
    .where(eq(mcpAuthCodes.codeHash, sha256(p.code)))
    .returning();
  if (!row || row.expiresAt.getTime() < Date.now()) {
    throw new OAuthError("invalid_grant", "Authorization code is invalid or expired.");
  }
  if (row.clientId !== p.clientId || row.redirectUri !== p.redirectUri) {
    throw new OAuthError("invalid_grant", "Authorization code was issued to a different client or redirect.");
  }
  const challenge = createHash("sha256").update(p.codeVerifier).digest("base64url");
  if (!p.codeVerifier || challenge !== row.codeChallenge) {
    throw new OAuthError("invalid_grant", "PKCE verification failed.");
  }
  if (config.authEnabled && !(await isAllowed(row.email))) {
    throw new OAuthError("invalid_grant", "This user no longer has access.");
  }
  const pair = freshPair();
  await db.insert(mcpTokens).values({ clientId: row.clientId, email: row.email, ...pair.row });
  return respond(pair.access, pair.refresh);
}

export async function refreshTokens(p: { refreshToken: string; clientId: string }): Promise<TokenResponse> {
  const db = await getDb();
  const pair = freshPair();
  // One conditional UPDATE: rotation and the validity check are the same
  // statement, so a refresh token can be spent exactly once.
  const [row] = await db
    .update(mcpTokens)
    .set(pair.row)
    .where(
      and(
        eq(mcpTokens.refreshHash, sha256(p.refreshToken)),
        eq(mcpTokens.clientId, p.clientId),
        eq(mcpTokens.revoked, false),
        sql`${mcpTokens.refreshExpiresAt} > now()`,
      ),
    )
    .returning();
  if (!row) throw new OAuthError("invalid_grant", "Refresh token is invalid, expired or revoked.");
  if (config.authEnabled && !(await isAllowed(row.email))) {
    await db.update(mcpTokens).set({ revoked: true }).where(eq(mcpTokens.id, row.id));
    throw new OAuthError("invalid_grant", "This user no longer has access.");
  }
  return respond(pair.access, pair.refresh);
}

export interface McpIdentity {
  email: string;
  clientId: string;
  connectionId: number | null;
}

/** Resolve a bearer token to the user it acts for, or null. Re-checks the
 *  sign-in allowlist on every call. */
export async function verifyAccessToken(token: string): Promise<McpIdentity | null> {
  if (!token) return null;
  const db = await getDb();
  const [row] = await db.select().from(mcpTokens).where(eq(mcpTokens.accessHash, sha256(token)));
  if (!row || row.revoked || row.accessExpiresAt.getTime() < Date.now()) return null;
  if (config.authEnabled && !(await isAllowed(row.email))) return null;
  // Throttled: "last used" is a hint for the Settings card, not worth a write
  // on every tool call.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 5 * 60_000) {
    db.update(mcpTokens).set({ lastUsedAt: new Date() }).where(eq(mcpTokens.id, row.id)).catch(() => {});
  }
  return { email: row.email, clientId: row.clientId, connectionId: row.id };
}

// ---------- connections (Settings card) + audit ----------

export interface ConnectionRow {
  id: number;
  email: string;
  clientName: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date;
}

/** Live connections: not revoked, refresh window still open. Pass an email
 *  to see only that user's; omit it (admins) to see everyone's. */
export async function listConnections(email?: string): Promise<ConnectionRow[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: mcpTokens.id,
      email: mcpTokens.email,
      clientName: mcpClients.name,
      createdAt: mcpTokens.createdAt,
      lastUsedAt: mcpTokens.lastUsedAt,
      expiresAt: mcpTokens.refreshExpiresAt,
    })
    .from(mcpTokens)
    .leftJoin(mcpClients, eq(mcpClients.clientId, mcpTokens.clientId))
    .where(
      and(
        eq(mcpTokens.revoked, false),
        sql`${mcpTokens.refreshExpiresAt} > now()`,
        email ? eq(mcpTokens.email, email.trim().toLowerCase()) : undefined,
      ),
    )
    .orderBy(desc(mcpTokens.createdAt));
  return rows.map((r) => ({ ...r, clientName: r.clientName ?? "MCP client" }));
}

/** Revoke one connection. With an email, only that user's own connection
 *  can be revoked (returns false otherwise); without, any (admins). */
export async function revokeConnection(id: number, email?: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .update(mcpTokens)
    .set({ revoked: true })
    .where(and(eq(mcpTokens.id, id), email ? eq(mcpTokens.email, email.trim().toLowerCase()) : undefined))
    .returning();
  return rows.length > 0;
}

export async function recordAudit(e: {
  email: string;
  clientId: string;
  tool: string;
  args: unknown;
  ok: boolean;
  message: string;
}): Promise<void> {
  const db = await getDb();
  let args = "{}";
  try {
    args = JSON.stringify(e.args ?? {}).slice(0, 4000);
  } catch {
    // unserializable arguments — the tool name and outcome still get logged
  }
  await db.insert(mcpAudit).values({
    email: e.email,
    clientId: e.clientId,
    tool: e.tool,
    args,
    ok: e.ok,
    message: e.message.slice(0, 500),
  });
}
