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
