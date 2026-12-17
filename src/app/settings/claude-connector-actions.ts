"use server";

import { revalidatePath } from "next/cache";
import { sessionEmail } from "@/auth";
import { config } from "@/lib/config";
import { revokeConnection } from "@/lib/mcp/oauth";
import { isAdmin, isAllowed } from "@/lib/users";

/** Revoke a Claude connection. Anyone may revoke their own; admins may
 *  revoke anyone's. The token row is the connection, so revoking it ends
 *  the client's access at its next request. */
export async function actionRevokeConnection(form: FormData): Promise<void> {
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) return;
  if (!config.authEnabled) {
    await revokeConnection(id);
  } else {
    const email = await sessionEmail();
    if (!email || !(await isAllowed(email))) return;
    await revokeConnection(id, (await isAdmin(email)) ? undefined : email);
  }
  revalidatePath("/settings");
}
