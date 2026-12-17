import fs from "node:fs";
import path from "node:path";

// Apply db/migrations/*.sql that this database has not seen, once per
// server process, before the first query. Same bookkeeping as
// scripts/migrate.mjs (_migrations table), under an advisory lock so two
// replicas or a pre-deploy run never apply a file twice. Not dependent on the
// host running a pre-deploy command.
export async function migrate(url: string): Promise<void> {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(816042)`;
      await tx`CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
      const done = new Set((await tx`SELECT name FROM _migrations`).map((r) => r.name as string));
      const dir = path.join(process.cwd(), "db", "migrations");
      for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
        if (done.has(f)) continue;
        await tx.unsafe(fs.readFileSync(path.join(dir, f), "utf8"));
        await tx`INSERT INTO _migrations (name) VALUES (${f})`;
        console.log(`[migrate] applied ${f}`);
      }
    });
  } finally {
    await sql.end();
  }
}
