import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { addReceipt, MAX_RECEIPT_BYTES } from "@/lib/receipts";

// POST /api/receipts?txn=<plaid txn id>  multipart field "file"
// Attach a receipt (image or PDF, under 4 MB) to a bank transaction.
export async function POST(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") {
    return NextResponse.json({ ok: false, error: "Cross-site request refused" }, { status: 403 });
  }
  const who = await auth();
  if (!who) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const txn = req.nextUrl.searchParams.get("txn")?.trim();
  if (!txn) return NextResponse.json({ ok: false, error: "Which transaction?" }, { status: 400 });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_RECEIPT_BYTES + 64 * 1024) {
    return NextResponse.json({ ok: false, error: "Receipts must be under 4 MB." }, { status: 413 });
  }
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("No file was sent.");
    const buf = Buffer.from(await file.arrayBuffer());
    const receipt = await addReceipt(txn, file.name, buf, who.email ?? "local");
    return NextResponse.json({ ok: true, receipt });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Upload failed" }, { status: 400 });
  }
}
