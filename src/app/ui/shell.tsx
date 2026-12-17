// Workbench shell primitives — the one visual system every screen shares.
// Server-safe (no hooks): use them from pages and client components alike.
//
//   <Page>
//     <PageHeader title=… subtitle=… stats={<Stats …/>} actions={…} pid={pid} />
//     <PageBody>…</PageBody>                     // single scrolling column
//     — or —
//     <Workbench>
//       <MasterColumn>…</MasterColumn>
//       <DetailPane>…</DetailPane>
//     </Workbench>
//   </Page>

import Link from "next/link";
import { PeriodSwitcher } from "../period-switcher";

export function Page({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>;
}

export function PageHeader({
  title,
  subtitle,
  stats,
  actions,
  pid,
  children,
}: {
  title: React.ReactNode;
  /** 11–12px faint line under the title — usually the glFreshness line. */
  subtitle?: React.ReactNode;
  /** A <Stats> strip, rendered after the title with a left rule. */
  stats?: React.ReactNode;
  /** Right-aligned buttons (period switcher is appended after these). */
  actions?: React.ReactNode;
  /** When given, the period switcher sits last in the actions group. */
  pid?: string;
  /** Anything else in the header row (e.g. integrity pills). */
  children?: React.ReactNode;
}) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-3 border-b border-[var(--line)] bg-white px-4 py-4 md:px-7">
      <div className="min-w-[240px] flex-[0_1_auto]">
        <h1 className="m-0 text-xl font-semibold leading-[26px]">{title}</h1>
        {subtitle && <div className="text-xs text-[var(--faint)]">{subtitle}</div>}
      </div>
      {stats}
      {children}
      {(actions || pid) && (
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2.5">
          {actions}
          {pid && <PeriodSwitcher pid={pid} />}
        </div>
      )}
    </header>
  );
}

export type StatItem = {
  value: React.ReactNode;
  label: React.ReactNode;
  /** Optional value color, e.g. "var(--bad)". */
  tone?: string;
};

export function Stats({ items }: { items: StatItem[] }) {
  return (
    <div className="flex shrink-0 flex-wrap gap-x-7 gap-y-2 whitespace-nowrap border-l border-[var(--line-head)] pl-6">
      {items.map((s, i) => (
        <div key={i}>
          <div className="font-mono text-[17px] font-semibold leading-6" style={s.tone ? { color: s.tone } : undefined}>
            {s.value}
          </div>
          <div className="text-[11px] text-[var(--faint)]">{s.label}</div>
        </div>
      ))}
    </div>
  );
}

/** The single scrolling body of a non-list screen. */
export function PageBody({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-7 ${className}`}>{children}</div>
  );
}

/** Master–detail body: a list column on the left, the selection on the right. */
export function Workbench({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col md:flex-row">{children}</div>;
}

export function MasterColumn({
  children,
  max = 320,
  className = "",
}: {
  children: React.ReactNode;
  /** Upper bound of clamp(220px, 26vw, max). */
  max?: number;
  className?: string;
}) {
  return (
    <div
      className={`flex shrink-0 flex-col overflow-y-auto border-b border-[var(--line)] bg-[var(--master)] pb-3 md:border-b-0 md:border-r max-md:max-h-[40vh] md:w-[var(--mw)] ${className}`}
      style={{ ["--mw" as string]: `clamp(220px, 26vw, ${max}px)` }}
    >
      {children}
    </div>
  );
}

/** Heading row inside a master column. */
export function MasterHeading({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-[18px] pb-2 pt-3.5">
      <span className="text-[13px] font-semibold">{children}</span>
      {right && <span className="text-[11px] text-[var(--faint)]">{right}</span>}
    </div>
  );
}

/** Uppercase group title inside a master column. */
export function MasterGroup({ children }: { children: React.ReactNode }) {
  return <div className="eyebrow px-[22px] pb-1 pt-3 text-[10px]">{children}</div>;
}

type Tone = "open" | "blocked" | "done" | "none";
const DOT: Record<Tone, string> = {
  open: "var(--navy)",
  blocked: "var(--amber)",
  done: "var(--export)",
  none: "var(--disabled)",
};

export function StatusDot({ tone }: { tone: Tone }) {
  return (
    <span
      aria-hidden
      className="mt-[5px] inline-block h-2 w-2 shrink-0 rounded-full"
      style={{ background: DOT[tone] }}
    />
  );
}

/** A master list item rendered as a link (URL-state selection). */
export function MasterLink({
  href,
  selected,
  children,
  className = "",
  scroll = false,
}: {
  href: string;
  selected?: boolean;
  children: React.ReactNode;
  className?: string;
  scroll?: boolean;
}) {
  return (
    <Link
      href={href}
      scroll={scroll}
      aria-current={selected ? "true" : undefined}
      className={`master-item hover:no-underline ${className}`}
    >
      {children}
    </Link>
  );
}

export function DetailPane({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-6 ${className}`}>{children}</div>
  );
}

export function Card({
  title,
  right,
  children,
  className = "",
}: {
  title?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {title && (
        <div className="card-head">
          <span>{title}</span>
          {right && <span className="ml-auto flex items-center gap-2 text-xs font-normal text-[var(--muted)]">{right}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Segmented control built from links (URL state). */
export function Segmented({
  options,
  className = "",
}: {
  options: { href: string; label: React.ReactNode; on: boolean; title?: string }[];
  className?: string;
}) {
  return (
    <div
      className={`flex shrink-0 overflow-hidden whitespace-nowrap rounded-lg border border-[var(--control)] text-xs font-medium ${className}`}
    >
      {options.map((o, i) => (
        <Link
          key={i}
          href={o.href}
          title={o.title}
          scroll={false}
          aria-pressed={o.on}
          className={`border-l border-[var(--line)] px-3 py-[7px] first:border-l-0 hover:no-underline ${
            o.on ? "bg-[var(--navy)] text-white" : "bg-white text-[var(--secondary)] hover:bg-[#f6f5f1]"
          }`}
        >
          {o.label}
        </Link>
      ))}
    </div>
  );
}

/** Empty state inside a card or pane. */
export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-[10px] border border-dashed border-[var(--control)] p-6 text-center text-[13px] text-[var(--faint)]">
      {children}
    </p>
  );
}
