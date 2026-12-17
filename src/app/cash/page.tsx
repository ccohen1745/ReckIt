import { getCashFeed, plaidEnabled, type CashFeed } from "@/lib/plaid";
import { resolveEntity } from "@/lib/entity-service";
import { Page, PageBody, PageHeader } from "../ui/shell";
import { CashClient } from "./client";

export const dynamic = "force-dynamic";

/** Per entity: its bank accounts and balances, every bank transaction in
 *  the window, whether the GL already has it, and one click to book what it
 *  doesn't. Renders entirely from the database — no Plaid call on this path. */
export default async function CashPage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string; days?: string }>;
}) {
  const sp = await searchParams;
  const { entity, entities } = await resolveEntity(sp.e);
  const days = Math.min(Math.max(Number(sp.days) || 30, 7), 120);
  if (!plaidEnabled()) {
    return (
      <Page>
        <PageHeader
          title="Cash & Banks"
          subtitle="Live bank balances and transactions via your Plaid account, with one-click cash entries."
        />
        <PageBody>
          <section className="max-w-2xl rounded-[10px] border border-[#f0dca0] bg-[var(--warn-bg)] p-5 text-sm text-[var(--warn)]">
            <h2 className="font-semibold">Connect Plaid to turn this on</h2>
            <p className="mt-2">
              Add these environment variables in Vercel (Settings → Environment Variables), then
              redeploy:
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 font-mono text-xs">
              <li>PLAID_CLIENT_ID — dashboard.plaid.com → Team Settings → Keys</li>
              <li>PLAID_SECRET — the Production secret from the same page</li>
              <li>PLAID_ENV=production</li>
            </ul>
          </section>
        </PageBody>
      </Page>
    );
  }

  // A feed failure shows itself INSIDE the page — this tab must not take the
  // whole route down (it did once; that is what the error card was). Only the
  // FETCH is guarded: JSX inside a try/catch would not catch render errors
  // anyway, so the markup is built after the fact from the result.
  let feed: CashFeed | null = null;
  let msg = "";
  try {
    feed = await getCashFeed(days);
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }

  if (feed) return <CashClient feed={feed} entity={entity} entities={entities} />;

  return (
    <Page>
      <PageHeader title="Cash & Banks" />
      <PageBody>
        <div className="max-w-2xl rounded-[10px] border border-[#f0b4bc] bg-[var(--bad-bg)] p-5 text-sm text-[var(--bad)]">
          <p className="font-semibold">The bank feed could not be read.</p>
          <pre className="mt-2 overflow-x-auto text-xs">{msg}</pre>
          <p className="mt-3">
            Nothing was changed.{" "}
            <a className="underline" href="/api/version?check=plaid">
              /api/version?check=plaid
            </a>{" "}
            reports what the feed can see.
          </p>
        </div>
      </PageBody>
    </Page>
  );
}
