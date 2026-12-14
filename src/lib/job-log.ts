import { schema } from "@/db";
import type { AnyDb } from "@/jobs/weekly";

/**
 * Runs a scheduled job and records what it did in job_runs, for /api/health.
 * The row is written as "running" first, so a run cut off by the time limit shows up as one that never finished.
 */
export async function logged<T extends object>(db: AnyDb, job: string, run: () => Promise<T>): Promise<T> {
  const started = new Date();
  const save = (report: Record<string, unknown>) =>
    db
      .insert(schema.jobRuns)
      .values({ job, ranAt: started, report })
      .onConflictDoUpdate({ target: schema.jobRuns.job, set: { ranAt: started, report } })
      .catch(() => undefined); // logging must never break the job
  await save({ status: "running" });
  try {
    const report = await run();
    const r = report as { errors?: unknown };
    const errors = Array.isArray(r.errors) ? { errors: r.errors.length, firstErrors: r.errors.slice(0, 5) } : {};
    await save({ status: "done", seconds: Math.round((Date.now() - started.getTime()) / 1000), ...report, ...errors });
    return report;
  } catch (e) {
    await save({ status: "failed", error: String((e as Error).message ?? e).slice(0, 300) });
    throw e;
  }
}
