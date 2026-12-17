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
  const meta = { must_change_password: true };
  const existing = await findAccount(e);
  const { error } = existing
    ? await admin().updateUserById(existing.id, {
        password,
        email_confirm: true,
        user_metadata: { ...existing.user_metadata, ...meta },
      })
    : await admin().createUser({ email: e, password, email_confirm: true, user_metadata: meta });
  if (error) throw new Error(`Supabase: ${error.message}`);
  return password;
}

export async function deleteAccount(email: string): Promise<void> {
  const hit = await findAccount(email.trim().toLowerCase());
  if (!hit) return;
  const { error } = await admin().deleteUser(hit.id);
  if (error) throw new Error(`Supabase: ${error.message}`);
}

/** First-run setup for AUTH_ADMIN_EMAIL: create the account (or set a
 *  password on one that has never signed in) and return a temporary
 *  password. Refuses once the account has been used, so this can't be used
 *  to take over a live admin account. */
export async function bootstrapAdmin(): Promise<{ email: string; password: string }> {
  const email = process.env.AUTH_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) throw new Error("AUTH_ADMIN_EMAIL is not set");
  const existing = await findAccount(email);
  if (existing?.last_sign_in_at) throw new Error("The admin account is already in use; reset it from Settings instead.");
  return { email, password: await setTempPassword(email) };
}
