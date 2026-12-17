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

/** AUTH_ADMIN_EMAIL is the way back in if everything else goes wrong, so only
 *  that person can reset it, and nobody can remove it here. */
function protectOwner(email: string, by: string, what: "reset" | "remove") {
  const owner = process.env.AUTH_ADMIN_EMAIL?.trim().toLowerCase();
  const e = email.trim().toLowerCase();
  if (!owner || e !== owner) return;
  if (what === "remove" || by.toLowerCase() !== owner) {
    throw new Error(`${email} is the owner account; it can't be ${what === "remove" ? "removed" : "reset"} from here.`);
  }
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
  return run(async (by) => {
    protectOwner(email, by, "reset");
    const password = await setTempPassword(email);
    return {
      message: `New temporary password for ${email}; they must change it when they next sign in:`,
      password,
    };
  });
}

export async function actionRemoveUser(email: string): Promise<Result> {
  return run(async (by) => {
    protectOwner(email, by, "remove");
    if (email.trim().toLowerCase() === by.toLowerCase()) throw new Error("You can't remove yourself.");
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
