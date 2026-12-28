/**
 * Whole lives of loans through the HTTP API, month by month, with every kind of change on the way.
 * After each step the plan must equal the debt, and at the end every month has exactly one bill.
 * Synthetic household; no real names or amounts.
 */
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { nextPeriodKey } from "../src/domain/dates";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

type Row = { periodKey: string; principalMinor: string; interestMinor: string; feeMinor: string; totalMinor: string; openingBalanceMinor: string; closingBalanceMinor: string; status: string };

function household() {
  const state = { ctx: null as unknown as TestContext, token: "", group: "", person: "", period: "2026-12" };
  const call = (method: "get" | "post" | "patch", path: string, body?: object) =>
    request(state.ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${state.token}`).send(body);
  const start = async () => {
    state.ctx = await createTestApp();
    const init = await request(state.ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(state.ctx)).send({
      householdName: "Loan fixture", adminDisplayName: "Synthetic Admin", adminUsername: "admin_fixture",
      adminPassword: "Synthetic-only-passphrase-2026", initialPeriodKey: state.period,
    }).expect(201);
    Object.assign(state, { token: init.body.accessToken, group: init.body.sharedGroupId, person: init.body.user.participantId });
  };
  const nextMonth = async () => {
    await call("post", `/periods/${state.period}/close`, { acknowledgeWarnings: true }).expect(200);
    state.period = nextPeriodKey(state.period);
    return (await call("post", "/periods/open", { periodKey: state.period }).expect(201)).body.generated;
  };
  const loan = async (over: object = {}) => {
    const made = await call("post", "/loans", {
      name: "Fixture loan", loanType: "CAR", repaymentModel: "ANNUITY", groupId: state.group, originalPrincipalMinor: "12000000",
      nominalRateBps: 600, termFeeMinor: "4500", dueDay: 31, startDate: `${state.period}-01`, remainingMonths: 12, ...over,
    }).expect(201);
    return made.body.id as string;
  };
  const read = async (id: string) => (await call("get", `/loans/${id}`).expect(200)).body as {
    status: string; remainingMonths: number; currentActualBalanceMinor: string; expectedBalanceMinor: string; nominalRateBps: number; closeReason: string | null;
    scheduleVersions: Array<{ installments: Row[] }>; principalEvents: Array<{ eventType: string; amountMinor: string }>;
  };
  const rows = async (id: string) => (await read(id)).scheduleVersions[0]!.installments;
  const bills = (id: string) => state.ctx.prisma.expense.findMany({ where: { occurrenceKey: { startsWith: `loan:${id}:` } }, orderBy: { occurrenceKey: "asc" }, include: { loanInstallment: true, allocations: true } });
  const bill = async (id: string, month = state.period) => (await bills(id)).find((b) => b.occurrenceKey === `loan:${id}:${month}`)!;
  const pay = async (id: string, month = state.period) => {
    const due = await bill(id, month);
    return (await call("post", `/expenses/${due.id}/payments`, { amountMinor: due.finalAmountMinor!.toString(), paymentDate: due.dueDate, payerParticipantId: state.person }).expect(201)).body;
  };
  /** What is owed is either on an unpaid bill or still planned, and the plan has no holes. */
  const expectPlanMatches = async (id: string) => {
    const now = await read(id);
    const all = await bills(id);
    const onBills = all.filter((b) => !b.isCancelled && b.loanInstallment!.status !== "PAID").reduce((sum, b) => sum + b.loanInstallment!.principalMinor, 0n);
    const billed = new Set(all.map((b) => b.occurrenceKey!.slice(-7)));
    const added = new Set((await state.ctx.prisma.loanPrincipalEvent.findMany({ where: { loanId: id, eventType: "CAPITALIZED_INTEREST" } })).map((e) => e.effectiveDate.slice(0, 7)));
    const ahead = now.scheduleVersions[0]!.installments.filter((r) => !billed.has(r.periodKey) && !added.has(r.periodKey));
    const planned = ahead.reduce((sum, r) => sum + BigInt(r.principalMinor), 0n);
    const toAdd = ahead.reduce((sum, r) => sum + BigInt(r.closingBalanceMinor) + BigInt(r.principalMinor) - BigInt(r.openingBalanceMinor), 0n);
    expect(BigInt(now.currentActualBalanceMinor)).toBe(onBills + planned - toAdd);
    ahead.forEach((r, i) => expect(r.periodKey).toBe(i ? nextPeriodKey(ahead[i - 1]!.periodKey) : nextPeriodKey(state.period)));
    if (ahead.length) expect(ahead[ahead.length - 1]!.closingBalanceMinor).toBe("0");
    return now;
  };
  const lastMonth = async (id: string) => (await rows(id)).at(-1)!.periodKey;
  const verify = () => checkFinancialIntegrity(state.ctx.dbPath);
  return { state, call, start, nextMonth, loan, read, rows, bills, bill, pay, expectPlanMatches, lastMonth, verify };
}

describe("a loan entered in the open month", () => {
  const h = household();
  beforeAll(h.start, 60000);
  afterAll(() => h.state.ctx.cleanup());

  it("is billed in that month, once, also when it is entered after its due day", async () => {
    const id = await h.loan({ dueDay: 1, startDate: "2026-12-28" });
    const made = await h.bills(id);
    expect(made.map((b) => [b.periodKey, b.dueDate])).toEqual([["2026-12", "2026-12-01"]]);
    expect(made[0]!.allocations.length).toBeGreaterThan(0);
    expect((await h.call("post", "/periods/open", { periodKey: "2026-12" }).expect(201)).body.generated.createdFromLoans).toBe(0);
    expect(await h.bills(id)).toHaveLength(1);
    await h.expectPlanMatches(id);
  });

  it("starts in the chosen later month, and never in a month that has passed", async () => {
    const later = await h.loan({ startDate: "2027-02-10" });
    expect(await h.bills(later)).toHaveLength(0);
    expect((await h.rows(later))[0]!.periodKey).toBe("2027-02");
    // Twelve installments are left today, whenever the loan was taken up.
    const old = await h.loan({ startDate: "2021-03-10" });
    const rows = await h.rows(old);
    expect([rows[0]!.periodKey, rows.length, rows.at(-1)!.periodKey]).toEqual(["2026-12", 12, "2027-11"]);
    expect(await h.bills(old)).toHaveLength(1);
  });

  it("is billed for a refinanced loan too", async () => {
    const made = await h.call("post", "/loans/refinance", {
      newLoanName: "Refinanced fixture", groupId: h.state.group, repaymentModel: "ANNUITY", nominalRateBps: 500, remainingMonths: 24, startDate: "2026-12-10",
      oldDebts: [{ label: "Old debt", amountMinor: "5000000", ownershipBps: { [h.state.person]: 10000 } }],
    }).expect(201);
    expect(await h.bills(made.body.newLoan.id)).toHaveLength(1);
  });
});

describe.each(["ANNUITY", "SERIAL", "INTEREST_FREE"] as const)("the whole life of a loan: %s", (repaymentModel) => {
  const h = household();
  beforeAll(h.start, 60000);
  afterAll(() => h.state.ctx.cleanup());

  it("keeps plan and debt equal through every kind of change and ends at zero", async () => {
    const id = await h.loan({ repaymentModel });
    expect(await h.lastMonth(id)).toBe("2027-11");
    await h.pay(id);
    await h.expectPlanMatches(id);

    // January: a new rate from this month reaches the unpaid bill, and the last month stays.
    await h.nextMonth();
    const before = await h.bill(id);
    await h.call("post", `/loans/${id}/rate-change`, { effectiveFrom: "2027-01-01", nominalRateBps: 1200 }).expect(200);
    const after = await h.bill(id);
    expect(after.id).toBe(before.id);
    if (repaymentModel !== "INTEREST_FREE") expect(after.finalAmountMinor!).toBeGreaterThan(before.finalAmountMinor!);
    expect(await h.lastMonth(id)).toBe("2027-11");
    expect((await h.expectPlanMatches(id)).nominalRateBps).toBe(1200);
    await h.pay(id);

    // Paid: a change from January now begins with February and leaves January alone.
    await h.call("post", `/loans/${id}/rate-change`, { effectiveFrom: "2027-01-01", nominalRateBps: 900 }).expect(200);
    expect((await h.bill(id)).finalAmountMinor).toBe(after.finalAmountMinor);
    expect((await h.rows(id))[0]!.periodKey).toBe("2027-02");
    await h.expectPlanMatches(id);

    // February: this month without principal. One month is added at the end.
    await h.nextMonth();
    await h.call("post", `/loans/${id}/deferral`, { startDate: "2027-02-01", months: 1, mode: "INTEREST_ONLY" }).expect(200);
    expect((await h.bill(id)).loanInstallment!.principalMinor).toBe(0n);
    expect(await h.lastMonth(id)).toBe("2027-12");
    await h.expectPlanMatches(id);
    await h.pay(id);

    // Two months from March where interest is added to the debt, and a rate that begins in June.
    await h.call("post", `/loans/${id}/deferral`, { startDate: "2027-03-01", months: 2, mode: "CAPITALIZED_INTEREST" }).expect(200);
    await h.call("post", `/loans/${id}/deferral`, { startDate: "2027-04-01", months: 1, mode: "INTEREST_ONLY" }).expect(409)
      .expect((res) => expect(res.body.code).toBe("DEFERRAL_OVERLAPS"));
    await h.call("post", `/loans/${id}/rate-change`, { effectiveFrom: "2027-06-01", nominalRateBps: 300 }).expect(200);
    expect(await h.lastMonth(id)).toBe("2028-02");
    expect((await h.expectPlanMatches(id)).nominalRateBps).toBe(900);
    const owed = BigInt((await h.read(id)).currentActualBalanceMinor);
    await h.nextMonth();
    const deferredBill = await h.bill(id);
    expect(deferredBill.finalAmountMinor).toBe(4500n); // the fee only
    const afterOne = BigInt((await h.read(id)).currentActualBalanceMinor);
    if (repaymentModel === "INTEREST_FREE") expect(afterOne).toBe(owed);
    else expect(afterOne).toBeGreaterThan(owed);
    await h.expectPlanMatches(id);
    await h.pay(id);
    await h.nextMonth();
    await h.pay(id);
    await h.expectPlanMatches(id);

    // May: an extra repayment shortens the loan; taking it back restores the very same plan.
    await h.nextMonth();
    await h.pay(id);
    const planned = await h.rows(id);
    const balance = (await h.read(id)).currentActualBalanceMinor;
    await h.call("post", `/loans/${id}/extra-repayment`, { amountMinor: "3000000", effectiveDate: "2027-05-20" }).expect(201);
    expect((await h.lastMonth(id)) < "2028-02").toBe(true);
    await h.expectPlanMatches(id);
    const extra = await h.state.ctx.prisma.expense.findFirstOrThrow({ where: { name: { contains: "extra repayment" } }, include: { allocations: true } });
    expect(extra.allocations.reduce((sum, a) => sum + a.shareMinor, 0n)).toBe(3000000n);
    await h.call("patch", `/expenses/${extra.id}`, { finalAmountMinor: "10", version: extra.version }).expect(409);
    await h.call("post", `/expenses/${extra.id}/cancel`, { version: extra.version }).expect(200);
    await h.call("post", `/expenses/${extra.id}/cancel`, { version: extra.version + 1 }).expect(409);
    expect((await h.read(id)).currentActualBalanceMinor).toBe(balance);
    const figures = (list: Row[]) => list.filter((r) => r.periodKey > "2027-05").map((r) => [r.periodKey, r.principalMinor, r.interestMinor, r.openingBalanceMinor, r.closingBalanceMinor]);
    expect(figures(await h.rows(id))).toEqual(figures(planned));
    await h.expectPlanMatches(id);

    // June: the rate that was announced now applies; the invoice differs from the plan.
    await h.nextMonth();
    expect((await h.read(id)).nominalRateBps).toBe(300);
    const june = await h.bill(id);
    await h.call("patch", `/expenses/${june.id}`, { finalAmountMinor: "900000", version: june.version }).expect(400)
      .expect((res) => expect(res.body.code).toBe("LOAN_BILL_SPLIT_REQUIRED"));
    await h.call("patch", `/expenses/${june.id}`, { finalAmountMinor: "900000", loanPrincipalMinor: "850000", loanInterestMinor: "45500", loanFeeMinor: "4500", version: june.version }).expect(200);
    await h.expectPlanMatches(id);
    // A later change does not overwrite the lender's figures.
    await h.call("post", `/loans/${id}/rate-change`, { effectiveFrom: "2027-06-01", nominalRateBps: 400 }).expect(200);
    expect((await h.bill(id)).finalAmountMinor).toBe(900000n);
    const owedInJune = BigInt((await h.read(id)).currentActualBalanceMinor);
    await h.pay(id);
    expect(BigInt((await h.read(id)).currentActualBalanceMinor)).toBe(owedInJune - 850000n);
    await h.expectPlanMatches(id);

    // July: a cancelled bill is spread over the remaining months; a balance from the lender is followed.
    await h.nextMonth();
    const july = await h.bill(id);
    await h.call("post", `/expenses/${july.id}/cancel`, { version: july.version }).expect(200);
    await h.expectPlanMatches(id);
    expect(await h.lastMonth(id)).toBe("2028-02");
    await h.call("post", `/loans/${id}/reconcile`, { actualBalanceMinor: "7000000", effectiveDate: "2027-07-31", reason: "Statement from the lender" }).expect(200);
    await h.expectPlanMatches(id);
    expect(await h.lastMonth(id)).toBe("2028-02");

    let payment: { id: string } | null = null;
    while (h.state.period < "2028-02") {
      const left = (await h.read(id)).remainingMonths;
      await h.nextMonth();
      payment = await h.pay(id);
      const now = await h.expectPlanMatches(id);
      expect(now.remainingMonths).toBe(left - 1);
    }
    const ended = await h.read(id);
    expect([ended.status, ended.closeReason, ended.currentActualBalanceMinor, ended.remainingMonths]).toEqual(["CLOSED", "PAID_OFF", "0", 0]);
    await h.call("post", `/loans/${id}/rate-change`, { effectiveFrom: "2028-02-01", nominalRateBps: 100 }).expect(409)
      .expect((res) => expect(res.body.code).toBe("LOAN_NOT_ACTIVE"));

    // Taking the last payment back means that the loan is not finished.
    const last = await h.bill(id);
    await h.call("post", `/expenses/${last.id}/payments/${payment!.id}/reverse`, { reason: "Returned by the bank" }).expect(200);
    expect((await h.read(id)).status).toBe("ACTIVE");
    await h.pay(id);
    expect((await h.read(id)).status).toBe("CLOSED");
    expect((await h.nextMonth()).createdFromLoans).toBe(0);

    // Fifteen months, one bill each.
    const months = (await h.bills(id)).map((b) => b.occurrenceKey!.slice(-7));
    expect(months).toHaveLength(15);
    expect(new Set(months).size).toBe(15);
    const report = h.verify();
    expect(report.billing.missing, JSON.stringify(report.billing.missing, (_, v) => typeof v === "bigint" ? v.toString() : v)).toEqual([]);
    expect(report.billing.duplicates).toEqual([]);
    expect(report.billing.loanIssues.map((i: { code: string }) => i.code)).toEqual([]);
    expect(report.ok).toBe(true);
  }, 120000);
});

describe("loans without repayment and unusual endings", () => {
  const h = household();
  beforeAll(h.start, 60000);
  afterAll(() => h.state.ctx.cleanup());

  it("bills interest only and leaves the debt", async () => {
    const id = await h.loan({ repaymentModel: "INTEREST_ONLY", remainingMonths: 3 });
    await h.pay(id);
    await h.nextMonth();
    expect((await h.bill(id)).loanInstallment!.principalMinor).toBe(0n);
    expect((await h.read(id)).currentActualBalanceMinor).toBe("12000000");
    await h.call("post", `/loans/${id}/extra-repayment`, { amountMinor: "12000000", effectiveDate: `${h.state.period}-10` }).expect(201);
    const paidOff = await h.read(id);
    expect([paidOff.status, paidOff.currentActualBalanceMinor]).toEqual(["CLOSED", "0"]);
    expect((await h.nextMonth()).createdFromLoans).toBe(0);
  });

  it("does not let an extra repayment pay off principal that is already on a bill", async () => {
    const id = await h.loan();
    await h.call("post", `/loans/${id}/extra-repayment`, { amountMinor: "12000000", effectiveDate: `${h.state.period}-10` }).expect(400)
      .expect((res) => expect(res.body.code).toBe("EXTRA_REPAYMENT_EXCEEDS_BALANCE"));
    await h.pay(id);
    const left = (await h.read(id)).currentActualBalanceMinor;
    await h.call("post", `/loans/${id}/extra-repayment`, { amountMinor: left, effectiveDate: `${h.state.period}-10` }).expect(201);
    expect((await h.read(id)).status).toBe("CLOSED");
    // Taking it back brings the loan and its plan back.
    const extra = await h.state.ctx.prisma.expense.findFirstOrThrow({ where: { name: { contains: "extra repayment" }, isCancelled: false }, orderBy: { createdAt: "desc" } });
    await h.call("post", `/expenses/${extra.id}/cancel`, { version: extra.version }).expect(200);
    expect((await h.read(id)).status).toBe("ACTIVE");
    await h.expectPlanMatches(id);
  });

  it("keeps an earlier change when an extra repayment is taken back later", async () => {
    const id = await h.loan();
    await h.pay(id);
    const end = await h.lastMonth(id);
    await h.call("post", `/loans/${id}/extra-repayment`, { amountMinor: "4000000", effectiveDate: `${h.state.period}-10` }).expect(201);
    const extra = await h.state.ctx.prisma.expense.findFirstOrThrow({ where: { name: { contains: "extra repayment" }, isCancelled: false }, orderBy: { createdAt: "desc" } });
    const deferFrom = nextPeriodKey(h.state.period);
    await h.call("post", `/loans/${id}/deferral`, { startDate: `${deferFrom}-01`, months: 2, mode: "INTEREST_ONLY" }).expect(200);
    await h.call("post", `/expenses/${extra.id}/cancel`, { version: extra.version }).expect(200);
    await h.expectPlanMatches(id);
    expect((await h.rows(id)).slice(0, 2).map((r) => r.status)).toEqual(["DEFERRED", "DEFERRED"]);
    expect(await h.lastMonth(id)).toBe(nextPeriodKey(nextPeriodKey(end)));
  });

  it("books an extra repayment from an earlier month in the open one", async () => {
    const id = await h.loan();
    await h.call("post", `/loans/${id}/extra-repayment`, { amountMinor: "100000", effectiveDate: "2026-12-31" }).expect(201);
    const extra = await h.state.ctx.prisma.expense.findFirstOrThrow({ where: { name: { contains: "extra repayment" } }, orderBy: { createdAt: "desc" } });
    expect(extra.periodKey).toBe(h.state.period);
    expect(extra.dueDate.slice(0, 7)).toBe(h.state.period);
  });

  it("refuses changes that begin after the end or in a settled month", async () => {
    const id = await h.loan({ remainingMonths: 3 });
    await h.pay(id);
    await h.call("post", `/loans/${id}/deferral`, { startDate: `${h.state.period}-01`, months: 1, mode: "INTEREST_ONLY" }).expect(409)
      .expect((res) => expect(res.body.code).toBe("DEFERRAL_MONTH_SETTLED"));
    await h.call("post", `/loans/${id}/rate-change`, { effectiveFrom: "2029-01-01", nominalRateBps: 100 }).expect(400)
      .expect((res) => expect(res.body.code).toBe("LOAN_CHANGE_AFTER_END"));
    await h.expectPlanMatches(id);
  });
});
