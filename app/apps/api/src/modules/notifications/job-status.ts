import type { PrismaClient } from "@prisma/client";

/**
 * What an administrator sees about background jobs.
 *
 * None of these jobs takes part in readiness. Each commits its own work
 * atomically, so a job that fails leaves something undone, not something wrong:
 * the household's figures stay correct and the application stays safe to use.
 * What does stop traffic is decided by the readiness probe alone.
 */
export const JOB_NAMES = ["backup", "auto-payment", "alerts", "retention", "recovery-retention"] as const;

export type JobName = (typeof JOB_NAMES)[number];
export type JobState = "ok" | "failed" | "stalled" | "overdue" | "none";

export interface JobStatus {
  name: JobName;
  state: JobState;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
}

const HOUR_MS = 60 * 60 * 1000;
/** A run that has not finished after this long is not going to. */
const STALLED_AFTER_MS = HOUR_MS;
/** Every job succeeds at least once a day, so two days without is a missed day. */
const OVERDUE_AFTER_MS = 48 * HOUR_MS;
/** The scheduler runs every quarter hour; a server just started has missed nothing yet. */
const STARTUP_GRACE_SECONDS = 60 * 60;

export async function jobStatuses(
  prisma: Pick<PrismaClient, "backgroundJobRun">,
  options: { householdId: string; autoPaymentEnabled: boolean; now?: Date; uptimeSeconds?: number },
): Promise<JobStatus[]> {
  const { householdId, autoPaymentEnabled, now = new Date(), uptimeSeconds = process.uptime() } = options;
  const names = JOB_NAMES.filter((name) => name !== "auto-payment" || autoPaymentEnabled);

  return Promise.all(names.map(async (name) => {
    const where = { OR: [{ householdId }, { householdId: null }], jobName: name };
    const [success, failure, running] = await Promise.all([
      prisma.backgroundJobRun.findFirst({ where: { ...where, status: "SUCCEEDED" }, orderBy: { finishedAt: "desc" } }),
      prisma.backgroundJobRun.findFirst({ where: { ...where, status: "FAILED" }, orderBy: { finishedAt: "desc" } }),
      prisma.backgroundJobRun.findFirst({ where: { ...where, status: "RUNNING" }, orderBy: { startedAt: "desc" } }),
    ]);
    const lastSuccessAt = success?.finishedAt ?? null;
    const lastFailureAt = failure?.finishedAt ?? null;
    const succeededAt = lastSuccessAt?.getTime() ?? 0;

    let state: JobState = lastSuccessAt ? "ok" : "none";
    if (lastFailureAt && lastFailureAt.getTime() >= succeededAt) state = "failed";
    else if (running && running.startedAt.getTime() > succeededAt
      && now.getTime() - running.startedAt.getTime() > STALLED_AFTER_MS) state = "stalled";
    else if (uptimeSeconds > STARTUP_GRACE_SECONDS && now.getTime() - succeededAt > OVERDUE_AFTER_MS) state = "overdue";

    return { name, state, lastSuccessAt, lastFailureAt };
  }));
}
