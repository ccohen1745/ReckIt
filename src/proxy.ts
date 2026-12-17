import { publicOrigin } from "@/lib/public-url";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Every page requires a Supabase session (when Supabase is configured).
// This also refreshes the session cookie on each request. The allowlist
// (app_users) is enforced in the root layout and route handlers, which can
// reach the database; this file stays DB-free.
export async function proxy(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.next();

  let res = NextResponse.next({ request: req });
  const sb = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        for (const c of list) req.cookies.set(c.name, c.value);
        res = NextResponse.next({ request: req });
        for (const c of list) res.cookies.set(c.name, c.value, c.options);
      },
    },
  });
  const { data } = await sb.auth.getUser();
  if (data.user) {
    // A temporary password (new account or admin reset) must be replaced
    // before anything else.
    const path = req.nextUrl.pathname;
    if (data.user.user_metadata?.must_change_password && !path.startsWith("/account/password")) {
      if (path.startsWith("/api/")) {
        return NextResponse.json({ ok: false, error: "Change your password first" }, { status: 403 });
      }
      const to = new URL("/account/password", publicOrigin(req));
      to.searchParams.set("next", path + req.nextUrl.search);
      return NextResponse.redirect(to);
    }
    return res;
  }

  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ ok: false, error: "Sign in required" }, { status: 401 });
  }
  const login = new URL("/login", publicOrigin(req));
  login.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.redirect(login);
}

export const config = {
  // Public: the sign-in flow, the two cron endpoints (they check CRON_SECRET
  // themselves), the version probe, and the Claude connector's machine
  // endpoints — /api/mcp (+ its OAuth register/token) and the /.well-known
  // discovery documents — which authenticate with their own bearer tokens.
  // /oauth/authorize and /oauth/decision stay behind sign-in: they need the
  // Supabase session.
  matcher: [
    "/((?!login|auth/|api/ingest-gl|api/admin/bootstrap|api/admin/bank-map|api/plaid/sync|api/version|api/mcp|\\.well-known/|_next/static|_next/image|favicon.ico|icon.svg).*)",
  ],
};
