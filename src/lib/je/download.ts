// Downloading the MRI upload file is a MUTATION, not a link: GET
// /api/je-export flips every Approved batch to Exported. A plain <a href>
// therefore leaves the page describing a world that no longer exists — the
// stat strip still says N staged, the receipts panel still says nothing was
// exported, and the export button is still offered. Worse, a second click
// navigates the controller off the board onto the route's 400 JSON body.
//
// So the export goes through fetch: the caller gets the file, gets a message,
// and — because every caller runs this inside the same run()/router.refresh()
// path as any other mutation — the board re-reads from the server afterwards.

export interface ExportResult {
  ok: boolean;
  message: string;
  /** Batches written into the file (0 when there was nothing to export). */
  count: number;
}

/** Content-Disposition -> filename. The server names the file (it knows the
 *  period and the timestamp); falling back to a generic name only matters if a
 *  proxy strips the header. */
function filenameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (star) return decodeURIComponent(star[1].trim());
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain ? plain[1].trim() : null;
}

function saveBlob(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking synchronously cancels the download in some browsers; the object
  // URL is scoped to this document, so a short delay is safe.
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
}

/**
 * Fetch the upload file, hand it to the browser, and report what happened in
 * the controller's language. Never throws: the caller renders the message on
 * the card, and "nothing staged" is an answer, not an error page.
 */
export async function downloadUploadFile(
  url: string,
  { redo = false }: { redo?: boolean } = {},
): Promise<ExportResult> {
  let res: Response;
  try {
    // no-store on both sides: a cached 200 would hand back a stale file
    // without ever reaching the mutation that flips the batches to Exported.
    res = await fetch(url, { cache: "no-store", headers: { Accept: "text/csv" } });
  } catch (e) {
    return {
      ok: false,
      count: 0,
      message: `Couldn't reach the export — ${e instanceof Error ? e.message : String(e)}. Nothing was exported.`,
    };
  }

  if (!res.ok) {
    // The route writes the sentence; it knows whether nothing was staged or a
    // named batch was refused. Only fall back when the body isn't ours.
    let detail = "";
    try {
      const body = (await res.json()) as { error?: string };
      detail = typeof body?.error === "string" ? body.error : "";
    } catch {
      detail = "";
    }
    return {
      ok: false,
      count: 0,
      message: detail || `Export failed (${res.status}). Nothing was exported.`,
    };
  }

  const blob = await res.blob();
  const count = Number(res.headers.get("X-Export-Count") ?? "0") || 0;
  const filename =
    filenameFrom(res.headers.get("Content-Disposition")) ?? "JE_Approved.csv";
  saveBlob(blob, filename);

  const batches = `${count} ${count === 1 ? "batch" : "batches"}`;
  return {
    ok: true,
    count,
    message: redo
      ? `${filename} re-downloaded — ${batches}, including batches already exported. Statuses are unchanged.`
      : `${filename} downloaded — ${batches}. Upload it in MRI; nothing is posted until you do.`,
  };
}
