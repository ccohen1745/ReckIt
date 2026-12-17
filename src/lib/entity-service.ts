import "server-only";
import { cache } from "react";
import { asc, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import type { EntityInfo } from "./entities";
import KNOWN_NAMES from "./entity-names.json";

// Default display names by MRI entity code (from the portfolio registry).
// A name saved on Settings always wins; blank there falls back to this.
const known = KNOWN_NAMES as Record<string, string>;
const defaultName = (code: string) => known[code.trim().toUpperCase()] ?? "";

const { entities, glEntries } = schema;

/** Every entity the app knows: the entities table (named on Settings),
 *  plus any entity the ledger carries that the table doesn't yet. */
export const getEntities = cache(async (): Promise<EntityInfo[]> => {
  const db = await getDb();
  const [rows, ledger] = await Promise.all([
    db.select().from(entities).orderBy(asc(entities.sortOrder), asc(entities.code)),
    db.selectDistinct({ code: glEntries.entity }).from(glEntries),
  ]);
  const out: EntityInfo[] = rows.map((r) => ({ code: r.code, name: r.name || defaultName(r.code) }));
  const have = new Set(out.map((e) => e.code));
  for (const r of ledger.sort((a, b) => a.code.localeCompare(b.code))) {
    if (r.code && !have.has(r.code)) out.push({ code: r.code, name: defaultName(r.code) });
  }
  return out;
});

/** Resolve a ?e= value against the known entities; unknown → the first. */
export async function resolveEntity(e?: string | null): Promise<{ entity: string; entities: EntityInfo[] }> {
  const list = await getEntities();
  const entity = e && list.some((x) => x.code === e) ? e : (list[0]?.code ?? "");
  return { entity, entities: list };
}

/** Register entities seen in a fresh ledger (names untouched). */
export async function registerEntities(codes: string[]): Promise<void> {
  if (!codes.length) return;
  const db = await getDb();
  await db
    .insert(entities)
    .values(codes.map((code) => ({ code })))
    .onConflictDoNothing();
}

export async function setEntityName(code: string, name: string): Promise<void> {
  const db = await getDb();
  await db
    .insert(entities)
    .values({ code, name: name.trim() })
    .onConflictDoUpdate({ target: entities.code, set: { name: sql`excluded.name` } });
}
