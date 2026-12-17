import { requireUser } from "@/auth";
import { glSources, searchGl, type SearchQuery } from "@/lib/gl-search";
import { latestGlRefresh } from "@/lib/service";
import { getEntities } from "@/lib/entity-service";
import { glFreshness } from "@/lib/ui";
import { activePeriod, periodId } from "@/lib/period";
import { UploadGlButton } from "../gl-controls";
import { Page, PageHeader } from "../ui/shell";
import { SearchClient } from "./client";

export const dynamic = "force-dynamic";

function toKey(s?: string): number | undefined {
  // "2026-06" or "06/26" -> 202606
  if (!s) return undefined;
  const iso = /^(\d{4})-(\d{2})$/.exec(s);
  if (iso) return Number(iso[1]) * 100 + Number(iso[2]);
  const mri = /^(\d{2})\/(\d{2})$/.exec(s);
  if (mri) return (2000 + Number(mri[2])) * 100 + Number(mri[1]);
  return undefined;
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireUser();
  const sp = await searchParams;
  const entities = await getEntities();
  const q: SearchQuery = {
    q: sp.q?.trim() || undefined,
    account: sp.account?.trim() || undefined,
    job: sp.job?.trim() || undefined,
    src: sp.src?.trim() || undefined,
    entity: sp.e && entities.some((x) => x.code === sp.e) ? sp.e : undefined,
    amount: sp.amount ? parseFloat(sp.amount.replace(/[,$\s]/g, "")) : undefined,
    amountTol: sp.tol ? parseFloat(sp.tol) : undefined,
    fromKey: toKey(sp.from),
    toKey: toKey(sp.to),
    limit: 50,
  };

  const hasQuery = Boolean(
    q.q || q.account || q.job || q.src || q.amount != null || q.fromKey || q.toKey,
  );

  const [result, sources, glInfo] = await Promise.all([
    hasQuery ? searchGl(q) : Promise.resolve({ batches: [], totalHits: 0, truncated: false }),
    glSources(),
    latestGlRefresh(),
  ]);

  return (
    <Page>
      <PageHeader
        title="GL search"
        subtitle={
          <>
            Every entity, every period · results come back as complete journal entries
            {glInfo && (
              <>
                {" "}
                · GL from <span className="font-mono">{glInfo.sourceFile}</span> · {glFreshness(glInfo)}
              </>
            )}
          </>
        }
        /* Load the GL by hand without waiting for the morning task. The
           ingest's sanity gate refuses anything that does not parse like a
           real export, so a stray file cannot wipe the ledger. */
        actions={<UploadGlButton pid={periodId(activePeriod())} />}
      />

      <SearchClient
        initial={{
          q: sp.q ?? "",
          account: sp.account ?? "",
          job: sp.job ?? "",
          src: sp.src ?? "",
          e: sp.e ?? "",
          amount: sp.amount ?? "",
          tol: sp.tol ?? "",
          from: sp.from ?? "",
          to: sp.to ?? "",
        }}
        sources={sources}
        entities={entities.map((x) => ({ code: x.code, name: x.name }))}
        hasQuery={hasQuery}
        activePid={periodId(activePeriod())}
        result={{
          totalHits: result.totalHits,
          truncated: result.truncated,
          batches: result.batches.map((b) => ({
            entity: b.entity,
            ref: b.ref,
            src: b.src,
            periods: b.periods,
            date: b.date ? b.date.toLocaleDateString() : "",
            totalDebit: b.totalDebit,
            totalCredit: b.totalCredit,
            net: b.net,
            balanced: b.balanced,
            hitCount: b.hitCount,
            jobs: b.jobs,
            lines: b.lines.map((l) => ({
              account: l.account,
              accountName: l.accountName,
              mriPeriod: l.mriPeriod,
              date: l.entryDate ? l.entryDate.toLocaleDateString() : "",
              job: l.job,
              description: l.description,
              debit: l.debit,
              credit: l.credit,
              hit: l.hit,
            })),
          })),
        }}
      />
    </Page>
  );
}
