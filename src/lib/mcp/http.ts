// Shared response helpers for the connector's machine-facing endpoints.
//
// CORS is wide open on purpose: these endpoints authenticate with a bearer
// token (or are public discovery documents) and never read cookies, so an
// origin check would protect nothing — while browser-based MCP clients need
// the headers to connect at all.
export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  "Access-Control-Max-Age": "86400",
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS, ...headers },
  });
}

export const preflight = () => new Response(null, { status: 204, headers: CORS });
