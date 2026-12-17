import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { config } from "@/lib/config";
import { deleteReceipt, getReceipt } from "@/lib/receipts";
import { isAdmin } from "@/lib/users";

// GET /api/receipts/12 — the file itself (inline; ?download=1 to save).
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await auth())) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const id = Number((await ctx.params).id);
  const r = Number.isInteger(id) && id > 0 ? await getReceipt(id) : null;
  if (!r) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  const disp = req.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline";
  return new NextResponse(new Uint8Array(r.data), {
    headers: {
      "Content-Type": r.mime,
      "Content-Length": String(r.data.length),
      "Content-Disposition": `${disp}; filename="${r.name.replace(/[^\x20-\x7e]/g, "_")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      // Shown, never run. (Chrome won't open a PDF under "sandbox", and its
      // PDF viewer runs no page script anyway, so images alone get it.)
      "Content-Security-Policy":
        r.mime === "application/pdf"
          ? "frame-ancestors 'self'; default-src 'none'; object-src 'self'; base-uri 'none'"
          : "sandbox; frame-ancestors 'self'; default-src 'none'; img-src 'self' data:",
    },
  });
}

// DELETE /api/receipts/12
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") {
    return NextResponse.json({ ok: false, error: "Cross-site request refused" }, { status: 403 });
  }
  const who = await auth();
  if (!who) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false, error: "Bad id" }, { status: 400 });
  try {
    const admin = !config.authEnabled || (!!who.email && (await isAdmin(who.email)));
    await deleteReceipt(id, who.email ?? "", admin);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Failed" }, { status: 400 });
  }
}
