import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const period = "2027-01";
const due = "2027-01-20";
const principal = 120_000n;

describe("loan installment payment posting", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  let group: string;
  let owner: string;
  let payer: string;

  const api = () => request(ctx.app.getHttpServer());
  const runJobs = () => api().post("/api/v1/jobs/run").set(auth).send({ referenceDate: due });

  /** The generated installment expense of one fixture loan, with its loan state. */
  const state = async (name: string) => {
    const loan = await ctx.prisma.loan.findFirstOrThrow({ where: { name } });
    const expense = await ctx.prisma.expense.findFirstOrThrow({
      where: { groupId: group, periodKey: period, name: { startsWith: name + " – term" } },
      include: {
        loanInstallment: true,
        payments: { orderBy: { createdAt: "asc" } },
        allocations: { orderBy: { participantId: "asc" } },
      },
    });
    const events = await ctx.prisma.loanPrincipalEvent.findMany({
      where: { loanId: loan.id }, orderBy: { createdAt: "asc" },
    });
    return { loan, expense, installment: expense.loanInstallment!, events };
  };
  const enableAutoPay = async (name: string, responsiblePayerId = payer) => {
    const { expense } = await state(name);
    await api().patch("/api/v1/expenses/" + expense.id).set(auth)
      .send({ version: expense.version, autoMarkPaid: true, responsiblePayerId }).expect(200);
    return expense.id;
  };
  const pay = (expenseId: string, amountMinor: bigint, extra: object = {}) =>
    api().post("/api/v1/expenses/" + expenseId + "/payments").set(auth)
      .send({ amountMinor: String(amountMinor), paymentDate: due, payerParticipantId: owner, ...extra });
  const reverse = (expenseId: string, paymentId: string) =>
    api().post("/api/v1/expenses/" + expenseId + "/payments/" + paymentId + "/reverse").set(auth)
      .send({ reason: "Synthetic reversal" }).expect(200);
  const balance = async (name: string) =>
    (await ctx.prisma.loan.findFirstOrThrow({ where: { name } })).currentActualBalanceMinor;

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Installment fixture", adminDisplayName: "Fixture Owner", adminUsername: "installment_owner",
        adminPassword: "Synthetic-only-test-password", initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    group = init.body.sharedGroupId;
    owner = init.body.user.participantId;
    payer = (await api().post("/api/v1/participants").set(auth)
      .send({ displayName: "Designated payer fixture" }).expect(201)).body.id;
    await api().post("/api/v1/groups/" + group + "/members").set(auth)
      .send({ participantId: payer }).expect(201);
    const settings = await api().get("/api/v1/household/settings").set(auth).expect(200);
    await api().patch("/api/v1/household/settings").set(auth)
      .send({ autoPaymentEnabled: true, version: settings.body.version }).expect(200);
    for (const name of ["Auto", "Race", "Partial", "Fault", "Reversal", "Covered", "Interest", "Legacy", "Reconciled"]) {
      await api().post("/api/v1/loans").set(auth).send({
        name, loanType: "CAR", repaymentModel: name === "Interest" ? "INTEREST_ONLY" : "ANNUITY",
        groupId: group, originalPrincipalMinor: String(principal), nominalRateBps: 1200, termFeeMinor: "500",
        startDate: period + "-01", dueDay: 20, remainingMonths: 12,
      }).expect(201);
    }
    await api().post("/api/v1/periods/2026-12/close").set(auth).send({ acknowledgeWarnings: true }).expect(200);
    await api().post("/api/v1/periods/open").set(auth).send({ periodKey: period }).expect(201);
  }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("posts an automatic installment once, excluding interest and fees", async () => {
    const id = await enableAutoPay("Auto");
    const before = await state("Auto");
    expect(before.installment.interestMinor).toBeGreaterThan(0n);
    expect(before.installment.feeMinor).toBe(500n);

    await runJobs().expect(200);
    await runJobs().expect(200);
    await Promise.all([runJobs().expect(200), runJobs().expect(200)]);

    const after = await state("Auto");
    expect(after.installment.status).toBe("PAID");
    expect(after.loan.currentActualBalanceMinor).toBe(principal - before.installment.principalMinor);
    expect(after.expense.payments.map(p => [p.payerParticipantId, p.amountMinor, p.loanPrincipalMinor, p.isAutoMarked]))
      .toEqual([[payer, before.installment.totalMinor, before.installment.principalMinor, true]]);
    expect(after.events.map(e => [e.eventType, e.amountMinor, e.sourcePaymentId, e.createdByName]))
      .toEqual([["SCHEDULED_PAYMENT", before.installment.principalMinor, after.expense.payments[0]!.id, "Scheduled job"]]);
    expect(after.expense.allocations).toEqual(before.expense.allocations);
    expect(await ctx.prisma.contribution.count()).toBe(0);
    const audit = await ctx.prisma.auditEvent.findMany({ where: { entityId: after.expense.payments[0]!.id } });
    expect(audit.map(a => [a.action, a.actorName, JSON.parse(a.metadataJson!).groupId]))
      .toEqual([["AUTO_PAYMENT", "Scheduled job", group]]);
    expect(id).toBe(after.expense.id);
  });

  it("reduces principal once when manual and automatic payments run together", async () => {
    const id = await enableAutoPay("Race");
    const { installment } = await state("Race");
    const [manual] = await Promise.all([pay(id, installment.totalMinor), runJobs()]);
    expect(manual.status).toBe(201);
    const after = await state("Race");
    expect(after.installment.status).toBe("PAID");
    expect(after.loan.currentActualBalanceMinor).toBe(principal - installment.principalMinor);
    expect(after.events).toHaveLength(1);
    expect(after.expense.payments.filter(p => (p.loanPrincipalMinor ?? 0n) > 0n)).toHaveLength(1);
  });

  it("posts only the remaining principal after a partial manual payment", async () => {
    const id = await enableAutoPay("Partial");
    const { installment } = await state("Partial");
    await pay(id, 2000n, { loanPrincipalMinor: "1000" }).expect(201);
    expect((await state("Partial")).installment.status).toBe("PARTIAL");
    await runJobs().expect(200);
    const after = await state("Partial");
    expect(after.installment.status).toBe("PAID");
    expect(after.expense.payments.map(p => p.amountMinor)).toEqual([2000n, installment.totalMinor - 2000n]);
    expect(after.loan.currentActualBalanceMinor).toBe(principal - installment.principalMinor);
  });

  it.each([
    ["principal event", "BEFORE INSERT ON loan_principal_events"],
    ["loan balance", "BEFORE UPDATE ON loans"],
    ["installment status", "BEFORE UPDATE ON loan_installments"],
    ["required audit", "BEFORE INSERT ON audit_events WHEN NEW.action = 'AUTO_PAYMENT'"],
  ])("leaves nothing behind when the %s write fails", async (_name, clause) => {
    const found = await state("Fault");
    if (!found.expense.autoMarkPaid) await enableAutoPay("Fault");
    const before = await state("Fault");
    await ctx.prisma.$executeRawUnsafe(`CREATE TRIGGER fail_posting ${clause} BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    try {
      await runJobs();
      const after = await state("Fault");
      expect(after.expense.payments).toEqual([]);
      expect(after.events).toEqual([]);
      expect(after.installment).toEqual(before.installment);
      expect(after.loan).toEqual(before.loan);
    } finally {
      await ctx.prisma.$executeRawUnsafe("DROP TRIGGER fail_posting");
    }
  });

  it("restores principal on reversal, keeps history and does not repost", async () => {
    await runJobs().expect(200); // the fault fixture succeeds once the trigger is gone
    expect((await state("Fault")).installment.status).toBe("PAID");

    const id = await enableAutoPay("Reversal");
    await runJobs().expect(200);
    const paid = await state("Reversal");
    await reverse(id, paid.expense.payments[0]!.id);
    await runJobs().expect(200);

    const after = await state("Reversal");
    expect(after.installment.status).toBe("SCHEDULED");
    expect(after.loan.currentActualBalanceMinor).toBe(principal);
    expect(after.expense.payments.map(p => p.isReversed)).toEqual([true]);
    expect(after.events[0]).toEqual(paid.events[0]);
    expect(after.events.map(e => e.amountMinor)).toEqual([paid.installment.principalMinor, -paid.installment.principalMinor]);
  });

  it("keeps principal posted while another payment still covers the installment", async () => {
    const { expense, installment } = await state("Covered");
    const first = await pay(expense.id, installment.totalMinor).expect(201);
    const second = await pay(expense.id, installment.totalMinor).expect(201);
    await reverse(expense.id, first.body.id);

    let after = await state("Covered");
    expect(after.installment.status).toBe("PAID");
    expect(after.loan.currentActualBalanceMinor).toBe(principal - installment.principalMinor);
    expect(after.expense.payments.map(p => p.loanPrincipalMinor))
      .toEqual([installment.principalMinor, installment.principalMinor]);

    await reverse(expense.id, second.body.id);
    after = await state("Covered");
    expect(after.installment.status).toBe("SCHEDULED");
    expect(after.loan.currentActualBalanceMinor).toBe(principal);
  });

  /** The record shape the scheduler wrote before it used the payment service. */
  const insertPreFixAutoPayment = async (name: string) => {
    await enableAutoPay(name);
    const { expense, installment } = await state(name);
    await ctx.prisma.expensePayment.create({ data: {
      householdId: expense.householdId, expenseId: expense.id, payerParticipantId: payer,
      payerNameSnapshot: "Designated payer fixture", amountMinor: installment.totalMinor,
      paymentDate: due, isAutoMarked: true, idempotencyKey: "autopay:" + expense.id,
    } });
    return state(name);
  };
  const affected = () => checkFinancialIntegrity(ctx.dbPath).affectedAutoPayments;

  it("reports pre-fix automatic payments read-only and lets an operator reverse and re-record", async () => {
    const legacy = await insertPreFixAutoPayment("Legacy");
    await runJobs().expect(200);
    const report = checkFinancialIntegrity(ctx.dbPath);
    expect(report.affectedAutoPayments).toEqual([expect.objectContaining({
      expenseId: legacy.expense.id, loanId: legacy.loan.id, periodKey: period, reconciledSince: false,
      scheduledPrincipalMinor: String(legacy.installment.principalMinor),
    })]);
    expect(report.violations).toMatchObject({ unpostedAutoInstallments: 1, installmentStatusMismatch: 1 });
    expect(report.review.loanEventDifferences).toBe(0);
    expect(await state("Legacy")).toEqual(legacy);

    await reverse(legacy.expense.id, legacy.expense.payments[0]!.id);
    await pay(legacy.expense.id, legacy.installment.totalMinor, { payerParticipantId: payer }).expect(201);
    expect((await state("Legacy")).installment.status).toBe("PAID");
    expect(await balance("Legacy")).toBe(principal - legacy.installment.principalMinor);
    expect(affected()).toEqual([]);
  });

  it("tracks status on an interest-only installment with no principal", async () => {
    const { expense, installment } = await state("Interest");
    expect(installment.principalMinor).toBe(0n);
    const payment = await pay(expense.id, installment.totalMinor).expect(201);
    expect((await state("Interest")).installment.status).toBe("PAID");
    expect(await balance("Interest")).toBe(principal);
    await reverse(expense.id, payment.body.id);
    expect((await state("Interest")).installment.status).toBe("SCHEDULED");
  });

  it("flags a later reconciliation and never rewrites a closed period", async () => {
    const legacy = await insertPreFixAutoPayment("Reconciled");
    await api().post("/api/v1/loans/" + legacy.loan.id + "/reconcile").set(auth)
      .send({ actualBalanceMinor: "110000", effectiveDate: due, reason: "Synthetic statement" }).expect(200);
    expect(affected()).toEqual([expect.objectContaining({ loanId: legacy.loan.id, reconciledSince: true })]);

    await api().post("/api/v1/periods/" + period + "/close").set(auth)
      .send({ acknowledgeWarnings: true }).expect(200);
    const closed = async () => ({
      ...(await state("Reconciled")),
      revisions: await ctx.prisma.periodRevision.findMany({ orderBy: { id: "asc" } }),
    });
    const before = await closed();
    await runJobs().expect(200);
    expect(await closed()).toEqual(before);
  });
});
