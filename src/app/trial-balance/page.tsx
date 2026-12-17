import { Fragment } from "react";
import Link from "next/link";
import { accountEntries, openingCoverage, trialBalance } from "@/lib/statements";
import { isPl } from "@/lib/gl-balances";
import { getGlRefreshInfo } from "@/lib/service";
import { label, parsePeriodId } from "@/lib/period";
import { resolveEntity } from "@/lib/entity-service";
import { resolvePeriod } from "@/lib/ui";
import { EntitySwitcher } from "../entity-switcher";
import { Empty, Page, PageBody, PageHeader } from "../ui/shell";
import { TbTable } from "./tb-table";

export const dynamic = "force-dynamic";

const fmt = (n: number) =>
  Math.abs(n) < 0.005
    ? "—"
    : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default async function TrialBalancePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; e?: string; acct?: string }>;
}) {
  const sp = await searchParams;
  const { pid } = resolvePeriod(sp);
  const { entity, entities } = await resolveEntity(sp.e);
  const entityName = entities.find((x) => x.code === entity)?.name;
  const acct = sp.acct;
  const [rows, glInfo, drill, coverage] = await Promise.all([
    trialBalance(pid, entity),
    getGlRefreshInfo(pid),
    acct ? accountEntries(pid, acct, entity) : Promise.resolve(null),
    openingCoverage(pid, entity),
  ]);
  const year = parsePeriodId(pid).year;
  const coverageWarning =
    rows.length === 0
      ? null
      : coverage.openingRows === 0
        ? `MRI has no ${year} opening balances for ${entity}, and the GL export only goes back to ${coverage.firstPeriod ?? "?"}. Balance-sheet accounts with no activity since then (often retained earnings, equity, old prepaids) are missing below. Roll the year in MRI to fix this.`
        : Math.abs(coverage.openingNet) >= 0.5
          ? `${entity}'s ${year} opening balances in the export do not net to zero (off by ${fmt(coverage.openingNet)}). Some balance-sheet accounts may be missing.`
          : null;

  const q = `p=${pid}&e=${entity}`;
  const drillName = acct ? rows.find((r) => r.account === acct)?.name : undefined;

  return (
    <Page>
      <PageHeader
        title="Trial balance"
        subtitle={
          <>
            {entity}{entityName ? ` · ${entityName}` : ""} · YTD balances through {label(parsePeriodId(pid))}
            {glInfo && <> · GL from {glInfo.sourceFile}</>}
          </>
        }
        actions={
          <>
            <EntitySwitcher entity={entity} entities={entities} />
            <a href={`/api/tb-csv?${q}`} className="btn">
              Download CSV
            </a>
          </>
        }
        pid={pid}
      />
      <div className="relative flex min-h-0 flex-1">
        <PageBody className="min-w-0">
          {coverageWarning && (
            <div
              role="note"
              className="mb-3 rounded-md border border-[var(--warn)]/30 bg-[var(--warn-bg)] px-3 py-2 text-[13px] text-[var(--warn)]"
            >
              {coverageWarning}
            </div>
          )}
          {rows.length === 0 ? (
            <Empty>
              No GL data for {entity || "any entity"} in this period yet — load the GL from Settings, or wait for the morning intake.
            </Empty>
          ) : (
            <TbTable
              rows={rows.map((r) => ({
                account: r.account,
                name: r.name,
                priorBalance: r.priorBalance,
                activity: r.activity,
                balance: r.balance,
                pl: isPl(r.account),
              }))}
              acct={acct}
            />
          )}
        </PageBody>

        {drill && acct && (
          <aside
            id="drill"
            className="z-20 overflow-y-auto border-[var(--line)] bg-white max-md:fixed max-md:inset-0 md:w-[520px] md:shrink-0 md:border-l"
          >
            <div className="flex items-start gap-3 border-b border-[var(--line-head)] px-5 py-[18px]">
              <div className="min-w-0 flex-1">
                <div className="font-mono text-[18px] font-semibold">{acct}</div>
                <div className="text-[13px] text-[var(--muted)]">
                  {drillName ? `${drillName} · ` : ""}
                  {drill.length} {drill.length === 1 ? "entry" : "entries"} this period
                </div>
              </div>
              <Link
                href={`/trial-balance?${q}`}
                scroll={false}
                aria-label="Close"
                className="text-base text-[var(--faint)] hover:text-[var(--ink)] hover:no-underline"
              >
                ✕
              </Link>
            </div>
            {drill.length === 0 ? (
              <p className="p-5 text-sm text-[var(--faint)]">No entries this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="tbl min-w-[480px] !text-xs">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Src</th>
                      <th>Ref</th>
                      <th>Job</th>
                      <th className="num">Debit</th>
                      <th className="num">Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drill.map((e, i) => (
                      <Fragment key={i}>
                        <tr className="font-mono">
                          <td>{e.entryDate ? e.entryDate.toLocaleDateString() : ""}</td>
                          <td className="text-[var(--muted)]">{e.src}</td>
                          <td>
                            <Link href={`/search?e=${entity}&q=${encodeURIComponent(e.ref)}`} title="Open the whole batch">
                              {e.ref}
                            </Link>
                          </td>
                          <td className="text-[var(--muted)]">{e.job}</td>
                          <td className="num">{e.debit ? fmt(e.debit) : ""}</td>
                          <td className="num text-[var(--muted)]">{e.credit ? fmt(e.credit) : ""}</td>
                        </tr>
                        <tr className="!border-t-0">
                          <td colSpan={6} className="!pb-2 !pt-0 text-[11px] text-[var(--faint)]">
                            {e.description}
                          </td>
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </aside>
        )}
      </div>
    </Page>
  );
}

