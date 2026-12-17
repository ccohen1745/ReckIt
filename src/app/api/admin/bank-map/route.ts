import { NextRequest, NextResponse } from "next/server";
import { bearerIs } from "@/lib/cron-auth";
import { applyEpiqBankMap } from "@/lib/epiq-bank-map";

// Fill in unmapped bank accounts from EPIQ's mappings (INGEST_TOKEN).
// POST = dry run; POST ?apply=1 = write. Never overwrites a ReckIt mapping.
export async function POST(req: NextRequest) {
  if (!bearerIs(req, process.env.INGEST_TOKEN)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const apply = req.nextUrl.searchParams.get("apply") === "1";
  try {
    const r = await applyEpiqBankMap(apply);
    return NextResponse.json({ ok: true, applied: apply, ...r });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
