import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { jobStatuses, type JobStatus } from "../src/modules/notifications/job-status";
import { NotificationsAndJobsService } from "../src/modules/notifications/notifications.service";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("background job status", () => {
  let ctx: TestContext;
  let jobs: NotificationsAndJobsService;
  let token = "";
  let householdId = "";
  let sequence = 0;
  const NOW = new Date("2026-10-10T12:00:00Z");
  const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
  const status = () => request(ctx.app.getHttpServer()).get("/api/v1/system/status")
    .set({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    ctx = await createTestApp();
    jobs = ctx.app.get(NotificationsAndJobsService);
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Job fixture", adminDisplayName: "Admin One", adminUsername: "adminone",
        adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-10",
      }).expect(201);
    token = init.body.accessToken;
    householdId = (await ctx.prisma.household.findFirstOrThrow()).id;
  }, 60_000);
  beforeEach(async () => { await ctx.prisma.backgroundJobRun.deleteMany({}); });
  afterAll(async () => { await ctx?.cleanup(); });

  const run = (jobName: string, state: string, hours: number) => ctx.prisma.backgroundJobRun.create({
    data: {
      householdId, jobName, status: state, runKey: `fixture:${sequence++}`, startedAt: hoursAgo(hours),
      finishedAt: state === "RUNNING" ? null : hoursAgo(hours),
    },
  });
  const read = async (uptimeSeconds: number) => Object.fromEntries((await jobStatuses(ctx.prisma, {
    householdId, autoPaymentEnabled: true, now: NOW, uptimeSeconds,
  })).map((job) => [job.name, job]));

  it("separates a failure, a recovery, a stall and a missed day", async () => {
    await run("backup", "SUCCEEDED", 30);
    await run("backup", "FAILED", 6);
    await run("alerts", "FAILED", 30);
    await run("alerts", "SUCCEEDED", 6);
    await run("retention", "SUCCEEDED", 26);
    await run("retention", "RUNNING", 2);
    await run("recovery-retention", "SUCCEEDED", 49);

    const found = await read(7200);
    expect(found["backup"]).toMatchObject({ state: "failed", lastSuccessAt: hoursAgo(30), lastFailureAt: hoursAgo(6) });
    expect(found["alerts"]).toMatchObject({ state: "ok", lastSuccessAt: hoursAgo(6) });
    expect(found["retention"]).toMatchObject({ state: "stalled", lastSuccessAt: hoursAgo(26) });
    expect(found["recovery-retention"]).toMatchObject({ state: "overdue" });
    expect(found["auto-payment"]).toMatchObject({ state: "overdue", lastSuccessAt: null });
  });

  it("does not call a job overdue before a server just started could have run it", async () => {
    await run("alerts", "SUCCEEDED", 72);
    const found = await read(60);
    expect(found["alerts"]?.state).toBe("ok");
    expect(found["backup"]?.state).toBe("none");
  });

  it("leaves out a job the household has switched off", async () => {
    const names = (await jobStatuses(ctx.prisma, { householdId, autoPaymentEnabled: false }))
      .map((job) => job.name);
    expect(names).toEqual(["backup", "alerts", "retention", "recovery-retention"]);
  });

  it("shows an administrator a last successful run for every job after a cycle", async () => {
    await ctx.prisma.householdSettings.update({ where: { householdId }, data: { autoPaymentEnabled: true } });
    await jobs.runAllScheduledJobs();
    const listed = (await status().expect(200)).body.jobs as JobStatus[];
    expect(listed.map((job) => [job.name, job.state, Boolean(job.lastSuccessAt)])).toEqual(
      ["backup", "auto-payment", "alerts", "retention", "recovery-retention"].map((name) => [name, "ok", true]),
    );
  });

  it("keeps the application ready while jobs fail, and names only the error class", async () => {
    await ctx.prisma.householdSettings.update({ where: { householdId }, data: { backupScheduleCron: "not a schedule" } });
    const broken = vi.spyOn(ctx.prisma.securityEvent, "deleteMany")
      .mockRejectedValueOnce(new TypeError("synthetic path C:/private/database"));
    try {
      await jobs.runAllScheduledJobs();
    } finally {
      broken.mockRestore();
    }
    const ready = await request(ctx.app.getHttpServer()).get("/api/v1/ready").expect(200);
    expect(ready.body.status).toBe("ready");
    const listed = (await status().expect(200)).body.jobs as JobStatus[];
    const states = Object.fromEntries(listed.map((job) => [job.name, job.state]));
    expect(states).toMatchObject({ backup: "failed", retention: "failed", alerts: "ok" });
    const stored = await ctx.prisma.backgroundJobRun.findFirstOrThrow({ where: { jobName: "retention" } });
    expect(stored.errorMessage).toBe("TypeError");
  });
});
