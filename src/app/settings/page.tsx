import { notFound } from "next/navigation";
import { sessionEmail } from "@/auth";
import { config } from "@/lib/config";
import { getEntities } from "@/lib/entity-service";
import { latestGlRefresh } from "@/lib/service";
import { glFreshness } from "@/lib/ui";
import { activePeriod, periodId } from "@/lib/period";
import { isAdmin, listUsers } from "@/lib/users";
import { accountsEnabled } from "@/lib/supabase/admin";
import { UploadGlButton } from "../gl-controls";
import { Card, Page, PageBody, PageHeader } from "../ui/shell";
import { EntityNames, UserAccess } from "./client";
import { ClaudeConnectorCard } from "./claude-connector";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const email = await sessionEmail();
  if (config.authEnabled && !(email && (await isAdmin(email)))) notFound();
  const [entities, users, gl] = await Promise.all([
    getEntities(),
    listUsers(),
    latestGlRefresh(),
  ]);

  return (
    <Page>
      <PageHeader
        title="Settings"
        subtitle="GL intake, entities and who can sign in"
      />
      <PageBody className="flex max-w-4xl flex-col gap-5">
        <Card title="General ledger">
          <div className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <div className="min-w-0 flex-1 text-[var(--secondary)]">
              {gl ? (
                <>
                  Last load: <span className="font-mono">{gl.sourceFile}</span>{" "}
                  · {glFreshness(gl)}
                </>
              ) : (
                "No GL loaded yet."
              )}
              <div className="mt-1 text-xs text-[var(--faint)]">
                Loads every morning from the MRI AUTOMATED EXPORT email: a
                scheduled Claude task fetches the attachment through a connector
                and sends it to ReckIt. Each load replaces the whole ledger,
                since the export is cumulative.
              </div>
            </div>
            <UploadGlButton pid={periodId(activePeriod())} />
          </div>
        </Card>

        <Card title="Entities">
          <div className="p-4">
            <p className="mb-3 text-xs text-[var(--faint)]">
              Entities appear here automatically when a GL load carries them.
              Give each a display name for the sidebar switcher.
            </p>
            <EntityNames entities={entities} />
          </div>
        </Card>

        <Card title="Users & access">
          <div className="p-4">
            <p className="mb-3 text-xs text-[var(--faint)]">
              Only people on this list can sign in; there is no public sign-up.
              Adding someone (or Reset password) shows a temporary password
              once, and they must change it when they sign in. Removing someone
              locks them out on their next click.
            </p>
            {config.authEnabled && !accountsEnabled() && (
              <p className="mb-3 rounded-md bg-[var(--warn-bg)] px-3 py-2 text-xs text-[var(--warn)]">
                Set SUPABASE_SECRET_KEY on the ReckIt service (Railway) to add
                users and reset passwords.
              </p>
            )}
            <UserAccess
              me={email ?? ""}
              users={users.map((u) => ({
                email: u.email,
                role: u.role,
                lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
                src: u.src,
              }))}
            />
          </div>
        </Card>

        <ClaudeConnectorCard
          email={email}
          admin={config.authEnabled ? await isAdmin(email ?? "") : true}
        />
      </PageBody>
    </Page>
  );
}
