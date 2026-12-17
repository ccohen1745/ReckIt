"use client";

import { useState, useTransition } from "react";
import { changePassword } from "./actions";

const input =
  "w-full rounded-lg border border-[var(--line)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]";

export function PasswordForm({ next = "/" }: { next?: string }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="mt-6 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await changePassword(pw, pw2, next);
          if (r) setMsg(r.message);
        });
      }}
    >
      <label className="block text-xs font-medium text-[var(--muted)]" htmlFor="pw">
        New password (at least 10 characters)
      </label>
      <input id="pw" type="password" autoComplete="new-password" required autoFocus value={pw} onChange={(e) => setPw(e.target.value)} className={input} />
      <label className="block text-xs font-medium text-[var(--muted)]" htmlFor="pw2">
        Confirm new password
      </label>
      <input id="pw2" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} className={input} />
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-lg bg-[var(--brand)] px-3 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-60"
      >
        {pending ? "Saving…" : "Save password"}
      </button>
      {msg && <p className="text-sm text-red-700">{msg}</p>}
    </form>
  );
}
