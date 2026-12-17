"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { config } from "@/lib/config";
import { isAdmin } from "@/lib/users";
import { getEntities } from "@/lib/entity-service";
import {
  bookCashTxnDetailed,
  glAccountsFor,
  listPlaidAccountMappings,
  suggestAccountMappings,
  type MappingSuggestion,
  removePlaidItem,
  setManualBooked,
  suggestForTxn,
  syncTransactions,
  updatePlaidAccountMapping,
  type BookLineInput,
  type BookSuggestion,
} from "@/lib/plaid";

async function guard(): Promise<void> {
  if (!(await auth())) throw new Error("Not signed in, or access was removed.");
}

async function adminGuard(): Promise<void> {
  const me = await auth();
  if (!me) throw new Error("Not signed in, or access was removed.");
  if (config.authEnabled && !(me.email && (await isAdmin(me.email)))) {
    throw new Error("Only an admin can disconnect a bank.");
  }
}

export async function actionSyncTransactions(): Promise<{ ok: boolean; message: string }> {
  try {
    await guard();
    const r = await syncTransactions();
    revalidatePath("/cash");
    const errs = r.errors.length ? ` · ${r.errors.join("; ")}` : "";
    return {
      ok: r.errors.length === 0,
      message: `Synced — ${r.added} new, ${r.modified} updated, ${r.removed} removed${errs}`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

type MapField = "glAccount" | "offsetAccount" | "ignored" | "entity" | "nickname";

/** The bank account's stored mapping, or null if it is gone. */
async function mappingOf(accountId: string) {
  const feed = await listPlaidAccountMappings();
  return feed.find((a) => a.accountId === accountId) ?? null;
}

/**
 * One mapping field. Validated here, not trusted from the picker: the
 * entity must be a known entity, and a GL account (cash or offset) must be
 * on THAT entity's books — matching uses entity + account together, so an
 * account from another entity's chart would silently never match.
 * Changing the entity clears accounts the new entity doesn't carry.
 */
export async function actionUpdateMapping(
  accountId: string,
  field: MapField,
  value: string,
): Promise<{ ok: boolean; message: string }> {
  try {
    await guard();
    const cur = await mappingOf(accountId);
    if (!cur) return { ok: false, message: "That bank account is no longer connected." };
    const v = value.trim();
    if (field === "ignored") {
      await updatePlaidAccountMapping(accountId, { ignored: v === "true" });
    } else if (field === "nickname") {
      await updatePlaidAccountMapping(accountId, { nickname: v.slice(0, 60) });
    } else if (field === "entity") {
      if (!(await getEntities()).some((x) => x.code === v)) {
        return { ok: false, message: `Unknown entity: ${v || "(blank)"}` };
      }
      const accts = new Set((await glAccountsFor(v)).map((g) => g.account));
      const patch: { entity: string; glAccount?: string; offsetAccount?: string } = { entity: v };
      const cleared: string[] = [];
      if (cur.glAccount && !accts.has(cur.glAccount)) {
        patch.glAccount = "";
        cleared.push(`cash account ${cur.glAccount}`);
      }
      if (cur.offsetAccount && !accts.has(cur.offsetAccount)) {
        patch.offsetAccount = "";
        cleared.push(`offset ${cur.offsetAccount}`);
      }
      await updatePlaidAccountMapping(accountId, patch);
      revalidatePath("/cash");
      revalidatePath("/");
      return {
        ok: true,
        message: cleared.length
          ? `Entity set to ${v}. Cleared ${cleared.join(" and ")} — not on ${v}'s books.`
          : `Entity set to ${v}.`,
      };
    } else {
      // glAccount / offsetAccount
      if (v) {
        if (!cur.entity) return { ok: false, message: "Choose the entity first." };
        const g = (await glAccountsFor(cur.entity)).find((x) => x.account === v);
        if (!g) return { ok: false, message: `${cur.entity} has no GL account ${v}.` };
      }
      await updatePlaidAccountMapping(accountId, { [field]: v });
    }
    revalidatePath("/cash");
    revalidatePath("/");
    return { ok: true, message: field === "nickname" ? "Renamed." : "Saved." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Entity + GL cash account in one step — what a suggestion's "Use" (and
 *  "Apply all EPIQ suggestions") sends. Each pair is validated; one bad
 *  pair doesn't block the rest, and the message says which were skipped. */
export async function actionMapAccounts(
  maps: { accountId: string; entity: string; glAccount: string }[],
): Promise<{ ok: boolean; message: string }> {
  try {
    await guard();
    const known = new Set((await getEntities()).map((e) => e.code));
    const current = new Map((await listPlaidAccountMappings()).map((a) => [a.accountId, a]));
    const chart = new Map<string, Set<string>>();
    const chartOf = async (entity: string) => {
      if (!chart.has(entity)) chart.set(entity, new Set((await glAccountsFor(entity)).map((g) => g.account)));
      return chart.get(entity)!;
    };
    let done = 0;
    const skipped: string[] = [];
    for (const m of maps.slice(0, 500)) {
      const cur = current.get(m.accountId);
      const entity = m.entity.trim();
      const gl = m.glAccount.trim();
      if (!cur) {
        skipped.push(`${m.accountId.slice(0, 6)}… (not connected)`);
        continue;
      }
      if (!known.has(entity)) {
        skipped.push(`…${cur.mask} (unknown entity ${entity})`);
        continue;
      }
      const accts = await chartOf(entity);
      if (gl && !accts.has(gl)) {
        skipped.push(`…${cur.mask} (${entity} has no ${gl})`);
        continue;
      }
      await updatePlaidAccountMapping(m.accountId, {
        entity,
        // Entity-only suggestions keep a cash account only if it still
        // belongs to the chosen entity.
        glAccount: gl || (accts.has(cur.glAccount) ? cur.glAccount : ""),
        offsetAccount: accts.has(cur.offsetAccount) ? cur.offsetAccount : "",
      });
      done++;
    }
    revalidatePath("/cash");
    revalidatePath("/");
    return {
      ok: skipped.length === 0,
      message:
        `Mapped ${done} account${done === 1 ? "" : "s"}.` +
        (skipped.length ? ` Skipped: ${skipped.join("; ")}.` : ""),
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Mapping suggestions for the panel — advisory; errors collapse to none. */
export async function actionSuggestMappings(
  accountIds: string[],
): Promise<{ suggestions: Record<string, MappingSuggestion[]> }> {
  try {
    await guard();
    return { suggestions: await suggestAccountMappings(accountIds.length ? accountIds : undefined) };
  } catch {
    return { suggestions: {} };
  }
}

export async function actionMarkBooked(
  txnId: string,
  booked: boolean,
  note: string,
): Promise<{ ok: boolean; message: string }> {
  try {
    await guard();
    const r = await setManualBooked(txnId, booked, note);
    revalidatePath("/cash");
    return r;
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** "Booked before as" chips for the open entry form. Advisory: a failure
 *  here must never block booking, so errors collapse to an empty list. */
export async function actionSuggest(txnId: string): Promise<{ suggestions: BookSuggestion[] }> {
  try {
    await guard();
    return { suggestions: await suggestForTxn(txnId) };
  } catch {
    return { suggestions: [] };
  }
}

export async function actionBookDetailed(
  txnId: string,
  input: { date: string; memo: string; cashJob: string; lines: BookLineInput[] },
): Promise<{ ok: boolean; message: string }> {
  try {
    await guard();
    const r = await bookCashTxnDetailed(txnId, input);
    revalidatePath("/cash");
    revalidatePath("/entries");
    return r;
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function actionRemovePlaidItem(itemId: string): Promise<{ ok: boolean; message: string }> {
  try {
    await adminGuard();
    await removePlaidItem(itemId);
    revalidatePath("/cash");
    return { ok: true, message: "Bank disconnected." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
