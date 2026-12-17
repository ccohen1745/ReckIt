import { NextRequest, NextResponse } from "next/server";
import { cronOrUser } from "@/lib/cron-auth";
import { plaidEnabled, syncTransactions } from "@/lib/plaid";

export const maxDuration = 300;

// GET/POST /api/plaid/sync — pull new bank transactions and refresh stored
// balances. Run daily by the in-app scheduler (src/instrumentation.ts) and the Sync button.
// Plaid prepares history asynchronously after linking, so the scheduled sync
// is what fills a newly connected bank in.
async function handle(req: NextRequest) {
  if (!(await cronOrUser(req))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!plaidEnabled()) {
    return NextResponse.json({ ok: false, error: "Plaid env vars not set" }, { status: 400 });
  }
  try {
    const r = await syncTransactions();
    return NextResponse.json({ ok: r.errors.length === 0, ...r });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}

export const GET = handle;
export const POST = handle;
