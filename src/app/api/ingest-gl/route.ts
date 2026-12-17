import { NextRequest, NextResponse } from "next/server";
import { ingestOrUser } from "@/lib/cron-auth";
import { auth } from "@/auth";
import { config } from "@/lib/config";
import { isAdmin } from "@/lib/users";
import { fetchGlFile } from "@/lib/fetch-gl";
import { errorChain } from "@/lib/db";
import { ingestGl } from "@/lib/service";
import { takeGlUpload } from "@/lib/supabase/storage";
import { safePid } from "@/lib/ui";

// Parsing the ~20 MB, 400k-row export and rewriting the ledger.
export const maxDuration = 300;

// POST /api/ingest-gl: replace the ledger with an MRI GL export.
//
// Auth: `Authorization: Bearer $INGEST_TOKEN` (the scheduled Claude task that
// pulls the MRI AUTOMATED EXPORT email through a connector), or a signed-in
// user (Settings > Upload GL file).
//
// Body, one of:
//   application/json     {"url": "https://…", "name": "export.xlsx", "received": "ISO time"}
//                        ReckIt downloads the file itself (host must be in GL_FETCH_HOSTS)
//   application/json     {"storagePath": "…", "name": "…"}: a browser upload already in
//                        Supabase Storage (signed-in users only)
//   multipart/form-data  field "file" (browser upload; under ~4.5 MB on Vercel)
//   anything else        the raw file bytes (under ~4.5 MB on Vercel)
export async function POST(req: NextRequest) {
  const who = await ingestOrUser(req);
  if (!who) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (who === "user" && config.authEnabled) {
    // Replacing the ledger is an admin's job.
    const me = await auth();
    if (!me?.email || !(await isAdmin(me.email))) {
      return NextResponse.json({ ok: false, error: "Admins only" }, { status: 403 });
    }
  }
  const pid = safePid(req.nextUrl.searchParams.get("p"));
  const type = req.headers.get("content-type") ?? "";
  let buf: Buffer;
  let name = req.nextUrl.searchParams.get("name") || "gl-export.xlsx";
  let modified: Date | null = new Date();

  try {
    if (type.includes("application/json")) {
      const body = (await req.json()) as {
        url?: unknown;
        storagePath?: unknown;
        name?: unknown;
        received?: unknown;
      };
      if (typeof body.name === "string" && body.name.trim()) name = body.name.trim().slice(0, 200);
      if (typeof body.received === "string" && !Number.isNaN(Date.parse(body.received))) {
        modified = new Date(body.received);
      }
      if (typeof body.url === "string") {
        buf = await fetchGlFile(body.url);
      } else if (typeof body.storagePath === "string" && who === "user") {
        buf = await takeGlUpload(body.storagePath);
      } else {
        return NextResponse.json({ ok: false, error: "JSON body needs a url" }, { status: 400 });
      }
    } else if (type.includes("multipart/form-data")) {
      const file = (await req.formData()).get("file");
      if (!(file instanceof File) || file.size === 0) {
        return NextResponse.json({ ok: false, error: "No file (multipart field 'file')" }, { status: 400 });
      }
      name = file.name || name;
      buf = Buffer.from(await file.arrayBuffer());
    } else {
      buf = Buffer.from(await req.arrayBuffer());
      if (buf.length === 0) {
        return NextResponse.json({ ok: false, error: "Empty body" }, { status: 400 });
      }
    }
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }

  try {
    const t0 = Date.now();
    const r = await ingestGl(pid, buf, { name, modified });
    return NextResponse.json({ ok: true, period: pid, ms: Date.now() - t0, ...r });
  } catch (e) {
    console.error("ingest-gl failed:", errorChain(e), e instanceof Error ? e.stack : "");
    return NextResponse.json(
      { ok: false, period: pid, error: errorChain(e) },
      { status: 500 },
    );
  }
}
