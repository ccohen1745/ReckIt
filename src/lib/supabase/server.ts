import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/** Supabase client bound to the request's auth cookies (server components,
 *  actions, route handlers). Used for AUTH ONLY — app data goes through
 *  lib/db over the direct Postgres connection. */
export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => store.getAll(),
        setAll: (list) => {
          try {
            for (const c of list) store.set(c.name, c.value, c.options);
          } catch {
            // Called from a server component: cookies are read-only there.
            // The proxy refreshes the session on every request instead.
          }
        },
      },
    },
  );
}
