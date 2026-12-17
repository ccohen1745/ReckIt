// A tiny in-process daily scheduler for a single long-running server.
// Checks every 5 minutes; runs the job once per UTC day, at or after
// `dueMinute` (minutes after midnight UTC). A restart after the due time on a
// day it already ran repeats the job once, which is fine for idempotent work
// (the Plaid sync resumes from its stored cursor).

const ran = new Map<string, string>();

export function startDailyJob(name: string, dueMinute: number, job: () => Promise<string>) {
  const g = globalThis as unknown as { __reckitJobs?: Set<string> };
  g.__reckitJobs ??= new Set();
  if (g.__reckitJobs.has(name)) return;
  g.__reckitJobs.add(name);

  let running = false;
  const tick = async () => {
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
    if (running || minute < dueMinute || ran.get(name) === day) return;
    running = true;
    try {
      const out = await job();
      ran.set(name, day);
      console.log(`[scheduler] ${name} done: ${out}`);
    } catch (e) {
      // Leave the day unmarked so the next tick retries.
      console.error(`[scheduler] ${name} failed:`, e instanceof Error ? e.message : e);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), 30 * 1000).unref(); // catch up soon after a restart
  setInterval(() => void tick(), 5 * 60 * 1000).unref();
}
