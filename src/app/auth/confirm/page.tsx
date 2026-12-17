import { redirect } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";
import { BRAND } from "@/lib/brand";
import { supabaseServer } from "@/lib/supabase/server";

export const metadata = { title: `Sign in · ${BRAND.name}` };

const TYPES: EmailOtpType[] = ["email", "magiclink", "signup", "invite", "recovery"];

/** Landing page for the link in the sign-in email. Opening the page does
 *  nothing; the one-time token is only spent when the person clicks the
 *  button, so mail scanners that pre-open links can't use it up. */
export default async function ConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; type?: string; next?: string }>;
}) {
  const sp = await searchParams;
  const tokenHash = sp.token_hash ?? "";
  const type = (TYPES as string[]).includes(sp.type ?? "") ? (sp.type as EmailOtpType) : "email";
  const next =
    type === "recovery"
      ? "/account/password"
      : sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//")
        ? sp.next
        : "/";

  async function confirm() {
    "use server";
    const sb = await supabaseServer();
    const { error } = await sb.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) redirect("/login?error=link");
    const { data } = await sb.auth.getUser();
    if (data.user?.email) {
      const { markLogin } = await import("@/lib/users");
      await markLogin(data.user.email).catch(() => {});
    }
    redirect(next);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--canvas)] p-6">
      <div className="w-full max-w-sm rounded-xl border border-[var(--line)] bg-white p-8 shadow-sm">
        <span className="text-lg font-semibold tracking-tight">{BRAND.name}</span>
        {tokenHash ? (
          <form action={confirm} className="mt-6">
            <button
              type="submit"
              className="w-full rounded-lg bg-[var(--brand)] px-3 py-2 text-sm font-medium text-white hover:opacity-90"
            >
              {type === "recovery" ? "Continue to set a new password" : `Sign in to ${BRAND.name}`}
            </button>
          </form>
        ) : (
          <p className="mt-4 text-sm text-red-700">This link is incomplete. Request a new one.</p>
        )}
      </div>
    </div>
  );
}
