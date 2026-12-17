import Link from "next/link";
import { sessionEmail, requireUser } from "@/auth";
import { config } from "@/lib/config";
import { getSrc } from "@/lib/users";
import { Page, PageBody, PageHeader } from "../ui/shell";
import { SrcForm } from "./src-form";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  await requireUser();
  const email = config.authEnabled ? await sessionEmail() : "dev@localhost";
  const src = await getSrc(email);
  return (
    <Page>
      <PageHeader title="Your profile" subtitle={email ?? ""} />
      <PageBody className="max-w-2xl space-y-4">
        <section className="rounded-xl border border-[var(--line)] bg-white p-5">
          <h2 className="text-[14px] font-semibold">MRI source code (SRC)</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Written in the SOURCE column of the MRI upload files you export, so
            MRI shows your entries under your code. Bookings → &ldquo;Entries
            posted in MRI&rdquo; lists what MRI posted under it.
          </p>
          <div className="mt-3">
            <SrcForm current={src} />
          </div>
        </section>
        <section className="rounded-xl border border-[var(--line)] bg-white p-5">
          <h2 className="text-[14px] font-semibold">Password</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Change the password you sign in with.
          </p>
          <Link href="/account/password" className="btn mt-3 inline-block">
            Change password
          </Link>
        </section>
      </PageBody>
    </Page>
  );
}
