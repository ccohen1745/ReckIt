import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import SEED from "./epiq-bank-map.json";

// Bank-account mappings already made in EPIQ (exported 2026-12-17): which
// entity and GL cash account each bank account belongs to, by bank + last 4.
// Used to fill in ReckIt's mapping for accounts that have none. Never
// overwrites a mapping someone set in ReckIt.

type Seed = {
  entity: string;
  bank: string | null;
  mask: string | null;
  accountName: string | null;
  gl: string | null;
};
const seed = SEED as Seed[];

const normBank = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .split(" ")
    .filter(
      (w) =>
        w &&
        ![
          "bank",
          "the",
          "na",
          "n",
          "a",
          "of",
          "national",
          "association",
        ].includes(w),
    )
    .join("");
const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

export interface BankMapRow {
  accountId: string;
  institution: string;
  mask: string;
  name: string;
  entity: string;
  gl: string;
  result:
    | "mapped"
    | "entity-only (GL account not in the export)"
    | "ambiguous"
    | "no EPIQ match"
    | "already mapped";
  note?: string;
}

export async function applyEpiqBankMap(
  apply: boolean,
): Promise<{ rows: BankMapRow[]; summary: Record<string, number> }> {
  const db = await getDb();
  const res = await db.execute(sql`
    SELECT a.account_id, a.name, a.official_name, a.mask, a.entity, a.gl_account, a.ignored, i.institution
    FROM plaid_accounts a LEFT JOIN plaid_items i ON i.item_id = a.item_id
    ORDER BY i.institution, a.mask`);
  const accounts = (
    Array.isArray(res) ? res : (res as { rows: Record<string, unknown>[] }).rows
  ) as Record<string, unknown>[];
  const entRes = await db.execute(sql`SELECT DISTINCT entity FROM gl_entries`);
  const entRows = (
    Array.isArray(entRes)
      ? entRes
      : (entRes as { rows: Record<string, unknown>[] }).rows
  ) as Record<string, unknown>[];
  const entityCode = new Map(
    entRows.map((r) => [String(r.entity).toUpperCase(), String(r.entity)]),
  );

  const rows: BankMapRow[] = [];
  for (const a of accounts) {
    if (a.ignored) continue;
    const base = {
      accountId: String(a.account_id),
      institution: String(a.institution ?? ""),
      mask: String(a.mask ?? ""),
      name: String(a.official_name || a.name || ""),
    };
    if (a.entity && a.gl_account) {
      rows.push({
        ...base,
        entity: String(a.entity),
        gl: String(a.gl_account),
        result: "already mapped",
      });
      continue;
    }
    let cands = seed.filter(
      (s) =>
        s.mask &&
        s.mask === base.mask &&
        s.bank &&
        normBank(s.bank) === normBank(base.institution),
    );
    if (cands.length > 1) {
      const names = [
        normName(String(a.name ?? "")),
        normName(String(a.official_name ?? "")),
      ].filter(Boolean);
      const byName = cands.filter(
        (c) =>
          c.accountName &&
          names.some(
            (n) =>
              n.includes(normName(c.accountName!)) ||
              normName(c.accountName!).includes(n),
          ),
      );
      if (byName.length) cands = byName;
    }
    const distinct = [
      ...new Map(
        cands.map((c) => [`${c.entity.toUpperCase()}|${c.gl ?? ""}`, c]),
      ).values(),
    ];
    if (!distinct.length) {
      rows.push({ ...base, entity: "", gl: "", result: "no EPIQ match" });
      continue;
    }
    if (distinct.length > 1) {
      rows.push({
        ...base,
        entity: "",
        gl: "",
        result: "ambiguous",
        note: distinct.map((c) => `${c.entity} ${c.gl ?? ""}`).join(" / "),
      });
      continue;
    }
    const c = distinct[0];
    const entity = entityCode.get(c.entity.toUpperCase());
    if (!entity) {
      rows.push({
        ...base,
        entity: c.entity,
        gl: c.gl ?? "",
        result: "no EPIQ match",
        note: "EPIQ's entity is not in the GL export",
      });
      continue;
    }
    let gl = "";
    if (c.gl) {
      const hit = await db.execute(
        sql`SELECT 1 FROM gl_entries WHERE entity = ${entity} AND account = ${c.gl} LIMIT 1`,
      );
      const n = Array.isArray(hit)
        ? hit.length
        : ((hit as { rows: unknown[] }).rows?.length ?? 0);
      if (n) gl = c.gl;
    }
    const result: BankMapRow["result"] = gl
      ? "mapped"
      : "entity-only (GL account not in the export)";
    if (apply) {
      await db.execute(sql`
        UPDATE plaid_accounts
        SET entity = CASE WHEN entity = '' THEN ${entity} ELSE entity END,
            gl_account = CASE WHEN gl_account = '' AND (entity = '' OR entity = ${entity}) THEN ${gl} ELSE gl_account END,
            updated_at = now()
        WHERE account_id = ${base.accountId}`);
    }
    rows.push({
      ...base,
      entity,
      gl: gl || (c.gl ?? ""),
      result,
      note: gl
        ? undefined
        : c.gl
          ? `EPIQ says ${c.gl}`
          : "EPIQ has no GL account",
    });
  }
  const summary: Record<string, number> = {};
  for (const r of rows) summary[r.result] = (summary[r.result] ?? 0) + 1;
  return { rows, summary };
}
