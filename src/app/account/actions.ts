"use server";

import { revalidatePath } from "next/cache";
import { sessionEmail } from "@/auth";
import { config } from "@/lib/config";
import { setSrc } from "@/lib/users";

export async function actionSetMySrc(
  src: string,
): Promise<{ ok: boolean; message: string }> {
  try {
    const email = config.authEnabled ? await sessionEmail() : "dev@localhost";
    if (!email) return { ok: false, message: "Sign in first." };
    const v = await setSrc(email, src);
    revalidatePath("/", "layout");
    return { ok: true, message: `Saved. Your exports now use SRC ${v}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
