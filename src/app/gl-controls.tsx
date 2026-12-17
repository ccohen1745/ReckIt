"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { actionRefreshGl } from "./actions";

// Load the GL on demand: pull the newest MRI email attachment, or upload an
// export by hand. The morning cron does the same pull on its own.
export function RefreshGlButton({ pid }: { pid: string }) {
  const [pending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const upload = async (file: File) => {
    setUploading(true);
    setMsg(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/upload-gl?p=${pid}`, { method: "POST", body: form });
      const body = (await res.json()) as { ok: boolean; file?: string; entries?: number; error?: string };
      setMsg(
        body.ok
          ? { ok: true, message: `Ingested ${body.file} (${(body.entries ?? 0).toLocaleString()} entries)` }
          : { ok: false, message: body.error ?? `Upload failed (${res.status})` },
      );
      if (body.ok) router.refresh();
    } catch (e) {
      setMsg({ ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally {
      setUploading(false);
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
        disabled={uploading || pending}
        onClick={() => fileRef.current?.click()}
        title="Upload the MRI GL export (.xlsx or .csv) — or the whole close workbook; the GL sheet is found by its headers"
        className="btn"
      >
        {uploading ? "Uploading…" : "Upload GL file"}
      </button>
      <button
        disabled={pending || uploading}
        onClick={() => startTransition(async () => setMsg(await actionRefreshGl(pid)))}
        title="Pull the newest MRI GL export from the mailbox"
        className="btn-primary"
      >
        {pending ? "Reading GL export…" : "Refresh GL"}
      </button>
    </div>
  );
}
