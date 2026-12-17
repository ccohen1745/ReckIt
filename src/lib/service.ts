import { cache } from "react";
import { desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import { registerEntities } from "./entity-service";

const { glRefreshes } = schema;

// GL intake. The GL is the daily "MRI AUTOMATED EXPORT" (sheet MRIX_GENLEDG,
// every entity, ~400k rows). It is CUMULATIVE, so each load replaces the
// whole ledger. ReckIt never reads a mailbox: a scheduled Claude task fetches
// the attachment through a connector and hands it to /api/ingest-gl, or a
// person uploads it in Settings. `pid` only labels the refresh row.

export type IngestResult = { file: string; entries: number; entities: number };

export async function ingestGl(
  pid: string,
  buf: Buffer,
  file: { name: string; modified?: Date | null },
): Promise<IngestResult> {
  // Lazy: the xlsx library only loads when a GL file is actually ingested.
  const { parseGlExport } = await import("./parse/gl");
  const entries = parseGlExport(buf);

  // Sanity gate: never wipe the ledger with a garbage parse.
  const wellFormed = entries.filter((e) => /^\d{4}-\d{4}$/.test(e.account));
  const minRows = Number(process.env.GL_MIN_ROWS ?? 100);
  if (entries.length < minRows || wellFormed.length / entries.length < 0.99) {
    throw new Error(
      `GL parse sanity check failed for ${file.name}: ${entries.length} entries, ` +
        `${wellFormed.length} with valid accounts. The export layout may have changed; ledger left untouched.`,
    );
  }
  const entities = [...new Set(wellFormed.map((e) => e.entity))].sort();

  const db = await getDb();
  // One transaction: readers never see a torn ledger, and the advisory lock
  // keeps two loads from interleaving.
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(816041)`);
    // DELETE, not TRUNCATE: TRUNCATE takes an exclusive lock that would block
    // every page read until the load commits.
    await tx.execute(sql`DELETE FROM gl_entries`);
    // unnest() writes thousands of rows per statement: the 400k-row export is
    // ~80 round trips instead of ~800.
    const CHUNK = 5000;
    for (let i = 0; i < wellFormed.length; i += CHUNK) {
      const c = wellFormed.slice(i, i + CHUNK);
      await tx.execute(sql`
        INSERT INTO gl_entries (entity, account, account_name, mri_period, period_key, seq,
          entry_date, src, ref, job, description, debit, credit, balance, is_opening)
        SELECT * FROM unnest(
          ${pgArray(c.map((e) => e.entity))}::text[],
          ${pgArray(c.map((e) => e.account))}::text[],
          ${pgArray(c.map((e) => e.accountName))}::text[],
          ${pgArray(c.map((e) => e.period))}::text[],
          ${pgArray(c.map((e) => e.periodKey))}::int[],
          ${pgArray(c.map((e) => e.seq))}::int[],
          ${pgArray(c.map((e) => (e.entryDate ? isoLocal(e.entryDate) : null)))}::timestamp[],
          ${pgArray(c.map((e) => e.src))}::text[],
          ${pgArray(c.map((e) => e.ref))}::text[],
          ${pgArray(c.map((e) => e.job))}::text[],
          ${pgArray(c.map((e) => e.description))}::text[],
          ${pgArray(c.map((e) => e.debit))}::float8[],
          ${pgArray(c.map((e) => e.credit))}::float8[],
          ${pgArray(c.map((e) => e.balance ?? null))}::float8[],
          ${pgArray(c.map((e) => e.isOpening))}::bool[]
        )`);
    }
    const values = {
      sourceFile: file.name,
      sourceModified: file.modified ?? null,
      entryCount: wellFormed.length,
    };
    await tx
      .insert(glRefreshes)
      .values({ period: pid, ...values })
      .onConflictDoUpdate({ target: glRefreshes.period, set: { ...values, refreshedAt: new Date() } });
  });

  await registerEntities(entities);
  return { file: file.name, entries: wellFormed.length, entities: entities.length };
}

/** A JS array as a Postgres array literal, sent as ONE text parameter and
 *  cast in SQL: the same on postgres.js and PGlite, and no 65k-parameter cap. */
function pgArray(vals: (string | number | boolean | null | undefined)[]): string {
  return (
    "{" +
    vals
      .map((v) => {
        if (v === null || v === undefined) return "NULL";
        if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
        if (typeof v === "boolean") return v ? "t" : "f";
        return '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
      })
      .join(",") +
    "}"
  );
}

/** Wall-clock timestamp text with no zone, for a `timestamp` column. Matches
 *  how the driver wrote Dates before (UTC fields). */
function isoLocal(d: Date): string {
  return d.toISOString().replace("T", " ").replace("Z", "");
}

export const getGlRefreshInfo = cache(async (pid: string) => {
  const db = await getDb();
  const rows = await db.select().from(glRefreshes).where(eq(glRefreshes.period, pid));
  return rows[0] ?? null;
});

/** The most recent GL load across all periods: the ledger's freshness. */
export const latestGlRefresh = cache(async () => {
  const db = await getDb();
  const rows = await db.select().from(glRefreshes).orderBy(desc(glRefreshes.refreshedAt)).limit(1);
  return rows[0] ?? null;
});
