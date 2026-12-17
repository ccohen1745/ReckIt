import { redirect } from "next/navigation";
import { sessionEmail } from "@/auth";
import { BRAND } from "@/lib/brand";
import { config } from "@/lib/config";
import { AUTHORIZE_PATH, checkAuthorizeRequest, DEV_EMAIL, OAuthError } from "@/lib/mcp/oauth";
import { isAllowed } from "@/lib/users";
import { Page, PageBody, PageHeader } from "../../ui/shell";

export const dynamic = "force-dynamic";
export const metadata = { title: `Connect Claude · ${BRAND.name}` };

/**
 * The consent screen for the Claude connector.
 *
 * Needs a Supabase session: the proxy sends a signed-out visitor to
 * /login?next=<this URL> and the sign-in brings them back here (checked again
 * below in case the proxy is ever bypassed). Only allowlisted users may
 * authorize. Nothing is granted by loading the page: the form posts to
 * /oauth/decision, which re-validates every field and only then mints a
 * one-time code. An explicit click matters because client registration is
 * open — without it, a crafted link could get a signed-in user to hand a
 * token to someone else's client silently.
 */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const sp: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string") sp[k] = v;

  const email = config.authEnabled ? await sessionEmail() : DEV_EMAIL;
  if (!email) {
    redirect(`/login?next=${encodeURIComponent(`${AUTHORIZE_PATH}?${new URLSearchParams(sp)}`)}`);
  }
  const allowed = !config.authEnabled || (await isAllowed(email));

  let checked: Awaited<ReturnType<typeof checkAuthorizeRequest>> | null = null;
  let problem = "";
  if (!allowed) {
    problem = `${email} isn't on the ${BRAND.name} access list, so it can't connect Claude.`;
  } else {
    try {
      checked = await checkAuthorizeRequest(sp);
    } catch (e) {
      problem = e instanceof OAuthError ? e.message : "This connection request could not be read.";
    }
  }

  if (!checked) {
    return (
      <Page>
        <PageHeader title="Connect Claude" />
        <PageBody>
          <p className="max-w-2xl rounded-[10px] bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn)]">
            {problem} Nothing was connected. Start the connection again from Claude.
          </p>
        </PageBody>
      </Page>
    );
  }

  const { params, clientName } = checked;
  let redirectHost = params.redirectUri;
  try {
    const u = new URL(params.redirectUri);
    redirectHost = u.host || u.protocol;
  } catch {
    // shown raw
  }

  return (
    <Page>
      <PageHeader title="Connect Claude" subtitle={`Give an AI client access to ${BRAND.name} as you.`} />
      <PageBody>
        <div className="card max-w-[640px] p-6">
          <h2 className="m-0 text-base font-semibold">
            Allow <span className="text-[var(--brand)]">{clientName}</span> to use {BRAND.name} as {email}?
          </h2>
          <p className="mt-2 text-sm leading-6 text-[var(--secondary)]">
            It will be able to <b>read</b> what you can see here — trial balances, GL search, the bank feed and
            bookings — and <b>draft bookings</b> for bank transactions or mark them as already booked, just as you
            can on Cash &amp; Banks. It cannot approve, export or delete anything, and nothing is ever posted to MRI.
          </p>
          <p className="mt-2 text-xs leading-5 text-[var(--faint)]">
            After you allow, you are sent back to <b>{redirectHost}</b>. Only continue if you started this from
            Claude yourself. Every change made through the connection is logged with your email, and you can
            disconnect it at any time under Settings → Claude connector.
          </p>
          <form method="post" action="/oauth/decision" className="mt-5 flex gap-2">
            <input type="hidden" name="client_id" value={params.clientId} />
            <input type="hidden" name="redirect_uri" value={params.redirectUri} />
            <input type="hidden" name="code_challenge" value={params.codeChallenge} />
            <input type="hidden" name="state" value={params.state} />
            <button type="submit" name="decision" value="allow" className="btn-primary">
              Allow access
            </button>
            <button type="submit" name="decision" value="deny" className="btn">
              Cancel
            </button>
          </form>
        </div>
      </PageBody>
    </Page>
  );
}
