"use server";

import { revalidatePath } from "next/cache";
import { sessionEmail } from "@/auth";
import { config } from "@/lib/config";
import { setEntityName } from "@/lib/entity-service";
import { deleteAccount, setTempPassword } from "@/lib/supabase/admin";
import { addUser, isAdmin, normSrc, removeUser, setSrc } from "@/lib/users";

type Result = { ok: boolean; message: string; password?: string };

async function adminOnly(): Promise<string> {
  if (!config.authEnabled) return "local";
  const email = await sessionEmail();
  if (!email || !(await isAdmin(email))) throw new Error("Admins only.");
  return email;
}

async function run(
  fn: (by: string) => Promise<Omit<Result, "ok">>,
): Promise<Result> {
  try {
    const by = await adminOnly();
    const r = await fn(by);
    revalidatePath("/", "layout");
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function actionSetEntityName(
  code: string,
  name: string,
): Promise<Result> {
  return run(async () => {
    await setEntityName(code, name.slice(0, 80));
    return { message: "Saved." };
  });
}

export async function actionAddUser(
  email: string,
  role: "admin" | "member",
  src = "CC",
): Promise<Result> {
  return run(async (by) => {
    const e = email.trim().toLowerCase();
    normSrc(src || "CC");
    const password = config.authEnabled ? await setTempPassword(e) : undefined;
    await addUser(e, role, by, src);
    return {
      message: password
        ? `${e} added. Give them this temporary password; they must change it when they first sign in:`
        : `${e} added.`,
      password,
    };
  });
}

export async function actionResetPassword(email: string): Promise<Result> {
  return run(async () => {
    const password = await setTempPassword(email);
    return {
      message: `New temporary password for ${email}; they must change it when they next sign in:`,
      password,
    };
  });
}

export async function actionRemoveUser(email: string): Promise<Result> {
  return run(async (by) => {
    await removeUser(email, by);
    if (config.authEnabled) await deleteAccount(email).catch(() => {});
    return { message: `${email} removed.` };
  });
}

export async function actionSetUserSrc(
  email: string,
  src: string,
): Promise<Result> {
  return run(async () => {
    const v = await setSrc(email, src);
    return { message: `${email} now exports with SRC ${v}.` };
  });
}
