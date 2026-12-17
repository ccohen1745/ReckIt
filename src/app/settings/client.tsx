"use client";

import { useState, useTransition } from "react";
import type { EntityInfo } from "@/lib/entities";
import {
  actionAddUser,
  actionRemoveUser,
  actionResetPassword,
  actionSetEntityName,
  actionSetUserSrc,
} from "./actions";

export function EntityNames({ entities }: { entities: EntityInfo[] }) {
  const [msg, setMsg] = useState("");
  const [, start] = useTransition();
  if (!entities.length)
    return (
      <p className="text-sm text-[var(--faint)]">None yet — load a GL first.</p>
    );
  return (
    <div>
      <table className="tbl text-sm">
        <thead>
          <tr>
            <th className="w-28">Code</th>
            <th>Display name</th>
          </tr>
        </thead>
        <tbody>
          {entities.map((e) => (
            <tr key={e.code}>
              <td className="font-mono">{e.code}</td>
              <td>
                <input
                  defaultValue={e.name}
                  placeholder="e.g. Holdings LLC"
                  aria-label={`Name for ${e.code}`}
                  className="w-full max-w-sm rounded-md border border-[var(--control)] px-2 py-1"
                  onBlur={(ev) => {
                    const v = ev.target.value;
                    if (v === e.name) return;
                    start(async () =>
                      setMsg((await actionSetEntityName(e.code, v)).message),
                    );
                  }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {msg && <p className="mt-2 text-xs text-[var(--muted)]">{msg}</p>}
    </div>
  );
}

export function UserAccess({
  me,
  users,
}: {
  me: string;
  users: {
    email: string;
    role: string;
    lastLoginAt: string | null;
    src: string;
  }[];
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [src, setSrc] = useState("CC");
  const [msg, setMsg] = useState<{
    ok: boolean;
    message: string;
    password?: string;
  } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <table className="tbl text-sm">
        <thead>
          <tr>
            <th>Email</th>
            <th>Role</th>
            <th>SRC</th>
            <th>Last sign-in</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.email}>
              <td>{u.email}</td>
              <td>{u.role}</td>
              <td>
                <input
                  defaultValue={u.src}
                  maxLength={4}
                  aria-label={`SRC for ${u.email}`}
                  className="w-16 rounded border border-[var(--control)] px-1.5 py-0.5 font-mono text-xs uppercase"
                  onBlur={(ev) => {
                    const v = ev.target.value.trim().toUpperCase();
                    if (v && v !== u.src)
                      start(async () =>
                        setMsg(await actionSetUserSrc(u.email, v)),
                      );
                  }}
                />
              </td>
              <td className="text-[var(--faint)]">
                {u.lastLoginAt
                  ? new Date(u.lastLoginAt).toLocaleString()
                  : "never"}
              </td>
              <td className="space-x-2 whitespace-nowrap text-right">
                {u.email !== me && (
                  <>
                    <button
                      className="btn btn-sm"
                      disabled={pending}
                      onClick={() =>
                        start(async () =>
                          setMsg(await actionResetPassword(u.email)),
                        )
                      }
                    >
                      Reset password
                    </button>
                    <button
                      className="btn btn-sm"
                      disabled={pending}
                      onClick={() => {
                        if (
                          confirm(
                            `Remove ${u.email}? They will no longer be able to sign in.`,
                          )
                        )
                          start(async () =>
                            setMsg(await actionRemoveUser(u.email)),
                          );
                      }}
                    >
                      Remove
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          start(async () => {
            const r = await actionAddUser(email, role, src);
            setMsg(r);
            if (r.ok) setEmail("");
          });
        }}
      >
        <input
          type="email"
          required
          value={email}
          onChange={(ev) => setEmail(ev.target.value)}
          placeholder="name@company.com"
          className="w-64 rounded-md border border-[var(--control)] px-2 py-1 text-sm"
        />
        <select
          value={role}
          onChange={(ev) => setRole(ev.target.value as "member" | "admin")}
          className="rounded-md border border-[var(--control)] px-2 py-1 text-sm"
        >
          <option value="member">member</option>
          <option value="admin">admin</option>
        </select>
        <input
          value={src}
          onChange={(ev) => setSrc(ev.target.value.toUpperCase())}
          maxLength={4}
          required
          aria-label="MRI SRC"
          title="MRI source code for this user's exports"
          className="w-20 rounded-md border border-[var(--control)] px-2 py-1 font-mono text-sm uppercase"
        />
        <button className="btn-primary" disabled={pending}>
          Add user
        </button>
      </form>
      {msg && (
        <div
          className={`mt-2 text-xs ${msg.ok ? "text-[var(--good)]" : "text-[var(--bad)]"}`}
        >
          {msg.message}
          {msg.password && (
            <div className="mt-1 flex items-center gap-2">
              <code className="rounded bg-[var(--canvas)] px-2 py-1 font-mono text-sm text-[var(--ink)] select-all">
                {msg.password}
              </code>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => navigator.clipboard?.writeText(msg.password!)}
              >
                Copy
              </button>
              <span className="text-[var(--muted)]">Shown once.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
