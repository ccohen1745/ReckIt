"use server";

import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { clearMustChange } from "@/lib/supabase/admin";
import { safeNext } from "@/lib/safe-path";

export async function changePassword(
  password: string,
  confirm: string,
  next = "/",
): Promise<{ ok: false; message: string } | never> {
  if (password.length < 10) return { ok: false, message: "Use at least 10 characters." };
  if (password !== confirm) return { ok: false, message: "The two passwords don't match." };
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  if (!data.user) redirect("/login");
  const { error } = await sb.auth.updateUser({ password });
  if (error) {
    const same = /different from the old/i.test(error.message);
    return { ok: false, message: same ? "Choose a password different from the temporary one." : error.message };
  }
  if (data.user?.app_metadata?.must_change_password) await clearMustChange(data.user.id);
  const to = safeNext(next);
  redirect(to.startsWith("/account/password") ? "/" : to);
}
