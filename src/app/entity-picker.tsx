"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EntityInfo } from "@/lib/entities";

// Type-to-search entity switcher. Matches any part of the code or name
// ("0605", "midwood", "hotel 54"), keeps recent and starred entities on top,
// and opens from anywhere with Ctrl/⌘+K. Recents and stars live in this
// browser (localStorage).

const RECENT_KEY = "reckit.entities.recent";
const STAR_KEY = "reckit.entities.starred";

function load(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
const save = (key: string, v: string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
};

type Row = { e: EntityInfo; section?: string };

export function EntityPicker({
  entities,
  current,
  onPick,
}: {
  entities: EntityInfo[];
  current: string;
  onPick: (code: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const [starred, setStarred] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // Opening resets the search and re-reads recents/stars (another tab may
  // have changed them).
  const openPicker = () => {
    setRecent(load(RECENT_KEY));
    setStarred(load(STAR_KEY));
    setQ("");
    setHi(0);
    setOpen(true);
  };

  // Ctrl/⌘+K anywhere opens the picker.
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        openPicker();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => input.current?.focus(), 0);
  }, [open]);

  const byCode = useMemo(
    () => new Map(entities.map((e) => [e.code, e])),
    [entities],
  );
  const cur = byCode.get(current);

  const rows: Row[] = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      const hay = (e: EntityInfo) => `${e.code} ${e.name}`.toLowerCase();
      const score = (e: EntityInfo) => {
        const c = e.code.toLowerCase();
        const w = words[0];
        if (c === w) return 0;
        if (c.startsWith(w)) return 1;
        if (e.name.toLowerCase().startsWith(w)) return 2;
        if (starred.includes(e.code)) return 3;
        return 4;
      };
      return entities
        .filter((e) => words.every((w) => hay(e).includes(w)))
        .sort((a, b) => score(a) - score(b) || a.code.localeCompare(b.code))
        .map((e) => ({ e }));
    }
    const out: Row[] = [];
    const used = new Set<string>();
    const add = (codes: string[], section: string) => {
      let first = true;
      for (const c of codes) {
        const e = byCode.get(c);
        if (!e || used.has(c)) continue;
        used.add(c);
        out.push({ e, section: first ? section : undefined });
        first = false;
      }
    };
    add(starred, "Starred");
    add(recent, "Recent");
    add(
      entities.map((e) => e.code),
      `All entities (${entities.length})`,
    );
    return out;
  }, [q, entities, byCode, starred, recent]);

  useEffect(() => {
    list.current
      ?.querySelector(`[data-i="${hi}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [hi]);

  const pick = (code: string) => {
    const r = [code, ...recent.filter((c) => c !== code)].slice(0, 6);
    setRecent(r);
    save(RECENT_KEY, r);
    setOpen(false);
    onPick(code);
  };
  const toggleStar = (code: string) => {
    const s = starred.includes(code)
      ? starred.filter((c) => c !== code)
      : [...starred, code];
    setStarred(s);
    save(STAR_KEY, s);
  };

  return (
    <div ref={box} className="relative mx-3 mb-2">
      <button
        onClick={() => (open ? setOpen(false) : openPicker())}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Switch entity (Ctrl/⌘+K)"
        className="flex w-full items-center justify-between gap-2 rounded-lg bg-white/[0.08] px-2.5 py-2 text-left text-[13px] text-white hover:bg-white/[0.12]"
      >
        {cur ? (
          <span className="min-w-0">
            <span className="block font-mono text-[11px] text-[#9cc3bc]">
              {cur.code}
            </span>
            <span className="block truncate">{cur.name || cur.code}</span>
          </span>
        ) : (
          <span className="text-[#9cc3bc]">No entities yet — load a GL</span>
        )}
        <span className="shrink-0 rounded border border-white/20 px-1 text-[10px] text-[#9cc3bc]">
          ⌘K
        </span>
      </button>
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-start justify-center bg-[rgba(10,30,28,0.45)] px-3 pt-[12vh]"
            onMouseDown={(ev) => {
              if (ev.target === ev.currentTarget) setOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-label="Switch entity"
              className="w-[36rem] max-w-full overflow-hidden rounded-xl border border-[var(--line)] bg-white text-[13px] text-[var(--ink)] shadow-2xl"
            >
              <input
                ref={input}
                value={q}
                onChange={(ev) => {
                  setQ(ev.target.value);
                  setHi(0);
                }}
                onKeyDown={(ev) => {
                  if (ev.key === "ArrowDown") {
                    ev.preventDefault();
                    setHi((h) => Math.min(h + 1, rows.length - 1));
                  } else if (ev.key === "ArrowUp") {
                    ev.preventDefault();
                    setHi((h) => Math.max(h - 1, 0));
                  } else if (ev.key === "Enter") {
                    ev.preventDefault();
                    if (rows[hi]) pick(rows[hi].e.code);
                  } else if (ev.key === "Escape") {
                    setOpen(false);
                  }
                }}
                placeholder="Search entities by code or name…"
                className="w-full border-b border-[var(--line)] px-4 py-3.5 text-[15px] outline-none"
              />
              <div
                ref={list}
                role="listbox"
                className="max-h-[56vh] overflow-y-auto py-1"
              >
                {rows.length === 0 && (
                  <p className="px-3 py-3 text-[var(--muted)]">
                    No entity matches “{q}”.
                  </p>
                )}
                {rows.map(({ e, section }, i) => (
                  <div key={`${section ?? ""}${e.code}`}>
                    {section && (
                      <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--faint)]">
                        {section}
                      </div>
                    )}
                    <div
                      data-i={i}
                      role="option"
                      aria-selected={e.code === current}
                      onMouseEnter={() => setHi(i)}
                      onClick={() => pick(e.code)}
                      className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 ${i === hi ? "bg-[var(--navy-soft)]" : ""} ${
                        e.code === current
                          ? "font-semibold text-[var(--navy)]"
                          : ""
                      }`}
                    >
                      <span className="w-14 shrink-0 font-mono text-xs">
                        {e.code}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {e.name || (
                          <span className="text-[var(--faint)]">—</span>
                        )}
                      </span>
                      <button
                        type="button"
                        aria-label={
                          starred.includes(e.code) ? "Unstar" : "Star"
                        }
                        onClick={(ev) => {
                          ev.stopPropagation();
                          toggleStar(e.code);
                        }}
                        className={`shrink-0 px-1 ${starred.includes(e.code) ? "text-amber-500" : "text-slate-300 hover:text-amber-400"}`}
                      >
                        ★
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="border-t border-[var(--line)] px-3 py-1.5 text-[11px] text-[var(--faint)]">
                ↑↓ to move · Enter to open · ★ to pin · Esc to close
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
