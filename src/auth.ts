import "server-only";
import { cache } from "react";
import { config } from "@/lib/config";

// Sign-in is Supabase Auth (email + password; accounts made by an admin). Supabase proves who someone
// is; app_users (lib/users.ts) decides whether they may be here.

/** Signed-in user's email, lowercased (null when signed out or auth off). */
export const sessionEmail = cache(async (): Promise<string | null> => {
  if (!config.authEnabled) return null;
  const { supabaseServer } = await import("@/lib/supabase/server");
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  return data.user?.email?.toLowerCase() ?? null;
});

/** Route-handler guard: the signed-in, still-allowlisted user, or null.
 *  Always truthy when auth is disabled (local dev). */
export async function auth(): Promise<{ email: string | null } | null> {
  if (!config.authEnabled) return { email: null };
  const email = await sessionEmail();
  if (!email) return null;
  const { isAllowed } = await import("@/lib/users");
  return (await isAllowed(email)) ? { email } : null;
}

/** Page guard: the signed-in, allowlisted user's email, or a redirect to the
 *  login page. Every data page calls this itself: the root layout's check is
 *  not enough, because client navigations can fetch a page without its
 *  layout. Fails closed: a database error throws (error page), never allows. */
export async function requireUser(): Promise<string | null> {
  if (!config.authEnabled) return null;
  const email = await sessionEmail();
  const { redirect } = await import("next/navigation");
  if (!email) return redirect("/login");
  const { isAllowed } = await import("@/lib/users");
  if (!(await isAllowed(email))) return redirect("/login?error=access");
  return email;
}
