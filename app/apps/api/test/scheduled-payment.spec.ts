import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("scheduled automatic payment", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  let group: string;
  let owner: string;
  let household: string;
  const due = "2026-12-20";

  const api = () => request(ctx.app.getHttpServer());
  const runJobs = () => api().post("/api/v1/jobs/run").set(auth).send({ referenceDate: due });
  const payments = (expenseId: string) => ctx.prisma.expensePayment.findMany({ where: { expenseId } });
  const createExpense = async (name: string, responsiblePayerId: string) =>
    (await api().post("/api/v1/expenses").set(auth).send({
      name, groupId: group, dueDate: due, finalAmountMinor: "1200",
      autoMarkPaid: true, responsiblePayerId,
    }).expect(201)).body.id as string;

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Scheduler fixture", adminDisplayName: "Fixture Owner", adminUsername: "scheduler_owner",
        adminPassword: "Synthetic-only-test-password", initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    group = init.body.sharedGroupId;
    owner = init.body.user.participantId;
    household = (await ctx.prisma.household.findFirstOrThrow()).id;
    const settings = await api().get("/api/v1/household/settings").set(auth).expect(200);
    await api().patch("/api/v1/household/settings").set(auth)
      .send({ autoPaymentEnabled: true, version: settings.body.version }).expect(200);
  });
  afterAll(async () => { await ctx?.cleanup(); });

  it("does not pay for a departed payer or substitute another participant", async () => {
    const departing = await api().post("/api/v1/participants").set(auth)
      .send({ displayName: "Departing payer fixture" }).expect(201);
    await api().post("/api/v1/groups/" + group + "/members").set(auth)
      .send({ participantId: departing.body.id }).expect(201);
    const id = await createExpense("Departed payer expense", departing.body.id);
    await api().post("/api/v1/participants/" + departing.body.id + "/archive").set(auth).expect(200);

    const first = await runJobs().expect(200);
    await runJobs().expect(200);

    expect(await payments(id)).toEqual([]);
    expect(JSON.stringify(first.body)).toContain("AUTO_PAY_PAYER_INVALID");
    expect((await ctx.prisma.expense.findUniqueOrThrow({ where: { id } })).responsiblePayerId)
      .toBe(departing.body.id);
  });

  it("keeps paying other bills when one posting fails, records it, then posts once on retry", async () => {
    const failing = await createExpense("Audit failure expense", owner);
    const healthy = await createExpense("Unaffected expense", owner);
    const run = () => ctx.prisma.backgroundJobRun.findUniqueOrThrow({
      where: { runKey: "autopay:" + household + ":" + due },
    });
    await ctx.prisma.$executeRawUnsafe(
      "CREATE TRIGGER fail_auto_audit BEFORE INSERT ON audit_events " +
      "WHEN NEW.action = 'AUTO_PAYMENT' AND NEW.subject LIKE 'Audit failure%' " +
      "BEGIN SELECT RAISE(ABORT, 'injected'); END",
    );
    try {
      const result = await runJobs().expect(200);
      expect(result.body[household].autoPayResult.warnings).toContainEqual(
        { code: "AUTO_PAY_FAILED", expenseId: failing, reason: "UNEXPECTED_ERROR" },
      );
      expect(await payments(failing)).toEqual([]);
      expect(await payments(healthy)).toHaveLength(1);
      expect((await run()).status).toBe("FAILED");
      expect(JSON.parse((await run()).summaryJson!).failedExpenseIds).toEqual([failing]);
    } finally {
      await ctx.prisma.$executeRawUnsafe("DROP TRIGGER fail_auto_audit");
    }
    await runJobs().expect(200);
    await runJobs().expect(200);
    expect((await run()).status).toBe("SUCCEEDED");
    expect((await payments(failing)).map(p => [p.payerParticipantId, p.amountMinor])).toEqual([[owner, 1200n]]);
    expect(await payments(healthy)).toHaveLength(1);
  });

  it("still pays due bills when another background job fails", async () => {
    const id = await createExpense("Paid despite alert failure", owner);
    await ctx.prisma.$executeRawUnsafe(
      "CREATE TRIGGER fail_alerts BEFORE INSERT ON background_job_runs WHEN NEW.job_name = 'alerts' " +
      "BEGIN SELECT RAISE(ABORT, 'injected'); END",
    );
    try {
      const result = await api().post("/api/v1/jobs/run").set(auth)
        .send({ referenceDate: "2026-12-21" }).expect(200);
      expect(result.body[household].alertResult).toEqual({ failed: true });
      expect(await payments(id)).toHaveLength(1);
    } finally {
      await ctx.prisma.$executeRawUnsafe("DROP TRIGGER fail_alerts");
    }
  });

  it("does not repost an automatic payment that a user reversed", async () => {
    const id = await createExpense("Reversed automatic expense", owner);
    await runJobs().expect(200);
    const [payment] = await payments(id);
    await api().post("/api/v1/expenses/" + id + "/payments/" + payment!.id + "/reverse").set(auth)
      .send({ reason: "Synthetic reversal" }).expect(200);
    await runJobs().expect(200);
    expect((await payments(id)).map(p => p.isReversed)).toEqual([true]);
  });
});
