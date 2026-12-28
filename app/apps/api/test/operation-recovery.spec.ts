import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

/** PD-21: after a restart a browser asks whether each unanswered operation was recorded. */
describe("operation status after an unanswered request", () => {
  let ctx: TestContext;
  let admin = { token: "", participant: "" };
  let member = { token: "", participant: "" };
  let group = "";
  // The web app's own list. Loaded by path: it lives outside this package's sources.
  let recordedOperations: Record<string, string> = {};
  const http = () => request(ctx.app.getHttpServer());
  const post = (path: string, body: object, key?: string, who = admin) => {
    const call = http().post(`/api/v1${path}`).set("Authorization", `Bearer ${who.token}`);
    return (key ? call.set("Idempotency-Key", key) : call).send(body);
  };
  const ok = async (path: string, body: object, key?: string, who = admin) => {
    const res = await post(path, body, key, who);
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
    return res.body;
  };
  const resolve = async (keys: string[], who = admin) =>
    (await post("/operations/resolve", { keys }, undefined, who).expect(200)).body.operations as
      Array<{ key: string; status: string; operation?: string; recordedAt?: string }>;
  const contribution = (amountMinor = "100", periodKey = "2026-10") =>
    ({ groupId: group, participantId: admin.participant, periodKey, amountMinor, contributionDate: `${periodKey}-07` });

  beforeAll(async () => {
    ({ recordedOperations } = await import(join(__dirname, "../../../packages/contracts/src/index.ts")));
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Recovery fixture", adminDisplayName: "Admin One", adminUsername: "adminone",
      adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-10",
    }).expect(201);
    admin = { token: init.body.accessToken, participant: init.body.user.participantId };
    group = init.body.sharedGroupId;
    const created = await ok("/users", {
      displayName: "Member Two", username: "membertwo", email: "member.two@example.test", roleKeyOrId: "member",
    });
    await activateAccount(ctx, { body: created }, "MemberPassword!2026");
    const login = await http().post("/api/v1/auth/login").send({ identifier: "membertwo", password: "MemberPassword!2026" }).expect(200);
    member = { token: login.body.accessToken, participant: created.participantId };
    await http().patch(`/api/v1/groups/${group}`).set("Authorization", `Bearer ${admin.token}`)
      .send({ version: 1, memberParticipantIds: [admin.participant, member.participant] }).expect(200);
  }, 90_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("reports every write the web app may ask about as recorded", async () => {
    const sent = new Map<string, { operation: string; path: string }>();
    const record = async (operation: string, path: string, body: object, who = admin) => {
      const key = `recorded-${operation}`;
      sent.set(key, { operation, path });
      // Three routes take the identity in the body; the rest take the header.
      const inBody = operation === "refinance" || operation === "transaction-correction" || operation === "period-correction";
      return ok(path, inBody ? { ...body, idempotencyKey: key } : body, inBody ? undefined : key, who);
    };

    const expense = await record("create-expense", "/expenses", { name: "Power", groupId: group, dueDate: "2026-10-05", finalAmountMinor: "1000" });
    const payment = await record("expense-payment", `/expenses/${expense.id}/payments`, { amountMinor: "600", paymentDate: "2026-10-05" });
    await record("duplicate-expense", `/expenses/${expense.id}/duplicate`, {});
    await record("template-from-expense", `/expenses/${expense.id}/create-template`, {});
    await record("create-template", "/recurring-templates", {
      name: "Template", groupId: group, amountMinor: "500", recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 5, startDate: "2026-10-05",
    });
    const subscription = await record("create-subscription", "/subscriptions", { name: "Service", groupId: group, amountMinor: "700", startDate: "2026-10-01" });
    await record("subscription-price-version", `/subscriptions/${subscription.id}/price-versions`, { effectiveFrom: "2026-11-01", amountMinor: "800" });
    await record("contribution", "/contributions", contribution());
    await record("coverage-attribution", "/contributions/coverage", {
      groupId: group, periodKey: "2026-10", coveredByParticipantId: admin.participant, coveredForParticipantId: member.participant, amountMinor: "200",
    });
    await record("settlement", "/settlements", {
      groupId: group, periodKey: "2026-10", fromParticipantId: member.participant, toParticipantId: admin.participant,
      amountMinor: "50", settlementDate: "2026-10-20",
    }, member);
    await record("balance-adjustment", "/balance-adjustments", {
      groupId: group, participantId: admin.participant, periodKey: "2026-10", adjustmentMinor: "100", reason: "Fixture",
    });
    await record("repayment-plan", "/repayment-plans", {
      groupId: group, fromParticipantId: member.participant, toParticipantId: admin.participant,
      totalAmountMinor: "900", monthlyAmountMinor: "300", startPeriodKey: "2026-10",
    });
    const loan = await record("create-loan", "/loans", {
      name: "Loan", loanType: "OTHER", repaymentModel: "ANNUITY", groupId: group, originalPrincipalMinor: "10000000",
      currentActualBalanceMinor: "10000000", nominalRateBps: 500, startDate: "2026-10-01", remainingMonths: 60, dueDay: 15,
    });
    await record("loan-rate-change", `/loans/${loan.id}/rate-change`, { effectiveFrom: "2026-11-01", nominalRateBps: 600 });
    await record("loan-deferral", `/loans/${loan.id}/deferral`, { startDate: "2026-12-01", months: 2, mode: "INTEREST_ONLY" });
    await record("recordExtraRepayment", `/loans/${loan.id}/extra-repayment`, {
      amountMinor: "100000", effectiveDate: "2026-10-19", adjustmentMode: "SHORTEN_TERM", createLinkedExpense: false, reason: "Fixture",
    });
    await record("loan-reconcile", `/loans/${loan.id}/reconcile`, { actualBalanceMinor: "9000000", effectiveDate: "2026-10-20", reason: "Fixture" });
    await record("refinance", "/loans/refinance", {
      newLoanName: "Refinanced", groupId: group, repaymentModel: "ANNUITY", nominalRateBps: 475, remainingMonths: 120,
      startDate: "2026-11-01", feeMinor: "0",
      oldDebts: [{ label: "Loan", oldLoanId: loan.id, amountMinor: "9000000", ownershipBps: { [admin.participant]: 5000, [member.participant]: 5000 } }],
    });
    const card = await record("create-card", "/credit-cards", { name: "Card", groupId: group, creditLimitMinor: "500000", carriedDebtMinor: "50000", nominalRateBps: 1500, dueDay: 10 });
    await record("credit-card-invoice", `/credit-cards/${card.id}/invoices`, { dueDate: "2026-10-20", amountState: "CONFIRMED", finalAmountMinor: "1234" });
    await record("repayCreditCardCarriedDebt", `/credit-cards/${card.id}/debt-repayments`, { amountMinor: "1000", paymentDate: "2026-10-20" });
    const owed = await record("create-private-loan", "/private-loans", {
      name: "Lent", direction: "LENT", counterpartyName: "Friend", initialPrincipalMinor: "5000", loanDate: "2026-10-03",
    });
    await record("recordPrivateLoanRepayment", `/private-loans/${owed.id}/repayments`, { amountMinor: "500", paymentDate: "2026-10-18" });
    await record("transaction-correction", "/transaction-corrections", {
      type: "PAYMENT", transactionId: payment.id, correctedAmountMinor: "500", expectedCurrentAmountMinor: "600", reason: "Synthetic correction",
    });
    await ok("/periods/2026-10/close", { acknowledgeWarnings: true });
    await ok("/periods/open", { periodKey: "2026-11" });
    await record("period-correction", "/periods/2026-10/corrections", {
      referenceType: "EXPENSE", referenceId: expense.id, deltaMinor: "100", description: "Late invoice", reason: "Synthetic correction",
    });

    // Every listed route was exercised, at the address the list gives for it.
    expect([...sent.values()].map((row) => row.operation).sort()).toEqual(Object.keys(recordedOperations).sort());
    for (const { operation, path } of sent.values()) {
      expect(path).toMatch(new RegExp(`^${recordedOperations[operation]!.replace(/:\w+/g, "[^/]+")}$`));
    }
    // The settlement was sent by the other account, so only that account can see it.
    const mine = [...sent.entries()].filter(([, row]) => row.operation !== "settlement");
    expect(await resolve(mine.map(([key]) => key))).toEqual(mine.map(([key, row]) =>
      ({ key, status: "RECORDED", operation: row.operation, recordedAt: expect.any(String) })));
    expect(await resolve(["recorded-settlement"], member)).toMatchObject([{ status: "RECORDED", operation: "settlement" }]);

    // Only a digest and the operation name are kept, never the amounts or names sent.
    const receipts = await ctx.prisma.idempotencyRecord.findMany({ where: { scopeKey: { startsWith: "financial:" } } });
    for (const receipt of receipts) {
      expect(Object.keys(JSON.parse(receipt.responseBodyJson)).sort()).toEqual(["fingerprint", "operation"]);
    }
  }, 120_000);

  it("refuses a late request once it has answered that nothing was recorded", async () => {
    const count = () => ctx.prisma.contribution.count();
    const before = await count();
    expect(await resolve(["never-arrived"])).toEqual([{ key: "never-arrived", status: "NOT_RECORDED" }]);
    const late = await post("/contributions", contribution("110", "2026-11"), "never-arrived").expect(409);
    expect(late.body.code).toBe("OPERATION_ABANDONED");
    expect(await count()).toBe(before);
    expect(await resolve(["never-arrived"])).toEqual([{ key: "never-arrived", status: "NOT_RECORDED" }]);
  });

  it("still records a payment repeated on purpose, under its own identity", async () => {
    const count = () => ctx.prisma.contribution.count();
    const before = await count();
    await ok("/contributions", contribution("120", "2026-11"), "repeat-1");
    await ok("/contributions", contribution("120", "2026-11"), "repeat-2");
    expect(await count()).toBe(before + 2);
  });

  it("answers only about the caller's own operations", async () => {
    await ok("/contributions", contribution("130", "2026-11"), "owned-by-admin");
    expect(await resolve(["owned-by-admin"], member)).toEqual([{ key: "owned-by-admin", status: "NOT_RECORDED" }]);
    // The other account's lookup neither reveals nor blocks the owner's operation.
    expect(await resolve(["owned-by-admin"])).toMatchObject([{ status: "RECORDED", operation: "contribution" }]);
    await ok("/contributions", contribution("130", "2026-11"), "owned-by-admin");
  });

  it("answers nothing, and sets nothing aside, without a session", async () => {
    const receipts = () => ctx.prisma.idempotencyRecord.count();
    const before = await receipts();
    await http().post("/api/v1/operations/resolve").send({ keys: ["no-session"] }).expect(401);
    await http().post("/api/v1/operations/resolve").set("Authorization", "Bearer expired-or-forged").send({ keys: ["no-session"] }).expect(401);
    expect(await receipts()).toBe(before);
  });

  it("agrees with itself when a lookup races the request it asks about", async () => {
    const outcomes = await Promise.all(Array.from({ length: 6 }, async (_, index) => {
      const key = `race-${index}`;
      const amount = String(200 + index);
      const [write, lookup] = await Promise.all([
        post("/contributions", contribution(amount, "2026-11"), key),
        resolve([key]),
      ]);
      const stored = await ctx.prisma.contribution.count({ where: { amountMinor: BigInt(amount) } });
      return { write: write.status, code: write.body.code, lookup: lookup[0]!.status, stored };
    }));
    for (const outcome of outcomes) {
      expect([
        { write: 201, code: undefined, lookup: "RECORDED", stored: 1 },
        { write: 409, code: "OPERATION_ABANDONED", lookup: "NOT_RECORDED", stored: 0 },
      ]).toContainEqual(outcome);
    }
  });

  it("reads a receipt written before operations were named, and bounds a lookup", async () => {
    await ok("/contributions", contribution("140", "2026-11"), "old-receipt");
    const receipt = await ctx.prisma.idempotencyRecord.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    const { fingerprint } = JSON.parse(receipt.responseBodyJson) as { fingerprint: string };
    await ctx.prisma.idempotencyRecord.update({ where: { id: receipt.id }, data: { responseBodyJson: JSON.stringify({ fingerprint }) } });
    expect(await resolve(["old-receipt"])).toEqual([{ key: "old-receipt", status: "RECORDED", recordedAt: expect.any(String) }]);
    await ok("/contributions", contribution("140", "2026-11"), "old-receipt");
    await post("/operations/resolve", { keys: Array.from({ length: 51 }, (_, index) => `k${index}`) }).expect(400);
    await post("/operations/resolve", { keys: [] }).expect(400);
  });
});
