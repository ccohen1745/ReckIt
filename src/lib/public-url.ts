import type { NextRequest } from "next/server";

/** The address people use to reach ReckIt. Behind a proxy (a Vercel project
 *  rewriting to Railway) the request's own origin is the backend host, so
 *  absolute redirects must use APP_BASE_URL instead. */
export function publicOrigin(req: NextRequest): string {
  const base = process.env.APP_BASE_URL?.trim();
  if (base) {
    try {
      return new URL(base).origin;
    } catch {
      // fall through
    }
  }
  return req.nextUrl.origin;
}
