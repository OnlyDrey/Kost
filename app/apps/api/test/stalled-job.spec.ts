import request from "supertest";
import { expect, it } from "vitest";
import { NotificationsAndJobsService } from "../src/modules/notifications/notifications.service";
import { createTestApp, issueTestSetupHeaders } from "./test-app";

it("finishes a job on the next cycle when an earlier run stopped half-way", async () => {
  const ctx = await createTestApp();
  try {
    await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Stalled job fixture", adminDisplayName: "Synthetic Owner",
        adminUsername: "stalled_fixture", adminPassword: "Synthetic-stalled-password",
        initialPeriodKey: "2026-12",
      }).expect(201);
    const household = await ctx.prisma.household.findFirstOrThrow();
    // What a server killed during the alerts job leaves behind.
    const runKey = `alerts:${household.id}:2026-12-10`;
    await ctx.prisma.backgroundJobRun.create({ data: { householdId: household.id, jobName: "alerts", runKey, status: "RUNNING" } });
    await ctx.app.get(NotificationsAndJobsService).runAllScheduledJobs("2026-12-10");
    const run = await ctx.prisma.backgroundJobRun.findUniqueOrThrow({ where: { runKey } });
    expect([run.status, run.finishedAt !== null]).toEqual(["SUCCEEDED", true]);
    expect(await ctx.prisma.backgroundJobRun.count({ where: { runKey } })).toBe(1);
  } finally {
    await ctx.cleanup();
  }
});
