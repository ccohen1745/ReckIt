"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";

// One timer for the whole tab: six cells saved in a row → ONE re-render,
// fired once the typing has paused. Server actions (and router refreshes)
// run strictly one at a time, so a refresh per cell used to stack six
// whole-page renders in front of whatever the user clicked next.
let timer: ReturnType<typeof setTimeout> | null = null;
const DELAY_MS = 700;

/** Returns `soon()` — schedule a coalesced router.refresh(). Call it after a
 *  save that deliberately does NOT revalidate on the server. */
export function useSoonRefresh(): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      router.refresh();
    }, DELAY_MS);
  }, [router]);
}
