import { BRAND } from "@/lib/brand";
import { LoginForm } from "./form";

export const metadata = { title: `Sign in · ${BRAND.name}` };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const sp = await searchParams;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--canvas)] p-6">
      <div className="w-full max-w-sm rounded-xl border border-[var(--line)] bg-white p-8 shadow-sm">
        <div className="flex items-center gap-2">
          <BrandMark />
          <span className="text-lg font-semibold tracking-tight">{BRAND.name}</span>
        </div>
        <p className="mt-1 text-sm text-[var(--muted)]">{BRAND.tagline}</p>
        {sp.error && (
          <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {sp.error === "access"
              ? "That account doesn't have access to ReckIt. Ask your administrator to add you."
              : "That link expired or was already used. Request a new one, or ask your administrator to reset your password."}
          </p>
        )}
        <LoginForm next={sp.next ?? "/"} />
      </div>
    </div>
  );
}

function BrandMark() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--brand)" />
      <path d="M9 17l4.5 4.5L23 11" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
