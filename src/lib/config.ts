// App configuration, resolved from environment.
//
// The GL arrives by push, not pull: POST /api/ingest-gl (scheduled Claude
// task with INGEST_TOKEN, or a signed-in upload). ReckIt reads no mailbox.

const supabaseSet = !!process.env.NEXT_PUBLIC_SUPABASE_URL;
/** Running as a deployed service (Railway, Vercel or a production build
 *  started with NODE_ENV=production outside local dev). */
const deployed = !!(process.env.RAILWAY_ENVIRONMENT_NAME || process.env.VERCEL);

if (deployed && !supabaseSet) {
  // Fail closed: a deployed ReckIt without sign-in configured would be open
  // to anyone. Refuse to run rather than serve data unauthenticated.
  throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set on a deployed service; refusing to start without sign-in.");
}

export const config = {
  /** Sign-in is on whenever Supabase is configured (always, when deployed). */
  authEnabled: supabaseSet,
};
