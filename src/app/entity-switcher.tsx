"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { EntityInfo } from "@/lib/entities";

// Entity segmented control in mono codes. The sidebar
// picker sets the same ?e=, so this is a shortcut on entity-heavy screens.
// Every other search param (notably ?p=) survives the switch.
export function EntitySwitcher({ entity, entities }: { entity: string; entities: EntityInfo[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();

  const go = (code: string) => {
    if (code === entity) return;
    const params = new URLSearchParams(search);
    params.set("e", code);
    // ?acct= drills into ONE entity's ledger; carrying it across would open an
    // empty panel for an account the new entity may not even have.
    params.delete("acct");
    router.push(`${pathname}?${params}`);
  };

  return (
    <div className="flex shrink-0 overflow-hidden whitespace-nowrap rounded-lg border border-[var(--control)] text-xs">
      {entities.map(({ code, name }) => {
        const on = code === entity;
        return (
          <button
            key={code}
            onClick={() => go(code)}
            aria-pressed={on}
            title={name || code}
            className={`border-l border-[var(--line)] px-2.5 py-1.5 font-mono first:border-l-0 ${
              on ? "bg-[var(--navy)] text-white" : "bg-white text-[var(--secondary)] hover:bg-[#f6f5f1]"
            }`}
          >
            {code}
          </button>
        );
      })}
    </div>
  );
}
