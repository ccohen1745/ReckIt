import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import * as schema from "./schema";

// DB driver factory:
//   DATABASE_URL / POSTGRES_URL set -> Postgres via postgres.js (Railway Postgres;
//                                      or any Postgres URL)
//   otherwise                       -> embedded PGlite under .data/ (local dev, zero setup)
//
// A global singleton keeps one instance across Next.js hot reloads.

type Db = ReturnType<typeof drizzlePostgres<typeof schema>> | ReturnType<typeof drizzlePglite<typeof schema>>;

const globalForDb = globalThis as unknown as { __reckitDb?: Promise<Db> };

// The serverless trap behind "the app randomly crashed and nobody was doing
// anything": a lambda freezes holding an idle socket; the pooler kills it;
// idle_timeout can't help because ITS TIMER IS FROZEN TOO. On thaw, the
// first query writes into a dead pipe and the page 500s. postgres.js flags
// exactly this family with connection codes, so: retry ONCE, and only for
// READS — a re-sent SELECT is always safe, while a write that died
// ambiguously must fail loudly rather than risk booking money twice.
const DEAD_SOCKET = new Set([
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "CONNECTION_DESTROYED",
  "CONNECTION_CONNECT_TIMEOUT",
  "EPIPE",
]);
const isDeadSocket = (e: unknown) =>
  DEAD_SOCKET.has(String((e as { code?: unknown })?.code ?? ""));
const isRead = (q: string) => /^\s*(select|show|with)\b/i.test(q);

/** Wrap a postgres.js client so drizzle's reads survive one dead socket.
 *  Drizzle drives queries through client.unsafe(q, params) and sometimes
 *  chains .values() before awaiting, so the wrapper hands back a lazy
 *  object preserving both shapes. Exported for the unit test. */
export function wrapWithReadRetry<T extends { unsafe: (...a: never[]) => unknown }>(raw: T): T {
  return new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop !== "unsafe") return Reflect.get(target, prop, receiver);
      return (query: string, params?: never[], opts?: never) => {
        const run = () =>
          (target.unsafe as (q: string, p?: never[], o?: never) => {
            values: () => Promise<unknown>;
          } & PromiseLike<unknown>)(query, params, opts);
        if (!isRead(query)) return run();
        const retrying = (attempt: () => Promise<unknown>) =>
          attempt().catch((e) => (isDeadSocket(e) ? attempt() : Promise.reject(e)));
        return {
          values: () => retrying(() => Promise.resolve(run().values())),
          then: (res?: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
            retrying(() => Promise.resolve(run())).then(res, rej),
          catch: (rej?: (e: unknown) => unknown) =>
            retrying(() => Promise.resolve(run())).catch(rej),
        };
      };
    },
  }) as T;
}

async function createDb(): Promise<Db> {
  const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  if (url) {
    await (await import("./migrate")).migrate(url);
    const { default: postgres } = await import("postgres");
    // prepare:false keeps it working behind a transaction pooler too.
    // max>1 so one slow query can't wedge the instance; hard timeouts so a
    // pathological query fails fast instead of hanging. The schema lives in
    // db/migrations and is applied once per process (./migrate) before the
    // first query, and by `npm run migrate`.
    return drizzlePostgres(
      wrapWithReadRetry(
        postgres(url, {
          prepare: false,
          max: 4,
          idle_timeout: 20,
          max_lifetime: 60 * 10,
          connect_timeout: 15,
          connection: { statement_timeout: 25_000 },
        }),
      ),
      { schema },
    );
  }
  // Local dev with no database URL: embedded PGlite under .data/, bootstrapped
  // from the same migration files.
  const { PGlite } = await import("@electric-sql/pglite");
  const fs = await import("fs");
  const path = await import("path");
  fs.mkdirSync(".data", { recursive: true });
  const pg = new PGlite(".data/pglite");
  const dir = path.join(process.cwd(), "db", "migrations");
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  }
  return drizzlePglite(pg, { schema });
}

export function getDb(): Promise<Db> {
  if (!globalForDb.__reckitDb) {
    const p = createDb();
    // Never cache a rejection: a transient pooler error on first connect must
    // not poison this instance forever.
    p.catch(() => {
      if (globalForDb.__reckitDb === p) globalForDb.__reckitDb = undefined;
    });
    globalForDb.__reckitDb = p;
  }
  return globalForDb.__reckitDb;
}

/** Every message (and SQLSTATE code) down the error's cause chain — the
 *  underlying postgres error lives one or two levels below the driver's
 *  wrapper. */
export function errorChain(e: unknown): string {
  const parts: string[] = [];
  let cur: unknown = e;
  for (let depth = 0; cur != null && depth < 5; depth++) {
    if (cur instanceof Error) {
      const code = (cur as { code?: unknown }).code;
      parts.push(`${cur.message}${code ? ` [${String(code)}]` : ""}`);
      cur = cur.cause;
    } else {
      parts.push(String(cur));
      break;
    }
  }
  // Drop the noisy multi-line SQL the wrapper embeds; keep first lines.
  return parts.map((p) => p.split("\n")[0]).join(" ← ");
}

export { schema };
