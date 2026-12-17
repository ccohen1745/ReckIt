import { config } from "../config";
import { GraphSource } from "./graph";
import { LocalFilesystemSource } from "./local";
import type { CloseDataSource } from "./types";

export type { CloseDataSource, RemoteFile } from "./types";
export { latestFile } from "./types";

/**
 * Resolve the data source for this request. Graph mode reads the GL export
 * email via app-only Mail.Read from GRAPH_MAILBOX.
 */
export async function getDataSource(): Promise<CloseDataSource> {
  if (config.dataMode === "graph") {
    const mailbox = process.env.GRAPH_MAILBOX;
    if (!mailbox) throw new Error("GRAPH_MAILBOX is not set — which mailbox receives the MRI GL email?");
    return new GraphSource(mailbox);
  }
  return new LocalFilesystemSource();
}
