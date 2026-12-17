import { NextRequest, NextResponse } from "next/server";

// GET /api/version — which build is live (public: commit only).
// ?check=db | gl | plaid — diagnostics, signed-in users only (they name the
// last GL load, ingest settings and bank mappings, never figures or secrets).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const sha = process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? null;
  const base = {
    app: "reckit",
    sha: sha ? sha.slice(0, 7) : "unknown",
    message: (process.env.RAILWAY_GIT_COMMIT_MESSAGE ?? process.env.VERCEL_GIT_COMMIT_MESSAGE)?.split("\n")[0] ?? null,
    env: process.env.RAILWAY_ENVIRONMENT_NAME ?? process.env.VERCEL_ENV ?? "local",
    region: process.env.RAILWAY_REPLICA_REGION ?? process.env.VERCEL_REGION ?? "local",
  };
  const check = req.nextUrl.searchParams.get("check");
  if (!check) return NextResponse.json(base);

  const { auth } = await import("@/auth");
  if (!(await auth())) return NextResponse.json({ ...base, error: "Sign in to run checks" }, { status: 401 });
  const { errorChain } = await import("@/lib/db");

  if (check === "db") {
    const out: Record<string, string> = {};
    const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? "";
    try {
      const u = new URL(url);
      out.endpoint = `${u.hostname}:${u.port || "5432"}`;
      out.pooled = u.port === "6543" || u.hostname.includes("pooler") ? "yes" : "NO (use the 6543 pooler URL)";
    } catch {
      out.endpoint = url ? "unparseable" : "not set (local PGlite)";
    }
    const t0 = Date.now();
    try {
      const { getDb } = await import("@/lib/db");
      const { sql } = await import("drizzle-orm");
      const db = await getDb();
      const c = await db.execute(sql`SELECT COUNT(*)::int AS n FROM gl_entries`);
      const rows = (Array.isArray(c) ? c : ((c as { rows?: unknown[] }).rows ?? [])) as { n?: number }[];
      out.glEntries = `${rows[0]?.n ?? "?"} rows in ${Date.now() - t0}ms`;
    } catch (e) {
      out.error = `after ${Date.now() - t0}ms: ${errorChain(e)}`;
    }
    return NextResponse.json({ ...base, db: out });
  }

  if (check === "gl") {
    const out: Record<string, unknown> = {};
    try {
      const { latestGlRefresh } = await import("@/lib/service");
      const { storageEnabled } = await import("@/lib/supabase/storage");
      const r = await latestGlRefresh();
      out.lastLoad = r
        ? { file: r.sourceFile, entries: r.entryCount, at: r.refreshedAt, label: r.period }
        : null;
      out.ingestToken = process.env.INGEST_TOKEN ? "set" : "NOT SET (the morning task cannot load the GL)";
      out.fetchHosts = process.env.GL_FETCH_HOSTS ?? "(default: r2.cloudflarestorage.com)";
      out.browserUpload = storageEnabled() ? "Supabase Storage" : "direct to the app";
    } catch (e) {
      out.error = errorChain(e);
    }
    return NextResponse.json({ ...base, gl: out });
  }

  if (check === "plaid") {
    try {
      const { plaidDiagnostics } = await import("@/lib/plaid");
      return NextResponse.json({ ...base, plaid: await plaidDiagnostics() });
    } catch (e) {
      return NextResponse.json({ ...base, plaid: { error: errorChain(e) } });
    }
  }
  return NextResponse.json({ ...base, error: `unknown check ${check}` }, { status: 400 });
}
