/** One CSV cell, safe for Excel and for MRI's importer: no line breaks,
 *  quoted when it holds a comma or quote, and no leading = + - @ that a
 *  spreadsheet would run as a formula. */
export function csvCell(s: string): string {
  let v = s.replace(/[\r\n\t]+/g, " ");
  v = v.replace(/^[=+\-@\s]+/, "");
  return /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** A code field (entity, account, job, ref): letters, digits, - and _ only. */
export function csvCode(s: string): string {
  return s.replace(/[^A-Za-z0-9_-]/g, "");
}
