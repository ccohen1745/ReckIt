import "server-only";
import { cache } from "react";
import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "./db";

const { appUsers } = schema;

// The sign-in allowlist. Supabase Auth proves identity; an email absent here
// cannot sign in and is locked out on its next page load if removed.
// AUTH_ADMIN_EMAIL (optional) is always an admin — lockout recovery.

const norm = (e: string) => e.trim().toLowerCase();
const breakGlass = () =>
  process.env.AUTH_ADMIN_EMAIL ? norm(process.env.AUTH_ADMIN_EMAIL) : null;

const getUser = cache(async (email: string) => {
  const db = await getDb();
  const rows = await db
    .select()
    .from(appUsers)
    .where(eq(appUsers.email, norm(email)));
  return rows[0] ?? null;
});

export async function isAllowed(email: string): Promise<boolean> {
  return norm(email) === breakGlass() || !!(await getUser(email));
}

export async function isAdmin(email: string): Promise<boolean> {
  if (norm(email) === breakGlass()) return true;
  return (await getUser(email))?.role === "admin";
}

export async function markLogin(email: string): Promise<void> {
  const db = await getDb();
  await db
    .update(appUsers)
    .set({ lastLoginAt: new Date() })
    .where(eq(appUsers.email, norm(email)));
}

export async function listUsers() {
  const db = await getDb();
  return db.select().from(appUsers).orderBy(asc(appUsers.email));
}

export async function addUser(
  email: string,
  role: "admin" | "member",
  addedBy: string,
  src = DEFAULT_SRC,
) {
  const e = norm(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))
    throw new Error("Not an email address");
  const db = await getDb();
  await db
    .insert(appUsers)
    .values({ email: e, role, addedBy, src: normSrc(src || DEFAULT_SRC) })
    .onConflictDoUpdate({
      target: appUsers.email,
      set: { role, src: normSrc(src || DEFAULT_SRC) },
    });
}

export async function removeUser(email: string, by: string) {
  if (norm(email) === norm(by)) throw new Error("You can't remove yourself");
  const db = await getDb();
  await db.delete(appUsers).where(eq(appUsers.email, norm(email)));
}

export const DEFAULT_SRC = "CC";

/** MRI source codes are short: 1–4 letters or digits. */
export function normSrc(src: string): string {
  const v = src.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,4}$/.test(v))
    throw new Error("SRC must be 1–4 letters or digits, e.g. CC");
  return v;
}

/** This user's MRI SRC (CC when unset or signed out). */
export async function getSrc(
  email: string | null | undefined,
): Promise<string> {
  if (!email) return DEFAULT_SRC;
  return (await getUser(email))?.src || DEFAULT_SRC;
}

/** Set a user's SRC. The break-glass admin may have no row yet: create it. */
export async function setSrc(email: string, src: string): Promise<string> {
  const e = norm(email);
  const v = normSrc(src);
  const db = await getDb();
  // Update only: this can never add anyone to the allowlist. The break-glass
  // admin alone may get a row created.
  const updated = await db
    .update(appUsers)
    .set({ src: v })
    .where(eq(appUsers.email, e))
    .returning();
  if (!updated.length) {
    if (e !== breakGlass()) throw new Error("No such user");
    await db
      .insert(appUsers)
      .values({ email: e, role: "admin", addedBy: "break-glass", src: v })
      .onConflictDoNothing();
  }
  return v;
}
