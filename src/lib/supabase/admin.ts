import "server-only";
import { randomInt } from "node:crypto";
import { createClient, type User } from "@supabase/supabase-js";

// Account management with the Supabase secret key (server only). Public
// sign-up is off: accounts exist only because an admin added them here.
// New and reset accounts get a temporary password and the flag
// must_change_password, which the proxy enforces until it is changed.

export function accountsEnabled(): boolean {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

function admin() {
  if (!accountsEnabled()) {
    throw new Error("Set SUPABASE_SECRET_KEY on the ReckIt service to manage passwords.");
  }
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).auth.admin;
}

async function findAccount(email: string): Promise<User | null> {
  const a = admin();
  for (let page = 1; page < 100; page++) {
    const { data, error } = await a.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Supabase: ${error.message}`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  return null;
}

/** A readable temporary password (no look-alike characters). */
export function tempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const pick = (n: number) => Array.from({ length: n }, () => chars[randomInt(chars.length)]).join("");
  return `${pick(4)}-${pick(4)}-${pick(4)}`;
}

/** Create the account, or reset its password. Returns the temporary password. */
export async function setTempPassword(email: string): Promise<string> {
  const e = email.trim().toLowerCase();
  const password = tempPassword();
  // app_metadata, not user_metadata: a signed-in user can rewrite their own
  // user_metadata, but only the server's secret key can touch app_metadata.
  const meta = { must_change_password: true };
  const existing = await findAccount(e);
  const { error } = existing
    ? await admin().updateUserById(existing.id, {
        password,
        email_confirm: true,
        app_metadata: { ...existing.app_metadata, ...meta },
      })
    : await admin().createUser({ email: e, password, email_confirm: true, app_metadata: meta });
  if (error) throw new Error(`Supabase: ${error.message}`);
  return password;
}

export async function deleteAccount(email: string): Promise<void> {
  const hit = await findAccount(email.trim().toLowerCase());
  if (!hit) return;
  const { error } = await admin().deleteUser(hit.id);
  if (error) throw new Error(`Supabase: ${error.message}`);
}

/** The temporary password has been replaced. */
export async function clearMustChange(id: string): Promise<void> {
  const { data } = await admin().getUserById(id);
  await admin().updateUserById(id, {
    app_metadata: { ...(data.user?.app_metadata ?? {}), must_change_password: false },
  });
}
