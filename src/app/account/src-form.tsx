"use client";

import { useState, useTransition } from "react";
import { actionSetMySrc } from "./actions";

export function SrcForm({ current }: { current: string }) {
  const [src, setSrc] = useState(current);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setMsg(await actionSetMySrc(src)));
      }}
    >
      <input
        value={src}
        onChange={(e) => setSrc(e.target.value.toUpperCase())}
        maxLength={4}
        required
        className="w-24 rounded-md border border-[var(--control)] px-2 py-1.5 font-mono text-sm uppercase"
        aria-label="MRI source code"
      />
      <button className="btn-primary" disabled={pending || src === current}>
        {pending ? "Saving…" : "Save"}
      </button>
      {msg && (
        <span
          className={`text-xs ${msg.ok ? "text-[var(--good)]" : "text-[var(--bad)]"}`}
        >
          {msg.message}
        </span>
      )}
    </form>
  );
}
