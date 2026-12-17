import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Suspense } from "react";
import { sessionEmail } from "@/auth";
import { BRAND } from "@/lib/brand";
import { config } from "@/lib/config";
import type { EntityInfo } from "@/lib/entities";
import { Nav } from "./nav";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: BRAND.name,
  description: BRAND.tagline,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // The proxy forces a Supabase session; this guard enforces the ALLOWLIST
  // (a signed-in email not in app_users, or one removed since, is locked
  // out). Never throws: a DB blip degrades to "allowed, not admin" — the
  // admin page and every admin action re-check on their own.
  const email = await sessionEmail().catch(() => null);
  let revoked = false;
  let admin = !config.authEnabled;
  let entities: EntityInfo[] = [];
  try {
    if (config.authEnabled && email) {
      const { isAdmin, isAllowed } = await import("@/lib/users");
      revoked = !(await isAllowed(email));
      admin = !revoked && (await isAdmin(email));
    }
    if (!revoked) {
      const { getEntities } = await import("@/lib/entity-service");
      entities = await getEntities();
    }
  } catch (e) {
    console.error("layout access/entity check failed:", e);
    // Fail closed: if access can't be confirmed, show the no-access screen.
    if (config.authEnabled && email) revoked = true;
  }
  // Signed out (only the login page renders then — the proxy redirects
  // everything else there): no sidebar.
  const bare = config.authEnabled && !email;

  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-[var(--canvas)] text-[var(--ink)]">
        {revoked ? (
          <div className="flex min-h-screen items-center justify-center">
            <div className="max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <h1 className="text-lg font-semibold">No access</h1>
              <p className="mt-2 text-sm text-slate-500">
                {email} isn&apos;t on the {BRAND.name} access list. Ask an administrator to add you.
              </p>
              <form action="/auth/signout" method="post">
                <button className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700">
                  Sign out
                </button>
              </form>
            </div>
          </div>
        ) : bare ? (
          children
        ) : (
          <div className="flex min-h-screen">
            <Suspense>
              <Nav isAdmin={admin} email={email} entities={entities} />
            </Suspense>
            <main className="flex min-w-0 flex-1 flex-col pt-14 md:h-screen md:pt-0">{children}</main>
          </div>
        )}
      </body>
    </html>
  );
}
