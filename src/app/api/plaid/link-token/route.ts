import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { createLinkToken, plaidEnabled } from "@/lib/plaid";

// POST /api/plaid/link-token — a short-lived token the Plaid Link widget
// needs to open. Auth-gated; the Plaid secret never leaves the server.
export async function POST() {
  if (!(await auth())) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!plaidEnabled()) {
    return NextResponse.json({ ok: false, error: "Plaid env vars not set" }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, link_token: await createLinkToken() });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
