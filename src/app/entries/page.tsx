import { listJes } from "@/lib/je/service";
import { listGlAccounts, listJobCodes } from "@/lib/plaid";
import { postedJeLog } from "@/lib/statements";
import { refsPosted } from "@/lib/gl-search";
import { resolveEntity } from "@/lib/entity-service";
import { sessionEmail, requireUser } from "@/auth";
import { getSrc } from "@/lib/users";
import { resolvePeriod } from "@/lib/ui";
import { EntriesClient } from "./client";

export const dynamic = "force-dynamic";

export default async function EntriesPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; e?: string }>;
}) {
  await requireUser();
  const sp = await searchParams;
  const { pid } = resolvePeriod(sp);
  const { entity, entities } = await resolveEntity(sp.e);
  const src = await getSrc(await sessionEmail().catch(() => null));
  const [jes, posted, glAccounts, jobs] = await Promise.all([
    listJes(pid, entity || undefined),
    entity ? postedJeLog(pid, entity, src) : Promise.resolve([]),
    listGlAccounts(),
    listJobCodes(),
  ]);

  // Close the upload loop: the upload CSV carries the app's own REFs, so once
  // MRI has posted a batch the same REF turns up in the next GL export.
  const exported = jes.filter((j) => j.status === "Exported");
  const landed = await refsPosted(
    exported.map((j) => ({ ref: j.ref, entity: j.entity })),
  );
  const postingStatus = exported.map((j) => {
    const g = landed.get(j.ref.toUpperCase());
    const drafted = j.lines.reduce((s, l) => s + Math.max(l.amount, 0), 0);
    return {
      id: j.id,
      ref: j.ref,
      memo: j.memo,
      posted: Boolean(g),
      lines: g?.lines ?? 0,
      draftedLines: j.lines.length,
      debit: g?.debit ?? 0,
      draftedDebit: drafted,
      periods: g?.periods ?? [],
      matches:
        Boolean(g) &&
        g!.lines === j.lines.length &&
        Math.abs(g!.debit - drafted) < 0.005,
    };
  });

  return (
    <EntriesClient
      pid={pid}
      entity={entity}
      accounts={glAccounts
        .filter((a) => !entity || a.entity === entity)
        .map((a) => ({ account: a.account, name: a.name }))}
      jobs={jobs}
      entities={entities.map((e) => ({ code: e.code, name: e.name || e.code }))}
      postingStatus={postingStatus}
      src={src}
      jes={jes.map((j) => ({
        id: j.id,
        ref: j.ref,
        status: j.status,
        entity: j.entity,
        // UTC, matching the CSV renderer.
        entryDate: j.entryDate
          ? j.entryDate.toLocaleDateString("en-US", { timeZone: "UTC" })
          : "",
        memo: j.memo,
        lines: j.lines.map((l) => ({
          account: l.account,
          job: l.job,
          description: l.description,
          amount: l.amount,
        })),
      }))}
      posted={posted.map((p) => ({
        ref: p.ref,
        date: p.date ? p.date.toLocaleDateString() : "",
        total: p.total,
        lines: p.lines.map((l) => ({
          account: l.account,
          job: l.job,
          description: l.description,
          debit: l.debit,
          credit: l.credit,
        })),
      }))}
    />
  );
}
