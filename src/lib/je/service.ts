import { csvCell, csvCode } from "@/lib/csv-cell";
import { and, asc, eq, inArray } from "drizzle-orm";
import { randomBytes } from "crypto";
import { getDb, schema } from "../db";
import { DEFAULT_ENTITY } from "../entities";
import { parsePeriodId, periodEnd, type Period } from "../period";

const { journalEntries, journalLines } = schema;

// Journal entry lifecycle: Draft -> Approved -> Exported.
// Lines are signed (DR positive / CR negative); a JE must net to zero before
// it can be approved. The export is the 16-column MRI upload CSV.

export interface JeLineInput {
  account: string;
  job: string;
  description: string;
  amount: number;
}

export interface Je {
  id: number;
  period: string;
  ref: string;
  status: string;
  entryDate: Date;
  entity: string;
  memo: string;
  lines: (JeLineInput & { id: number; lineNo: number })[];
}

/**
 * A line's amount in whole cents, exactly as the upload file will write it.
 * Symmetric half-away-from-zero: Math.round alone sends +0.125 and -0.125 in
 * opposite directions and unbalances the batch. Approval guards and the
 * exporter must measure in the SAME units, or a batch can pass the guard and
 * still land wrong in MRI.
 */
export function jeCents(amount: number): number {
  return Math.sign(amount) * Math.round(Math.abs(amount) * 100);
}

/** MRI-style 6-char batch ref, e.g. "2AXKQS". */
export function newRef(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
  const bytes = randomBytes(6);
  return [...bytes].map((b) => chars[b % chars.length]).join("");
}

export async function listJes(pid: string, entity?: string): Promise<Je[]> {
  const db = await getDb();
  const jes = await db
    .select()
    .from(journalEntries)
    .where(
      entity
        ? and(eq(journalEntries.period, pid), eq(journalEntries.entity, entity))
        : eq(journalEntries.period, pid),
    )
    .orderBy(asc(journalEntries.id));
  if (!jes.length) return [];
  const lines = await db
    .select()
    .from(journalLines)
    .where(inArray(journalLines.jeId, jes.map((j) => j.id)))
    .orderBy(asc(journalLines.lineNo));
  return jes.map((j) => ({
    ...j,
    lines: lines.filter((l) => l.jeId === j.id),
  }));
}

export async function createJe(
  pid: string,
  memo: string,
  lines: JeLineInput[],
  opts?: { entryDate?: Date; entity?: string },
): Promise<number> {
  const db = await getDb();
  // One transaction: a failure between the batch insert and its lines must
  // not strand a lineless batch — its memo blocks regeneration and wedges the
  // whole section until someone hand-deletes it.
  return db.transaction(async (tx) => {
    const [je] = await tx
      .insert(journalEntries)
      .values({
        period: pid,
        ref: newRef(),
        status: "Draft",
        entryDate: opts?.entryDate ?? periodEnd(parsePeriodId(pid)),
        entity: opts?.entity ?? DEFAULT_ENTITY,
        memo,
      })
      .returning();
    if (lines.length) {
      await tx.insert(journalLines).values(
        // Programmatic path — clamp to MRI's 50-char DESCRPN as a backstop.
        lines.map((l, i) => ({
          jeId: je.id,
          lineNo: i + 1,
          account: l.account,
          job: l.job,
          description: l.description.slice(0, 50),
          amount: l.amount,
        })),
      );
    }
    return je.id;
  });
}

export async function updateJeLines(
  jeId: number,
  lines: JeLineInput[],
  memo?: string,
  opts?: { entity?: string },
): Promise<void> {
  const db = await getDb();
  const [je] = await db.select().from(journalEntries).where(eq(journalEntries.id, jeId));
  if (!je || je.status === "Exported") throw new Error("JE not editable");
  // MRI's DESCRPN field is 50 characters. The review tab is a hand-edit
  // path, so over-limit lines are REFUSED with the line named — silently
  // truncating what the controller deliberately typed hides the problem
  // until the upload diverges from the app's copy of the entry.
  const over = lines.findIndex((l) => l.description.length > 50);
  if (over >= 0) {
    throw new Error(
      `Line ${over + 1}'s description is ${lines[over].description.length} characters — MRI caps it at 50.`,
    );
  }
  // One transaction: a failure between delete and insert must not eat lines.
  await db.transaction(async (tx) => {
    await tx.delete(journalLines).where(eq(journalLines.jeId, jeId));
    if (lines.length) {
      await tx.insert(journalLines).values(
        lines.map((l, i) => ({
          jeId,
          lineNo: i + 1,
          account: l.account,
          job: l.job,
          description: l.description,
          amount: l.amount,
        })),
      );
    }
    await tx
      .update(journalEntries)
      .set({
        status: "Draft",
        ...(memo !== undefined ? { memo } : {}),
        ...(opts?.entity !== undefined ? { entity: opts.entity } : {}),
        updatedAt: new Date(),
      })
      .where(eq(journalEntries.id, jeId));
  });
}

export async function setJeStatus(jeId: number, status: "Draft" | "Approved"): Promise<void> {
  const db = await getDb();
  if (status === "Approved") {
    const lines = await db.select().from(journalLines).where(eq(journalLines.jeId, jeId));
    if (!lines.length) throw new Error("JE has no lines");
    // Approving is what STAGES a batch for the upload file, so every guard the
    // board shows has to live here — not in the UI. A zero line is a figure
    // nobody filled in (the participation skeleton, an untouched tracker); the
    // board already calls such a section blocked, and a batch that carries one
    // would put a meaningless 0.00 row in front of MRI. Measured in exported
    // cents, so a line that merely ROUNDS to zero is caught with it.
    const blank = lines.filter((l) => jeCents(l.amount) === 0);
    if (blank.length) {
      const where = blank.slice(0, 3).map((l) => l.account).join(", ");
      throw new Error(
        `JE has ${blank.length} zero-amount line${blank.length > 1 ? "s" : ""} (${where}${blank.length > 3 ? ", …" : ""}) — fill in or remove them before approving`,
      );
    }
    // Measured in exported cents — the same units the CSV writes — so a batch
    // can't pass here and still land unbalanced in MRI (or vice versa).
    const netCents = lines.reduce((s, l) => s + jeCents(l.amount), 0);
    if (netCents !== 0) {
      throw new Error(`JE doesn't balance (net ${(netCents / 100).toFixed(2)})`);
    }
  }
  await db
    .update(journalEntries)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(journalEntries.id, jeId), eq(journalEntries.status, status === "Approved" ? "Draft" : "Approved")));
}

export async function deleteJe(jeId: number): Promise<void> {
  const db = await getDb();
  const [je] = await db.select().from(journalEntries).where(eq(journalEntries.id, jeId));
  if (!je) return;
  // Exported batches: the GL decides. A ref visible in the ledger has been
  // posted in MRI — that record must stand (reverse-and-rebook is the
  // correction path). A ref the ledger has never seen is a test download
  // that went nowhere; deleting it loses nothing, and "I exported it while
  // testing" shouldn't leave junk in the period forever.
  if (je.status === "Exported") {
    const { refsPosted } = await import("../gl-search");
    const posted = await refsPosted([{ ref: je.ref, entity: je.entity }]);
    if (posted.has(je.ref.toUpperCase())) {
      throw new Error(
        `${je.ref} is posted in the GL — it can't be deleted; draft a reversal instead.`,
      );
    }
  }
  await db.transaction(async (tx) => {
    await tx.delete(journalLines).where(eq(journalLines.jeId, jeId));
    await tx.delete(journalEntries).where(eq(journalEntries.id, jeId));
  });
}

/** The review copy: the EXACT bytes the MRI export would emit for what's
 *  staged right now, without flipping anything to Exported. The controller
 *  reads it in Excel, and only the real export locks the batches. */
export async function exportPreviewCsv(
  pid: string,
  entity?: string,
  src = "CC",
): Promise<{ csv: string; count: number }> {
  const jes = await listJes(pid, entity);
  const approved = jes.filter((j) => j.status === "Approved");
  return { csv: renderUploadCsv(approved, parsePeriodId(pid), src), count: approved.length };
}

/**
 * Draft the mirror image of a posted batch. MRI journal entries are immutable,
 * so a correction is always reverse-and-rebook: this produces the reversing
 * half as a Draft (every line's sign flipped, descriptions tagged) for review
 * before it goes back out in a UL CSV.
 */
export async function reverseBatch(
  pid: string,
  entity: string,
  ref: string,
): Promise<{ jeId: number; lines: number }> {
  const { getBatch } = await import("../gl-search");
  const batch = await getBatch(entity, ref);
  if (!batch) throw new Error(`No posted batch ${ref} found for ${entity}.`);
  if (!batch.lines.length) throw new Error(`Batch ${ref} has no lines.`);

  const lines: JeLineInput[] = batch.lines.map((l) => ({
    account: l.account,
    job: l.job,
    // MRI descriptions are capped at 50 chars on upload.
    description: `REV ${ref}: ${l.description}`.slice(0, 50),
    amount: -(l.debit - l.credit),
  }));

  const jeId = await createJe(pid, `Reversal of ${ref} (${entity})`, lines, { entity });
  return { jeId, lines: lines.length };
}

/**
 * Draft a NEW entry from a historical posted batch: same accounts, jobs,
 * descriptions and amounts, ready to edit. The fast path for anything that
 * books the same way every month.
 */
export async function copyBatch(
  pid: string,
  entity: string,
  ref: string,
  opts?: { entryDate?: Date; scale?: number },
): Promise<{ jeId: number; lines: number }> {
  const { getBatch } = await import("../gl-search");
  const batch = await getBatch(entity, ref);
  if (!batch) throw new Error(`No posted batch ${ref} found for ${entity}.`);
  if (!batch.lines.length) throw new Error(`Batch ${ref} has no lines.`);
  const k = opts?.scale ?? 1;
  const lines: JeLineInput[] = batch.lines.map((l) => ({
    account: l.account,
    job: l.job,
    description: l.description.slice(0, 50),
    amount: Math.round((l.debit - l.credit) * k * 100) / 100,
  }));
  const jeId = await createJe(pid, `Copied from ${ref} (${entity})`, lines, {
    entity,
    entryDate: opts?.entryDate,
  });
  return { jeId, lines: lines.length }
}

const CSV_HEADER =
  "PERIOD,REF,SOURCE,SITEID,ITEM,ENTITYID,ACCTNUM,DEPARTMENT,JOBCODE,AMT,DESCRPN,ENTRDATE,REVERSAL,STATUS,BASIS,ADDLDESC";

/** Renders the 16-column MRI upload format. Both exports go through here so
 *  the per-batch escape hatch can never drift from the one-file export — MRI
 *  rejects the whole upload on a single malformed column.
 *
 *  PERIOD, ENTRDATE, and ENTITYID come from each batch, not the close period:
 *  the workbook posts IR applications on the 1st of the FOLLOWING month (its
 *  JE_Approved shows PERIOD 202608 / 8/1 rows inside the July close), and the
 *  odd batch books to a different entity. Descriptions are capped at MRI's 50
 *  characters, same as the workbook macros. */
function renderUploadCsv(jes: Je[], p: Period, src = "CC"): string {
  const fallbackEnd = periodEnd(p);
  const rows: string[] = [CSV_HEADER];
  const q = csvCell;
  for (const je of jes) {
    const d = je.entryDate ?? fallbackEnd;
    // UTC fields, deliberately: entry dates are stored as instants, and this
    // process's timezone is whatever machine renders the export. Everything
    // that CREATES entry dates (Vercel = UTC midnight; local dev = ET
    // midnight, i.e. 04:00Z same day) lands on the intended calendar day
    // under UTC getters — while local getters on an ET machine would pull a
    // Vercel-created 8/1 batch back to 7/31 and post the IR application a
    // period early.
    const periodStr = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const dateStr = `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
    je.lines.forEach((l, i) => {
      rows.push(
        [
          periodStr,
          csvCode(je.ref),
          csvCode(src),
          "@",
          String(i + 1),
          csvCode(je.entity || DEFAULT_ENTITY),
          "RE" + csvCode(l.account.replace("-", "")),
          "@",
          csvCode(l.job || ""),
          String(jeCents(l.amount) / 100),
          q(l.description.slice(0, 50)),
          dateStr,
          "N",
          "P",
          "A",
          "",
        ].join(","),
      );
    });
  }
  return rows.join("\r\n") + "\r\n";
}

/** Approved JEs -> MRI upload CSV (matches JE_Approved_YYYYMM_*.csv), then
 *  mark Exported. With redo=true, re-emits already-Exported JEs (plus any
 *  newly Approved) without losing track of what was exported — for when a
 *  download failed or the file was misplaced. */
export async function exportApprovedCsv(
  pid: string,
  redo = false,
  entity?: string,
  src = "CC",
): Promise<{ csv: string; count: number }> {
  const db = await getDb();
  const jes = await listJes(pid, entity);
  const approved = jes.filter(
    (j) => j.status === "Approved" || (redo && j.status === "Exported"),
  );
  const csv = renderUploadCsv(approved, parsePeriodId(pid), src);

  const newlyExported = approved.filter((j) => j.status === "Approved");
  if (newlyExported.length) {
    await db
      .update(journalEntries)
      .set({ status: "Exported", updatedAt: new Date() })
      .where(inArray(journalEntries.id, newlyExported.map((j) => j.id)));
  }
  return { csv, count: approved.length };
}

/**
 * Escape hatch: emit ONE staged batch on its own, in the same format, and mark
 * just that batch Exported. The normal path is a single upload file for the
 * whole close; this is for the odd batch that has to go up by itself (a late
 * correction, or a re-download of one ref). Re-emitting an already-Exported
 * batch is allowed and leaves its status alone — same idea as redo=1.
 * `target` is the JE id, or its 6-char batch ref.
 */
export async function exportOneCsv(
  pid: string,
  target: number | string,
  src = "CC",
): Promise<{ csv: string; count: number; ref: string }> {
  const db = await getDb();
  const jes = await listJes(pid);
  const je =
    typeof target === "number"
      ? jes.find((j) => j.id === target)
      : jes.find((j) => j.ref === target.trim().toUpperCase());
  if (!je) throw new Error(`No batch ${target} in ${pid}.`);
  if (je.status === "Draft") {
    throw new Error(`Batch ${je.ref} isn't staged yet — approve & stage it first.`);
  }
  if (!je.lines.length) throw new Error(`Batch ${je.ref} has no lines.`);

  const csv = renderUploadCsv([je], parsePeriodId(pid), src);
  if (je.status === "Approved") {
    await db
      .update(journalEntries)
      .set({ status: "Exported", updatedAt: new Date() })
      .where(eq(journalEntries.id, je.id));
  }
  return { csv, count: 1, ref: je.ref };
}
