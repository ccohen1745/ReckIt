import Link from "next/link";
import { sessionEmail, requireUser } from "@/auth";
import { BRAND } from "@/lib/brand";
import { resolveEntity } from "@/lib/entity-service";
import { getOverview } from "@/lib/overview";
import { Page, PageBody } from "./ui/shell";
import { CashByEntity, MonthlyActivity } from "./overview/charts";

export const dynamic = "force-dynamic";

const money = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });

function ago(iso: string | null): { text: string; stale: boolean } {
  if (!iso) return { text: "never", stale: true };
  const h = (Date.now() - new Date(iso).getTime()) / 36e5;
  const text =
    h < 1
      ? `${Math.max(1, Math.round(h * 60))} min ago`
      : h < 48
        ? `${Math.round(h)} h ago`
        : `${Math.round(h / 24)} days ago`;
  return { text, stale: h > 30 };
}

function Tile({
  label,
  value,
  note,
  href,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  href?: string;
  tone?: "warn" | "good";
}) {
  const body = (
    <div
      className={`h-full rounded-xl border bg-white p-4 transition-shadow ${href ? "hover:shadow-md" : ""} ${
        tone === "warn" ? "border-[#f0dca0]" : "border-[var(--line)]"
      }`}
    >
      <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--faint)]">
        {label}
      </div>
      <div className="mt-1.5 font-mono text-[26px] font-semibold leading-8 text-[var(--ink)]">
        {value}
      </div>
      {note && <div className="mt-1 text-xs text-[var(--muted)]">{note}</div>}
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

function Panel({
  title,
  right,
  children,
}: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-[var(--line)] bg-white p-5">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-[14px] font-semibold">{title}</h2>
        {right && <div className="text-xs text-[var(--faint)]">{right}</div>}
      </div>
      {children}
    </section>
  );
}

export default async function Overview({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; p?: string; all?: string }>;
}) {
  await requireUser();
  const sp = await searchParams;
  const { entity, entities } = await resolveEntity(sp.e);
  const all = sp.all === "1" || !entity;
  const [o, email] = await Promise.all([
    getOverview(all ? null : entity),
    sessionEmail().catch(() => null),
  ]);
  const entName = entities.find((x) => x.code === entity)?.name ?? "";
  const keep = new URLSearchParams();
  if (sp.e) keep.set("e", sp.e);
  if (sp.p) keep.set("p", sp.p);
  const withQs = (path: string, extra?: Record<string, string>) => {
    const q = new URLSearchParams(keep);
    for (const [k, v] of Object.entries(extra ?? {})) q.set(k, v);
    const str = q.toString();
    return str ? `${path}?${str}` : path;
  };
  const fresh = ago(o.gl.loadedAt);
  const hour = Number(
    new Date().toLocaleString("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: "America/New_York",
    }),
  );
  const greet =
    hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  // A first name only when the address has one (first.last@…); "ccohen@" is not a name.
  const local = email ? email.split("@")[0] : "";
  const who = /[._]/.test(local) ? local.split(/[._]/)[0] : "";
  const first = who ? who.charAt(0).toUpperCase() + who.slice(1) : "";
  const bank = o.bank;

  return (
    <Page>
      <div className="relative shrink-0 overflow-hidden bg-[var(--navy-deep)] px-4 pb-7 pt-7 text-white md:px-7">
        <svg
          aria-hidden
          className="pointer-events-none absolute -right-10 -top-10 h-72 w-[38rem] opacity-[0.13]"
          viewBox="0 0 600 280"
        >
          {Array.from({ length: 9 }, (_, i) => (
            <path
              key={i}
              d={`M0 ${200 - i * 14} C 150 ${120 - i * 10}, 300 ${260 - i * 18}, 600 ${90 - i * 6}`}
              fill="none"
              stroke="#8cc5bc"
              strokeWidth="1.5"
            />
          ))}
        </svg>
        <div className="relative">
          <div className="text-sm text-[#9cc3bc]">{BRAND.name}</div>
          <h1 className="mt-1 text-2xl font-semibold">
            {greet}
            {first && `, ${first}`}
          </h1>
          <div className="mt-3 inline-flex rounded-lg bg-white/10 p-0.5 text-xs">
            <Link
              href={withQs("/")}
              aria-current={!all ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 ${!all ? "bg-white text-[var(--navy-deep)] font-semibold" : "text-white/80 hover:text-white"}`}
            >
              {entity ? (
                <>
                  <span className="font-mono">{entity}</span>
                  {entName && ` · ${entName}`}
                </>
              ) : (
                "Entity"
              )}
            </Link>
            <Link
              href={withQs("/", { all: "1" })}
              aria-current={all ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 ${all ? "bg-white text-[var(--navy-deep)] font-semibold" : "text-white/80 hover:text-white"}`}
            >
              All entities
            </Link>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
                fresh.stale
                  ? "bg-[#fff2cc] text-[#8a6a1c]"
                  : "bg-white/10 text-white"
              }`}
            >
              <span
                aria-hidden
                className={`h-1.5 w-1.5 rounded-full ${fresh.stale ? "bg-[#e0a526]" : "bg-[#6fd3a8]"}`}
              />
              {fresh.stale ? "GL is stale" : "GL is current"} · loaded{" "}
              {fresh.text}
            </span>
            <span className="rounded-full bg-white/10 px-2.5 py-1">
              {o.gl.entries.toLocaleString()} entries
              {all ? ` · ${o.gl.entities} entities` : ""}
            </span>
          </div>
        </div>
      </div>

      <PageBody className="space-y-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile
            label="Cash per GL"
            value={money(o.cashGl)}
            note={
              all
                ? `${o.cashByEntity.length} entities with cash (10xx accounts)`
                : `${o.cashAccounts.length} cash accounts (10xx)`
            }
          />
          <Tile
            label="Cash in banks"
            value={bank ? money(bank.balance) : "—"}
            note={
              bank
                ? `${bank.accounts} accounts via Plaid${bank.unmapped ? ` · ${bank.unmapped} not mapped` : ""}`
                : "Connect a bank in Cash & Banks"
            }
            href="/cash"
            tone={bank?.unmapped ? "warn" : undefined}
          />
          <Tile
            label="To book"
            value={bank ? bank.open.toLocaleString() : "—"}
            note={
              bank ? `bank transactions not in the GL (30 days)` : "Needs Plaid"
            }
            href="/cash"
            tone={bank && bank.open ? "warn" : undefined}
          />
          <Tile
            label="Draft bookings"
            value={o.drafts.toLocaleString()}
            note="waiting for approval and export"
            href={withQs("/entries")}
          />
        </div>

        <div className="grid gap-5 xl:grid-cols-[1.1fr_1fr]">
          <Panel
            title="GL activity"
            right={`entries posted per month · ${all ? "all entities" : entity}`}
          >
            <MonthlyActivity months={o.months} />
          </Panel>
          <Panel title="Needs attention">
            <ul className="space-y-2.5 text-sm">
              {bank && bank.openByEntity.length > 0 ? (
                bank.openByEntity.slice(0, 5).map((r) => (
                  <li key={r.code}>
                    <Link
                      href={`/cash?e=${encodeURIComponent(r.code)}`}
                      className="flex items-center justify-between gap-3 hover:underline"
                    >
                      <span className="truncate">
                        <span className="font-mono text-xs text-[var(--faint)]">
                          {r.code}
                        </span>{" "}
                        {r.name}
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--warn-bg)] px-2 py-0.5 text-xs text-[var(--warn)]">
                        {r.open} to book
                      </span>
                    </Link>
                  </li>
                ))
              ) : bank ? (
                <li className="text-[var(--good)]">
                  ✓ Every bank transaction in the last 30 days is in the GL or
                  drafted.
                </li>
              ) : (
                <li className="text-[var(--muted)]">
                  Connect banks in Cash &amp; Banks to see what needs booking.
                </li>
              )}
              {o.missingOpening.length > 0 && (
                <li className="border-t border-[var(--line-row)] pt-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span>
                      {all
                        ? "Entities without opening balances in the export"
                        : "No opening balances for this entity in the export"}
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--warn-bg)] px-2 py-0.5 text-xs text-[var(--warn)]">
                      {all ? o.missingOpening.length : "check TB"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    {all
                      ? "Their trial balances miss"
                      : "Its trial balance misses"}{" "}
                    dormant balance-sheet accounts until MRI rolls the year.{" "}
                    {o.missingOpening.slice(0, 6).map((m, i) => (
                      <span key={m.code}>
                        {i > 0 && ", "}
                        <Link
                          className="underline"
                          href={`/trial-balance?e=${encodeURIComponent(m.code)}`}
                        >
                          {m.code}
                        </Link>
                      </span>
                    ))}
                    {o.missingOpening.length > 6 &&
                      ` and ${o.missingOpening.length - 6} more`}
                  </p>
                </li>
              )}
            </ul>
          </Panel>
        </div>

        {all ? (
          <Panel
            title="Cash by entity"
            right="GL balance of 10xx cash accounts · click to open the trial balance"
          >
            <CashByEntity rows={o.cashByEntity} />
          </Panel>
        ) : (
          <Panel
            title="Cash accounts"
            right="GL balance · click for the account's entries"
          >
            <CashByEntity
              rows={o.cashAccounts.map((a) => ({
                code: a.account,
                name: a.name,
                cash: a.cash,
              }))}
              hrefBase={`/trial-balance?e=${encodeURIComponent(entity)}${sp.p ? `&p=${sp.p}` : ""}&acct=`}
            />
          </Panel>
        )}
      </PageBody>
    </Page>
  );
}
