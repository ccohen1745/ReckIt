// Period helpers for the month-end close cadence.
//
// "Active close month" rule: the first half of a calendar month is still spent
// closing the PRIOR month. The new month's folder/workbook only exists after
// the 15th. So: active period = current month if day >= 16, else prior month.

export interface Period {
  year: number; // e.g. 2026
  month: number; // 1-12
}

// Earliest period navigation reaches. The ledger itself goes back as far as
// the MRI export does; FIRST_PERIOD (env, "YYYY-MM") only bounds the switcher.
const fp = /^(\d{4})-(\d{2})$/.exec(process.env.NEXT_PUBLIC_FIRST_PERIOD ?? "2020-01");
export const FIRST_PERIOD: Period = fp ? { year: +fp[1], month: +fp[2] } : { year: 2020, month: 1 };

export function periodLt(a: Period, b: Period): boolean {
  return a.year < b.year || (a.year === b.year && a.month < b.month);
}

export function clampPeriod(p: Period): Period {
  return periodLt(p, FIRST_PERIOD) ? FIRST_PERIOD : p;
}

/** Today's date components in the business timezone (America/New_York) —
 *  Vercel and CI run UTC, which would otherwise flip the active month at
 *  ~8 PM ET on the 15th instead of at the ET day boundary. */
function todayInET(today: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(today);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day") };
}

export function activePeriod(today = new Date()): Period {
  const { year, month, day } = todayInET(today);
  let p: Period = { year, month };
  if (day < 16) p = priorPeriod(p);
  return clampPeriod(p);
}

/**
 * The newest period the app will OPEN — the current calendar month.
 *
 * activePeriod() says where navigation LANDS (before the 16th you are still
 * closing the prior month), which is not the same thing as the newest month
 * that exists. The calendar month is real work the day it starts: entries get
 * drafted into it, and its ledger already carries the 1st-of-month IR
 * applications the prior close books forward. Capping navigation at the
 * ACTIVE month made the current month unreachable for the first fifteen days
 * of every month — no way to see its GL, and no way to draft into it.
 *
 * Months beyond this one stay blocked: they have no data and must not get
 * phantom-seeded into the DB.
 */
export function latestPeriod(today = new Date()): Period {
  const { year, month } = todayInET(today);
  return clampPeriod({ year, month });
}

export function periodId(p: Period): string {
  // canonical id used in the DB and URLs, e.g. "2026-06"
  return `${p.year}-${String(p.month).padStart(2, "0")}`;
}

export function parsePeriodId(id: string): Period {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(id);
  if (!m) throw new Error(`Bad period id: ${id}`);
  return { year: Number(m[1]), month: Number(m[2]) };
}

export function mriPeriod(p: Period): string {
  // MRI "Period" column format, e.g. "06/26"
  return `${String(p.month).padStart(2, "0")}/${String(p.year % 100).padStart(2, "0")}`;
}

export function monthName(p: Period): string {
  return new Date(p.year, p.month - 1, 1).toLocaleString("en-US", { month: "long" });
}

export function periodEnd(p: Period): Date {
  return new Date(p.year, p.month, 0); // last day of month
}

export function priorPeriod(p: Period): Period {
  return p.month === 1 ? { year: p.year - 1, month: 12 } : { year: p.year, month: p.month - 1 };
}

export function nextPeriod(p: Period): Period {
  return p.month === 12 ? { year: p.year + 1, month: 1 } : { year: p.year, month: p.month + 1 };
}

/** First day of the month AFTER the period — the workbook posts IR
 *  applications on the 1st of the following month. */
export function firstOfNextMonth(p: Period): Date {
  const n = nextPeriod(p);
  return new Date(n.year, n.month - 1, 1);
}

export function label(p: Period): string {
  return `${monthName(p)} ${p.year}`;
}

/** True if MRI period string (MM/YY) is on or before the given period. */
export function mriPeriodLte(mri: string, p: Period): boolean {
  const m = /^(\d{2})\/(\d{2})$/.exec(mri.trim());
  if (!m) return false;
  const yr = 2000 + Number(m[2]);
  const mo = Number(m[1]);
  return yr < p.year || (yr === p.year && mo <= p.month);
}
