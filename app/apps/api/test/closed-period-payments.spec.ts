import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { activateAccount, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

interface Reconciliation {
  totalExpensesPaidMinor: string;
  participantBalances: Array<{ participantId: string; contributionsMinor: string; closingBalanceMinor: string }>;
  peerDebts: Array<{ fromParticipantId: string; toParticipantId: string; amountMinor: string }>;
}

/** Paying a closed month's bills: booked in the open month, the statement left as it was. */
describe("payments for closed months", () => {
  let ctx: TestContext;
  const admin = { token: "", id: "" };
  const member = { token: "", id: "" };
  const viewer = { token: "", id: "" };
  let group = "";
  const bills: Record<string, string> = {};
  let loanBill = "";
  let installment = { id: "", principalMinor: 0n, totalMinor: 0n };
  let pendingSettlement = "";
  let statement: string[] = [];

  const http = () => request(ctx.app.getHttpServer());
  const post = (path: string, body: object, who = admin) =>
    http().post(`/api/v1/${path}`).set("Authorization", `Bearer ${who.token}`).send(body);
  const ok = async (path: string, body: object, status = 201, who = admin) => {
    const res = await post(path, body, who);
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(status);
    return res.body;
  };
  const get = async (path: string) =>
    (await http().get(`/api/v1/${path}`).set("Authorization", `Bearer ${admin.token}`).expect(200)).body;
  const figures = (periodKey: string): Promise<Reconciliation> => get(`groups/${group}/reconciliation?periodKey=${periodKey}`);
  const of = (result: Reconciliation, id: string) => result.participantBalances.find((b) => b.participantId === id)!;
  const stored = async () => (await ctx.prisma.periodRevision.findMany({ orderBy: { createdAt: "asc" } })).map((r) => r.snapshotJson);
  const pay = (expenseId: string, amountMinor: string | number | bigint, extra: object = {}, who = admin) =>
    post(`expenses/${expenseId}/payments`, {
      amountMinor: String(amountMinor), paymentDate: "2026-11-04", payerParticipantId: admin.id, ...extra,
    }, who);
  const booked = { accountingPeriodKey: "2026-11" };
  const loan = () => ctx.prisma.loan.findFirstOrThrow();
  const installmentStatus = async () =>
    (await ctx.prisma.loanInstallment.findUniqueOrThrow({ where: { id: installment.id } })).status;

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Late payment fixture", adminDisplayName: "Admin One", adminUsername: "adminone",
      adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-09",
    }).expect(201);
    admin.token = init.body.accessToken;
    admin.id = init.body.user.participantId;
    group = init.body.sharedGroupId;
    for (const [who, username, role] of [[member, "membertwo", "member"], [viewer, "viewerthree", "viewer"]] as const) {
      const made = await ok("users", { displayName: username, username, roleKeyOrId: role });
      await activateAccount(ctx, { body: made }, "MemberPassword!2026");
      who.id = made.participantId;
      who.token = (await ok("auth/login", { identifier: username, password: "MemberPassword!2026" }, 200)).accessToken;
      await ok(`groups/${group}/members`, { participantId: who.id });
    }
    await ok("loans", {
      name: "Synthetic loan", loanType: "CAR", repaymentModel: "ANNUITY", groupId: group,
      originalPrincipalMinor: "120000", nominalRateBps: 1200, startDate: "2026-10-01", dueDay: 20, remainingMonths: 12,
    });
    await ok("periods/2026-09/close", { acknowledgeWarnings: true }, 200);
    await ok("periods/open", { periodKey: "2026-10" });
    const bill = await ctx.prisma.expense.findFirstOrThrow({
      where: { periodKey: "2026-10", loanInstallmentId: { not: null } }, include: { loanInstallment: true },
    });
    loanBill = bill.id;
    installment = bill.loanInstallment!;
    for (const [name, amount] of [["partly", "1000"], ["raced", "600"], ["corrected", "900"], ["refused", "500"]] as const) {
      bills[name] = (await ok("expenses", { name, groupId: group, dueDate: "2026-10-10", finalAmountMinor: amount })).id;
    }
    await ok("contributions/coverage", {
      groupId: group, periodKey: "2026-10", coveredByParticipantId: admin.id, coveredForParticipantId: member.id, amountMinor: "700",
    });
    pendingSettlement = (await ok("settlements", {
      groupId: group, periodKey: "2026-10", fromParticipantId: member.id, toParticipantId: admin.id,
      amountMinor: "300", settlementDate: "2026-10-28",
    }, 201, member)).id;
    await ok("periods/2026-10/close", { acknowledgeWarnings: true }, 200);
    await ok("periods/open", { periodKey: "2026-11" });
    statement = await stored();
  }, 90_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("takes a payment only when the open month it is booked in is stated", async () => {
    expect((await pay(bills.refused!, 500).expect(409)).body.code).toBe("PERIOD_CLOSED");
    expect((await pay(bills.refused!, 500, { accountingPeriodKey: "2026-10" }).expect(409)).body.code).toBe("ACTIVE_PERIOD_CHANGED");
    expect((await pay(bills.refused!, 501, booked).expect(409)).body.code).toBe("PAYMENT_EXCEEDS_OUTSTANDING");
    await pay(bills.refused!, 500, booked, viewer).expect(403);
    expect(await ctx.prisma.expensePayment.count()).toBe(0);
  });

  it("books a part payment and its contribution in the open month with the date it was paid", async () => {
    const before = { closed: await figures("2026-10"), open: await figures("2026-11") };
    const payment = (await pay(bills.partly!, 400, { ...booked, creditAsContribution: true, paymentDate: "2026-10-30" }).expect(201)).body;
    expect(payment).toMatchObject({ accountingPeriodKey: "2026-11", paymentDate: "2026-10-30" });
    const contribution = await ctx.prisma.contribution.findFirstOrThrow({ where: { sourceExpensePaymentId: payment.id } });
    expect(contribution.periodKey).toBe("2026-11");

    const open = await figures("2026-11");
    expect(open.totalExpensesPaidMinor).toBe("400");
    expect(BigInt(of(open, admin.id).closingBalanceMinor) - BigInt(of(before.open, admin.id).closingBalanceMinor)).toBe(400n);
    expect(await figures("2026-10")).toEqual(before.closed);
    expect(await stored()).toEqual(statement);

    const shown = await get(`expenses/${bills.partly}`);
    expect(shown).toMatchObject({ periodKey: "2026-10", paidMinor: "400", remainingMinor: "600" });
    const audit = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { entityId: payment.id, action: "CREATE" } });
    expect(audit.afterJson).toContain('"billPeriodKey":"2026-10"');
    expect((await pay(bills.partly!, 601, booked).expect(409)).body.code).toBe("PAYMENT_EXCEEDS_OUTSTANDING");

    await ok(`expenses/${bills.partly}/payments/${payment.id}/reverse`, { reason: "Synthetic mistake" }, 200);
    expect((await get(`expenses/${bills.partly}`)).paidMinor).toBe("0");
    expect((await figures("2026-11")).totalExpensesPaidMinor).toBe("0");
    expect((await ctx.prisma.contribution.findUniqueOrThrow({ where: { id: contribution.id } })).isReversed).toBe(true);
  });

  it("accepts one of two simultaneous payments of the same amount owed, and repeats the accepted one", async () => {
    const [first, second] = await Promise.all([
      pay(bills.raced!, 600, { ...booked, idempotencyKey: "late-race-a" }),
      pay(bills.raced!, 600, { ...booked, idempotencyKey: "late-race-b" }),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const winner = first.status === 201 ? { res: first, key: "late-race-a" } : { res: second, key: "late-race-b" };
    const again = (await pay(bills.raced!, 600, { ...booked, idempotencyKey: winner.key }).expect(201)).body;
    expect(again.id).toBe(winner.res.body.id);
    expect(await ctx.prisma.expensePayment.count({ where: { expenseId: bills.raced, isReversed: false } })).toBe(1);
  });

  it("reduces the loan by the principal when a closed month's installment is paid, and restores it on reversal", async () => {
    const before = (await loan()).currentActualBalanceMinor;
    expect((await pay(loanBill, installment.totalMinor - 1n, booked).expect(400)).body.code).toBe("PARTIAL_LOAN_PRINCIPAL_REQUIRED");
    const payment = (await pay(loanBill, installment.totalMinor, booked).expect(201)).body;
    expect((await loan()).currentActualBalanceMinor).toBe(before - installment.principalMinor);
    expect(await installmentStatus()).toBe("PAID");
    await ok(`expenses/${loanBill}/payments/${payment.id}/reverse`, { reason: "Synthetic mistake" }, 200);
    expect((await loan()).currentActualBalanceMinor).toBe(before);
    expect(await installmentStatus()).toBe("SCHEDULED");
    await pay(loanBill, installment.totalMinor, booked).expect(201);
    expect(await stored()).toEqual(statement);
    expect(checkFinancialIntegrity(ctx.dbPath)).toMatchObject({ ok: true });
  });

  it("confirms a settlement left pending at closing in the open month", async () => {
    expect((await post(`settlements/${pendingSettlement}/approve`, {}).expect(409)).body.code).toBe("PERIOD_CLOSED");
    expect((await figures("2026-11")).peerDebts).toMatchObject([{ fromParticipantId: member.id, amountMinor: "700" }]);
    await ok(`settlements/${pendingSettlement}/approve`, booked, 200);
    expect((await ctx.prisma.settlement.findUniqueOrThrow({ where: { id: pendingSettlement } })))
      .toMatchObject({ periodKey: "2026-11", settlementDate: "2026-10-28", status: "CONFIRMED" });
    expect((await figures("2026-11")).peerDebts).toMatchObject([{ fromParticipantId: member.id, amountMinor: "400" }]);
    expect(await stored()).toEqual(statement);
  });

  it("corrects a late payment in the month it was booked in", async () => {
    const original = (await pay(bills.corrected!, 900, booked).expect(201)).body.id;
    const preview = (body: object) => ok("transaction-corrections/preview", body, 200);
    const correct = async (amount: string, key: string, expected: string, id: string) =>
      ok("transaction-corrections", {
        type: "PAYMENT", transactionId: id, correctedAmountMinor: amount,
        expectedCurrentAmountMinor: expected, reason: "Synthetic correction", idempotencyKey: key,
      });
    // While the booked month is open the payment is replaced.
    expect(await preview({ type: "PAYMENT", transactionId: original, correctedAmountMinor: "800" }))
      .toMatchObject({ mode: "REPLACE", originalPeriodKey: "2026-11", affectedPeriodKey: "2026-11" });
    await correct("800", "late-correction-1", "900", original);
    const replacement = await ctx.prisma.expensePayment.findFirstOrThrow({ where: { expenseId: bills.corrected, isReversed: false } });
    expect(replacement).toMatchObject({ amountMinor: 800n, accountingPeriodKey: "2026-11" });
    expect((await get("periods/2026-11/transactions")).items.map((t: { id: string }) => t.id)).toContain(replacement.id);

    // Once it is closed, the difference is recorded in the month open then.
    await ok("periods/2026-11/close", { acknowledgeWarnings: true }, 200);
    await ok("periods/open", { periodKey: "2026-12" });
    const closed = await stored();
    expect((await post(`expenses/${bills.corrected}/payments/${replacement.id}/reverse`, { reason: "Synthetic" }).expect(409)).body.code)
      .toBe("PERIOD_CLOSED");
    expect(await preview({ type: "PAYMENT", transactionId: replacement.id, correctedAmountMinor: "700" }))
      .toMatchObject({ mode: "ADJUST", originalPeriodKey: "2026-11", affectedPeriodKey: "2026-12" });
    await correct("700", "late-correction-2", "800", replacement.id);
    expect((await figures("2026-12")).totalExpensesPaidMinor).toBe("-100");
    expect((await get(`expenses/${bills.corrected}`))).toMatchObject({ paidMinor: "700", remainingMinor: "200" });
    expect((await pay(bills.corrected!, 201, { accountingPeriodKey: "2026-12" }).expect(409)).body.code).toBe("PAYMENT_EXCEEDS_OUTSTANDING");
    await pay(bills.corrected!, 200, { accountingPeriodKey: "2026-12" }).expect(201);
    expect(await stored()).toEqual(closed);
    expect(checkFinancialIntegrity(ctx.dbPath)).toMatchObject({ ok: true });
  });

  it("books nothing for another closed month while one is reopened", async () => {
    await ok("periods/2026-11/reopen", { reason: "Synthetic reopen" }, 200);
    const own = await ctx.prisma.expense.findFirstOrThrow({ where: { periodKey: "2026-11", loanInstallmentId: { not: null } } });
    const res = await pay(own.id, 100, { accountingPeriodKey: "2026-11", loanPrincipalMinor: "0" });
    // The reopened month itself takes the payment as an ordinary one; another closed month takes none.
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.accountingPeriodKey).toBeNull();
    expect((await pay(bills.refused!, 500, { accountingPeriodKey: "2026-11" }).expect(409)).body.code).toBe("PERIOD_NOT_OPEN");
  });
});
