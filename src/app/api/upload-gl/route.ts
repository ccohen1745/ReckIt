import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { ingestGlUpload } from "@/lib/service";
import { safePid } from "@/lib/ui";

export const maxDuration = 300; // parsing ~78k rows + rewriting the ledger

// POST /api/upload-gl?p=2026-07 — ingest a GL export the controller uploads
// from the browser (multipart form, field "file"). Accepts the bare MRI
// export OR the whole close workbook — the parser finds the MRIX_GENLEDG
// sheet either way. Same parse, sanity gate, and snapshot as Refresh GL, so
// the app works even where the OneDrive wiring doesn't reach.
//
// Session-only: unlike refresh-gl there is no cron path here — an upload
// replaces the whole ledger, so it stays behind sign-in.
export async function POST(req: NextRequest) {
  if (!(await auth())) {
    return NextResponse.json({ ok: false, error: "Sign in required" }, { status: 401 });
  }

  const pid = safePid(req.nextUrl.searchParams.get("p"));
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { ok: false, error: "No file uploaded (multipart field 'file')" },
        { status: 400 },
      );
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const r = await ingestGlUpload(pid, buf, file.name);
    return NextResponse.json({ ok: true, period: pid, ...r });
  } catch (e) {
    console.error("upload-gl failed:", e instanceof Error ? e.stack : e);
    return NextResponse.json(
      { ok: false, period: pid, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
