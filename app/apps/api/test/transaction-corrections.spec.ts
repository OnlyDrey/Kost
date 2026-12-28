import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { activateAccount, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

interface Reconciliation {
  totalExpensesPaidMinor: string;
  participantBalances: Array<{ participantId: string; contributionsMinor: string; closingBalanceMinor: string }>;
  peerDebts: Array<{ fromParticipantId: string; toParticipantId: string; amountMinor: string }>;
}
interface Listed { id: string; type: string; ownerParticipantId?: string }

/** Corrections started from a recorded payment or settlement. */
describe("payment and settlement corrections", () => {
  let ctx: TestContext;
  const admin = { token: "", id: "" };
  const member = { token: "", id: "" };
  let group = "";

  const http = () => request(ctx.app.getHttpServer());
  const as = (who: { token: string }) => ({ Authorization: `Bearer ${who.token}` });
  const post = (path: string, body: object, who = admin) => http().post(`/api/v1/${path}`).set(as(who)).send(body);
  const get = async (path: string, who = admin) => (await http().get(`/api/v1/${path}`).set(as(who)).expect(200)).body;
  const reconciliation = (periodKey: string): Promise<Reconciliation> => get(`groups/${group}/reconciliation?periodKey=${periodKey}`);
  const balanceOf = (recon: Reconciliation, participantId: string) =>
    recon.participantBalances.find((b) => b.participantId === participantId)!;
  const debts = (recon: Reconciliation) =>
    recon.peerDebts.map((d) => [d.fromParticipantId, d.toParticipantId, d.amountMinor]);
  let keys = 0;
  const correct = (preview: { currentAmountMinor: string }, body: object, who = admin) =>
    post("transaction-corrections", {
      expectedCurrentAmountMinor: preview.currentAmountMinor,
      reason: "Synthetic correction", idempotencyKey: `correction-test-${++keys}`, ...body,
    }, who);
  const preview = async (body: object, who = admin) =>
    (await post("transaction-corrections/preview", body, who).expect(200)).body;

  const expense = async (name: string, amountMinor: string, periodKey: string) =>
    (await post("expenses", { name, groupId: group, dueDate: `${periodKey}-10`, finalAmountMinor: amountMinor }).expect(201)).body.id as string;
  const pay = async (expenseId: string, amountMinor: string, periodKey: string, extra: object = {}) =>
    (await post(`expenses/${expenseId}/payments`, {
      amountMinor, paymentDate: `${periodKey}-11`, payerParticipantId: admin.id, ...extra,
    }).expect(201)).body.id as string;

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Correction fixture", adminDisplayName: "Admin One", adminUsername: "adminone",
      adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-10",
    }).expect(201);
    admin.token = init.body.accessToken;
    admin.id = init.body.user.participantId;
    group = init.body.sharedGroupId;
    const created = await post("users", {
      displayName: "Member Two", username: "membertwo", roleKeyOrId: "member",
    }).expect(201);
    await activateAccount(ctx, created, "MemberPassword!2026");
    member.id = created.body.participantId;
    member.token = (await http().post("/api/v1/auth/login")
      .send({ identifier: "membertwo", password: "MemberPassword!2026" }).expect(200)).body.accessToken;
    await post(`groups/${group}/members`, { participantId: member.id }).expect(201);
  }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });

  let settlement = "";
  let linkedPayment = "";
  let plainPayment = "";

  it("replaces an open month's payment and its linked contribution through the normal posting path", async () => {
    const id = await expense("Synthetic open bill", "10000", "2026-10");
    const original = await pay(id, "10000", "2026-10", { creditAsContribution: true });
    const plan = await preview({ type: "PAYMENT", transactionId: original, correctedAmountMinor: "8000" });
    expect(plan).toMatchObject({
      mode: "REPLACE", originalAmountMinor: "10000", correctedAmountMinor: "8000", differenceMinor: "-2000",
      affectedPeriodKey: "2026-10",
    });
    expect(plan.effects).toEqual([
      { code: "GROUP_PAID_TOTAL", deltaMinor: "-2000" },
      { code: "CONTRIBUTION", participantId: admin.id, deltaMinor: "-2000" },
    ]);
    await correct(plan, { type: "PAYMENT", transactionId: original, correctedAmountMinor: "8000" }).expect(201);

    const rows = await ctx.prisma.expensePayment.findMany({ where: { expenseId: id }, orderBy: { createdAt: "asc" } });
    expect(rows.map((p) => [p.amountMinor, p.isReversed])).toEqual([[10000n, true], [8000n, false]]);
    const recon = await reconciliation("2026-10");
    expect(recon.totalExpensesPaidMinor).toBe("8000");
    expect(balanceOf(recon, admin.id).contributionsMinor).toBe("8000");
    expect(await ctx.prisma.auditEvent.count({ where: { entityId: original, action: "CORRECT" } })).toBe(1);
  });

  it("records a closed month's corrections in the open month and leaves history as it was", async () => {
    const linked = await expense("Synthetic linked bill", "6000", "2026-10");
    linkedPayment = await pay(linked, "6000", "2026-10", { creditAsContribution: true });
    plainPayment = await pay(await expense("Synthetic plain bill", "4000", "2026-10"), "4000", "2026-10");
    await post("contributions/coverage", {
      groupId: group, periodKey: "2026-10", coveredByParticipantId: admin.id,
      coveredForParticipantId: member.id, amountMinor: "5000",
    }).expect(201);
    settlement = (await post("settlements", {
      groupId: group, periodKey: "2026-10", fromParticipantId: member.id, toParticipantId: admin.id,
      amountMinor: "3000", settlementDate: "2026-10-12",
    }).expect(201)).body.id;
    await post("periods/2026-10/close", { acknowledgeWarnings: true }).expect(200);
    await post("periods/open", { periodKey: "2026-11" }).expect(201);
    const snapshot = (await ctx.prisma.periodRevision.findFirstOrThrow()).snapshotJson;
    const before = await reconciliation("2026-11");

    const settled = await preview({ type: "SETTLEMENT", transactionId: settlement, correctedAmountMinor: "1000" });
    expect(settled).toMatchObject({ mode: "ADJUST", originalPeriodKey: "2026-10", affectedPeriodKey: "2026-11" });
    await correct(settled, { type: "SETTLEMENT", transactionId: settlement, correctedAmountMinor: "1000" }).expect(201);
    // Of the 5000 covered, 1000 was really settled; the debt followed the closed month.
    expect(debts(await reconciliation("2026-11"))).toEqual([[member.id, admin.id, "4000"]]);

    const paid = await preview({ type: "PAYMENT", transactionId: linkedPayment, correctedAmountMinor: "7000" });
    await correct(paid, { type: "PAYMENT", transactionId: linkedPayment, correctedAmountMinor: "7000" }).expect(201);
    const plain = await preview({ type: "PAYMENT", transactionId: plainPayment, correctedAmountMinor: "4500" });
    expect(plain.effects).toEqual([{ code: "GROUP_PAID_TOTAL", deltaMinor: "500" }]);
    await correct(plain, { type: "PAYMENT", transactionId: plainPayment, correctedAmountMinor: "4500" }).expect(201);

    const after = await reconciliation("2026-11");
    expect(after.totalExpensesPaidMinor).toBe("1500");
    expect(balanceOf(after, admin.id).contributionsMinor).toBe("1000");
    expect(BigInt(balanceOf(after, admin.id).closingBalanceMinor) - BigInt(balanceOf(before, admin.id).closingBalanceMinor)).toBe(1000n);
    expect(balanceOf(after, member.id).closingBalanceMinor).toBe(balanceOf(before, member.id).closingBalanceMinor);

    // Originals and the closed revision are untouched.
    expect((await ctx.prisma.settlement.findUniqueOrThrow({ where: { id: settlement } })).amountMinor).toBe(3000n);
    expect((await ctx.prisma.expensePayment.findUniqueOrThrow({ where: { id: linkedPayment } })).amountMinor).toBe(6000n);
    expect((await ctx.prisma.periodRevision.findFirstOrThrow()).snapshotJson).toBe(snapshot);
    // The bill shows what the corrected payment is worth; the recorded row is unchanged.
    const plainExpense = (await ctx.prisma.expensePayment.findUniqueOrThrow({ where: { id: plainPayment } })).expenseId;
    const shown = await get(`expenses/${plainExpense}`);
    expect(shown.paidMinor).toBe("4500");
    expect(shown.payments[0]).toMatchObject({ amountMinor: "4000", correctedAmountMinor: "4500" });
    const listed = (await get("periods/2026-10/transactions")).items.find((t: Listed) => t.id === settlement);
    expect(listed).toMatchObject({ originalAmountMinor: "3000", currentAmountMinor: "1000" });
  });

  it("refuses the payer, stale reviews and repeats, and compensates by correcting again", async () => {
    await post("transaction-corrections/preview",
      { type: "SETTLEMENT", transactionId: settlement, correctedAmountMinor: "9000" }, member).expect(403);

    const plan = await preview({ type: "SETTLEMENT", transactionId: settlement, correctedAmountMinor: "3000" });
    const body = { type: "SETTLEMENT", transactionId: settlement, correctedAmountMinor: "3000" };
    const stale = await correct({ currentAmountMinor: "3000" }, body).expect(409);
    expect(stale.body.code).toBe("TRANSACTION_CHANGED");
    const once = { ...body, idempotencyKey: "correction-test-repeat" };
    await Promise.all([correct(plan, once), correct(plan, once)]);
    await correct(plan, once).expect(201);
    await correct(plan, { ...once, correctedAmountMinor: "2000" }).expect(409);
    expect(await ctx.prisma.periodCorrection.count({ where: { referenceId: settlement } })).toBe(2);
    expect(debts(await reconciliation("2026-11"))).toEqual([[member.id, admin.id, "2000"]]);

    const recorded = await ctx.prisma.periodCorrection.findFirstOrThrow({ where: { referenceId: settlement } });
    const reversal = await post("periods/2026-10/corrections", {
      referenceType: "CORRECTION_REVERSAL", referenceId: settlement, reversesCorrectionId: recorded.id,
      deltaMinor: "1", description: "Synthetic reversal", reason: "Synthetic reversal",
    }).expect(409);
    expect(reversal.body.code).toBe("CORRECT_TRANSACTION_AGAIN");
  });

  it("writes nothing when the audit record cannot be written", async () => {
    const plan = await preview({ type: "SETTLEMENT", transactionId: settlement, correctedAmountMinor: "100" });
    const count = await ctx.prisma.periodCorrection.count();
    await ctx.prisma.$executeRawUnsafe(
      "CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'injected'); END",
    );
    try {
      const failed = await correct(plan, { type: "SETTLEMENT", transactionId: settlement, correctedAmountMinor: "100", idempotencyKey: "correction-test-fault" });
      expect(failed.status, JSON.stringify(failed.body)).toBeGreaterThanOrEqual(400);
    } finally {
      await ctx.prisma.$executeRawUnsafe("DROP TRIGGER fail_audit");
    }
    expect(await ctx.prisma.periodCorrection.count()).toBe(count);
    await correct(plan, { type: "SETTLEMENT", transactionId: settlement, correctedAmountMinor: "100", idempotencyKey: "correction-test-fault" }).expect(201);
  });

  it("does not let a corrected payment be reversed after its month is reopened", async () => {
    await post("periods/2026-10/reopen", { reason: "Synthetic reopen" }).expect(200);
    const row = await ctx.prisma.expensePayment.findUniqueOrThrow({ where: { id: plainPayment } });
    const refused = await post(`expenses/${row.expenseId}/payments/${plainPayment}/reverse`, { reason: "Synthetic" }).expect(409);
    expect(refused.body.code).toBe("PAYMENT_HAS_CORRECTIONS");
    await post("periods/2026-10/close", { acknowledgeWarnings: true }).expect(200);
    await post("periods/2026-11/close", { acknowledgeWarnings: true }).expect(200);
    await post("periods/open", { periodKey: "2026-12" }).expect(201);
  });

  it("keeps principal, installment status and the loan balance consistent for a closed installment", async () => {
    await post("loans", {
      name: "Synthetic loan", loanType: "CAR", repaymentModel: "ANNUITY", groupId: group,
      originalPrincipalMinor: "120000", nominalRateBps: 1200, startDate: "2027-01-01", dueDay: 20, remainingMonths: 12,
    }).expect(201);
    await post("periods/2026-12/close", { acknowledgeWarnings: true }).expect(200);
    await post("periods/open", { periodKey: "2027-01" }).expect(201);
    const bill = await ctx.prisma.expense.findFirstOrThrow({
      where: { name: { startsWith: "Synthetic loan" }, periodKey: "2027-01" }, include: { loanInstallment: true },
    });
    const { totalMinor, principalMinor } = bill.loanInstallment!;
    const payment = await pay(bill.id, String(totalMinor), "2027-01");
    await post("periods/2027-01/close", { acknowledgeWarnings: true }).expect(200);
    await post("periods/open", { periodKey: "2027-02" }).expect(201);
    const loanBalance = async () => (await ctx.prisma.loan.findFirstOrThrow()).currentActualBalanceMinor;
    const status = async () =>
      (await ctx.prisma.loanInstallment.findUniqueOrThrow({ where: { id: bill.loanInstallmentId! } })).status;

    const smaller = String(totalMinor - 1000n);
    const missing = await post("transaction-corrections/preview",
      { type: "PAYMENT", transactionId: payment, correctedAmountMinor: smaller }).expect(400);
    expect(missing.body.code).toBe("PARTIAL_LOAN_PRINCIPAL_REQUIRED");
    const body = { type: "PAYMENT", transactionId: payment, correctedAmountMinor: smaller, loanPrincipalMinor: String(principalMinor - 600n) };
    const plan = await preview(body);
    expect(plan.effects).toContainEqual({ code: "LOAN_PRINCIPAL", deltaMinor: "-600" });
    await correct(plan, body).expect(201);
    expect(await loanBalance()).toBe(120000n - principalMinor + 600n);
    expect(await status()).toBe("PARTIAL");
    // The read-only checker judges the installment by the corrected amount too.
    expect(checkFinancialIntegrity(ctx.dbPath).violations.installmentStatusMismatch).toBe(0);

    const restore = { type: "PAYMENT", transactionId: payment, correctedAmountMinor: String(totalMinor) };
    await correct(await preview(restore), restore).expect(201);
    expect(await loanBalance()).toBe(120000n - principalMinor);
    expect(await status()).toBe("PAID");
  });

  it("keeps a negative period correction exact through the response and the stored row", async () => {
    const created = await post("periods/2026-10/corrections", {
      referenceType: "EXPENSE", referenceId: "synthetic-credit", deltaMinor: "-101",
      description: "Synthetic credit", reason: "Synthetic negative correction", groupId: group, participantId: member.id,
    }).expect(201);
    const row = await ctx.prisma.periodCorrection.findUniqueOrThrow({ where: { id: created.body.correction.id } });
    expect(created.body.correction.deltaMinor).toBe("-101");
    expect(row.deltaMinor).toBe(-101n);
    const shares = (JSON.parse(row.allocationSharesJson!) as Array<{ deltaMinor: string }>).map((share) => BigInt(share.deltaMinor));
    expect(shares.reduce((sum, share) => sum + share, 0n)).toBe(-101n);
  });

  it("adjusts an open month's settlement in that month without editing it", async () => {
    await post("contributions/coverage", {
      groupId: group, periodKey: "2027-02", coveredByParticipantId: admin.id,
      coveredForParticipantId: member.id, amountMinor: "800",
    }).expect(201);
    const id = (await post("settlements", {
      groupId: group, periodKey: "2027-02", fromParticipantId: member.id, toParticipantId: admin.id,
      amountMinor: "800", settlementDate: "2027-02-12",
    }).expect(201)).body.id;
    const body = { type: "SETTLEMENT", transactionId: id, correctedAmountMinor: "0" };
    const plan = await preview(body);
    expect(plan).toMatchObject({ mode: "ADJUST", affectedPeriodKey: "2027-02", differenceMinor: "-800" });
    await correct(plan, body).expect(201);
    // 800 back on this month's cover, on top of 2026-10's 5000 of which 100 was really settled.
    expect(debts(await reconciliation("2027-02"))).toEqual([[member.id, admin.id, "5700"]]);
    expect((await ctx.prisma.settlement.findUniqueOrThrow({ where: { id } })).amountMinor).toBe(800n);
  });

  it("hides another person's private transactions", async () => {
    const groups = await get("groups", member);
    const own = groups.items.find((g: Listed) => g.type === "PRIVATE" && g.ownerParticipantId === member.id).id;
    const id = (await post("expenses", { name: "Member private bill", groupId: own, dueDate: "2027-02-05", finalAmountMinor: "900" }, member).expect(201)).body.id;
    const payment = (await post(`expenses/${id}/payments`, { amountMinor: "900", paymentDate: "2027-02-05" }, member).expect(201)).body.id;
    expect(JSON.stringify(await get("periods/2027-02/transactions"))).not.toContain("Member private bill");
    await post("transaction-corrections/preview", { type: "PAYMENT", transactionId: payment, correctedAmountMinor: "1" }).expect(403);
    expect((await get("periods/2027-02/transactions", member)).items.map((t: Listed) => t.id)).toContain(payment);
  });
});
