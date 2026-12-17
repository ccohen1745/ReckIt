import { AUTHORIZE_PATH, baseUrl, REGISTER_PATH, SCOPE, TOKEN_PATH } from "@/lib/mcp/oauth";
import { json, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

// RFC 8414 authorization-server metadata for the Claude connector.
export function GET(req: Request) {
  const base = baseUrl(req);
  return json({
    issuer: base,
    authorization_endpoint: `${base}${AUTHORIZE_PATH}`,
    token_endpoint: `${base}${TOKEN_PATH}`,
    registration_endpoint: `${base}${REGISTER_PATH}`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
  });
}

export const OPTIONS = preflight;
