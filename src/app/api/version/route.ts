import { NextRequest, NextResponse } from "next/server";

// GET /api/version — which build is live (public: commit only).
// ?check=db | gl | plaid — diagnostics, signed-in users only (they name the
// mailbox, recent subject lines and bank mappings, never figures or secrets).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA ?? null;
  const base = {
    app: "reckit",
    sha: sha ? sha.slice(0, 7) : "unknown",
    message: process.env.VERCEL_GIT_COMMIT_MESSAGE?.split("\n")[0] ?? null,
    env: process.env.VERCEL_ENV ?? "local",
    region: process.env.VERCEL_REGION ?? "local",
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
      const { config } = await import("@/lib/config");
      out.dataMode = config.dataMode;
      out.glEmailSubject = process.env.GL_EMAIL_SUBJECT ?? "(default: MRI GL)";
      out.mailbox = process.env.GRAPH_MAILBOX ?? "(unset)";
      const { getDataSource } = await import("@/lib/datasource");
      const ds = await getDataSource();
      const files = await ds.listGlExports();
      out.files = files.map((f) => `${f.name} (${f.modified?.toISOString?.() ?? "?"})`).slice(0, 5);
      const scan = (ds as { lastScan?: unknown }).lastScan;
      if (scan) out.scan = scan;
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
