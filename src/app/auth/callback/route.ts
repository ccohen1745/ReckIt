import { NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

// Magic-link landing: trade the one-time code for a session cookie.
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const next = req.nextUrl.searchParams.get("next") ?? "/";
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  if (code) {
    const sb = await supabaseServer();
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (!error) {
      const { data } = await sb.auth.getUser();
      if (data.user?.email) {
        const { markLogin } = await import("@/lib/users");
        await markLogin(data.user.email).catch(() => {});
      }
      return NextResponse.redirect(new URL(safeNext, req.nextUrl.origin));
    }
  }
  return NextResponse.redirect(new URL("/login?error=link", req.nextUrl.origin));
}
