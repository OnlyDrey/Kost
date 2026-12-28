/**
 * Recurring expenses and subscriptions through the HTTP API: billed from the open month, once per
 * occurrence, at the price that applies, whatever is edited on the way. Synthetic household.
 */
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateLoanSchedule } from "../src/domain/loans";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("recurring bills", () => {
  let ctx: TestContext;
  let token = "";
  let group = "";
  let person = "";
  const call = (method: "get" | "post" | "patch", path: string, body?: object) =>
    request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`).send(body);
  const template = async (over: object = {}) => (await call("post", "/recurring-templates", {
    name: "Fixture rent", groupId: group, amountMinor: "100000", recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 20, startDate: "2026-12-01", ...over,
  }).expect(201)).body;
  const bills = (templateId: string) => ctx.prisma.expense.findMany({ where: { templateId }, orderBy: { dueDate: "asc" } });
  const read = (id: string) => ctx.prisma.expenseTemplate.findUniqueOrThrow({ where: { id } });
  const go = async (from: string, to: string) => {
    await call("post", `/periods/${from}/close`, { acknowledgeWarnings: true }).expect(200);
    return (await call("post", "/periods/open", { periodKey: to }).expect(201)).body.generated;
  };
  let rent: { id: string };
  let subscription: { id: string; expenseTemplateId: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Recurring fixture", adminDisplayName: "Synthetic Admin", adminUsername: "admin_fixture",
      adminPassword: "Synthetic-only-passphrase-2026", initialPeriodKey: "2026-12",
    }).expect(201);
    token = init.body.accessToken; group = init.body.sharedGroupId; person = init.body.user.participantId;
  }, 60000);
  afterAll(() => ctx.cleanup());

  it("bills a new template in the open month, or from the month chosen", async () => {
    rent = await template();
    expect((await bills(rent.id)).map((b) => b.dueDate)).toEqual(["2026-12-20"]);
    const later = await template({ name: "Later", startDate: "2027-02-01" });
    expect(await bills(later.id)).toHaveLength(0);
    // A start in the past never reaches back; the open month is the first.
    const old = await template({ name: "Old", startDate: "2025-01-01" });
    expect((await bills(old.id)).map((b) => b.periodKey)).toEqual(["2026-12"]);
    const weekly = await template({ name: "Weekly", recurrenceUnit: "WEEK", startDate: "2026-12-07" });
    expect((await bills(weekly.id)).map((b) => b.dueDate)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
  });

  it("does not bill twice when the due day or the schedule changes", async () => {
    const tpl = await template({ name: "Moved" });
    await call("patch", `/recurring-templates/${tpl.id}`, { anchorDay: 5, version: tpl.version }).expect(200);
    await call("post", "/periods/open", { periodKey: "2026-12" }).expect(201);
    expect((await bills(tpl.id)).map((b) => b.dueDate)).toEqual(["2026-12-20"]);
    // The change applies from the next bill.
    expect((await read(tpl.id)).generatedCount).toBe(1);
  });

  it("bills the open month when a template is resumed", async () => {
    const tpl = await template({ name: "Paused", startDate: "2027-01-01" });
    await call("post", `/recurring-templates/${tpl.id}/pause`).expect(200);
    await ctx.prisma.expenseTemplate.update({ where: { id: tpl.id }, data: { startDate: "2026-12-01" } });
    await call("post", "/periods/open", { periodKey: "2026-12" }).expect(201);
    expect(await bills(tpl.id)).toHaveLength(0);
    await call("post", `/recurring-templates/${tpl.id}/resume`).expect(200);
    expect(await bills(tpl.id)).toHaveLength(1);
  });

  it("leaves an amount that somebody has set on the bill, and changes the others", async () => {
    const tpl = await template({ name: "Metered" });
    const [made] = await bills(tpl.id);
    await call("patch", `/expenses/${made!.id}`, { finalAmountMinor: "123400", version: made!.version }).expect(200);
    // Renaming, or saving the same amount again, does not touch the bill.
    await call("patch", `/recurring-templates/${tpl.id}`, { name: "Metered power", amountMinor: "100000", expectedMinor: "100000", version: tpl.version }).expect(200);
    expect((await bills(tpl.id))[0]!.finalAmountMinor).toBe(123400n);
    await call("patch", `/recurring-templates/${tpl.id}`, { amountMinor: "110000", expectedMinor: "110000", version: tpl.version + 1 }).expect(200);
    expect((await bills(tpl.id))[0]!.finalAmountMinor).toBe(123400n);
    const current = await read(rent.id);
    await call("patch", `/recurring-templates/${rent.id}`, { amountMinor: "105000", expectedMinor: "105000", version: current.version }).expect(200);
    expect((await bills(rent.id))[0]!.finalAmountMinor).toBe(105000n);
  });

  it("starts a template made from an expense in the following month", async () => {
    const expense = (await call("post", "/expenses", { name: "Once", groupId: group, dueDate: "2026-12-31", finalAmountMinor: "7000" }).expect(201)).body;
    const { id } = (await call("post", `/expenses/${expense.id}/create-template`).expect(201)).body;
    expect(await bills(id)).toHaveLength(0);
    expect((await read(id)).startDate).toBe("2027-01-31");
  });

  it("uses a subscription price only from the date it applies", async () => {
    subscription = (await call("post", "/subscriptions", { name: "Fixture stream", groupId: group, amountMinor: "9900", anchorDay: 10, startDate: "2026-12-10" }).expect(201)).body;
    expect((await bills(subscription.expenseTemplateId)).map((b) => b.finalAmountMinor)).toEqual([9900n]);
    await call("post", `/subscriptions/${subscription.id}/price-versions`, { effectiveFrom: "2027-02-01", amountMinor: "12900", reason: "Announced" }).expect(201);
    expect((await bills(subscription.expenseTemplateId))[0]!.finalAmountMinor).toBe(9900n);
    expect((await read(subscription.expenseTemplateId)).amountMinor).toBe(9900n);
    // A price that already applies corrects the unpaid bill.
    await call("post", `/subscriptions/${subscription.id}/price-versions`, { effectiveFrom: "2026-12-05", amountMinor: "10900" }).expect(201);
    expect((await bills(subscription.expenseTemplateId))[0]!.finalAmountMinor).toBe(10900n);
  });

  it("refuses to cancel a bill that money has been paid on", async () => {
    const [bill] = await bills(rent.id);
    const payment = (await call("post", `/expenses/${bill!.id}/payments`, { amountMinor: "5000", paymentDate: "2026-12-20", payerParticipantId: person }).expect(201)).body;
    const paid = await ctx.prisma.expense.findUniqueOrThrow({ where: { id: bill!.id } });
    await call("post", `/expenses/${bill!.id}/cancel`, { version: paid.version }).expect(409).expect((r) => expect(r.body.code).toBe("EXPENSE_HAS_PAYMENTS"));
    await call("post", `/expenses/${bill!.id}/payments/${payment.id}/reverse`, { reason: "Wrong bill" }).expect(200);
    await call("post", `/expenses/${bill!.id}/cancel`, { version: paid.version }).expect(200);
    // A cancelled occurrence is not made again.
    await call("post", "/periods/open", { periodKey: "2026-12" }).expect(201);
    expect(await bills(rent.id)).toHaveLength(1);
  });

  it("opens months in order only", async () => {
    await call("post", "/periods/2026-12/close", { acknowledgeWarnings: true }).expect(200);
    for (const periodKey of ["2027-02", "2026-11", "2028-01"]) {
      await call("post", "/periods/open", { periodKey }).expect(409).expect((r) => expect(r.body.code).toBe("PERIOD_OUT_OF_ORDER"));
    }
    await call("post", "/periods/open", { periodKey: "2027-01" }).expect(201);
    expect((await bills(subscription.expenseTemplateId)).map((b) => b.finalAmountMinor)).toEqual([10900n, 10900n]);
    await go("2027-01", "2027-02");
    expect((await bills(subscription.expenseTemplateId)).map((b) => b.finalAmountMinor)).toEqual([10900n, 10900n, 12900n]);
    expect((await read(subscription.expenseTemplateId)).amountMinor).toBe(12900n);
  });

  it("bills the month that waits while an earlier one is reopened, and never a closed one", async () => {
    await call("post", "/periods/2027-01/reopen", { reason: "Synthetic correction" }).expect(200);
    const tpl = await template({ name: "While reopened", startDate: "2026-12-01" });
    expect((await bills(tpl.id)).map((b) => b.periodKey)).toEqual(["2027-01", "2027-02"]);
    await call("post", "/periods/2027-01/close", { acknowledgeWarnings: true }).expect(200);
    expect((await call("post", "/periods/open", { periodKey: "2027-02" }).expect(201)).body.generated).toMatchObject({ createdFromTemplates: 0 });
  });
});

describe("a loan plan with several changes ahead", () => {
  const base = { principalMinor: 12000000n, nominalRateBps: 600, termFeeMinor: 0n, remainingMonths: 24, repaymentModel: "ANNUITY" as const, dueDay: 15, firstPeriodKey: "2027-01" };

  it("keeps the payment through a rate change and keeps the end when the payment is adjusted", () => {
    const plain = generateLoanSchedule(base);
    const payment = plain[0]!.totalMinor;
    const longer = generateLoanSchedule({ ...base, laterTerms: [{ periodKey: "2027-07", nominalRateBps: 1500, termFeeMinor: 0n, keepPayment: true }] });
    expect(longer.length).toBeGreaterThan(24);
    expect(longer.slice(0, -1).every((r) => r.totalMinor === payment)).toBe(true);
    const adjusted = generateLoanSchedule({ ...base, laterTerms: [
      { periodKey: "2027-07", nominalRateBps: 1500, termFeeMinor: 0n, keepPayment: true },
      { periodKey: "2028-01", nominalRateBps: 300, termFeeMinor: 0n, keepPayment: false },
    ] });
    expect(adjusted).toHaveLength(longer.length);
    expect(adjusted[12]!.totalMinor).toBeLessThan(payment);
    for (const rows of [plain, longer, adjusted]) {
      expect(rows.reduce((sum, r) => sum + r.principalMinor, 0n)).toBe(base.principalMinor);
      expect(rows.at(-1)!.closingBalanceMinor).toBe(0n);
    }
  });

  it("refuses a kept payment that never clears the loan", () => {
    expect(() => generateLoanSchedule({ ...base, laterTerms: [{ periodKey: "2027-03", nominalRateBps: 9000, termFeeMinor: 0n, keepPayment: true }] })).toThrow(/amortize/);
  });
});
