import { PageSkeleton } from "./page-skeleton";

/** Instant route-level feedback: every page here is rendered per-request
 *  against the database, so without this a nav click shows NOTHING until the
 *  server answers — which reads as the app freezing. */
export default function Loading() {
  return <PageSkeleton title="Loading" variant="drill" />;
}
