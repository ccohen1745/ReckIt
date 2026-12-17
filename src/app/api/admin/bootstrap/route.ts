import { NextRequest, NextResponse } from "next/server";
import { bearerIs } from "@/lib/cron-auth";
import { bootstrapAdmin } from "@/lib/supabase/admin";

// One-time setup of the first admin's password (INGEST_TOKEN required). Only
// works while the AUTH_ADMIN_EMAIL account has never signed in.
export async function POST(req: NextRequest) {
  if (!bearerIs(req, process.env.INGEST_TOKEN)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await bootstrapAdmin()) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
