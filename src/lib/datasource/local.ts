import { promises as fs } from "fs";
import path from "path";
import { config } from "../config";
import type { CloseDataSource, RemoteFile } from "./types";

export class LocalFilesystemSource implements CloseDataSource {
  mode = "local" as const;

  private abs(rel: string): string {
    return path.join(config.localRoot, rel);
  }

  async listGlExports(): Promise<RemoteFile[]> {
    const rel = ".";
    let entries;
    try {
      entries = await fs.readdir(this.abs(rel), { withFileTypes: true });
    } catch {
      return []; // GL folder doesn't exist
    }
    const out: RemoteFile[] = [];
    for (const e of entries) {
      if (!e.isFile() || !/\.xlsx?$/i.test(e.name)) continue;
      const p = path.join(rel, e.name);
      const st = await fs.stat(this.abs(p));
      out.push({ name: e.name, path: p, modified: st.mtime, size: st.size });
    }
    return out;
  }

  async readFile(rel: string): Promise<Buffer> {
    return fs.readFile(this.abs(rel));
  }
}
