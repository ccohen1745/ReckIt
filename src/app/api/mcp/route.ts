import { config } from "@/lib/config";
import { CORS, json, preflight } from "@/lib/mcp/http";
import { baseUrl, DEV_EMAIL, verifyAccessToken, type McpIdentity } from "@/lib/mcp/oauth";
import { handleMessage } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/mcp — the Claude connector (Model Context Protocol, Streamable
// HTTP). Add `${APP_BASE_URL}/api/mcp` as a custom connector in Claude; it
// signs the user in through ReckIt's normal sign-in and then acts as them.
//
// Auth: a bearer token minted by the app's own OAuth endpoints. A request
// without a valid one gets 401 + a pointer to the discovery document, which is
// what makes an MCP client start (or restart) the sign-in. The proxy does not
// guard this path — the token is the guard, and verifying it re-checks the
// app_users allowlist on every request. In local dev (Supabase unset) a
// request with no token runs as the dev identity, like the rest of the app.

async function identify(req: Request): Promise<McpIdentity | null> {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  if (m) return verifyAccessToken(m[1].trim());
  if (!config.authEnabled) return { email: DEV_EMAIL, clientId: "local-dev", connectionId: null };
  return null;
}

function unauthorized(req: Request): Response {
  const meta = `${baseUrl(req)}/.well-known/oauth-protected-resource`;
  return json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Sign in required." } },
    401,
    { "WWW-Authenticate": `Bearer resource_metadata="${meta}"` },
  );
}

export async function POST(req: Request) {
  const who = await identify(req);
  if (!who) return unauthorized(req);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Body is not valid JSON." } }, 400);
  }

  if (Array.isArray(body)) {
    if (body.length > 20) {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "At most 20 messages per batch." } }, 400);
    }
    const replies = [];
    for (const m of body) {
      const r = await handleMessage(m, who);
      if (r) replies.push(r);
    }
    return replies.length ? json(replies) : new Response(null, { status: 202, headers: CORS });
  }
  const reply = await handleMessage(body as never, who);
  return reply ? json(reply) : new Response(null, { status: 202, headers: CORS });
}

// No server-initiated stream and no sessions to end: the spec's answer for
// both is 405.
const notAllowed = () => new Response(null, { status: 405, headers: { Allow: "POST, OPTIONS", ...CORS } });

export async function GET(req: Request) {
  // An unauthenticated GET is how some clients probe for the auth challenge.
  if (!(await identify(req))) return unauthorized(req);
  return notAllowed();
}
export const DELETE = notAllowed;
export const OPTIONS = preflight;
