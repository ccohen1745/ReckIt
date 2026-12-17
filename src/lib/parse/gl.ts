import * as XLSX from "xlsx";
import { periodKeyOf, type GlEntry } from "./gl-core";

// Parser for the MRI GL export workbook (sheet MRIX_GENLEDG) or its CSV.
//
// Layout is NOT stable: some exports carry extra title rows or a leading blank
// row that shifts everything down. Never trust fixed row numbers — find the
// header row by scanning for the row that contains both "Entity" and "Period",
// then map every column by its header text.
//
// Everything xlsx-free (the GlEntry shape, the aggregations, the entity
// tables) lives in ./gl-core — this module re-exports it so existing callers
// keep working, but PAGE code should import gl-core directly: importing THIS
// file costs the xlsx library at cold start.
export * from "./gl-core";

type Row = (string | number | Date | null | undefined)[];

function cellStr(v: Row[number]): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString();
  return String(v).trim();
}

function cellNum(v: Row[number]): number {
  if (typeof v === "number") return v;
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** The header row index in a sheet's rows, or -1: the row that carries both
 *  "Entity" and "Period" cells. NB: sheet_to_json returns SPARSE arrays — use
 *  Array.from to fill holes, otherwise findIndex sees undefined for empty
 *  cells. */
function findHeaderRow(rows: Row[]): number {
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const cells = Array.from(rows[i] ?? [], cellStr);
    if (cells.includes("Entity") && cells.includes("Period")) return i;
  }
  return -1;
}

/** Parse the export. Captures ALL entities; pass an entity to filter.
 *
 *  Sheet selection: an emailed export has one sheet, but the controller may
 *  hand us the whole close WORKBOOK (whose GL lives on "MRIX_GENLEDG", not
 *  sheet 1) — so try the name-matched sheet first, then every sheet until one
 *  has the header row. */
/** "8/27/2026" or "08/27/26" → Date, else undefined — CSV cells arrive as
 *  strings, and a mis-guessed date is worse than none. */
function parseUsDate(s: string): Date | undefined {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s.trim());
  if (!m) return undefined;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = new Date(y, Number(m[1]) - 1, Number(m[2]));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function parseGlExport(buf: Buffer, entity?: string): GlEntry[] {
  // A CSV export must be read RAW: SheetJS's date detection would turn the
  // Period column's "08/26" into an ambiguous Date and the row filter would
  // drop everything. Strings survive; cellNum/parseUsDate do the converting.
  // (Zip magic "PK" = real xlsx/xlsm, which keeps the typed path.)
  const isZip = buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b;
  const wb = isZip
    ? XLSX.read(buf, { type: "buffer", cellDates: true, dense: true }) // dense: half the memory and time on the 400k-row export
    : XLSX.read(buf, { type: "buffer", raw: true });
  const names = [...wb.SheetNames].sort((a, b) => {
    const rank = (n: string) => (/MRIX|GENLEDG/i.test(n) ? 0 : 1);
    return rank(a) - rank(b) || wb.SheetNames.indexOf(a) - wb.SheetNames.indexOf(b);
  });
  let rows: Row[] = [];
  let headerIdx = -1;
  for (const name of names) {
    const candidate: Row[] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true });
    const idx = findHeaderRow(candidate);
    if (idx !== -1) {
      rows = candidate;
      headerIdx = idx;
      break;
    }
  }
  if (headerIdx === -1) {
    throw new Error(
      "GL export: couldn't find header row (no sheet with an Entity + Period header)",
    );
  }

  const header = Array.from(rows[headerIdx] ?? [], cellStr);
  const col = (name: string) => header.findIndex((h) => h.replace(/\s+/g, " ") === name);
  const cGlCode = header.findIndex((h) => /^Gl ?Code$/i.test(h.replace(/\s+/g, " ")));
  let cGlName = header.findIndex((h) => /^GL ?(Name|Description)$/i.test(h.replace(/\s+/g, " ")));
  // Raw exports carry a stray "#N/A" in the name header cell (the A/B helper
  // formulas don't resolve on the header row) — the name is still the column
  // right of Gl Code.
  if (cGlName < 0 && cGlCode >= 0) cGlName = cGlCode + 1;
  const cEntity = col("Entity");
  const cPeriod = col("Period");
  const cDate = col("Entry Date");
  const cSrc = col("Src.");
  const cRef = col("Ref");
  const cJob = col("Job");
  const cDesc = col("Description");
  const cDebit = col("Debit");
  const cCredit = col("Credit");
  const cBalance = col("Balance");
  if (cEntity < 0 || cPeriod < 0 || cDebit < 0 || cCredit < 0) {
    throw new Error(`GL export: missing expected columns in header: ${header.join(" | ")}`);
  }
  if (cBalance < 0) {
    throw new Error(
      "GL export: no Balance column — balance-sheet balances come from MRI's printed running balance.",
    );
  }

  const out: GlEntry[] = [];
  let lastAccount = "";
  let lastAccountName = "";
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    if (cGlCode >= 0) {
      // Transformed layout (helper columns added by the daily task): the
      // account code/name ride along in the Gl Code / GL Description columns.
      const acct = cellStr(r[cGlCode]);
      if (/^\d{4}-\d{4}$/.test(acct)) {
        lastAccount = acct;
        if (cGlName >= 0) lastAccountName = cellStr(r[cGlName]);
      }
    } else {
      // RAW MRI layout (the email attachment): account-header rows carry the
      // account number in the Entity column and the account NAME in the Entry
      // Date column (yes, really — that's MRI's export format; it's what the
      // workbook's =IF(MID(C6,5,1)="-",C6,A5) helper formula keys off too).
      const entCell = cellStr(r[cEntity]);
      if (/^\d{4}-\d{4}$/.test(entCell)) {
        lastAccount = entCell;
        if (cDate >= 0) lastAccountName = cellStr(r[cDate]);
        continue; // label row, not a transaction
      }
    }
    // Real transaction rows carry an entity id (e.g. "L0605"); label, blank,
    // "** Account Totals" and "*** FISCAL YEAR END ***" rows don't. Keep
    // every entity unless the caller asked for one.
    const rowEntity = cellStr(r[cEntity]);
    if (!/^[A-Za-z][A-Za-z0-9]{1,11}$/.test(rowEntity)) continue;
    if (entity && rowEntity !== entity) continue;
    if (!lastAccount) continue; // defensive: never emit account-less entries
    const period = cellStr(r[cPeriod]);
    if (!/^\d{2}\/\d{2}$/.test(period)) continue;
    const dateV = cDate >= 0 ? r[cDate] : undefined;
    const description = cDesc >= 0 ? cellStr(r[cDesc]) : "";
    const balRaw = r[cBalance];
    out.push({
      entity: rowEntity,
      account: lastAccount,
      accountName: lastAccountName,
      period,
      periodKey: periodKeyOf(period),
      seq: out.length,
      entryDate: dateV instanceof Date ? dateV : parseUsDate(cellStr(dateV)),
      src: cSrc >= 0 ? cellStr(r[cSrc]) : "",
      ref: cRef >= 0 ? cellStr(r[cRef]) : "",
      job: cJob >= 0 ? cellStr(r[cJob]) : "",
      description,
      debit: cellNum(r[cDebit]),
      credit: cellNum(r[cCredit]),
      balance:
        typeof balRaw === "number"
          ? balRaw
          : /^\(?-?[\d,]+(\.\d+)?\)?$/.test(cellStr(balRaw))
            ? (/^\(.*\)$/.test(cellStr(balRaw)) ? -1 : 1) * cellNum(cellStr(balRaw).replace(/[()]/g, ""))
            : null,
      isOpening: /^opening balance for year/i.test(description),
    });
  }
  return out;
}
