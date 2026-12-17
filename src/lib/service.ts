import { cache } from "react";
import { desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import { getDataSource, latestFile } from "./datasource";
import { registerEntities } from "./entity-service";

const { glRefreshes, glEntries } = schema;

// GL intake. The MRI export is CUMULATIVE (every period, every entity), so
// each ingest replaces the whole ledger. `pid` only labels the refresh row.

/** Pull the newest GL export from the configured source (mailbox in
 *  production, a local folder in dev) and ingest it. */
export async function refreshGl(pid: string): Promise<{ file: string; entries: number }> {
  const ds = await getDataSource();
  const files = await ds.listGlExports();
  const file = latestFile(files);
  if (!file) {
    throw new Error(
      ds.mode === "graph"
        ? "No GL export email found in the mailbox. Has today's MRI export arrived?"
        : "No GL export found in the local GL folder.",
    );
  }
  const buf = await ds.readFile(file.path);
  return ingestGl(pid, buf, { name: file.name, modified: file.modified ?? null });
}

/** Ingest a GL export uploaded from the browser — same parse and sanity gate. */
export async function ingestGlUpload(
  pid: string,
  buf: Buffer,
  fileName: string,
): Promise<{ file: string; entries: number }> {
  return ingestGl(pid, buf, { name: fileName, modified: new Date() });
}

async function ingestGl(
  pid: string,
  buf: Buffer,
  source: { name: string; modified: Date | null },
): Promise<{ file: string; entries: number }> {
  // Lazy: the xlsx library only loads when a GL file is actually ingested.
  const { parseGlExport } = await import("./parse/gl");
  const entries = parseGlExport(buf);

  // Sanity gate: never wipe the ledger with a garbage parse.
  const wellFormed = entries.filter((e) => /^\d{4}-\d{4}$/.test(e.account));
  const minRows = Number(process.env.GL_MIN_ROWS ?? 100);
  if (entries.length < minRows || wellFormed.length / entries.length < 0.99) {
    throw new Error(
      `GL parse sanity check failed for ${source.name}: ${entries.length} entries, ` +
        `${wellFormed.length} with valid accounts — export layout may have changed; ledger left untouched.`,
    );
  }

  const db = await getDb();
  // One transaction: readers never see a torn ledger, and the advisory lock
  // keeps a click racing the morning cron from doubling the ledger.
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(816041)`);
    await tx.delete(glEntries);
    const CHUNK = 500;
    for (let i = 0; i < wellFormed.length; i += CHUNK) {
      await tx.insert(glEntries).values(
        wellFormed.slice(i, i + CHUNK).map((e) => ({
          entity: e.entity,
          account: e.account,
          accountName: e.accountName,
          mriPeriod: e.period,
          periodKey: e.periodKey,
          seq: e.seq,
          entryDate: e.entryDate ?? null,
          src: e.src,
          ref: e.ref,
          job: e.job,
          description: e.description,
          debit: e.debit,
          credit: e.credit,
          balance: e.balance,
          isOpening: e.isOpening,
        })),
      );
    }
    await tx
      .insert(glRefreshes)
      .values({
        period: pid,
        sourceFile: source.name,
        sourceModified: source.modified,
        entryCount: entries.length,
      })
      .onConflictDoUpdate({
        target: glRefreshes.period,
        set: {
          sourceFile: source.name,
          sourceModified: source.modified,
          entryCount: entries.length,
          refreshedAt: new Date(),
        },
      });
  });

  await registerEntities([...new Set(wellFormed.map((e) => e.entity))]);
  return { file: source.name, entries: wellFormed.length };
}

export const getGlRefreshInfo = cache(async (pid: string) => {
  const db = await getDb();
  const rows = await db.select().from(glRefreshes).where(eq(glRefreshes.period, pid));
  return rows[0] ?? null;
});

/** The most recent GL ingest across all periods — the ledger's freshness. */
export const latestGlRefresh = cache(async () => {
  const db = await getDb();
  const rows = await db.select().from(glRefreshes).orderBy(desc(glRefreshes.refreshedAt)).limit(1);
  return rows[0] ?? null;
});
