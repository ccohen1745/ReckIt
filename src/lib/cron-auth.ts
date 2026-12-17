import "server-only";
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { auth } from "@/auth";

export function bearerIs(req: NextRequest, secret: string | undefined): boolean {
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Cron endpoints: Vercel Cron sends `Authorization: Bearer $CRON_SECRET`
 *  when CRON_SECRET is set on the project. A signed-in, allowlisted user
 *  may also trigger them (the in-app buttons). Nobody else. */
export async function cronOrUser(req: NextRequest): Promise<"cron" | "user" | null> {
  if (bearerIs(req, process.env.CRON_SECRET)) return "cron";
  return (await auth()) ? "user" : null;
}

/** GL intake: the scheduled Claude task sends `Authorization: Bearer
 *  $INGEST_TOKEN`; a signed-in, allowlisted user may upload too. */
export async function ingestOrUser(req: NextRequest): Promise<"token" | "user" | null> {
  if (bearerIs(req, process.env.INGEST_TOKEN)) return "token";
  return (await auth()) ? "user" : null;
}
