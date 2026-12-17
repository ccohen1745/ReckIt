"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { glUploadSlot, storageEnabled } from "@/lib/supabase/storage";
import {
  copyBatch,
  createJe,
  deleteJe,
  reverseBatch,
  setJeStatus,
  updateJeLines,
  type JeLineInput,
} from "@/lib/je/service";

type Result = { ok: boolean; message?: string };

/** Every action re-checks the allowlist: the proxy only proves a Supabase
 *  session exists, not that its email still has access. */
async function guard(): Promise<void> {
  if (!(await auth())) throw new Error("Not signed in, or access was removed.");
}

function touched() {
  revalidatePath("/entries");
  revalidatePath("/cash");
  revalidatePath("/search");
}

async function run<T extends Result>(fn: () => Promise<T>): Promise<T | Result> {
  // Expected refusals RETURN — an action that throws swaps the page for the
  // error boundary mid-edit.
  try {
    await guard();
    const r = await fn();
    touched();
    return r;
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Where the browser should send a GL file: a signed Supabase Storage slot
 *  when Storage is configured (the export is too big for a Vercel request
 *  body), else straight to /api/ingest-gl (local dev). */
export async function actionGlUploadSlot(
  fileName: string,
): Promise<
  | { ok: true; mode: "storage"; bucket: string; path: string; token: string }
  | { ok: true; mode: "direct" }
  | { ok: false; message: string }
> {
  try {
    await guard();
    if (!storageEnabled()) return { ok: true, mode: "direct" };
    return { ok: true, mode: "storage", ...(await glUploadSlot(fileName)) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function actionCreateJe(
  pid: string,
  memo: string,
  lines: JeLineInput[],
  entity?: string,
): Promise<Result> {
  return run(async () => {
    await createJe(pid, memo || "Manual entry", lines, entity ? { entity } : undefined);
    return { ok: true };
  });
}

export async function actionUpdateJeLines(
  jeId: number,
  lines: JeLineInput[],
  memo?: string,
  entity?: string,
): Promise<Result> {
  return run(async () => {
    await updateJeLines(jeId, lines, memo, entity !== undefined ? { entity } : undefined);
    return { ok: true };
  });
}

export async function actionSetJeStatus(jeId: number, status: "Draft" | "Approved"): Promise<Result> {
  return run(async () => {
    await setJeStatus(jeId, status);
    return { ok: true };
  });
}

export async function actionDeleteJe(jeId: number): Promise<Result> {
  return run(async () => {
    await deleteJe(jeId);
    return { ok: true };
  });
}

export async function actionReverseBatch(
  pid: string,
  entity: string,
  ref: string,
): Promise<{ ok: boolean; message: string }> {
  const r = await run(async () => {
    const { lines } = await reverseBatch(pid, entity, ref);
    return { ok: true, message: `Draft reversal of ${ref} created (${lines} lines) — review it on Bookings.` };
  });
  return { ok: r.ok, message: r.message ?? "" };
}

/** Historical batch → new editable draft (same lines, optional new date). */
export async function actionCopyBatch(
  pid: string,
  entity: string,
  ref: string,
  entryDate?: string,
): Promise<{ ok: boolean; message: string }> {
  const r = await run(async () => {
    const d = entryDate && /^\d{4}-\d{2}-\d{2}$/.test(entryDate) ? entryDate : null;
    const { lines } = await copyBatch(d ? d.slice(0, 7) : pid, entity, ref, {
      entryDate: d ? new Date(`${d}T00:00:00Z`) : undefined,
    });
    return { ok: true, message: `New draft copied from ${ref} (${lines} lines) — edit it on Bookings.` };
  });
  return { ok: r.ok, message: r.message ?? "" };
}
