"use client";

import { useState, useTransition } from "react";
import { forgotPassword, signIn } from "./actions";

const input =
  "w-full rounded-lg border border-[var(--line)] px-3 py-2 text-sm outline-none focus:border-[var(--brand)]";
const button =
  "w-full rounded-lg bg-[var(--brand)] px-3 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-60";
const label = "block text-xs font-medium text-[var(--muted)]";

export function LoginForm({ next }: { next: string }) {
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();

  const switchTo = (m: "signin" | "forgot") => {
    setMode(m);
    setMsg(null);
  };

  return (
    <form
      className="mt-6 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = mode === "signin" ? await signIn(email, password, next) : await forgotPassword(email);
          if (r) setMsg(r);
        });
      }}
    >
      <label className={label} htmlFor="email">
        Email
      </label>
      <input
        id="email"
        type="email"
        autoComplete="username"
        required
        autoFocus
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className={input}
        placeholder="you@company.com"
      />
      {mode === "signin" && (
        <>
          <label className={label} htmlFor="password">
            Password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={input}
          />
        </>
      )}
      <button type="submit" disabled={pending} className={button}>
        {mode === "signin" ? (pending ? "Signing in…" : "Sign in") : pending ? "Sending…" : "Email me a reset link"}
      </button>
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.message}</p>}
      <button
        type="button"
        className="text-xs text-[var(--muted)] underline"
        onClick={() => switchTo(mode === "signin" ? "forgot" : "signin")}
      >
        {mode === "signin" ? "Forgot password?" : "Back to sign in"}
      </button>
      <p className="text-xs text-[var(--faint)]">No account? Ask your administrator to add you.</p>
    </form>
  );
}
