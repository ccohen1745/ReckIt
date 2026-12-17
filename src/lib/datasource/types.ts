export interface RemoteFile {
  name: string;
  path: string; // path relative to the accounting root
  modified: Date;
  size: number;
}

export interface CloseDataSource {
  mode: "local" | "graph";
  /** List candidate GL export files; the newest wins (the export is cumulative). */
  listGlExports(): Promise<RemoteFile[]>;
  /** Read a file (path relative to the accounting root) as a Buffer. */
  readFile(path: string): Promise<Buffer>;
}

/** Pick the most recently modified GL export. */
export function latestFile(files: RemoteFile[]): RemoteFile | undefined {
  return [...files].sort((a, b) => b.modified.getTime() - a.modified.getTime())[0];
}
