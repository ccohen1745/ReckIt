"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { isAllowed } from "@/lib/users";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const safePath = (p: string) => (p.startsWith("/") && !p.startsWith("//") ? p : "/");

/** Email a sign-in code (and link) — only to allowlisted emails. The reply is
 *  the same either way, so the form can't be used to probe who has access. */
export async function sendMagicLink(
  email: string,
  next: string,
): Promise<{ ok: boolean; message: string }> {
  const e = email.trim().toLowerCase();
  if (!EMAIL_RE.test(e)) return { ok: false, message: "Enter a valid email address." };
  const done = { ok: true, message: `If ${e} has access, a sign-in code is on its way.` };
  if (!(await isAllowed(e))) return done;
  const h = await headers();
  const origin =
    process.env.APP_BASE_URL ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithOtp({
    email: e,
    options: { emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(safePath(next))}` },
  });
  if (error) return { ok: false, message: `Couldn't send the code: ${error.message}` };
  return done;
}

/** Sign in with the code from the email. Works in any browser and can't be
 *  used up by an email scanner opening the link first. */
export async function verifyCode(
  email: string,
  code: string,
  next: string,
): Promise<{ ok: false; message: string } | never> {
  const e = email.trim().toLowerCase();
  const token = code.replace(/\s+/g, "");
  if (!EMAIL_RE.test(e) || !/^\d{6,10}$/.test(token)) {
    return { ok: false, message: "Enter the code from the email." };
  }
  if (!(await isAllowed(e))) return { ok: false, message: "That code is wrong or has expired." };
  const sb = await supabaseServer();
  const { error } = await sb.auth.verifyOtp({ email: e, token, type: "email" });
  if (error) return { ok: false, message: "That code is wrong or has expired. Request a new one." };
  const { markLogin } = await import("@/lib/users");
  await markLogin(e).catch(() => {});
  redirect(safePath(next));
}
