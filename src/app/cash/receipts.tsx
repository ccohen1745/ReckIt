"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ReceiptInfo } from "@/lib/receipts";

const MAX = 4 * 1024 * 1024;
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Phone photos are 3–12 MB; a receipt reads fine at 2000px. Shrink any
 *  image the browser can draw that is too big or too heavy, as JPEG. */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  if (file.size < 1.5 * 1024 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file; // e.g. HEIC outside Safari: send as-is if it fits
  }
}

/** The paperclip on a bank line: count, and a toggle for the panel. */
export function ReceiptToggle({ count, open, onClick }: { count: number; open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      title={count ? `${count} receipt${count === 1 ? "" : "s"}` : "Attach a receipt"}
      className={`btn btn-sm !px-2 ${count ? "!border-[var(--brand)] !text-[var(--brand)]" : ""}`}
    >
      <svg aria-hidden width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
      </svg>
      {count ? <span className="ml-1 text-xs font-semibold">{count}</span> : <span className="sr-only">Receipts</span>}
    </button>
  );
}

/** Receipts on one bank line: what's attached, and a drop zone to add more. */
export function ReceiptsPanel({ txnId, receipts, onMsg }: { txnId: string; receipts: ReceiptInfo[]; onMsg: (s: string) => void }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [over, setOver] = useState(false);

  async function upload(files: FileList | File[]) {
    const list = Array.from(files);
    if (!list.length) return;
    setUploading(list.length);
    let done = 0;
    const errs: string[] = [];
    for (const f0 of list) {
      const f = await shrink(f0);
      if (f.size > MAX) {
        errs.push(`${f0.name} is ${kb(f.size)} — receipts must be under 4 MB`);
        continue;
      }
      const body = new FormData();
      body.append("file", f);
      try {
        const res = await fetch(`/api/receipts?txn=${encodeURIComponent(txnId)}`, { method: "POST", body });
        const b = (await res.json().catch(() => ({ ok: false, error: `Upload failed (${res.status})` }))) as { ok: boolean; error?: string };
        if (b.ok) done++;
        else errs.push(`${f0.name}: ${b.error ?? "upload failed"}`);
      } catch {
        errs.push(`${f0.name}: upload failed — check your connection`);
      }
    }
    setUploading(0);
    const ok = done ? `${done} receipt${done === 1 ? "" : "s"} attached.` : "";
    onMsg([ok, errs.length ? `Not attached — ${errs.join("; ")}.` : ""].filter(Boolean).join(" "));
    if (done) router.refresh();
  }

  async function remove(r: ReceiptInfo) {
    if (!window.confirm(`Remove ${r.name}?`)) return;
    const res = await fetch(`/api/receipts/${r.id}`, { method: "DELETE" });
    const b = (await res.json().catch(() => ({ ok: false }))) as { ok: boolean; error?: string };
    onMsg(b.ok ? `${r.name} removed.` : (b.error ?? "Couldn't remove it."));
    if (b.ok) router.refresh();
  }

  return (
    <div className="space-y-2">
      {receipts.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {receipts.map((r) => (
            <li key={r.id} className="group flex w-56 items-center gap-2 rounded-lg border border-[var(--line)] bg-white p-1.5">
              <a href={`/api/receipts/${r.id}`} target="_blank" rel="noopener" className="shrink-0" title="Open">
                {r.mime.startsWith("image/") && r.mime !== "image/heic" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a private, signed-in file; next/image would proxy and cache it
                  <img src={`/api/receipts/${r.id}`} alt="" className="h-11 w-11 rounded object-cover" loading="lazy" />
                ) : (
                  <span className="flex h-11 w-11 items-center justify-center rounded bg-[var(--canvas)] text-[10px] font-semibold text-[var(--muted)]">
                    {r.mime === "application/pdf" ? "PDF" : "IMG"}
                  </span>
                )}
              </a>
              <div className="min-w-0 flex-1">
                <a href={`/api/receipts/${r.id}`} target="_blank" rel="noopener" className="block truncate text-xs font-medium hover:underline" title={r.name}>
                  {r.name}
                </a>
                <div className="truncate text-[10px] text-[var(--faint)]" title={`${r.uploadedBy} · ${r.createdAt}`}>
                  {kb(r.size)} · {r.createdAt.slice(0, 10)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => remove(r)}
                className="shrink-0 rounded px-1 text-sm text-[var(--faint)] hover:bg-[var(--canvas)] hover:text-[var(--bad)]"
                aria-label={`Remove ${r.name}`}
                title="Remove"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void upload(e.dataTransfer.files);
        }}
        onClick={() => input.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
        className={`flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-3 text-xs transition-colors ${
          over ? "border-[var(--brand)] bg-white text-[var(--brand)]" : "border-[var(--line)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--ink)]"
        }`}
      >
        {uploading ? (
          <span>Uploading {uploading} file{uploading === 1 ? "" : "s"}…</span>
        ) : (
          <span>
            <span className="font-medium text-[var(--ink)]">Drop a receipt here</span> or click to choose · photo or PDF, under 4 MB
          </span>
        )}
        <input
          ref={input}
          type="file"
          accept="image/*,application/pdf"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void upload(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
