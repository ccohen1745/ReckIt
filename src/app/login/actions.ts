"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { isAllowed } from "@/lib/users";
import { safeNext } from "@/lib/safe-path";

type Result = { ok: boolean; message: string };
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const safePath = (p: string) => safeNext(p);
const WRONG = "Wrong email or password.";

/** Email + password sign-in. Only people an admin added can get in. */
export async function signIn(email: string, password: string, next: string): Promise<Result> {
  const e = email.trim().toLowerCase();
  if (!EMAIL_RE.test(e) || !password) return { ok: false, message: WRONG };
  if (!(await isAllowed(e))) return { ok: false, message: WRONG };
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.signInWithPassword({ email: e, password });
  if (error || !data.user) {
    if (error && /rate limit/i.test(error.message)) {
      return { ok: false, message: "Too many attempts. Wait a few minutes and try again." };
    }
    return { ok: false, message: WRONG };
  }
  const { markLogin } = await import("@/lib/users");
  await markLogin(e).catch(() => {});
  redirect(
    data.user.app_metadata?.must_change_password
      ? `/account/password?next=${encodeURIComponent(safePath(next))}`
      : safePath(next),
  );
}

/** Email a password-reset link. Same reply whoever asks, so the form can't
 *  be used to probe who has access. */
export async function forgotPassword(email: string): Promise<Result> {
  const e = email.trim().toLowerCase();
  if (!EMAIL_RE.test(e)) return { ok: false, message: "Enter a valid email address." };
  const done = {
    ok: true,
    message: `If ${e} has access, a reset link is on its way. If it doesn't arrive, ask your administrator to reset your password.`,
  };
  if (!(await isAllowed(e))) return done;
  const h = await headers();
  const origin =
    process.env.APP_BASE_URL ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const sb = await supabaseServer();
  const { error } = await sb.auth.resetPasswordForEmail(e, {
    redirectTo: `${origin}/auth/callback?next=/account/password`,
  });
  if (error && /rate limit/i.test(error.message)) {
    return {
      ok: false,
      message: "Too many reset emails in the last hour. Try later, or ask your administrator to reset your password.",
    };
  }
  return done;
}
