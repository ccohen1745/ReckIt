"use server";

import { revalidatePath } from "next/cache";
import { sessionEmail } from "@/auth";
import { config } from "@/lib/config";
import { setEntityName } from "@/lib/entity-service";
import { addUser, isAdmin, removeUser } from "@/lib/users";

type Result = { ok: boolean; message: string };

async function adminOnly(): Promise<string> {
  if (!config.authEnabled) return "local";
  const email = await sessionEmail();
  if (!email || !(await isAdmin(email))) throw new Error("Admins only.");
  return email;
}

async function run(fn: (by: string) => Promise<string>): Promise<Result> {
  try {
    const by = await adminOnly();
    const message = await fn(by);
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function actionSetEntityName(code: string, name: string): Promise<Result> {
  return run(async () => {
    await setEntityName(code, name.slice(0, 80));
    return "Saved.";
  });
}

export async function actionAddUser(email: string, role: "admin" | "member"): Promise<Result> {
  return run(async (by) => {
    await addUser(email, role, by);
    return `${email.trim().toLowerCase()} can now sign in.`;
  });
}

export async function actionRemoveUser(email: string): Promise<Result> {
  return run(async (by) => {
    await removeUser(email, by);
    return `${email} removed.`;
  });
}
