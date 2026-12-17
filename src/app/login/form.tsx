"use client";

import { useState, useTransition } from "react";
import { sendMagicLink, verifyCode } from "./actions";

const input =
  "w-full rounded-lg border border-[var(--line)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]";
const button =
  "w-full rounded-lg bg-[var(--brand)] px-3 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-60";

export function LoginForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();

  if (sent) {
    return (
      <form
        className="mt-6 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await verifyCode(email, code, next);
            if (r) setMsg(r);
          });
        }}
      >
        <p className="text-sm text-[var(--muted)]">
          If <b>{email}</b> has access, we emailed it a sign-in code. Enter it here, or click the
          link in the email.
        </p>
        <label className="block text-xs font-medium text-[var(--muted)]" htmlFor="code">
          Sign-in code
        </label>
        <input
          id="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className={`${input} tracking-widest`}
          placeholder="123456"
        />
        <button type="submit" disabled={pending} className={button}>
          {pending ? "Checking…" : "Sign in"}
        </button>
        {msg && <p className="text-sm text-red-700">{msg.message}</p>}
        <button
          type="button"
          className="text-xs text-[var(--muted)] underline"
          onClick={() => {
            setSent(false);
            setCode("");
            setMsg(null);
          }}
        >
          Use a different email or send a new code
        </button>
      </form>
    );
  }

  return (
    <form
      className="mt-6 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await sendMagicLink(email, next);
          if (r.ok) {
            setSent(true);
            setMsg(null);
          } else setMsg(r);
        });
      }}
    >
      <label className="block text-xs font-medium text-[var(--muted)]" htmlFor="email">
        Work email
      </label>
      <input
        id="email"
        type="email"
        required
        autoFocus
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className={input}
        placeholder="you@company.com"
      />
      <button type="submit" disabled={pending} className={button}>
        {pending ? "Sending…" : "Email me a sign-in code"}
      </button>
      {msg && <p className="text-sm text-red-700">{msg.message}</p>}
    </form>
  );
}
