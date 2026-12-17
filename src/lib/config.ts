// App configuration, resolved from environment.
//
// GL source (DATA_MODE):
//   "graph" — read the GL export email attachment via Microsoft Graph app-only
//             Mail.Read (production). Needs GRAPH_TENANT_ID, GRAPH_CLIENT_ID,
//             GRAPH_CLIENT_SECRET, GRAPH_MAILBOX.
//   "local" — read the newest .xlsx/.csv in GL_LOCAL_DIR (dev).
// If unset: "graph" when the Graph credentials exist, else "local".

export const config = {
  dataMode: (process.env.DATA_MODE ??
    (process.env.GRAPH_CLIENT_ID ? "graph" : "local")) as "local" | "graph",
  localRoot: process.env.GL_LOCAL_DIR ?? "./gl-exports",
  /** Sign-in is on whenever Supabase is configured. */
  authEnabled: !!process.env.NEXT_PUBLIC_SUPABASE_URL,
};
