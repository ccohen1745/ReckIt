import { exchangeCode, OAuthError, refreshTokens } from "@/lib/mcp/oauth";
import { json, preflight } from "@/lib/mcp/http";

// POST /api/mcp/oauth/token — authorization_code (with PKCE) and
// refresh_token grants. Public clients: no secret; the code verifier and the
// single-use, rotating refresh token are the proof.
export async function POST(req: Request) {
  let p: URLSearchParams;
  try {
    const type = req.headers.get("content-type") ?? "";
    p = type.includes("application/json")
      ? new URLSearchParams(
          Object.entries((await req.json()) as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]),
        )
      : new URLSearchParams(await req.text());
  } catch {
    return json({ error: "invalid_request", error_description: "Unreadable request body." }, 400);
  }
  const get = (k: string) => p.get(k) ?? "";
  try {
    const grant = get("grant_type");
    if (grant === "authorization_code") {
      return json(
        await exchangeCode({
          code: get("code"),
          clientId: get("client_id"),
          redirectUri: get("redirect_uri"),
          codeVerifier: get("code_verifier"),
        }),
      );
    }
    if (grant === "refresh_token") {
      return json(await refreshTokens({ refreshToken: get("refresh_token"), clientId: get("client_id") }));
    }
    return json({ error: "unsupported_grant_type", error_description: `Unsupported grant: ${grant || "(none)"}` }, 400);
  } catch (e) {
    if (e instanceof OAuthError) return json({ error: e.code, error_description: e.message }, e.status);
    console.error("mcp token failed:", e);
    return json({ error: "server_error", error_description: "Token request failed." }, 500);
  }
}

export const OPTIONS = preflight;
