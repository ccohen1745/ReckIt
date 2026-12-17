// Entity types and labels — client-safe (no DB imports). The entity LIST is
// data: discovered from the ledger on every GL ingest and named on Settings
// (see entity-service.ts), then passed to client components as props.

export interface EntityInfo {
  code: string; // MRI ENTITYID, e.g. "L0605"
  name: string; // display name; blank = show the code
}

/** Fallback for rows that predate an entity assignment. Optional env pin. */
export const DEFAULT_ENTITY = process.env.DEFAULT_ENTITY ?? "";

export function entityLabel(e: EntityInfo | undefined, code?: string): string {
  if (!e) return code ?? "";
  return e.name || e.code;
}
