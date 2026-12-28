/**
 * Reviewing earlier records (PD-IPA-05): synthetic households damaged the way earlier versions did
 * it, put right one approved decision at a time.
 */
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { nextPeriodKey } from "../src/domain/dates";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
const REASON = "Checked against the bank";

type Item = { id: string; kind: string; name: string; periodKey: string; expectedMinor: string; certainty: string; doubts: string[]; issues: Array<{ code: string; months: number | null }>; formerLastPeriodKey: string | null; actions: string[] };

describe("reviewing earlier records", () => {
  let ctx: TestContext | null = null;
  let period = "2026-12";
  let group = "";
  let loan = "";
  let rent = "";
  const token: Record<"a" | "b", string> = { a: "", b: "" };
  const who: Record<"a" | "b", string> = { a: "", b: "" };

  const call = (as: "a" | "b", method: "get" | "post" | "patch", path: string, body?: object) =>
    request(ctx!.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  const items = async (as: "a" | "b" = "a") => (await call(as, "get", "/record-review").expect(200)).body.items as Item[];
  const preview = async (itemId: string, action: string) => (await call("a", "post", "/record-review/preview", { itemId, action }).expect(200)).body;
  const decide = async (itemId: string, action: string) =>
    call("a", "post", "/record-review/decisions", { itemId, action, reason: REASON, fingerprint: (await preview(itemId, action)).fingerprint });
  const next = async () => {
    await call("a", "post", `/periods/${period}/close`, { acknowledgeWarnings: true }).expect(200);
    period = nextPeriodKey(period);
    await call("a", "post", "/periods/open", { periodKey: period }).expect(201);
  };
  const billOf = (month: string, source: "loan" | "rent") => ctx!.prisma.expense.findFirstOrThrow({
    where: { occurrenceKey: { startsWith: source === "loan" ? `loan:${loan}:${month}` : `${rent}:${month}` } },
  });
  /** As if the month had been opened without making the bill. */
  const lose = async (month: string, source: "loan" | "rent") => {
    const bill = await billOf(month, source);
    await ctx!.prisma.expenseAllocation.deleteMany({ where: { expenseId: bill.id } });
    await ctx!.prisma.expense.delete({ where: { id: bill.id } });
  };
  const pay = async (month: string) => {
    const bill = await billOf(month, "loan");
    await call("a", "post", `/expenses/${bill.id}/payments`, { amountMinor: String(bill.finalAmountMinor), paymentDate: `${month}-15` }).expect(201);
  };
  const check = async () => {
    const copy = `${ctx!.tempDir.replace(/\\/g, "/")}/check-${Date.now()}.db`;
    await ctx!.prisma.$executeRawUnsafe(`VACUUM INTO '${copy}'`);
    const { violations, warnings, review } = checkFinancialIntegrity(copy);
    // These tests take bills out of months that are closed, which the statements rightly contradict.
    return Object.fromEntries(Object.entries({ ...violations, ...warnings, ...review }).filter(([name, n]) => n > 0 && name !== "closedStatementsDiffer"));
  };
  const everything = async () => JSON.stringify(await Promise.all([
    ctx!.prisma.expense.findMany(), ctx!.prisma.expenseAllocation.findMany(), ctx!.prisma.loan.findMany(), ctx!.prisma.loanScheduleVersion.findMany(),
    ctx!.prisma.loanInstallment.findMany(), ctx!.prisma.loanPrincipalEvent.findMany(), ctx!.prisma.balanceAdjustment.findMany(),
    ctx!.prisma.expenseTemplate.findMany(), ctx!.prisma.periodRevision.findMany(), ctx!.prisma.idempotencyRecord.findMany(), ctx!.prisma.auditEvent.count(),
  ]), (_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value));
  const plan = async () => (await ctx!.prisma.loanScheduleVersion.findFirstOrThrow({
    where: { loanId: loan }, orderBy: { versionNumber: "desc" }, include: { installments: { orderBy: { periodKey: "asc" } } },
  })).installments.map((row) => [row.periodKey, Number(row.principalMinor)]);

  beforeEach(async () => {
    await ctx?.cleanup();
    period = "2026-12";
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Review fixture", adminDisplayName: "Fixture A", adminUsername: "a_fixture", adminPassword: PASSWORD, initialPeriodKey: period,
    }).expect(201);
    token.a = init.body.accessToken; who.a = init.body.user.participantId; group = init.body.sharedGroupId;
    const made = await call("a", "post", "/users", { displayName: "Fixture b", username: "b_fixture", roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, made, PASSWORD);
    who.b = made.body.participantId;
    token.b = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: "b_fixture", password: PASSWORD }).expect(200)).body.accessToken;
    await ctx.prisma.groupMembership.deleteMany({ where: { groupId: group, participantId: who.b } });
    await call("a", "post", `/groups/${group}/members`, { participantId: who.b }).expect(201);
    const rule = (await call("a", "post", "/allocation-rules", { name: "Equal", method: "EQUAL", groupId: group }).expect(201)).body.id;
    // 60,000 over six months: December to May.
    loan = (await call("a", "post", "/loans", { name: "Fixture loan", loanType: "CONSUMER", repaymentModel: "INTEREST_FREE", groupId: group,
      originalPrincipalMinor: "60000", nominalRateBps: 0, remainingMonths: 6, startDate: "2026-12-01", termAllocationRuleId: rule }).expect(201)).body.id;
    rent = (await call("a", "post", "/recurring-templates", { name: "Fixture rent", groupId: group, amountMinor: "9000", amountState: "CONFIRMED",
      recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 31, startDate: "2026-12-01", allocationRuleId: rule }).expect(201)).body.id;
    await pay("2026-12");
    await next(); await next();
  }, 60000);
  afterAll(() => ctx!.cleanup());

  it("finds nothing to review in sound records", async () => {
    expect(await items()).toEqual([]);
    expect(await check()).toEqual({});
  });

  it("records a missed installment once, in the open month, exactly as previewed", async () => {
    await lose("2027-01", "loan");
    const [item, ...rest] = await items();
    expect(rest.map((i) => i.issues.map((issue) => issue.code))).toEqual([["ENDS_WITH_BALANCE"]]);
    expect(item).toMatchObject({ id: `bill:loan:${loan}:2027-01`, kind: "MISSING_BILL", expectedMinor: "10000", certainty: "CONFIRMED", doubts: [], actions: ["RECORD", "DISMISS"] });
    const before = await everything();
    const shown = await preview(item!.id, "RECORD");
    expect(await everything()).toBe(before);
    expect(shown.outcome).toMatchObject({ bookedInPeriodKey: "2027-02", bill: { amountMinor: "10000", isEstimate: false }, loan: { before: { balanceMinor: "50000" }, after: { balanceMinor: "50000", installmentsAhead: 3 } } });
    expect(shown.outcome.bill.shares.map((s: { shareMinor: string }) => s.shareMinor)).toEqual(["5000", "5000"]);

    const report = await ctx!.prisma.periodRevision.findMany({ where: { period: { periodKey: "2027-01" } } });
    const send = () => call("a", "post", "/record-review/decisions", { itemId: item!.id, action: "RECORD", reason: REASON, fingerprint: shown.fingerprint });
    const answers = await Promise.all([send(), send()]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(answers.find((r) => r.status === 409)!.body.code).toBe("REVIEW_ITEM_DECIDED");
    expect(answers.find((r) => r.status === 200)!.body.outcome).toEqual(shown.outcome);
    const bills = await ctx!.prisma.expense.findMany({ where: { occurrenceKey: `loan:${loan}:2027-01` } });
    expect(bills).toMatchObject([{ periodKey: "2027-02", autoMarkPaid: false }]);
    expect(await ctx!.prisma.periodRevision.findMany({ where: { period: { periodKey: "2027-01" } } })).toEqual(report);
    expect(await ctx!.prisma.auditEvent.count({ where: { entityType: "record_review", action: "RECORD", reason: REASON } })).toBe(1);
    expect(await items()).toEqual([]);
    expect(await check()).toEqual({});

    // Everything paid ends the loan on time.
    await pay("2027-01"); await pay("2027-02");
    for (const month of ["2027-03", "2027-04", "2027-05"]) { await next(); await pay(month); }
    expect(await ctx!.prisma.loan.findUniqueOrThrow({ where: { id: loan } })).toMatchObject({ status: "CLOSED", closeReason: "PAID_OFF", currentActualBalanceMinor: 0n });
  });

  it("does not bill the principal twice when a later schedule already includes it", async () => {
    await lose("2027-01", "loan"); await lose("2027-02", "loan");
    // An earlier version planned the whole unpaid balance again, from the month after next.
    await ctx!.prisma.loanScheduleVersion.create({ data: { loanId: loan, versionNumber: 2, reason: "Rate change", installments: { create: ["2027-03", "2027-04", "2027-05", "2027-06", "2027-07"].map((month, i) => ({
      installmentNumber: i + 1, periodKey: month, dueDate: `${month}-15`, openingBalanceMinor: BigInt(50000 - i * 10000), principalMinor: 10000n, interestMinor: 0n, feeMinor: 0n, totalMinor: 10000n, closingBalanceMinor: BigInt(40000 - i * 10000), status: "SCHEDULED",
    })) } } });
    let list = await items();
    expect(list.map((i) => [i.kind, i.periodKey, i.doubts])).toEqual([
      ["MISSING_BILL", "2027-01", ["IN_LATER_SCHEDULE"]], ["MISSING_BILL", "2027-02", ["IN_LATER_SCHEDULE"]], ["LOAN_SCHEDULE", null, []],
    ]);
    expect(list[1]!.actions).toEqual(["RECORD"]);
    // The 40,000 that is left is planned over February to July, and February gets its bill at once.
    expect((await decide(list[0]!.id, "RECORD")).status).toBe(200);
    expect((await ctx!.prisma.expense.findMany({ where: { periodKey: "2027-02", loanInstallmentId: { not: null } }, orderBy: { occurrenceKey: "asc" } })).map((bill) => [bill.occurrenceKey!.slice(-7), bill.finalAmountMinor]))
      .toEqual([["2027-01", 10000n], ["2027-02", 6667n]]);
    const sum = (rows: Array<Array<string | number>>) => rows.reduce((total, row) => total + (row[1] as number), 0);
    expect(sum(await plan())).toBe(40000);
    // What is left is the longer term, which may have been agreed.
    list = await items();
    expect(list).toMatchObject([{ kind: "LOAN_SCHEDULE", certainty: "AMBIGUOUS", formerLastPeriodKey: "2027-05", actions: ["REPLAN", "REPLAN_FORMER_END", "DISMISS"] }]);
    expect((await decide(list[0]!.id, "REPLAN_FORMER_END")).body.outcome.loan).toMatchObject({ before: { lastPeriodKey: "2027-07" }, after: { lastPeriodKey: "2027-05", nextInstallmentMinor: "11111", installmentsAhead: 3 } });
    expect(await plan()).toEqual([["2027-03", 11111], ["2027-04", 11111], ["2027-05", 11111]]);
    expect(await items()).toEqual([]);
    expect(await check()).toEqual({});
  });

  it("plans a wrong schedule again without touching what is billed, or leaves it as decided", async () => {
    await ctx!.prisma.loanScheduleVersion.create({ data: { loanId: loan, versionNumber: 2, reason: "Rate change", installments: { create: ["2027-04", "2027-05"].map((month, i) => ({
      installmentNumber: i + 1, periodKey: month, dueDate: `${month}-15`, openingBalanceMinor: BigInt(30000 - i * 10000), principalMinor: 10000n, interestMinor: 0n, feeMinor: 0n, totalMinor: 10000n, closingBalanceMinor: BigInt(20000 - i * 10000), status: "SCHEDULED",
    })) } } });
    const [item] = await items();
    expect(item!.issues.map((issue) => issue.code).sort()).toEqual(["ENDS_WITH_BALANCE", "MONTHS_NOT_SCHEDULED"]);
    const bills = await ctx!.prisma.expense.findMany();
    expect((await decide(item!.id, "REPLAN")).status).toBe(200);
    expect(await plan()).toEqual([["2027-03", 10000], ["2027-04", 10000], ["2027-05", 10000]]);
    expect(await ctx!.prisma.expense.findMany()).toEqual(bills);
    expect(await items()).toEqual([]);
    expect(await check()).toEqual({});
  });

  it("adds deferred interest that was never added to the debt", async () => {
    await ctx!.prisma.loanInstallment.updateMany({ where: { scheduleVersion: { loanId: loan }, periodKey: "2027-01" }, data: { closingBalanceMinor: 40700n } });
    const [item] = await items();
    expect(item).toMatchObject({ kind: "LOAN_SCHEDULE", issues: [{ code: "INTEREST_NOT_ADDED", amountMinor: "700" }] });
    expect((await decide(item!.id, "REPLAN")).body.outcome.loan).toMatchObject({ before: { balanceMinor: "50000" }, after: { balanceMinor: "50700", lastPeriodKey: "2027-05", plannedTotalMinor: "30700" } });
    expect(await items()).toEqual([]);
    expect(await check()).toEqual({});
  });

  it("records or leaves out a missed recurring bill, and remembers the decision", async () => {
    await lose("2026-12", "rent"); await lose("2027-01", "rent");
    const list = await items();
    expect(list.map((i) => [i.name, i.periodKey, i.expectedMinor])).toEqual([["Fixture rent", "2026-12", "9000"], ["Fixture rent", "2027-01", "9000"]]);
    expect((await decide(list[0]!.id, "DISMISS")).status).toBe(200);
    expect((await decide(list[1]!.id, "RECORD")).body.outcome).toMatchObject({ bookedInPeriodKey: "2027-02", bill: { name: "Fixture rent (2027-01)", dueDate: "2027-02-28", amountMinor: "9000" } });
    expect(await items()).toEqual([]);
    expect(await check()).toEqual({});
    await next();
    expect(await ctx!.prisma.expense.count({ where: { templateId: rent, isCancelled: false } })).toBe(3);
  });

  it("corrects balances for a cover from before covers moved them", async () => {
    await call("a", "post", "/contributions/coverage", { groupId: group, periodKey: period, coveredByParticipantId: who.a, coveredForParticipantId: who.b, amountMinor: "500", reason: "Fixture cover" }).expect(201);
    await next();
    const revision = await ctx!.prisma.periodRevision.findFirstOrThrow({ where: { period: { periodKey: "2027-02" } } });
    const snapshot = JSON.parse(revision.snapshotJson);
    delete snapshot.coversInBalances;
    snapshot.groups[group].closingBalances[who.a] = String(BigInt(snapshot.groups[group].closingBalances[who.a]) + 500n);
    snapshot.groups[group].closingBalances[who.b] = String(BigInt(snapshot.groups[group].closingBalances[who.b]) - 500n);
    await ctx!.prisma.periodRevision.update({ where: { id: revision.id }, data: { snapshotJson: JSON.stringify(snapshot) } });
    expect(await check()).toEqual({ coversNotInBalances: 1 });
    const balances = async (month = period) => Object.fromEntries((await call("a", "get", `/groups/${group}/reconciliation?periodKey=${month}`).expect(200)).body.participantBalances
      .map((b: { participantId: string; closingBalanceMinor: string }) => [b.participantId, Number(b.closingBalanceMinor)]));
    const [closed, before] = [await balances("2027-02"), await balances()];
    const [item] = await items();
    expect(item).toMatchObject({ kind: "COVER", expectedMinor: "500", actions: ["ADJUST", "DISMISS"] });
    expect((await decide(item!.id, "ADJUST")).status).toBe(200);
    expect(await balances()).toEqual({ [who.a]: before[who.a]! - 500, [who.b]: before[who.b]! + 500 });
    expect(await balances("2027-02")).toEqual(closed);
    expect(await items()).toEqual([]);
    expect(await check()).toEqual({});
  });

  it("refuses a decision about records that have changed, and one nobody previewed", async () => {
    await lose("2027-01", "rent");
    const [item] = await items();
    const { fingerprint } = await preview(item!.id, "RECORD");
    const send = (body: object) => call("a", "post", "/record-review/decisions", { itemId: item!.id, action: "RECORD", reason: REASON, fingerprint, ...body });
    await ctx!.prisma.expenseTemplate.update({ where: { id: rent }, data: { amountMinor: 9500n } });
    expect((await send({})).body.code).toBe("REVIEW_ITEM_CHANGED");
    expect((await send({ action: "DISMISS" })).body.code).toBe("REVIEW_ITEM_CHANGED");
    expect((await send({ action: "REPLAN" })).body.code).toBe("REVIEW_ACTION_NOT_POSSIBLE");
    expect((await send({ itemId: "bill:other" })).status).toBe(404);
    await send({ reason: "" }).expect(400);
    expect(await ctx!.prisma.expense.count({ where: { occurrenceKey: { startsWith: `${rent}:2027-01` } } })).toBe(0);
  });

  it("shows and changes only what the person may change", async () => {
    await lose("2027-01", "loan"); await lose("2027-01", "rent");
    const all = await items();
    expect(all).toHaveLength(3);
    expect(await items("b")).toHaveLength(3);
    const { fingerprint } = await preview(all[0]!.id, "DISMISS");
    await ctx!.prisma.groupMembership.deleteMany({ where: { participantId: who.b } });
    expect(await items("b")).toEqual([]);
    await call("b", "post", "/record-review/preview", { itemId: all[0]!.id, action: "RECORD" }).expect(404);
    await call("b", "post", "/record-review/decisions", { itemId: all[0]!.id, action: "DISMISS", reason: REASON, fingerprint }).expect(404);
    expect(await items()).toHaveLength(3);
  });
});
