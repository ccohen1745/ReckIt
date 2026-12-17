// App configuration, resolved from environment.
//
// The GL arrives by push, not pull: POST /api/ingest-gl (scheduled Claude
// task with INGEST_TOKEN, or a signed-in upload). ReckIt reads no mailbox.

export const config = {
  /** Sign-in is on whenever Supabase is configured. */
  authEnabled: !!process.env.NEXT_PUBLIC_SUPABASE_URL,
};
