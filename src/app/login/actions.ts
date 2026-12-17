"use server";

import { headers } from "next/headers";
import { supabaseServer } from "@/lib/supabase/server";
import { isAllowed } from "@/lib/users";

/** Send a magic link — only to allowlisted emails. The reply is the same
 *  either way, so the form can't be used to probe who has access. */
export async function sendMagicLink(
  email: string,
  next: string,
): Promise<{ ok: boolean; message: string }> {
  const e = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, message: "Enter a valid email address." };
  const done = { ok: true, message: `If ${e} has access, a sign-in link is on its way.` };
  if (!(await isAllowed(e))) return done;
  const h = await headers();
  const origin =
    process.env.APP_BASE_URL ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithOtp({
    email: e,
    options: { emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(safeNext)}` },
  });
  if (error) return { ok: false, message: `Couldn't send the link: ${error.message}` };
  return done;
}
