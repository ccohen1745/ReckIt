// Server-side error telemetry. Production RSC errors reach the browser as an
// opaque digest; THIS hook sees the real error first and writes one compact
// line to the function logs — so "digest: 1825963044" in a screenshot can be
// matched to an actual message, stack, and route in Vercel's logs instead of
// being unknowable.

export function register(): void {
  // Nothing to set up — onRequestError below is the point.
}

export function onRequestError(
  err: unknown,
  request: { path?: string; url?: string; method?: string },
  context: { routerKind?: string; routePath?: string; routeType?: string },
): void {
  const e = err as { message?: string; digest?: string; code?: string; stack?: string };
  console.error(
    "[app-error]",
    JSON.stringify({
      digest: e?.digest ?? null,
      code: e?.code ?? null,
      message: e?.message ?? String(err),
      path: request?.path ?? request?.url ?? null,
      method: request?.method ?? null,
      route: context?.routePath ?? null,
      kind: context?.routeType ?? context?.routerKind ?? null,
      stack: (e?.stack ?? "").split("\n").slice(0, 5).join(" | "),
    }),
  );
}
