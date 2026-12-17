"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { config } from "@/lib/config";
import { setSrc } from "@/lib/users";

export async function actionSetMySrc(
  src: string,
): Promise<{ ok: boolean; message: string }> {
  try {
    const who = await auth();
    const email = config.authEnabled ? who?.email : "dev@localhost";
    if (!email) return { ok: false, message: "Sign in first." };
    const v = await setSrc(email, src);
    revalidatePath("/", "layout");
    return { ok: true, message: `Saved. Your exports now use SRC ${v}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
