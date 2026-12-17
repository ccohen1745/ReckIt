"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** False until React has hydrated this tree. Editable cells render DISABLED
 *  until then: before hydration an input looks alive but has no handlers — a
 *  figure typed there is silently lost on blur (the QA round proved it: a
 *  value typed during a busy window never dispatched its save). Disabled-with-
 *  a-hint is honest; enabled-and-dead eats data. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
