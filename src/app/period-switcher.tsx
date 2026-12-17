"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FIRST_PERIOD, latestPeriod, periodId } from "@/lib/period";

// Simple month navigation: ‹ September 2026 › — floored at the app's first
// period, ceilinged at the current calendar month (see latestPeriod: the close
// month is where you LAND, not the newest month you may open).
export function PeriodSwitcher({ pid, bare = false }: { pid: string; bare?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();

  const shift = (delta: number) => {
    const [y, m] = pid.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const params = new URLSearchParams(search);
    params.set("p", next);
    router.push(`${pathname}?${params}`);
  };

  const [y, m] = pid.split("-").map(Number);
  const atFloor =
    y < FIRST_PERIOD.year || (y === FIRST_PERIOD.year && m <= FIRST_PERIOD.month);
  const atCeil = pid >= periodId(latestPeriod());
  const label = new Date(y, m - 1, 1).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
  });

  const btn =
    "h-[26px] w-[26px] rounded-md border border-[var(--control)] bg-white text-[var(--secondary)] hover:bg-[#f6f5f1] disabled:cursor-not-allowed disabled:opacity-35";

  return (
    <div
      className={`flex shrink-0 items-center gap-1.5 ${bare ? "" : "border-l border-[var(--line-head)] pl-4"}`}
    >
      <button onClick={() => shift(-1)} disabled={atFloor} aria-label="Previous month" className={btn}>
        ‹
      </button>
      <span className="min-w-[120px] text-center text-sm font-semibold">{label}</span>
      <button onClick={() => shift(1)} disabled={atCeil} aria-label="Next month" className={btn}>
        ›
      </button>
    </div>
  );
}
