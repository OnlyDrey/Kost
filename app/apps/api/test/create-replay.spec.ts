import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { activateAccount, createTestApp, createTestAppOnExistingDb, issueTestSetupHeaders, type TestContext } from "./test-app";

interface Command { name: string; path: string; body: Record<string, unknown>; changed: Record<string, unknown>; count: () => Promise<number> }

/** 05-16: every command that adds a record accepts one operation identity and records it once. */
describe("replay of create commands", () => {
  let ctx: TestContext;
  let token = "";
  let commands: Command[] = [];
  let priceVersions = "";
  let loanPath = "";
  let group = "";

  const post = (path: string, body: object, key?: string) => {
    const call = request(ctx.app.getHttpServer()).post(`/api/v1/${path}`).set("Authorization", `Bearer ${token}`);
    return (key ? call.set("Idempotency-Key", key) : call).send(body);
  };
  const created = async (path: string, body: object) => (await post(path, body).expect((res) => {
    if (res.status >= 300) throw new Error(`${path}: ${res.status} ${JSON.stringify(res.body)}`);
  })).body.id as string;

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Replay fixture", adminDisplayName: "Admin One", adminUsername: "adminone",
        adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-10",
      }).expect(201);
    token = init.body.accessToken;
    const me = init.body.user.participantId as string;
    const groupId = init.body.sharedGroupId as string;
    group = groupId;
    const other = await created("participants", { displayName: "Second" });
    await request(ctx.app.getHttpServer()).patch(`/api/v1/groups/${groupId}`).set("Authorization", `Bearer ${token}`)
      .send({ version: 1, memberParticipantIds: [me, other] }).expect(200);

    const expense = await created("expenses", { name: "Source", groupId, dueDate: "2026-10-05", finalAmountMinor: "1000" });
    const loan = await created("loans", {
      name: "Loan", loanType: "OTHER", repaymentModel: "ANNUITY", groupId, originalPrincipalMinor: "10000000",
      currentActualBalanceMinor: "10000000", nominalRateBps: 500, startDate: "2026-10-01", remainingMonths: 60, dueDay: 15,
    });
    const card = await created("credit-cards", { name: "Card", groupId, creditLimitMinor: "500000", nominalRateBps: 1500, dueDay: 10 });
    const subscription = await created("subscriptions", { name: "Service", groupId, amountMinor: "1000", startDate: "2026-10-01" });
    priceVersions = `subscriptions/${subscription}/price-versions`;
    loanPath = `loans/${loan}`;

    const template = { name: "Template", groupId, amountMinor: "500", recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 5, startDate: "2026-10-05" };
    const service = { name: "Another service", groupId, amountMinor: "700", startDate: "2026-10-01" };
    const owed = { name: "Lent", direction: "LENT", counterpartyName: "Friend", initialPrincipalMinor: "5000", loanDate: "2026-10-03" };
    const adjustment = { groupId, participantId: me, periodKey: "2026-10", adjustmentMinor: "100", reason: "Fixture" };
    const plan = { groupId, fromParticipantId: other, toParticipantId: me, totalAmountMinor: "900", monthlyAmountMinor: "300", startPeriodKey: "2026-10" };
    const coverage = { groupId, periodKey: "2026-10", coveredByParticipantId: me, coveredForParticipantId: other, amountMinor: "200" };
    const invoice = { dueDate: "2026-10-20", amountState: "CONFIRMED", finalAmountMinor: "1234" };
    const price = { effectiveFrom: "2026-11-01", amountMinor: "1100" };
    const rate = { effectiveFrom: "2026-11-01", nominalRateBps: 600 };
    const deferral = { startDate: "2026-12-01", months: 2, mode: "INTEREST_ONLY" };
    const reconcile = { actualBalanceMinor: "9000000", effectiveDate: "2026-10-20", reason: "Fixture" };
    const db = ctx.prisma;

    commands = [
      { name: "balance adjustment", path: "balance-adjustments", body: adjustment, changed: { ...adjustment, adjustmentMinor: "101" }, count: () => db.balanceAdjustment.count() },
      { name: "repayment plan", path: "repayment-plans", body: plan, changed: { ...plan, monthlyAmountMinor: "301" }, count: () => db.repaymentPlan.count() },
      { name: "coverage", path: "contributions/coverage", body: coverage, changed: { ...coverage, amountMinor: "201" }, count: () => db.coverageAttribution.count() },
      { name: "private loan", path: "private-loans", body: owed, changed: { ...owed, initialPrincipalMinor: "5001" }, count: () => db.privateLoan.count() },
      { name: "card invoice", path: `credit-cards/${card}/invoices`, body: invoice, changed: { ...invoice, finalAmountMinor: "1235" }, count: () => db.expense.count() },
      { name: "duplicated expense", path: `expenses/${expense}/duplicate`, body: {}, changed: { dueDate: "2026-10-09" }, count: () => db.expense.count() },
      { name: "template", path: "recurring-templates", body: template, changed: { ...template, amountMinor: "501" }, count: () => db.expenseTemplate.count() },
      { name: "template from expense", path: `expenses/${expense}/create-template`, body: {}, changed: {}, count: () => db.expenseTemplate.count() },
      { name: "subscription", path: "subscriptions", body: service, changed: { ...service, amountMinor: "701" }, count: () => db.subscription.count() },
      { name: "price change", path: priceVersions, body: price, changed: { ...price, amountMinor: "1101" }, count: () => db.subscriptionPriceVersion.count() },
      { name: "rate change", path: `loans/${loan}/rate-change`, body: rate, changed: { ...rate, nominalRateBps: 601 }, count: () => db.loanTermHistory.count() },
      { name: "deferral", path: `loans/${loan}/deferral`, body: deferral, changed: { ...deferral, months: 3 }, count: () => db.loanDeferral.count() },
      { name: "reconciliation", path: `loans/${loan}/reconcile`, body: reconcile, changed: { ...reconcile, actualBalanceMinor: "8000000" }, count: () => db.loanPrincipalEvent.count() },
    ];
  }, 90_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("records one intent once, whether repeated together or later, and refuses a changed one", async () => {
    for (const [index, command] of commands.entries()) {
      const key = `replay-${index}`;
      const before = await command.count();
      const together = await Promise.all([post(command.path, command.body, key), post(command.path, command.body, key)]);
      const later = await post(command.path, command.body, key);
      for (const res of [...together, later]) expect(res.status, `${command.name}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
      expect(new Set([...together, later].map((res) => res.body.id)).size, command.name).toBe(1);
      expect(await command.count(), command.name).toBe(before + 1);
      // "template from expense" takes no parameters, so only another operation can collide with its key.
      const conflict = command.name === "template from expense"
        ? await post("repayment-plans", commands[1]!.body, key)
        : await post(command.path, command.changed, key);
      expect([conflict.status, conflict.body.code], command.name).toEqual([409, "IDEMPOTENCY_KEY_REUSED"]);
      expect(await command.count(), command.name).toBe(before + 1);
    }
  });

  it("keeps two deliberate equal commands apart", async () => {
    const adjustment = commands[0]!;
    const before = await adjustment.count();
    await post(adjustment.path, adjustment.body, "first").expect(201);
    await post(adjustment.path, adjustment.body, "second").expect(201);
    await post(adjustment.path, adjustment.body).expect(201);
    expect(await adjustment.count()).toBe(before + 3);
  });

  it("keeps the first date and reason when a loan is closed twice", async () => {
    await post(`${loanPath}/close`, { reason: "Paid off" }).expect(200);
    const first = await ctx.prisma.loan.findFirstOrThrow();
    await post(`${loanPath}/close`, { reason: "Something else" }).expect(200);
    expect(await ctx.prisma.loan.findFirstOrThrow()).toEqual(first);
  });

  it("does not answer a repeat for someone who has since lost access", async () => {
    const http = () => request(ctx.app.getHttpServer());
    const user = await post("users", { displayName: "Member", username: "member", roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, user, "MemberPassword!2026");
    const login = await http().post("/api/v1/auth/login").send({ identifier: "member", password: "MemberPassword!2026" }).expect(200);
    const memberId = user.body.participantId as string;
    const current = async () => (await http().get("/api/v1/groups").set("Authorization", `Bearer ${token}`).expect(200))
      .body.items.find((row: { id: string }) => row.id === group) as { version: number; memberships: Array<{ participantId: string; status: string }> };
    const members = async (ids: string[]) => http().patch(`/api/v1/groups/${group}`).set("Authorization", `Bearer ${token}`)
      .send({ version: (await current()).version, memberParticipantIds: ids }).expect(200);
    const active = (await current()).memberships.filter((m) => m.status === "ACTIVE").map((m) => m.participantId);
    await members([...active, memberId]);

    const body = { name: "Member template", groupId: group, amountMinor: "100", recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 1, startDate: "2026-10-01" };
    const send = () => http().post("/api/v1/recurring-templates").set("Authorization", `Bearer ${login.body.accessToken}`)
      .set("Idempotency-Key", "member-key").send(body);
    await send().expect(201);
    await members(active);
    await send().expect(403);
  });

  it("answers a repeat with the original record after its month has closed", async () => {
    const before = await ctx.prisma.coverageAttribution.count();
    await post("periods/2026-10/close", { acknowledgeWarnings: true }).expect(200);
    await post("contributions/coverage", commands[2]!.body, "replay-2").expect(201);
    await post("contributions/coverage", commands[2]!.body, "new-after-close").expect(409);
    expect(await ctx.prisma.coverageAttribution.count()).toBe(before);
  });

  it("keeps no price change when the linked template cannot be updated", async () => {
    const before = await ctx.prisma.subscriptionPriceVersion.count();
    const price = { effectiveFrom: "2026-12-01", amountMinor: "1200" };
    await ctx.prisma.$executeRawUnsafe("CREATE TRIGGER refuse_template BEFORE UPDATE ON expense_templates BEGIN SELECT RAISE(ABORT,'injected'); END");
    try {
      const failed = await post(priceVersions, price, "price-failure");
      expect(failed.status, JSON.stringify(failed.body)).toBeGreaterThanOrEqual(400);
      expect(await ctx.prisma.subscriptionPriceVersion.count()).toBe(before);
    } finally {
      await ctx.prisma.$executeRawUnsafe("DROP TRIGGER refuse_template");
    }
    await post(priceVersions, price, "price-failure").expect(201);
    expect(await ctx.prisma.subscriptionPriceVersion.count()).toBe(before + 1);
  });

  it("still knows the intent after expiry cleanup and a restart", async () => {
    const adjustment = commands[0]!;
    const before = await adjustment.count();
    await post("jobs/run", {}).expect((res) => { if (res.status >= 300) throw new Error(JSON.stringify(res.body)); });
    await ctx.app.close();
    ctx = await createTestAppOnExistingDb(ctx.tempDir, ctx.dbPath);
    const repeated = await post(adjustment.path, adjustment.body, "replay-0");
    expect(repeated.status, JSON.stringify(repeated.body)).toBeLessThan(300);
    expect(await ctx.prisma.balanceAdjustment.count()).toBe(before);
  }, 60_000);
});
