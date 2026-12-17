// Apply db/migrations/*.sql to DATABASE_URL, in name order, each once.
// Railway runs this as the pre-deploy command, so the schema is current
// before the new build takes traffic. Each file runs in its own transaction
// and is recorded in _migrations. With no DATABASE_URL it does nothing (local
// dev uses PGlite, which loads the same files on boot).
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
if (!url) {
  console.log("migrate: no DATABASE_URL, skipping");
  process.exit(0);
}

const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });
const dir = path.join(process.cwd(), "db", "migrations");
try {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  // Same lock and bookkeeping as src/lib/db/migrate.ts (the app also
  // migrates on start), so the two never apply a file twice.
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(816042)`;
    await tx`CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    const done = new Set((await tx`SELECT name FROM _migrations`).map((r) => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      await tx.unsafe(fs.readFileSync(path.join(dir, f), "utf8"));
      await tx`INSERT INTO _migrations (name) VALUES (${f})`;
      console.log(`migrate: applied ${f}`);
    }
  });
  console.log(`migrate: up to date (${files.length} files)`);
} catch (e) {
  console.error("migrate failed:", e);
  process.exitCode = 1;
} finally {
  await sql.end();
}
