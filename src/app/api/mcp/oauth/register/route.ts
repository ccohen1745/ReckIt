import { OAuthError, registerClient } from "@/lib/mcp/oauth";
import { json, preflight } from "@/lib/mcp/http";

// POST /api/mcp/oauth/register — dynamic client registration (RFC 7591).
// Open by design: registering grants nothing. A client only gets a token once
// a signed-in, allowlisted user approves it on the consent screen.
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "invalid_client_metadata", error_description: "Body must be JSON." }, 400);
  }
  try {
    const c = await registerClient(body);
    return json(
      {
        client_id: c.clientId,
        client_name: c.name,
        redirect_uris: c.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        client_id_issued_at: Math.floor(Date.now() / 1000),
      },
      201,
    );
  } catch (e) {
    if (e instanceof OAuthError) return json({ error: e.code, error_description: e.message }, e.status);
    console.error("mcp register failed:", e);
    return json({ error: "server_error", error_description: "Registration failed." }, 500);
  }
}

export const OPTIONS = preflight;
