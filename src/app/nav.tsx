"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { EntityInfo } from "@/lib/entities";

// Tiny inline glyphs — no icon library, one path each, currentColor.
const ICONS: Record<string, React.ReactNode> = {
  board: <path d="M3 3h7v7H3zM12 3h5v4h-5zM12 9h5v8h-5zM3 12h7v5H3z" />,
  book: <path d="M4 3h6a2 2 0 0 1 2 2 2 2 0 0 1 2-2h6v14h-6a2 2 0 0 0-2 2 2 2 0 0 0-2-2H4zm2 2v10h4a4 4 0 0 1 1 .13V6a1 1 0 0 0-1-1zm12 0h-4a1 1 0 0 0-1 1v9.13A4 4 0 0 1 14 15h4z" />,
  search: <path d="M11 4a7 7 0 1 0 4.9 12l3.05 3.05 1.4-1.4L17.3 14.6A7 7 0 0 0 11 4zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10z" />,
  check: <path d="M4 4h12v2H4zm0 5h12v2H4zm0 5h8v2H4zm14.6-9.6 1.4 1.4-5 5-3-3L13.4 6l1.6 1.6z" />,
  journal: <path d="M5 3h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5zm2 2v12h9V5zm2 2h5v2H9zm0 4h5v2H9z" />,
  deals: <path d="M3 17h3v-6H3zm5 0h3V7H8zm5 0h3v-9h-3zm5 0h3v-4h-3zM3 19h18v2H3z" />,
  shield: <path d="M12 2 4 5v6c0 5 3.4 9.4 8 10.6 4.6-1.2 8-5.6 8-10.6V5zm0 2.2 6 2.2V11c0 4-2.6 7.5-6 8.6-3.4-1.1-6-4.6-6-8.6V6.4z" />,
  swap: <path d="M7 7h11l-3-3 1.4-1.4L21.8 8l-5.4 5.4L15 12l3-3H7zm10 10H6l3 3-1.4 1.4L2.2 16l5.4-5.4L9 12l-3 3h11z" />,
  tb: <path d="M4 4h16v2H4zm2 4h12v2H6zm-2 4h16v2H4zm2 4h12v2H6z" />,
  chart: <path d="M4 19V5h2v14zm14 0V9h2v10zm-9.5 0V12h2v7zm4.75 0V7h2v12z" />,
  doc: <path d="M6 2h8l4 4v16H6zm8 1.5V7h3.5zM8 11h8v2H8zm0 4h8v2H8z" />,
  pkg: <path d="M12 2 3 6v12l9 4 9-4V6zm0 2.2 6.3 2.8L12 9.8 5.7 7zM5 8.5l6 2.7v8.1l-6-2.7zm14 0v8.1l-6 2.7v-8.1z" />,
  bank: <path d="M12 2 2 8v2h20V8zm-7 9h2v6H5zm6 0h2v6h-2zm6 0h2v6h-2zM3 20h18v2H3z" />,
  lock: <path d="M12 2a5 5 0 0 0-5 5v3H5v12h14V10h-2V7a5 5 0 0 0-5-5zm-3 8V7a3 3 0 1 1 6 0v3zm3 4a2 2 0 0 1 1 3.73V20h-2v-2.27A2 2 0 0 1 12 14z" />,
};

type NavLink = { href: string; label: string; icon: string; badge?: "jes" };

const GROUPS: { title: string; links: NavLink[] }[] = [
  {
    title: "Cash",
    links: [
      { href: "/cash", label: "Cash & Banks", icon: "bank" },
      { href: "/entries", label: "Bookings", icon: "journal", badge: "jes" },
    ],
  },
  {
    title: "Ledger",
    links: [
      { href: "/trial-balance", label: "Trial Balance", icon: "tb" },
      { href: "/search", label: "GL Search", icon: "search" },
    ],
  },
];

const ADMIN_GROUP = {
  title: "Admin",
  links: [{ href: "/settings", label: "Settings", icon: "lock" }],
};

function Mark() {
  return (
    <span className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-white">
      <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill="white" fillOpacity="0.14" />
        <path d="M9 17l4.5 4.5L23 11" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      ReckIt
    </span>
  );
}

export function Nav({
  isAdmin = false,
  email = null,
  entities,
}: {
  isAdmin?: boolean;
  email?: string | null;
  entities: EntityInfo[];
}) {
  const shortName = (code: string) => {
    const n = entities.find((x) => x.code === code)?.name;
    return n ? n.replace(/\s+LLC$/, "") : "";
  };
  const pathname = usePathname();
  const router = useRouter();
  const search = useSearchParams();
  const p = search.get("p");
  const e = search.get("e");
  const entity = e && entities.some((x) => x.code === e) ? e : (entities[0]?.code ?? "");
  // Period and entity are global: every sidebar link carries both.
  const carry = new URLSearchParams();
  if (p) carry.set("p", p);
  if (e) carry.set("e", e);
  const qs = carry.toString() ? `?${carry}` : "";

  const [open, setOpen] = useState(false);
  const [entOpen, setEntOpen] = useState(false);
  const entRef = useRef<HTMLDivElement>(null);
  const [counts, setCounts] = useState<{ jes: number } | null>(null);

  // Badge counts are fetched, not rendered by the layout: the board takes
  // ~600ms to assemble and must not block every page. Refetched when the
  // period changes or the user navigates (a mutation usually precedes one).
  useEffect(() => {
    // Deferred a beat: the badge must never compete with the page the click
    // asked for (both share the server's small connection pool).
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/nav-counts?${carry}`, { signal: ctl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => j && setCounts(j))
        .catch(() => {});
    }, 1200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, e, pathname]);

  useEffect(() => {
    if (!entOpen) return;
    const close = (ev: MouseEvent) => {
      if (entRef.current && !entRef.current.contains(ev.target as Node)) setEntOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [entOpen]);

  const pickEntity = (code: string) => {
    setEntOpen(false);
    if (code === entity) return;
    const params = new URLSearchParams(search);
    params.set("e", code);
    // ?acct= drills into ONE entity's ledger — don't carry it across.
    params.delete("acct");
    router.push(`${pathname}?${params}`);
  };

  const groups = isAdmin ? [...GROUPS, ADMIN_GROUP] : GROUPS;
  const badgeFor = (l: NavLink): string => {
    if (!counts || !l.badge) return "";
    const n = counts.jes;
    return n ? String(n) : "";
  };

  return (
    <>
      {/* Phone: a slim top bar owns the chrome; the sidebar becomes a drawer. */}
      <div className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-3 bg-[var(--navy-deep)] px-4 md:hidden">
        <button
          onClick={() => setOpen(true)}
          aria-label="Open menu"
          className="rounded-lg border border-white/15 p-2 text-[#cfe3df] active:bg-white/10"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
            <path d="M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z" />
          </svg>
        </button>
        <Mark />
      </div>

      {open && (
        <button
          aria-label="Dismiss menu"
          tabIndex={-1}
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/40 md:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-screen w-[216px] shrink-0 flex-col bg-[var(--navy-deep)] text-[#cfe3df] transition-transform md:sticky md:top-0 md:z-auto md:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="relative">
          <Link href={`/cash${qs}`} onClick={() => setOpen(false)} className="block px-[18px] pb-4 pt-5">
            <Mark />
          </Link>
          <button
            onClick={() => setOpen(false)}
            aria-label="Close menu"
            className="absolute right-2 top-3 rounded-lg p-2 text-[#9cc3bc] active:bg-white/10 md:hidden"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden>
              <path d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z" />
            </svg>
          </button>
        </div>

        {/* Entity picker — entity is global, like the period. */}
        <div ref={entRef} className="relative mx-3 mb-2">
          <button
            onClick={() => setEntOpen((v) => !v)}
            aria-haspopup="listbox"
            aria-expanded={entOpen}
            className="flex w-full items-center justify-between rounded-lg bg-white/[0.08] px-2.5 py-2 text-[13px] text-white hover:bg-white/[0.12]"
          >
            <span className="whitespace-nowrap">
              {entity ? (
                <>
                  <span className="font-mono text-xs">{entity}</span>
                  {shortName(entity) && <> · {shortName(entity)}</>}
                </>
              ) : (
                <span className="text-[#9cc3bc]">No entities yet — load a GL</span>
              )}
            </span>
            <span className="text-[#9cc3bc]">▾</span>
          </button>
          {entOpen && (
            <div
              role="listbox"
              className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-lg border border-[var(--line)] bg-white py-1 text-[13px] text-[var(--ink)] shadow-lg"
            >
              {entities.map(({ code }) => (
                <button
                  key={code}
                  role="option"
                  aria-selected={code === entity}
                  onClick={() => pickEntity(code)}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--navy-soft)] ${
                    code === entity ? "font-semibold text-[var(--navy)]" : ""
                  }`}
                >
                  <span className="font-mono text-xs">{code}</span>
                  <span className="truncate">{shortName(code)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-1">
          {groups.map((g) => (
            <div key={g.title} className="mb-2.5">
              <div className="px-2.5 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#7fa8a0]">
                {g.title}
              </div>
              {g.links.map((l) => {
                const active = pathname === l.href || pathname.startsWith(`${l.href}/`);
                const badge = badgeFor(l);
                return (
                  <Link
                    key={l.href}
                    href={`${l.href}${qs}`}
                    onClick={() => setOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors hover:no-underline ${
                      active ? "bg-white/[0.12] text-white" : "text-[#cfe3df] hover:bg-white/[0.08] hover:text-white"
                    }`}
                  >
                    <svg viewBox="0 0 24 24" className="h-[15px] w-[15px] shrink-0 opacity-85" fill="currentColor" aria-hidden>
                      {ICONS[l.icon]}
                    </svg>
                    <span className="flex-1 whitespace-nowrap">{l.label}</span>
                    {badge && <span className="font-mono text-[11px] text-[#9cc3bc]">{badge}</span>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-white/[0.08] px-[18px] py-3 text-[11px] leading-4 text-[#7fa8a0]">
          {email && (
            <div className="flex min-w-0 items-center gap-1">
              <span className="truncate" title={email}>
                {email}
              </span>
              <span>·</span>
              <a href="/account/password" className="shrink-0 text-[#cfe3df] hover:text-white">
                Password
              </a>
              <span>·</span>
              <form action="/auth/signout" method="post" className="shrink-0">
                <button className="text-[#cfe3df] hover:text-white">Sign out</button>
              </form>
            </div>
          )}
          The GL is the source of truth. Bookings export as MRI upload files; nothing posts from here.
        </div>
      </aside>
    </>
  );
}
