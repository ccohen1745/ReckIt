"use server";

import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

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
  const { error } = await sb.auth.updateUser({
    password,
    data: { must_change_password: false },
  });
  if (error) {
    const same = /different from the old/i.test(error.message);
    return { ok: false, message: same ? "Choose a password different from the temporary one." : error.message };
  }
  redirect(next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/account/password") ? next : "/");
}
