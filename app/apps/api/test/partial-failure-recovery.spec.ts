import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { AllocationRulesService } from "../src/modules/allocation/allocation.service";
import { createTestApp, issueTestSetupHeaders, openFinances, type TestContext } from "./test-app";

describe("partial failure recovery", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  let group: string;
  let owner: string;
  let other: string;
  let incomeRule: string;
  const templates: string[] = [];

  const api = () => request(ctx.app.getHttpServer());
  const openPeriod = (periodKey: string) => api().post("/api/v1/periods/open").set(auth).send({ periodKey });
  const closePeriod = (periodKey: string) => api().post("/api/v1/periods/" + periodKey + "/close")
    .set(auth).send({ acknowledgeWarnings: true }).expect(200);
  const salary = (participantId: string, validFrom: string, inputAmountMinor: string) =>
    api().post("/api/v1/salaries/" + participantId + "/versions").set(auth).send({
      validFrom, inputBasis: "ANNUAL", inputAmountMinor, taxPercentBps: 3000, reason: "Synthetic basis",
    });
  const createExpense = async (name: string, extra: Record<string, unknown> = {}) =>
    (await api().post("/api/v1/expenses").set(auth).send({
      name, groupId: group, dueDate: "2026-12-15", finalAmountMinor: "100000", ...extra,
    }).expect(201)).body.id as string;
  const state = async (periodKey: string) => ({
    periods: await ctx.prisma.period.count({ where: { periodKey } }),
    expenses: await ctx.prisma.expense.count({ where: { periodKey } }),
    generated: (await ctx.prisma.expenseTemplate.findMany({ where: { id: { in: templates } } }))
      .map(t => t.generatedCount).sort(),
  });
  const shares = (expenseIds: string[]) => ctx.prisma.expenseAllocation.findMany({
    where: { expenseId: { in: expenseIds } },
    orderBy: [{ expenseId: "asc" }, { participantId: "asc" }],
    select: { expenseId: true, participantId: true, shareMinor: true },
  });
  const failWrites = async (name: string, event: string, condition: string) => {
    await ctx.prisma.$executeRawUnsafe(
      `CREATE TRIGGER ${name} BEFORE ${event} WHEN ${condition} BEGIN SELECT RAISE(ABORT, 'injected'); END`,
    );
    return () => ctx.prisma.$executeRawUnsafe(`DROP TRIGGER ${name}`);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Recovery fixture", adminDisplayName: "Fixture Owner", adminUsername: "recovery_owner",
        adminPassword: "Synthetic-only-test-password", initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    group = init.body.sharedGroupId;
    owner = init.body.user.participantId;
    other = (await api().post("/api/v1/participants").set(auth)
      .send({ displayName: "Second fixture person" }).expect(201)).body.id;
    await api().post("/api/v1/groups/" + group + "/members").set(auth)
      .send({ participantId: other }).expect(201);
    const rules = await api().get("/api/v1/allocation-rules").set(auth).expect(200);
    incomeRule = rules.body.items.find(
      (r: { versions: Array<{ method: string }> }) => r.versions[0]?.method === "INCOME",
    ).id;
    await salary(owner, "2026-01-01", "60000000").expect(201);
    await openFinances(ctx, init.body.accessToken, other);
    await salary(other, "2026-01-01", "40000000").expect(201);
    for (const name of ["Recurring alpha", "Recurring beta"]) {
      templates.push((await api().post("/api/v1/recurring-templates").set(auth).send({
        name, groupId: group, allocationRuleId: incomeRule, amountState: "CONFIRMED", amountMinor: "50000",
        recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 10, startDate: "2027-01-01",
      }).expect(201)).body.id);
    }
  });
  afterAll(async () => { await ctx?.cleanup(); });

  it("rolls back the salary version and every allocation when recalculation fails midway", async () => {
    const ids = [
      await createExpense("Income shared one", { allocationRuleId: incomeRule }),
      await createExpense("Income shared two", { allocationRuleId: incomeRule }),
    ];
    const before = await shares(ids);
    const versions = await ctx.prisma.salaryVersion.count();
    const revisions = await ctx.prisma.expenseAllocationRevision.count();
    const restore = await failWrites(
      "fail_recalculation", "INSERT ON expense_allocation_revisions", `NEW.expense_id = '${ids[1]}'`,
    );
    try {
      expect((await salary(owner, "2026-12-01", "90000000")).status).toBeGreaterThanOrEqual(400);
      expect(await shares(ids)).toEqual(before);
      expect(await ctx.prisma.salaryVersion.count()).toBe(versions);
      expect(await ctx.prisma.expenseAllocationRevision.count()).toBe(revisions);
    } finally {
      await restore();
    }
    await salary(owner, "2026-12-01", "90000000").expect(201);
    expect(await ctx.prisma.salaryVersion.count()).toBe(versions + 1);
    expect(await shares(ids)).not.toEqual(before);
    for (const expenseId of ids) {
      expect(await ctx.prisma.expenseAllocationRevision.count({ where: { expenseId } })).toBe(1);
    }
  });

  it("leaves a failed bulk item untouched while completing the others, without internal error text", async () => {
    const failing = await createExpense("Bulk failing bill");
    const healthy = await createExpense("Bulk healthy bill");
    const read = (id: string) => ctx.prisma.expense.findUniqueOrThrow({
      where: { id }, select: { isCancelled: true, version: true },
    });
    const before = await read(failing);
    const restore = await failWrites(
      "fail_bulk_audit", "INSERT ON audit_events", `NEW.entity_id = '${failing}' AND NEW.action <> 'CREATE'`,
    );
    try {
      const result = await api().post("/api/v1/expenses/bulk-status").set(auth)
        .send({ expenseIds: [failing, healthy], action: "CANCEL", reason: "Synthetic cleanup" });
      expect(result.body.results).toEqual([
        { id: failing, ok: false, error: "FAILED" },
        { id: healthy, ok: true },
      ]);
      expect(await read(failing)).toEqual(before);
      expect((await read(healthy)).isCancelled).toBe(true);
    } finally {
      await restore();
    }
  });

  it("persists nothing when a later generated bill cannot be written, then generates all on retry", async () => {
    await closePeriod("2026-12");
    const before = await state("2027-01");
    const restore = await failWrites("fail_generation", "INSERT ON expenses", "NEW.name = 'Recurring beta'");
    try {
      expect((await openPeriod("2027-01")).status).toBeGreaterThanOrEqual(400);
      expect(await state("2027-01")).toEqual(before);
    } finally {
      await restore();
    }
    await openPeriod("2027-01").expect(201);
    expect(await state("2027-01")).toEqual({ periods: 1, expenses: 2, generated: [1, 1] });
  });

  it("aborts period generation on an unexpected allocation error instead of saving unallocated bills", async () => {
    await closePeriod("2027-01");
    const before = await state("2027-02");
    const spy = vi.spyOn(ctx.app.get(AllocationRulesService), "computeForResource")
      .mockRejectedValueOnce(new Error("storage unavailable"));
    try {
      expect((await openPeriod("2027-02")).status).toBeGreaterThanOrEqual(400);
      expect(await state("2027-02")).toEqual(before);
    } finally {
      spy.mockRestore();
    }
    await openPeriod("2027-02").expect(201);
    const ids = (await ctx.prisma.expense.findMany({ where: { periodKey: "2027-02" } })).map(e => e.id);
    expect(await shares(ids)).toHaveLength(4);
  });
});
