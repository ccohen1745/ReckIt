import { baseUrl, MCP_PATH, SCOPE } from "@/lib/mcp/oauth";
import { json, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

// RFC 9728 — where an MCP client learns which authorization server guards
// /api/mcp. Clients ask for both the bare path and the resource-suffixed one
// (/.well-known/oauth-protected-resource/api/mcp); the catch-all answers both.
export function GET(req: Request) {
  const base = baseUrl(req);
  return json({
    resource: `${base}${MCP_PATH}`,
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
    scopes_supported: [SCOPE],
    resource_name: "ReckIt",
  });
}

export const OPTIONS = preflight;
