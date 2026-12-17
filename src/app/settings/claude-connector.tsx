import { BRAND } from "@/lib/brand";
import { listConnections, MCP_PATH } from "@/lib/mcp/oauth";
import { Card } from "../ui/shell";
import { actionRevokeConnection } from "./claude-connector-actions";

function connectorUrl(): string | null {
  const base = process.env.APP_BASE_URL?.trim();
  if (!base) return null;
  try {
    return `${new URL(base).origin}${MCP_PATH}`;
  } catch {
    return null;
  }
}

const when = (d: Date | null) =>
  d
    ? d.toLocaleString("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "America/New_York",
      })
    : "—";

/** Settings card: the connector address, how to add it in Claude, and the
 *  live connections — your own, or everyone's for an admin — with Revoke. */
export async function ClaudeConnectorCard({
  email,
  admin,
}: {
  email: string | null;
  admin: boolean;
}) {
  const url = connectorUrl();
  const rows = await listConnections(admin ? undefined : (email ?? "")).catch(
    () => [],
  );
  return (
    <Card title="Claude connector">
      <div className="p-4 text-sm">
        <p className="text-[var(--secondary)]">
          Use {BRAND.name} from Claude: ask about trial balances and the GL,
          review bank transactions and draft their bookings. Claude acts as the
          person who connects it, with the same access, and can only draft —
          approving and exporting stay in {BRAND.name}.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--faint)]">Connector URL</span>
          {url ? (
            <code className="select-all rounded-md border border-[var(--line)] bg-[var(--canvas)] px-2 py-1 font-mono text-xs">
              {url}
            </code>
          ) : (
            <span className="rounded-md bg-[var(--warn-bg)] px-2 py-1 text-xs text-[var(--warn)]">
              Set APP_BASE_URL to show it (your {BRAND.name} address +{" "}
              {MCP_PATH}).
            </span>
          )}
        </div>
        <p className="mt-2 text-xs text-[var(--faint)]">
          In Claude: Settings → Connectors → Add custom connector, paste the
          URL, then sign in to {BRAND.name} and click Allow.
        </p>

        <div className="mt-4">
          <div className="mb-1 text-xs font-medium text-[var(--muted)]">
            {admin ? "Connected clients (all users)" : "Your connected clients"}
          </div>
          {rows.length ? (
            <table className="tbl text-sm">
              <thead>
                <tr>
                  <th>Client</th>
                  {admin && <th>User</th>}
                  <th>Connected</th>
                  <th>Last used</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.clientName}</td>
                    {admin && <td>{r.email}</td>}
                    <td className="whitespace-nowrap">{when(r.createdAt)}</td>
                    <td className="whitespace-nowrap">{when(r.lastUsedAt)}</td>
                    <td className="text-right">
                      <form action={actionRevokeConnection}>
                        <input type="hidden" name="id" value={r.id} />
                        <button type="submit" className="btn-danger btn-sm">
                          Revoke
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-xs text-[var(--faint)]">None connected.</p>
          )}
        </div>
      </div>
    </Card>
  );
}
