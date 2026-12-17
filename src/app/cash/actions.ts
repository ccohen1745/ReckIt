"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { getEntities } from "@/lib/entity-service";
import {
  bookCashTxnDetailed,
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

export async function actionUpdateMapping(
  accountId: string,
  field: "glAccount" | "offsetAccount" | "ignored" | "entity" | "nickname",
  value: string,
): Promise<{ ok: boolean; message: string }> {
  try {
    await guard();
    if (field === "entity" && !(await getEntities()).some((x) => x.code === value)) {
      return { ok: false, message: `Unknown entity: ${value}` };
    }
    const patch =
      field === "ignored"
        ? { ignored: value === "true" }
        : field === "nickname"
          ? { nickname: value.trim().slice(0, 60) }
          : { [field]: value.trim() };
    await updatePlaidAccountMapping(accountId, patch);
    revalidatePath("/cash");
    return { ok: true, message: field === "nickname" ? "Renamed." : "Saved." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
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
    await guard();
    await removePlaidItem(itemId);
    revalidatePath("/cash");
    return { ok: true, message: "Bank disconnected." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
