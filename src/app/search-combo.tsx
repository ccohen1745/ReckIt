"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EntityInfo } from "@/lib/entities";

// A type-to-search picker for long lists (140+ entities, a few hundred GL
// accounts): the same look and keys as the sidebar's entity picker — search
// any part of the code or name, ↑↓ to move, Enter to pick, Esc to close —
// but as an inline form control. The dropdown is position:fixed, so it is
// never clipped by a scrolling table or card around the trigger.

export interface ComboOption {
  value: string;
  /** Shown in mono on the left: an entity or account code. */
  code: string;
  label: string;
  /** Extra searchable text, shown faint on the right. */
  hint?: string;
  /** Group header; groups keep the order they first appear in. */
  section?: string;
}

/** Every word must appear in code/label/hint; exact and prefix hits on the
 *  code lead, then name-prefix hits, then the rest in list order. */
export function filterOptions(options: ComboOption[], q: string): ComboOption[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  const w = words[0];
  const score = (o: ComboOption) => {
    const c = o.code.toLowerCase();
    if (c === w) return 0;
    if (c.startsWith(w) || c.replace(/[^a-z0-9]/g, "").startsWith(w.replace(/[^a-z0-9]/g, ""))) return 1;
    if (o.label.toLowerCase().startsWith(w)) return 2;
    return 3;
  };
  const sectionRank = new Map<string, number>();
  options.forEach((o) => {
    const s = o.section ?? "";
    if (!sectionRank.has(s)) sectionRank.set(s, sectionRank.size);
  });
  return options
    .map((o, i) => ({ o, i, hay: `${o.code} ${o.label} ${o.hint ?? ""}`.toLowerCase() }))
    .filter((x) => words.every((wd) => x.hay.includes(wd)))
    .sort(
      (a, b) =>
        (sectionRank.get(a.o.section ?? "") ?? 0) - (sectionRank.get(b.o.section ?? "") ?? 0) ||
        score(a.o) - score(b.o) ||
        a.i - b.i,
    )
    .map((x) => x.o);
}

const RENDER_CAP = 250;

export function SearchCombo({
  options,
  value,
  onPick,
  placeholder = "Choose…",
  searchPlaceholder = "Search code or name…",
  disabled,
  className = "",
  clearLabel,
  emptyText,
  tone,
  ariaLabel,
}: {
  options: ComboOption[];
  value: string;
  onPick: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  className?: string;
  /** Offer a first row that picks "" (e.g. "— not mapped —"). */
  clearLabel?: string;
  /** Shown in the list when there is nothing to choose from at all. */
  emptyText?: string;
  /** "missing" draws the trigger as a required, still-empty field. */
  tone?: "missing";
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const cur = options.find((o) => o.value === value);
  const rows = useMemo(() => {
    const f = filterOptions(options, q);
    return clearLabel && !q.trim() ? [{ value: "", code: "", label: clearLabel } as ComboOption, ...f] : f;
  }, [options, q, clearLabel]);
  const shown = rows.slice(0, RENDER_CAP);

  const place = () => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(Math.max(r.width, 340), window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const below = window.innerHeight - r.bottom;
    const up = below < 300 && r.top > below;
    setPos({ left, top: up ? r.top - 4 : r.bottom + 4, width, up });
  };

  const openWith = (seed = "") => {
    if (disabled) return;
    setQ(seed);
    setHi(0);
    place();
    setOpen(true);
  };
  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };

  useLayoutEffect(() => {
    if (!open) return;
    input.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (pop.current?.contains(t) || trigger.current?.contains(t)) return;
      setOpen(false);
    };
    const move = () => place();
    document.addEventListener("mousedown", away);
    window.addEventListener("resize", move);
    window.addEventListener("scroll", move, true);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("resize", move);
      window.removeEventListener("scroll", move, true);
    };
  }, [open]);

  useEffect(() => {
    list.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi]);

  const pick = (v: string) => {
    close(true);
    if (v !== value) onPick(v);
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={cur ? `${cur.code} · ${cur.label}` : undefined}
        onClick={() => (open ? close() : openWith())}
        onKeyDown={(ev) => {
          if (ev.key === "ArrowDown" || ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            openWith();
          } else if (ev.key.length === 1 && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
            // Typing on the closed control starts the search with that key.
            ev.preventDefault();
            openWith(ev.key);
          }
        }}
        className={`field input-cell flex h-7 min-w-0 items-center gap-1.5 px-2 text-left text-xs disabled:opacity-50 ${
          tone === "missing" && !cur ? "!border-[var(--bad)] !bg-[#fff5f6]" : ""
        } ${className}`}
      >
        {cur ? (
          <>
            {cur.code && <span className="shrink-0 font-mono text-[11px] font-semibold">{cur.code}</span>}
            <span className="min-w-0 flex-1 truncate">{cur.label}</span>
          </>
        ) : (
          <span className={`min-w-0 flex-1 truncate ${tone === "missing" ? "text-[var(--bad)]" : "text-[var(--faint)]"}`}>
            {value || placeholder}
          </span>
        )}
        <span aria-hidden className="shrink-0 text-[9px] text-[var(--faint)]">
          ▼
        </span>
      </button>
      {open && pos && (
        <div
          ref={pop}
          style={{
            position: "fixed",
            left: pos.left,
            width: pos.width,
            ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }),
          }}
          className="z-50 overflow-hidden rounded-lg border border-[var(--line)] bg-white text-left text-[13px] font-normal normal-case tracking-normal text-[var(--ink)] shadow-xl"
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
                setHi((h) => Math.min(h + 1, shown.length - 1));
              } else if (ev.key === "ArrowUp") {
                ev.preventDefault();
                setHi((h) => Math.max(h - 1, 0));
              } else if (ev.key === "Enter") {
                ev.preventDefault();
                if (shown[hi]) pick(shown[hi].value);
              } else if (ev.key === "Escape") {
                ev.preventDefault();
                close(true);
              } else if (ev.key === "Tab") {
                close();
              }
            }}
            placeholder={searchPlaceholder}
            className="w-full border-b border-[var(--line)] px-3 py-2.5 text-sm outline-none"
          />
          <div ref={list} role="listbox" className="max-h-[min(50vh,22rem)] overflow-y-auto py-1">
            {options.length === 0 && !clearLabel && (
              <p className="px-3 py-3 text-[var(--muted)]">{emptyText ?? "Nothing to choose from."}</p>
            )}
            {options.length > 0 && rows.length === 0 && (
              <p className="px-3 py-3 text-[var(--muted)]">No match for “{q}”.</p>
            )}
            {shown.map((o, i) => {
              const head = o.section && o.section !== shown[i - 1]?.section ? o.section : null;
              return (
                <div key={`${o.section ?? ""}|${o.value}`}>
                  {head && (
                    <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--faint)]">
                      {head}
                    </div>
                  )}
                  <div
                    data-i={i}
                    role="option"
                    aria-selected={o.value === value}
                    onMouseEnter={() => setHi(i)}
                    onMouseDown={(ev) => ev.preventDefault()}
                    onClick={() => pick(o.value)}
                    className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 ${i === hi ? "bg-[var(--navy-soft)]" : ""} ${
                      o.value === value ? "font-semibold text-[var(--navy)]" : ""
                    }`}
                  >
                    {o.code ? (
                      <span className="w-[4.75rem] shrink-0 font-mono text-xs">{o.code}</span>
                    ) : null}
                    <span className={`min-w-0 flex-1 truncate ${o.value === "" ? "text-[var(--muted)]" : ""}`}>
                      {o.label || <span className="text-[var(--faint)]">—</span>}
                    </span>
                    {o.hint && <span className="shrink-0 text-[11px] text-[var(--faint)]">{o.hint}</span>}
                  </div>
                </div>
              );
            })}
            {rows.length > shown.length && (
              <p className="px-3 py-2 text-[11px] text-[var(--faint)]">
                {rows.length - shown.length} more — keep typing to narrow.
              </p>
            )}
          </div>
          <div className="border-t border-[var(--line)] px-3 py-1.5 text-[11px] text-[var(--faint)]">
            ↑↓ to move · Enter to pick · Esc to close
          </div>
        </div>
      )}
    </>
  );
}

/** Entity picker for forms: 300+ entities, searchable by code or name. */
export function EntityCombo({
  entities,
  value,
  onPick,
  ...rest
}: {
  entities: EntityInfo[];
  value: string;
  onPick: (code: string) => void;
} & Omit<Parameters<typeof SearchCombo>[0], "options" | "value" | "onPick">) {
  const options = useMemo(
    () => entities.map((e) => ({ value: e.code, code: e.code, label: e.name || e.code })),
    [entities],
  );
  return (
    <SearchCombo
      options={options}
      value={value}
      onPick={onPick}
      placeholder="Choose entity…"
      searchPlaceholder={`Search ${entities.length} entities by code or name…`}
      {...rest}
    />
  );
}
