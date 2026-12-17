/** A same-site path to send someone to after sign-in, or the fallback.
 *  Refuses anything a browser could read as another origin: "//host",
 *  "/\host" (browsers treat "\" as "/"), and control characters. */
export function safeNext(p: string | null | undefined, fallback = "/"): string {
  if (!p || !p.startsWith("/") || p.startsWith("//")) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(p)) return fallback;
  return p;
}
