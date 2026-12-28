/** Renewals, clean-up, the household's own date, and extreme salary changes (IPA-24, 26, 27, 28). */
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { nextRenewal } from "../src/domain/dates";
import { computeSalaryPercentChangeBps } from "../src/domain/salary";
import { NotificationsAndJobsService } from "../src/modules/notifications/notifications.service";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("dates, reminders and clean-up", () => {
  let ctx: TestContext;
  let token = "";
  let group = "";
  let household = "";
  let me = "";
  const call = (method: "get" | "post" | "put", path: string, body?: object) =>
    request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`).send(body);

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Date fixture", adminDisplayName: "Fixture A", adminUsername: "a_fixture", adminPassword: "Synthetic-only-passphrase-2026", initialPeriodKey: "2026-12",
    }).expect(201);
    token = init.body.accessToken; group = init.body.sharedGroupId; me = init.body.user.participantId;
    household = (await ctx.prisma.household.findFirstOrThrow()).id;
  }, 60_000);
  afterEach(() => { vi.useRealTimers(); });
  afterAll(() => ctx.cleanup());

  it.each([
    ["2026-12-31", "2027-01-15", "MONTH", 1, 31, "2027-01-31"],
    ["2027-02-28", "2027-03-01", "MONTH", 1, 31, "2027-03-31"],
    ["2026-01-10", "2027-03-01", "YEAR", 1, 10, "2028-01-10"],
    ["2026-12-01", "2027-02-02", "MONTH", 3, 1, "2027-03-01"],
    ["2026-12-20", "2026-12-20", "MONTH", 1, 20, "2026-12-20"],
    ["2026-12-01", "2026-12-16", "WEEK", 2, 1, "2026-12-29"],
  ])("moves a renewal on %s, seen on %s, by %s x%d", (date, today, recurrenceUnit, recurrenceInterval, anchorDay, expected) => {
    expect(nextRenewal(date, today, { recurrenceUnit, recurrenceInterval, anchorDay })).toBe(expected);
  });

  it("reminds of every renewal, not only the first", async () => {
    const sub = (await call("post", "/subscriptions", { name: "Synthetic stream", groupId: group, amountMinor: "9900", recurrenceUnit: "MONTH",
      recurrenceInterval: 1, anchorDay: 20, startDate: "2026-12-01", nextRenewalDate: "2026-12-20" }).expect(201)).body;
    const jobs = ctx.app.get(NotificationsAndJobsService);
    for (const day of ["2026-12-19", "2026-12-20", "2026-12-21", "2027-01-19", "2027-02-19"]) await jobs.runAllScheduledJobs(day);
    const sent = await ctx.prisma.notification.findMany({ where: { type: "SUBSCRIPTION_RENEWAL" }, orderBy: { createdAt: "asc" } });
    expect(sent.map((row) => JSON.parse(row.paramsJson).renewalDate)).toEqual(["2026-12-20", "2027-01-20", "2027-02-20"]);
    expect((await ctx.prisma.subscription.findFirstOrThrow({ where: { id: sub.subscription?.id ?? sub.id } })).nextRenewalDate).toBe("2027-02-20");
  });

  it("removes old notifications, spent tokens and job runs, and keeps the latest success of a job", async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    const userId = (await ctx.prisma.user.findFirstOrThrow()).id;
    const note = (name: string, created: number, read: number | null) => ctx.prisma.notification.create({ data: {
      householdId: household, userId, type: "SYNTHETIC", titleKey: "x", paramsJson: "{}", deepLink: "/", dedupeKey: name, createdAt: daysAgo(created), readAt: read === null ? null : daysAgo(read) } });
    await note("read-old", 300, 200); await note("read-new", 300, 20); await note("unread", 300, null); await note("ancient", 500, null);
    await ctx.prisma.passwordResetToken.createMany({ data: [["old", 40], ["recent", 5]].map(([tokenHash, days]) => ({ userId, tokenHash: String(tokenHash), expiresAt: daysAgo(Number(days)) })) });
    const run = (jobName: string, runKey: string, status: string, days: number) => ctx.prisma.backgroundJobRun.create({ data: { householdId: household, jobName, runKey, status, startedAt: daysAgo(days) } });
    await run("rare", "rare-old", "SUCCEEDED", 300); await run("rare", "rare-latest", "SUCCEEDED", 200); await run("rare", "rare-failed", "FAILED", 250);
    await ctx.app.get(NotificationsAndJobsService).runAllScheduledJobs("2027-03-01");
    expect((await ctx.prisma.notification.findMany({ where: { type: "SYNTHETIC" } })).map((row) => row.dedupeKey).sort()).toEqual(["read-new", "unread"]);
    expect((await ctx.prisma.passwordResetToken.findMany()).map((row) => row.tokenHash)).toEqual(["recent"]);
    expect((await ctx.prisma.backgroundJobRun.findMany({ where: { jobName: "rare" } })).map((row) => row.runKey)).toEqual(["rare-latest"]);
  });

  it("takes default dates from the household's zone just after midnight", async () => {
    // 00:30 on 2 January in Oslo is still 1 January in UTC.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T23:30:00Z") });
    // The session was made long before this date.
    await ctx.prisma.session.updateMany({ data: { expiresAt: new Date("2028-01-01") } });
    const rule = (await call("post", "/allocation-rules", { name: "Dated", method: "EQUAL", groupId: group }).expect(201)).body;
    expect((await ctx.prisma.allocationRuleVersion.findFirstOrThrow({ where: { allocationRuleId: rule.id } })).effectiveFrom).toBe("2027-01-02");
    const made = (await call("post", "/groups", { name: "Dated group", type: "SHARED" }).expect(201)).body;
    expect((await ctx.prisma.groupMembership.findFirstOrThrow({ where: { groupId: made.id } })).validFrom).toBe("2027-01-02");
  });

  it("saves a salary however large the change is", async () => {
    expect(computeSalaryPercentChangeBps(100n, 60_000_000n)).toBeNull();
    expect(computeSalaryPercentChangeBps(60_000_000n, 1n)).toBe(-10000);
    expect(computeSalaryPercentChangeBps(100n, 110n)).toBe(1000);
    for (const [validFrom, inputAmountMinor] of [["2026-12-01", "100"], ["2027-01-01", "60000000"], ["2027-02-01", "1"]]) {
      const res = await call("post", `/salaries/${me}/versions`, { validFrom, inputAmountMinor, inputBasis: "ANNUAL", taxPercentBps: 3000 });
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    }
  });
});
