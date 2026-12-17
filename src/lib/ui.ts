import {
  activePeriod,
  clampPeriod,
  latestPeriod,
  parsePeriodId,
  periodId,
  periodLt,
  type Period,
} from "./period";

/** Resolve a ?p= value into a safe period: malformed values fall back to the
 *  active close month; anything before FIRST_PERIOD clamps up to it; anything
 *  after the CURRENT CALENDAR month clamps down (genuinely future periods
 *  have no data and must not get phantom-seeded into the DB).
 *
 *  The ceiling is latestPeriod(), not activePeriod(): before the 16th the
 *  active close month is the PRIOR one, and clamping there locked the
 *  controller out of the month they are living in — its GL unviewable, its
 *  entries undraftable. Landing still defaults to the close month.
 *
 *  Used by pages and API routes alike. */
export function safePeriod(p?: string | null): Period {
  const active = activePeriod();
  const latest = latestPeriod();
  let period: Period;
  try {
    period = p ? parsePeriodId(p) : active;
  } catch {
    period = active;
  }
  period = clampPeriod(period);
  if (periodLt(latest, period)) period = latest;
  return period;
}

export function resolvePeriod(searchParams: { p?: string }): { pid: string; period: Period } {
  const period = safePeriod(searchParams.p);
  return { pid: periodId(period), period };
}

export function safePid(p?: string | null): string {
  return periodId(safePeriod(p));
}

export function fmtMoney(n: number): string {
  if (Math.abs(n) < 0.005) return "—";
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * The GL freshness line — TWO different times, and conflating them is exactly
 * how a batch posted this morning read as an app bug.
 *
 * `refreshedAt` is when the app last PULLED. `sourceModified` is how current
 * the export it pulled actually IS. The ledger can only ever be as new as the
 * second one: MRI mails its export on its own schedule, so hitting Refresh GL
 * again minutes later re-reads the same file and changes nothing. Shown alone,
 * "refreshed 2 hours ago" reads as "the ledger is 2 hours old" — which is how
 * a posting the export predates looks like a missing feature instead of a
 * batch that simply has not been exported yet. Shown together, "export dated
 * yesterday 6:02 AM · pulled 9:07 AM" answers that on its own.
 */
export function glFreshness(info: {
  entryCount: number;
  sourceModified: Date | null;
  refreshedAt: Date;
}): string {
  const t = (d: Date) =>
    d.toLocaleString("en-US", {
      timeZone: "America/New_York",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  const entries = `${info.entryCount.toLocaleString()} entries`;
  const pulled = `pulled ${t(info.refreshedAt)} ET`;
  return info.sourceModified
    ? `${entries} · MRI export dated ${t(info.sourceModified)} ET · ${pulled}`
    : `${entries} · ${pulled}`;
}

export const STATUSES = ["Open", "In progress", "Complete", "N/A"] as const;

export function nextStatus(s: string): string {
  const i = STATUSES.indexOf(s as (typeof STATUSES)[number]);
  return STATUSES[(i + 1) % STATUSES.length];
}
