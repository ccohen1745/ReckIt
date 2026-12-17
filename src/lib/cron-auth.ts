import "server-only";
import type { NextRequest } from "next/server";
import { auth } from "@/auth";

/** Cron endpoints: Vercel Cron sends `Authorization: Bearer $CRON_SECRET`
 *  when CRON_SECRET is set on the project. A signed-in, allowlisted user
 *  may also trigger them (the in-app buttons). Nobody else. */
export async function cronOrUser(req: NextRequest): Promise<"cron" | "user" | null> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) return "cron";
  return (await auth()) ? "user" : null;
}
