import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { safePid } from "@/lib/ui";

// Sidebar badge: Bookings drafts + staged batches for the period/entity.
export async function GET(req: NextRequest) {
  if (!(await auth())) return NextResponse.json({ jes: 0 }, { status: 401 });
  const pid = safePid(req.nextUrl.searchParams.get("p"));
  const e = req.nextUrl.searchParams.get("e");
  const { journalEntries: je } = schema;
  const db = await getDb();
  const where = and(
    eq(je.period, pid),
    inArray(je.status, ["Draft", "Approved"]),
    ...(e ? [eq(je.entity, e)] : []),
  );
  const [r] = await db.select({ n: sql<number>`count(*)` }).from(je).where(where);
  return NextResponse.json({ jes: Number(r?.n ?? 0) });
}
