import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { csvCell, csvCode } from "@/lib/csv-cell";
import { trialBalance } from "@/lib/statements";
import { safePid } from "@/lib/ui";
import { resolveEntity } from "@/lib/entity-service";

// GET /api/tb-csv?p=2026-07&e=L0605 — trial balance as CSV.
export async function GET(req: NextRequest) {
  if (!(await auth())) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const pid = safePid(req.nextUrl.searchParams.get("p"));
  const { entity } = await resolveEntity(req.nextUrl.searchParams.get("e"));
  const rows = await trialBalance(pid, entity);
  const q = csvCell;
  const csv =
    "Account,Name,PriorBalance,PeriodActivity,Balance\r\n" +
    rows
      .map((r) =>
        [csvCode(r.account), q(r.name), r.priorBalance.toFixed(2), r.activity.toFixed(2), r.balance.toFixed(2)].join(","),
      )
      .join("\r\n") +
    "\r\n";
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv",
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="Trial Balance ${entity} ${pid}.csv"`,
    },
  });
}
