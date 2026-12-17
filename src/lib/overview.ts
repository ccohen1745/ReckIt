import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { getEntities } from "./entity-service";
import { getCashFeed, plaidEnabled } from "./plaid";
import { latestGlRefresh } from "./service";

// The summary home page: one read of the whole portfolio. Cash per GL uses
// the balance rule from gl-balances.ts (MRI's printed Balance on the last
// row per entity × account) for cash accounts 1000–1099.

export interface Overview {
  /** null = whole portfolio; otherwise the entity every figure is scoped to. */
  entity: string | null;
  /** Entity view: its 10xx cash accounts. */
  cashAccounts: { account: string; name: string; cash: number }[];
  gl: {
    loadedAt: string | null;
    file: string;
    entries: number;
    entities: number;
  };
  cashGl: number;
  cashByEntity: { code: string; name: string; cash: number }[];
  months: { key: number; entries: number; volume: number }[];
  missingOpening: { code: string; name: string }[];
  drafts: number;
  bank: null | {
    accounts: number;
    unmapped: number;
    balance: number;
    open: number;
    drafted: number;
    booked: number;
    lastSync: string | null;
    openByEntity: {
      code: string;
      name: string;
      open: number;
      amount: number;
    }[];
  };
}

type Row = Record<string, unknown>;
const rows = (r: unknown): Row[] =>
  Array.isArray(r) ? r : ((r as { rows?: Row[] }).rows ?? []);

export async function getOverview(
  entity: string | null = null,
): Promise<Overview> {
  const db = await getDb();
  const ent = entity ? sql`AND entity = ${entity}` : sql``;
  const [entities, refresh] = await Promise.all([
    getEntities(),
    latestGlRefresh().catch(() => null),
  ]);
  const nameOf = new Map(entities.map((e) => [e.code, e.name]));

  const [cashRes, monthRes, openRes, countRes, draftRes] = await Promise.all([
    db.execute(sql`
      SELECT DISTINCT ON (entity, account) entity, account, account_name, balance::float8 AS balance
      FROM gl_entries
      WHERE account >= '1000' AND account < '1100' ${ent}
      ORDER BY entity, account, seq DESC`),
    db.execute(sql`
      SELECT period_key AS key, count(*)::int AS entries, sum(debit)::float8 AS volume
      FROM gl_entries WHERE NOT is_opening AND period_key IS NOT NULL ${ent}
      GROUP BY period_key ORDER BY period_key`),
    db.execute(
      sql`SELECT entity FROM gl_entries WHERE true ${ent} GROUP BY entity HAVING NOT bool_or(is_opening)`,
    ),
    db.execute(
      sql`SELECT count(*)::int AS n, count(DISTINCT entity)::int AS e FROM gl_entries WHERE true ${ent}`,
    ),
    db.execute(
      sql`SELECT count(*)::int AS n FROM journal_entries WHERE status = 'Draft' ${ent}`,
    ),
  ]);
  const cashRows = rows(cashRes).map((r) => ({
    entity: String(r.entity),
    account: String(r.account),
    name: String(r.account_name ?? ""),
    cash: Number(r.balance) || 0,
  }));
  const perEntity = new Map<string, number>();
  for (const r of cashRows)
    perEntity.set(r.entity, (perEntity.get(r.entity) ?? 0) + r.cash);

  const cashByEntity = [...perEntity.entries()]
    .map(([code, cash]) => ({ code, name: nameOf.get(code) ?? "", cash }))
    .filter((r) => Math.abs(r.cash) >= 0.005)
    .sort((a, b) => b.cash - a.cash);
  const months = rows(monthRes)
    .map((r) => ({
      key: Number(r.key),
      entries: Number(r.entries),
      volume: Number(r.volume) || 0,
    }))
    .slice(-13);
  const counts = rows(countRes)[0] ?? {};

  let bank: Overview["bank"] = null;
  if (plaidEnabled()) {
    try {
      const feed = await getCashFeed(30);
      const live = feed.accounts.filter(
        (a) => !a.ignored && (!entity || a.entity === entity),
      );
      const byEnt = new Map<string, { open: number; amount: number }>();
      for (const t of feed.txns) {
        if (t.status !== "open") continue;
        if (entity && t.entity !== entity) continue;
        const k = t.entity || "—";
        const cur = byEnt.get(k) ?? { open: 0, amount: 0 };
        cur.open += 1;
        cur.amount += Math.abs(t.inflow);
        byEnt.set(k, cur);
      }
      bank = {
        accounts: live.length,
        unmapped: feed.accounts.filter(
          (a) => !a.ignored && (!a.entity || !a.glAccount),
        ).length,
        balance: live.reduce((s, a) => s + (a.balanceCurrent ?? 0), 0),
        open: entity
          ? feed.txns.filter((t) => t.entity === entity && t.status === "open")
              .length
          : feed.counts.open,
        drafted: entity
          ? feed.txns.filter(
              (t) => t.entity === entity && t.status === "drafted",
            ).length
          : feed.counts.drafted,
        booked: entity
          ? feed.txns.filter(
              (t) =>
                t.entity === entity &&
                (t.status === "booked" || t.status === "cleared"),
            ).length
          : feed.counts.booked + feed.counts.cleared,
        lastSync: feed.lastSync,
        openByEntity: [...byEnt.entries()]
          .map(([code, v]) => ({ code, name: nameOf.get(code) ?? "", ...v }))
          .sort((a, b) => b.open - a.open),
      };
    } catch (e) {
      console.error("overview: bank feed unavailable", e);
    }
  }

  return {
    entity,
    cashAccounts: cashRows
      .filter((r) => Math.abs(r.cash) >= 0.005)
      .sort((a, b) => b.cash - a.cash)
      .map(({ account, name, cash }) => ({ account, name, cash })),
    gl: {
      loadedAt: refresh?.refreshedAt
        ? new Date(refresh.refreshedAt).toISOString()
        : null,
      file: refresh?.sourceFile ?? "",
      entries: Number(counts.n) || 0,
      entities: Number(counts.e) || 0,
    },
    cashGl: cashByEntity.reduce((s, r) => s + r.cash, 0),
    cashByEntity,
    months,
    missingOpening: rows(openRes).map((r) => ({
      code: String(r.entity),
      name: nameOf.get(String(r.entity)) ?? "",
    })),
    drafts: Number(rows(draftRes)[0]?.n) || 0,
    bank,
  };
}
