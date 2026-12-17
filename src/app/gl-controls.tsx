"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { actionGlUploadSlot } from "./actions";

type IngestReply = { ok: boolean; file?: string; entries?: number; entities?: number; error?: string };

// Load the GL by hand: upload the MRI AUTOMATED EXPORT (.xlsx). The scheduled
// morning task does the same through /api/ingest-gl. Large files go to
// Supabase Storage first: Vercel caps a request body at ~4.5 MB.
export function UploadGlButton({ pid }: { pid: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const upload = async (file: File) => {
    setMsg(null);
    try {
      setBusy("Uploading…");
      const slot = await actionGlUploadSlot(file.name);
      if (!slot.ok) throw new Error(slot.message);
      let res: Response;
      if (slot.mode === "storage") {
        const sb = createClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
          { auth: { persistSession: false } },
        );
        const up = await sb.storage.from(slot.bucket).uploadToSignedUrl(slot.path, slot.token, file);
        if (up.error) throw new Error(`Upload failed: ${up.error.message}`);
        setBusy("Loading GL… (a minute or two)");
        res = await fetch(`/api/ingest-gl?p=${pid}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ storagePath: slot.path, name: file.name }),
        });
      } else {
        setBusy("Loading GL…");
        const form = new FormData();
        form.append("file", file);
        res = await fetch(`/api/ingest-gl?p=${pid}`, { method: "POST", body: form });
      }
      const body = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as IngestReply;
      setMsg(
        body.ok
          ? {
              ok: true,
              message: `Loaded ${body.file}: ${(body.entries ?? 0).toLocaleString()} entries, ${body.entities ?? 0} entities`,
            }
          : { ok: false, message: body.error ?? `Load failed (${res.status})` },
      );
      if (body.ok) router.refresh();
    } catch (e) {
      setMsg({ ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-2.5">
      {msg && (
        <span
          className={`max-w-xs text-xs ${msg.ok ? "text-[var(--good)]" : "text-[var(--bad)]"}`}
          role="status"
        >
          {msg.message}
        </span>
      )}
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xlsm,.xls,.csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />
      <button
        disabled={!!busy}
        onClick={() => fileRef.current?.click()}
        title="Upload the MRI AUTOMATED EXPORT (.xlsx). It replaces the whole ledger."
        className="btn"
      >
        {busy ?? "Upload GL file"}
      </button>
    </div>
  );
}
