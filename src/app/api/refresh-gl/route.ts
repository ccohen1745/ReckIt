import { NextRequest, NextResponse } from "next/server";
import { cronOrUser } from "@/lib/cron-auth";
import { refreshGl } from "@/lib/service";
import { safePid } from "@/lib/ui";

export const maxDuration = 300; // the GL export is several MB of xlsx

// GET/POST /api/refresh-gl — the morning GL intake: pull the newest MRI GL
// export from the mailbox and replace the ledger. Called by the cron in
// vercel.json (CRON_SECRET) and the "Refresh GL" button (signed-in user).
async function handle(req: NextRequest) {
  if (!(await cronOrUser(req))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const pid = safePid(req.nextUrl.searchParams.get("p"));
  try {
    const r = await refreshGl(pid);
    return NextResponse.json({ ok: true, period: pid, ...r });
  } catch (e) {
    console.error("refresh-gl failed:", e instanceof Error ? e.stack : e);
    return NextResponse.json(
      { ok: false, period: pid, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export const GET = handle;
export const POST = handle;
