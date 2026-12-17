import { BRAND } from "@/lib/brand";
import { supabaseServer } from "@/lib/supabase/server";
import { PasswordForm } from "./form";

export const metadata = { title: `Change password · ${BRAND.name}` };

export default async function ChangePasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  const forced = !!data.user?.user_metadata?.must_change_password;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--canvas)] p-6">
      <div className="w-full max-w-sm rounded-xl border border-[var(--line)] bg-white p-8 shadow-sm">
        <span className="text-lg font-semibold tracking-tight">{BRAND.name}</span>
        <p className="mt-1 text-sm text-[var(--muted)]">
          {forced
            ? `Welcome, ${data.user?.email}. Choose your own password to replace the temporary one.`
            : `Choose a new password for ${data.user?.email ?? "your account"}.`}
        </p>
        <PasswordForm next={next ?? "/"} />
      </div>
    </div>
  );
}
