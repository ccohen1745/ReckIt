"use client";

import { useEffect } from "react";
import Link from "next/link";

// A deploy invalidates the server-action ids and RSC payloads a tab loaded
// before it — the controller's next click then throws one of these, which
// reads as the app crashing mid-draft. A hard reload picks up the new build
// and always fixes it, so do that automatically, once. Deliberately NARROW:
// plain connectivity failures ("failed to fetch") must show the card, not
// force a reload that eats in-progress work.
const STALE_DEPLOY =
  /failed to find server action|server action .* was not found|connection closed/i;

// Production RSC errors hide the real message behind a digest — and the most
// common source of them in practice is the SAME stale-tab story (a tab from
// before a deploy fetching pages from the new build). Give those one guarded
// automatic reload too: a genuinely broken page fails again within the 30s
// window and the card stays up, so real errors still surface.
const RSC_OPAQUE = /error occurred in the Server Components render/i;

// Page-level error boundary. Without it a thrown server component takes the
// whole shell down and the app looks dead; with it the nav survives and the
// actual message is visible instead of a blank screen.
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const stale = STALE_DEPLOY.test(error.message || "");
  const opaque = RSC_OPAQUE.test(error.message || "");

  useEffect(() => {
    if (stale || opaque) {
      // Guard against a reload loop: only one automatic reload per tab per
      // 30 seconds; after that the card stays up and offers the button.
      const KEY = "jlj-stale-reload-at";
      const last = Number(sessionStorage.getItem(KEY) ?? 0);
      if (Date.now() - last < 30_000) return;
      sessionStorage.setItem(KEY, String(Date.now()));
      window.location.reload();
      return;
    }
    // Everything else gets ONE quiet retry after a beat: the commonest
    // production failure is a transient one (a pooled DB socket the platform
    // froze and the pooler killed), and a re-render a second later simply
    // works. A genuinely broken page fails again inside the 60s guard window
    // and the card stays up — real errors still surface.
    try {
      const KEY = "jlj-auto-reset-at";
      const last = Number(sessionStorage.getItem(KEY) ?? 0);
      if (Date.now() - last < 60_000) return;
      sessionStorage.setItem(KEY, String(Date.now()));
      const t = setTimeout(() => reset(), 1200);
      return () => clearTimeout(t);
    } catch {
      // sessionStorage unavailable — leave the card up
    }
  }, [stale, opaque, reset]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-7">
      <div className="mx-auto max-w-2xl space-y-4 py-10">
        <h1 className="text-xl font-semibold" style={{ color: stale ? "var(--ink)" : "var(--bad)" }}>
          {stale ? "This tab is on an old version" : "This page hit an error"}
        </h1>
        <p className="text-sm text-[var(--secondary)]">
          {stale
            ? "The app was updated while this tab was open, and the click went to a version that no longer exists. Reloading picks up the current one (this happens automatically) — the GL itself is untouched."
            : "The rest of the app still works — use the sidebar to carry on. The GL itself is untouched; nothing you were looking at was saved or changed."}
        </p>
        <pre className="overflow-x-auto rounded-lg border border-[#f0b4bc] bg-[var(--bad-bg)] p-3 text-xs text-[var(--bad)]">
          {error.message || "Unknown error"}
          {error.digest ? `\n\ndigest: ${error.digest}` : ""}
        </pre>
        <p className="text-xs text-[var(--faint)]">
          Production hides the message behind the digest —{" "}
          <a href="/api/version?check=close" className="underline">
            /api/version?check=close
          </a>{" "}
          names the failing dependency and the real error (
          <a href="/api/version?check=db" className="underline">
            ?check=db
          </a>{" "}
          for the database itself).
        </p>
        <div className="flex gap-2">
          {stale ? (
            <button onClick={() => window.location.reload()} className="btn-primary">
              Reload this tab
            </button>
          ) : (
            <button onClick={reset} className="btn-primary">
              Try again
            </button>
          )}
          <Link href="/" className="btn hover:no-underline">
            Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
