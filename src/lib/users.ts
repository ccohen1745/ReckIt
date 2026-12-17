import "server-only";
import { cache } from "react";
import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "./db";

const { appUsers } = schema;

// The sign-in allowlist. Supabase Auth proves identity; an email absent here
// gets no magic link and is locked out on its next page load if removed.
// AUTH_ADMIN_EMAIL (optional) is always an admin — lockout recovery.

const norm = (e: string) => e.trim().toLowerCase();
const breakGlass = () => (process.env.AUTH_ADMIN_EMAIL ? norm(process.env.AUTH_ADMIN_EMAIL) : null);

const getUser = cache(async (email: string) => {
  const db = await getDb();
  const rows = await db.select().from(appUsers).where(eq(appUsers.email, norm(email)));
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
  await db.update(appUsers).set({ lastLoginAt: new Date() }).where(eq(appUsers.email, norm(email)));
}

export async function listUsers() {
  const db = await getDb();
  return db.select().from(appUsers).orderBy(asc(appUsers.email));
}

export async function addUser(email: string, role: "admin" | "member", addedBy: string) {
  const e = norm(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error("Not an email address");
  const db = await getDb();
  await db
    .insert(appUsers)
    .values({ email: e, role, addedBy })
    .onConflictDoUpdate({ target: appUsers.email, set: { role } });
}

export async function removeUser(email: string, by: string) {
  if (norm(email) === norm(by)) throw new Error("You can't remove yourself");
  const db = await getDb();
  await db.delete(appUsers).where(eq(appUsers.email, norm(email)));
}
