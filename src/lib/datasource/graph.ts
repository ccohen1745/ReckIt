import { getAppToken } from "../graph-app";
import type { CloseDataSource, RemoteFile } from "./types";

const GRAPH = "https://graph.microsoft.com/v1.0";

// The MRI GL export arrives by email with subject GL_EMAIL_SUBJECT and an .xlsx
// attachment. In graph mode we read it straight from the mailbox using the
// app-only Mail.Read grant — no OneDrive access needed. RemoteFile paths use
// the scheme "msg/<messageId>/<attachmentId>" so readFile can fetch the
// attachment bytes later.

const SUBJECT = process.env.GL_EMAIL_SUBJECT ?? "MRI GL";

interface GraphMessage {
  id: string;
  subject: string;
  receivedDateTime: string;
  hasAttachments: boolean;
}

interface GraphAttachment {
  id: string;
  name: string;
  size: number;
  contentBytes?: string;
  "@odata.type": string;
}

export class GraphSource implements CloseDataSource {
  mode = "graph" as const;

  constructor(private mailbox: string) {}

  private async api<T>(url: string): Promise<T> {
    const token = await getAppToken();
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`Graph ${res.status} ${res.statusText}: ${await res.text()}`);
    }
    return res.json() as Promise<T>;
  }

  private base(): string {
    return `${GRAPH}/users/${encodeURIComponent(this.mailbox)}`;
  }

  /**
   * List xlsx attachments on recent GL export emails. The GL export is
   * cumulative, so the latest email is authoritative for every period; the
   * `period` argument is unused in mail mode (snapshots are stored per period
   * downstream).
   */
  // The period param is unused here: Graph screening is entirely client-side
  // (TS allows the narrower signature against the DataSource interface).
  /** What the last listGlExports scan actually saw — surfaced by
   *  /api/version?check=gl, because "found no export" was undiagnosable
   *  from outside when the email was demonstrably in the mailbox. */
  lastScan: {
    scanned: number;
    withAttachments: number;
    matching: number;
    newestSubjects: string[];
  } | null = null;

  async listGlExports(): Promise<RemoteFile[]> {
    // Graph rejects $filter=hasAttachments combined with $orderby
    // (InefficientFilter), and $search can't be combined with $orderby either —
    // so pull the newest messages plain and screen entirely client-side.
    // Scoped to the INBOX (where MRI's daily mail lands) and PAGINATED: the
    // unscoped /messages listing orders across all folders, so a busy day of
    // sent/automated mail could push the GL email out of a single $top window.
    const matches: GraphMessage[] = [];
    const stats = {
      scanned: 0,
      withAttachments: 0,
      matching: 0,
      newestSubjects: [] as string[],
    };
    let url: string | null =
      `${this.base()}/mailFolders/inbox/messages?$orderby=receivedDateTime desc&$top=100` +
      `&$select=id,subject,receivedDateTime,hasAttachments`;
    for (let page = 0; page < 4 && url; page++) {
      const data: { value: GraphMessage[]; "@odata.nextLink"?: string } = await this.api(url);
      for (const m of data.value) {
        stats.scanned++;
        if (stats.newestSubjects.length < 5) {
          stats.newestSubjects.push((m.subject ?? "(no subject)").slice(0, 40));
        }
        if (m.hasAttachments) stats.withAttachments++;
        if (m.hasAttachments && (m.subject ?? "").toLowerCase().includes(SUBJECT.toLowerCase())) {
          stats.matching++;
          matches.push(m);
        }
      }
      if (matches.length >= 3) break;
      url = data["@odata.nextLink"] ?? null;
    }
    this.lastScan = stats;

    const files: RemoteFile[] = [];
    // Only the newest few messages matter; the latest wins downstream.
    for (const msg of matches.slice(0, 5)) {
      const atts = await this.api<{ value: GraphAttachment[] }>(
        `${this.base()}/messages/${msg.id}/attachments?$select=id,name,size`,
      );
      for (const a of atts.value) {
        if (!/\.xlsx?$/i.test(a.name)) continue;
        files.push({
          name: a.name,
          path: `msg/${msg.id}/${a.id}`,
          modified: new Date(msg.receivedDateTime),
          size: a.size,
        });
      }
    }
    return files;
  }

  async readFile(path: string): Promise<Buffer> {
    const m = path.match(/^msg\/([^/]+)\/(.+)$/);
    if (!m) throw new Error(`Unsupported graph path: ${path}`);
    const [, messageId, attachmentId] = m;
    const att = await this.api<GraphAttachment>(
      `${this.base()}/messages/${messageId}/attachments/${attachmentId}`,
    );
    if (!att.contentBytes) throw new Error(`Attachment ${att.name} has no content bytes.`);
    return Buffer.from(att.contentBytes, "base64");
  }
}
