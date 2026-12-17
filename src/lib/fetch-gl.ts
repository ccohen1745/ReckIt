import "server-only";

// Fetch a GL export from a short-lived download link (the connector hands
// the scheduled task a presigned URL; the task passes it on, because the
// 20 MB file is far over Vercel's ~4.5 MB request-body limit).
//
// SSRF guard: https only, no redirects, and the host must end in one of
// GL_FETCH_HOSTS (comma-separated; default: Composio's file storage).

const MAX_BYTES = 150 * 1024 * 1024;

function allowedHosts(): string[] {
  return (process.env.GL_FETCH_HOSTS ?? "r2.cloudflarestorage.com")
    .split(",")
    .map((h) => h.trim().toLowerCase().replace(/^\.+/, ""))
    .filter(Boolean);
}

export function checkGlUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("url is not a valid URL");
  }
  if (u.protocol !== "https:") throw new Error("url must be https");
  if (u.username || u.password) throw new Error("url must not carry credentials");
  const host = u.hostname.toLowerCase();
  const ok = allowedHosts().some((h) => host === h || host.endsWith(`.${h}`));
  if (!ok) throw new Error(`url host ${host} is not in GL_FETCH_HOSTS`);
  return u;
}

export async function fetchGlFile(raw: string): Promise<Buffer> {
  const u = checkGlUrl(raw);
  const res = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(120_000) });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) throw new Error(`download too large: ${declared} bytes`);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error("download too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
