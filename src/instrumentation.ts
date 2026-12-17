// Runs once when the server starts. On a long-running host (Railway) it also
// schedules the daily Plaid sync: there is no Vercel cron to call
// /api/plaid/sync. PLAID_SYNC_UTC ("HH:MM", default 11:30) sets the time;
// "off" disables it. Serverless hosts keep using their own cron.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.VERCEL) return;
  const at = (process.env.PLAID_SYNC_UTC ?? "11:30").trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(at);
  if (!m) return; // "off" or malformed
  const due = Number(m[1]) * 60 + Number(m[2]);
  const { startDailyJob } = await import("./lib/scheduler");
  startDailyJob("plaid-sync", due, async () => {
    const { plaidEnabled, syncTransactions } = await import("./lib/plaid");
    if (!plaidEnabled()) return "Plaid not configured";
    const r = await syncTransactions();
    return JSON.stringify(r).slice(0, 500);
  });
}
