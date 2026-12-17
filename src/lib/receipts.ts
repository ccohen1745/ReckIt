import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { plaidTxns, receipts } from "@/lib/db/schema";

/** Under Vercel's 4.5 MB request cap (the app is reached through it). */
export const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;

export interface ReceiptInfo {
  id: number;
  name: string;
  mime: string;
  size: number;
  uploadedBy: string;
  createdAt: string;
}

/** What the file really is, from its first bytes — never the browser's
 *  claim, so nothing but an image or a PDF is ever stored or served. */
export function sniffMime(buf: Buffer): string | null {
  const b = buf.subarray(0, 16);
  if (b[0] === 0x25 && b.toString("latin1", 0, 5) === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.toString("latin1", 1, 4) === "PNG") return "image/png";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (b.toString("latin1", 0, 3) === "GIF") return "image/gif";
  if (b.toString("latin1", 4, 8) === "ftyp") {
    const brand = b.toString("latin1", 8, 12);
    if (["heic", "heix", "hevc", "mif1", "msf1"].includes(brand)) return "image/heic";
  }
  return null;
}

function cleanName(name: string, mime: string): string {
  const base = name.replace(/[\\/\u0000-\u001f\u007f"]/g, "").trim().slice(0, 120);
  if (base) return base;
  return `receipt.${mime === "application/pdf" ? "pdf" : mime.split("/")[1]}`;
}

export async function addReceipt(txnId: string, name: string, buf: Buffer, by: string): Promise<ReceiptInfo> {
  if (!buf.length) throw new Error("The file is empty.");
  if (buf.length > MAX_RECEIPT_BYTES) throw new Error("Receipts must be under 4 MB.");
  const mime = sniffMime(buf);
  if (!mime) throw new Error("Only images (JPEG, PNG, WebP, HEIC, GIF) and PDFs can be attached.");
  const db = await getDb();
  const [txn] = await db.select({ id: plaidTxns.id }).from(plaidTxns).where(eq(plaidTxns.txnId, txnId));
  if (!txn) throw new Error("That bank transaction no longer exists.");
  const [row] = await db
    .insert(receipts)
    .values({ txnId, name: cleanName(name, mime), mime, size: buf.length, data: buf, uploadedBy: by })
    .returning();
  return {
    id: row.id,
    name: row.name,
    mime: row.mime,
    size: row.size,
    uploadedBy: row.uploadedBy,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

/** Receipt metadata (no bytes) for these transactions. */
export async function receiptsFor(txnIds: string[]): Promise<Map<string, ReceiptInfo[]>> {
  const out = new Map<string, ReceiptInfo[]>();
  if (!txnIds.length) return out;
  const db = await getDb();
  const rows = await db
    .select({
      id: receipts.id,
      txnId: receipts.txnId,
      name: receipts.name,
      mime: receipts.mime,
      size: receipts.size,
      uploadedBy: receipts.uploadedBy,
      createdAt: receipts.createdAt,
    })
    .from(receipts)
    .where(inArray(receipts.txnId, txnIds))
    .orderBy(asc(receipts.id));
  for (const r of rows) {
    const list = out.get(r.txnId) ?? [];
    list.push({
      id: r.id,
      name: r.name,
      mime: r.mime,
      size: r.size,
      uploadedBy: r.uploadedBy,
      createdAt: new Date(r.createdAt).toISOString(),
    });
    out.set(r.txnId, list);
  }
  return out;
}

export async function getReceipt(id: number) {
  const db = await getDb();
  const [r] = await db.select().from(receipts).where(eq(receipts.id, id));
  return r ?? null;
}

/** Remove a receipt. Members may remove their own; admins any. */
export async function deleteReceipt(id: number, by: string, admin: boolean): Promise<void> {
  const db = await getDb();
  const [r] = await db.select({ uploadedBy: receipts.uploadedBy }).from(receipts).where(eq(receipts.id, id));
  if (!r) throw new Error("That receipt is already gone.");
  if (!admin && r.uploadedBy && r.uploadedBy.toLowerCase() !== by.toLowerCase()) {
    throw new Error("Only the person who attached it, or an admin, can remove it.");
  }
  await db.delete(receipts).where(and(eq(receipts.id, id)));
}
