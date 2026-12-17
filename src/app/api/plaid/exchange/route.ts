import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { exchangePublicToken, plaidEnabled, syncTransactions } from "@/lib/plaid";

export const maxDuration = 120;

// POST /api/plaid/exchange {public_token, institution} — completes the Link
// flow: swaps the public token for the item's access token (stored
// server-side), pulls the account list, and runs the first transaction sync.
export async function POST(req: NextRequest) {
  if (!(await auth())) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!plaidEnabled()) {
    return NextResponse.json({ ok: false, error: "Plaid env vars not set" }, { status: 400 });
  }
  try {
    const body = (await req.json()) as { public_token?: string; institution?: string };
    if (!body.public_token) {
      return NextResponse.json({ ok: false, error: "public_token missing" }, { status: 400 });
    }
    await exchangePublicToken(body.public_token, body.institution ?? "");
    const sync = await syncTransactions();
    return NextResponse.json({ ok: true, sync });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
