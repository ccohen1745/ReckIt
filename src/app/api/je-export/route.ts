import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { exportApprovedCsv, exportOneCsv, exportPreviewCsv } from "@/lib/je/service";
import { parsePeriodId } from "@/lib/period";
import { safePid } from "@/lib/ui";
import { getSrc } from "@/lib/users";

// GET /api/je-export?p=2026-07[&redo=1] — download approved JEs as the MRI
// upload CSV (JE_Approved_YYYYMM_timestamp.csv) and mark them Exported.
// redo=1 re-emits already-Exported JEs too (recovering a lost download).
//
// GET /api/je-export?p=2026-07&je=12  (or &ref=2AXKQS) — the per-batch escape
// hatch: the same format for ONE staged batch. Uploading the file is still the
// controller's step; the app never posts to MRI.
//
// This GET WRITES (Approved -> Exported), so callers fetch it rather than
// linking to it: they need the outcome in hand to re-read the board and to
// render a refusal on the card instead of navigating onto this JSON. The
// X-Export-Count header carries the batch count the CSV body can't, and
// no-store keeps a cached 200 from standing in for the mutation.
export async function GET(req: NextRequest) {
  // This GET writes, so only the app's own pages may call it: a link or
  // image on another site must not be able to flip batches to Exported.
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return NextResponse.json({ ok: false, error: "Cross-site request refused" }, { status: 403 });
  }
  const who = await auth();
  if (!who) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  // Each user's own MRI source code goes on the files they export.
  const src = await getSrc(who.email);
  const pid = safePid(req.nextUrl.searchParams.get("p"));
  const p = parsePeriodId(pid);
  const yyyymm = `${p.year}${String(p.month).padStart(2, "0")}`;
  const jeParam = req.nextUrl.searchParams.get("je");
  const refParam = req.nextUrl.searchParams.get("ref");
  // Optional entity scope (the Bookings page passes the sidebar entity).
  const entity = req.nextUrl.searchParams.get("e")?.trim() || undefined;
  const tag = entity ? `${entity}_` : "";

  if (jeParam || refParam) {
    let target: number | string;
    if (jeParam) {
      const n = Number(jeParam);
      if (!Number.isInteger(n) || n <= 0) {
        return NextResponse.json({ ok: false, error: "Bad je id" }, { status: 400 });
      }
      target = n;
    } else {
      target = String(refParam);
    }
    try {
      const { csv, ref, count } = await exportOneCsv(pid, target, src);
      return csvResponse(csv, `JE_${ref}_${yyyymm}_${stamp()}.csv`, count);
    } catch (e) {
      return refusal(e instanceof Error ? e.message : String(e));
    }
  }

  // preview=1 — the review copy: identical bytes to the real export, but
  // nothing flips to Exported. Read it in Excel first; export when it's right.
  if (req.nextUrl.searchParams.get("preview") === "1") {
    const { csv, count } = await exportPreviewCsv(pid, entity, src);
    if (count === 0) {
      return refusal("Nothing is staged — approve & stage an entry first, then pull the review copy.");
    }
    return csvResponse(csv, `JE_Review_${tag}${yyyymm}_${stamp()}.csv`, count);
  }

  const redo = req.nextUrl.searchParams.get("redo") === "1";
  const { csv, count } = await exportApprovedCsv(pid, redo, entity, src);
  if (count === 0) {
    // Not an error page: the caller renders this sentence on the card.
    return refusal(
      redo
        ? "Nothing has been exported for this period yet, so there is nothing to re-download."
        : "Nothing is staged — approve & stage an entry first, then export the upload file.",
    );
  }
  return csvResponse(csv, `JE_Approved_${tag}${yyyymm}_${stamp()}.csv`, count);
}

function refusal(error: string): NextResponse {
  return NextResponse.json({ ok: false, error }, { status: 400, headers: NO_STORE });
}

function stamp(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}_${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

const NO_STORE = { "Cache-Control": "no-store, max-age=0" } as const;

function csvResponse(csv: string, filename: string, count: number): NextResponse {
  return new NextResponse(csv, {
    headers: {
      ...NO_STORE,
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="${filename}"`,
      // The body is a CSV, so the count that the caller reports back to the
      // controller has to travel out of band.
      "X-Export-Count": String(count),
    },
  });
}
