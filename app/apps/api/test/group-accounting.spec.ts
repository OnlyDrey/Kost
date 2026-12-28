/**
 * The examples in docs/backend/group-accounting.md through the HTTP API, across months.
 * Synthetic household; no real names or amounts.
 */
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { nextPeriodKey } from "../src/domain/dates";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";

describe("group accounting", () => {
  let ctx: TestContext | null = null;
  let period = "2026-12";
  let group = "";
  const token: Record<"a" | "b" | "c", string> = { a: "", b: "", c: "" };
  const who: Record<"a" | "b" | "c", string> = { a: "", b: "", c: "" };
  const call = (as: "a" | "b" | "c", method: "get" | "post" | "patch", path: string, body?: object) =>
    request(ctx!.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);

  /** Balances in the order a, b; what b owes a; what b has to their credit with a (negative: a owes b, a's credit). */
  const state = async (month = period) => {
    const body = (await call("a", "get", `/groups/${group}/reconciliation?periodKey=${month}`).expect(200)).body as {
      participantBalances: Array<{ participantId: string; closingBalanceMinor: string; recommendedContributionMinor: string }>;
      peerDebts: Array<{ fromParticipantId: string; toParticipantId: string; amountMinor: string }>;
      settlementCredits: Array<{ participantId: string; withParticipantId: string; amountMinor: string }>;
    };
    const balance = (id: string) => Number(body.participantBalances.find((b) => b.participantId === id)?.closingBalanceMinor ?? 0);
    for (const b of body.participantBalances) expect(Number(b.recommendedContributionMinor)).toBe(Math.max(0, -Number(b.closingBalanceMinor)));
    for (const item of [...body.peerDebts, ...body.settlementCredits]) expect(Number(item.amountMinor)).toBeGreaterThan(0);
    const between = (list: Array<{ amountMinor: string }>, one: string) => list.reduce((sum, d) => sum +
      (Object.values(d)[0] === one ? Number(d.amountMinor) : -Number(d.amountMinor)), 0);
    return { balances: [balance(who.a), balance(who.b)], bOwes: between(body.peerDebts, who.b), bCredit: between(body.settlementCredits, who.b) };
  };
  const bill = async (amount: number) => (await call("a", "post", "/expenses", { name: "Fixture bill", groupId: group, dueDate: `${period}-10`, finalAmountMinor: String(amount) }).expect(201)).body;
  const contribute = (as: "a" | "b", amount: number) => call(as, "post", "/contributions", { groupId: group, participantId: who[as], periodKey: period, amountMinor: String(amount), contributionDate: `${period}-10` }).expect(201);
  const cover = async (amount: number, by: "a" | "b" = "a") => (await call("a", "post", "/contributions/coverage", { groupId: group, periodKey: period,
    coveredByParticipantId: who[by], coveredForParticipantId: who[by === "a" ? "b" : "a"], amountMinor: String(amount), reason: "Fixture cover" }).expect(201)).body;
  /** The receiver records it, which confirms it at once. */
  const settle = async (from: "a" | "b", amount: number) => (await call(from === "a" ? "b" : "a", "post", "/settlements", { groupId: group, periodKey: period,
    fromParticipantId: who[from], toParticipantId: who[from === "a" ? "b" : "a"], amountMinor: String(amount), settlementDate: `${period}-20` }).expect(201)).body;
  const next = async () => {
    await call("a", "post", `/periods/${period}/close`, { acknowledgeWarnings: true }).expect(200);
    period = nextPeriodKey(period);
    await call("a", "post", "/periods/open", { periodKey: period }).expect(201);
  };

  beforeEach(async () => {
    await ctx?.cleanup();
    period = "2026-12";
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Accounting fixture", adminDisplayName: "Fixture A", adminUsername: "a_fixture", adminPassword: PASSWORD, initialPeriodKey: period,
    }).expect(201);
    token.a = init.body.accessToken; who.a = init.body.user.participantId; group = init.body.sharedGroupId;
    for (const name of ["b", "c"] as const) {
      const made = await call("a", "post", "/users", { displayName: `Fixture ${name}`, username: `${name}_fixture`, roleKeyOrId: "member" }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      who[name] = made.body.participantId;
      token[name] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: `${name}_fixture`, password: PASSWORD }).expect(200)).body.accessToken;
    }
    await ctx.prisma.groupMembership.deleteMany({ where: { groupId: group, participantId: { in: [who.b, who.c] } } });
    await call("a", "post", `/groups/${group}/members`, { participantId: who.b }).expect(201);
  }, 60000);
  afterAll(() => ctx!.cleanup());

  it("counts a cover once, from when it is recorded until long after it is repaid", async () => {
    await bill(1000); await contribute("a", 1000);
    expect(await state()).toEqual({ balances: [500, -500], bOwes: 0, bCredit: 0 });
    await cover(500);
    expect(await state()).toEqual({ balances: [0, 0], bOwes: 500, bCredit: 0 });
    await settle("b", 200);
    expect(await state()).toEqual({ balances: [0, 0], bOwes: 300, bCredit: 0 });
    await next();
    expect(await state()).toEqual({ balances: [0, 0], bOwes: 300, bCredit: 0 });
    await settle("b", 300);
    expect(await state()).toEqual({ balances: [0, 0], bOwes: 0, bCredit: 0 });
    await next(); await next();
    expect(await state()).toEqual({ balances: [0, 0], bOwes: 0, bCredit: 0 });
  });

  it("keeps an overpayment as a credit, uses it for the next cover, and carries the rest", async () => {
    await cover(1000);
    await settle("b", 1200);
    expect(await state()).toMatchObject({ bOwes: 0, bCredit: 200 });
    await next();
    expect(await state()).toMatchObject({ bOwes: 0, bCredit: 200 });
    await cover(150);
    expect(await state()).toMatchObject({ bOwes: 0, bCredit: 50 });
    const last = await cover(300);
    expect(await state()).toMatchObject({ bOwes: 250, bCredit: 0 });
    // Without the last cover the credit is there again.
    const back = (await call("a", "post", `/contributions/coverage/${last.id}/reverse`, { reason: "Recorded twice" }).expect(200)).body;
    expect(await state()).toMatchObject({ bOwes: 250, bCredit: 0 });
    await call("b", "post", `/contributions/coverage/proposals/${back.id}/confirm`, { version: 1 }).expect(200);
    expect(await state()).toMatchObject({ bOwes: 0, bCredit: 50 });
    await settle("a", 50);
    expect(await state()).toMatchObject({ bOwes: 0, bCredit: 0 });
  });

  it("keeps a credit apart from a debt in the other direction", async () => {
    // A owes B 100, and B pays A 40 by mistake: A owes the 100 and the 40.
    await cover(100, "b");
    await settle("b", 40);
    expect(await state()).toMatchObject({ bOwes: -100, bCredit: 40 });
    await settle("a", 140);
    expect(await state()).toMatchObject({ bOwes: 0, bCredit: 0 });
  });

  it("corrects an overpayment in the month it was made and in a later one", async () => {
    await cover(1000);
    const paid = await settle("b", 1200);
    const correct = (from: number, amount: number, key: string) => call("a", "post", "/transaction-corrections", {
      type: "SETTLEMENT", transactionId: paid.id, correctedAmountMinor: String(amount), expectedCurrentAmountMinor: String(from), reason: "Bank statement", idempotencyKey: key,
    });
    const answer = await correct(1200, 900, "fixture-settlement-1");
    expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300);
    expect(await state()).toMatchObject({ bOwes: 100, bCredit: 0 });
    await next();
    expect(await state()).toMatchObject({ bOwes: 100, bCredit: 0 });
    expect((await correct(900, 1100, "fixture-settlement-2")).status).toBeLessThan(300);
    expect(await state()).toMatchObject({ bOwes: 0, bCredit: 100 });
    expect(await state("2026-12")).toMatchObject({ bOwes: 100, bCredit: 0 });
  });

  it("takes a cover from a closed month back in the open one, once", async () => {
    await bill(1000); await contribute("a", 1000);
    const made = await cover(500);
    await settle("b", 500);
    await next();
    const reverse = () => call("a", "post", `/contributions/coverage/${made.id}/reverse`, { reason: "It was a gift" });
    const answers = await Promise.all([reverse(), reverse()]);
    expect(answers.map((r) => r.status)).toEqual([200, 200]);
    expect(answers[0]!.body.id).toBe(answers[1]!.body.id);
    expect(await state()).toEqual({ balances: [0, 0], bOwes: 0, bCredit: 0 });
    await call("b", "post", `/contributions/coverage/proposals/${answers[0]!.body.id}/confirm`, { version: 1 }).expect(200);
    expect(await state("2026-12")).toEqual({ balances: [0, 0], bOwes: 0, bCredit: 0 });
    expect(await state()).toEqual({ balances: [500, -500], bOwes: 0, bCredit: 500 });
    const listed = (await call("b", "get", `/contributions/coverage?groupId=${group}`).expect(200)).body.items;
    expect(listed.map((c: { reversesId: string | null; isReversed: boolean }) => [c.reversesId, c.isReversed])).toEqual([[made.id, false], [null, true]]);
    await call("c", "post", `/contributions/coverage/${made.id}/reverse`, { reason: "Not mine" }).expect(403);
    await call("a", "post", `/contributions/coverage/${made.id}:reversed/reverse`, { reason: "Back again" }).expect(404);
  });

  it("does not turn two shortfalls into a debt", async () => {
    await bill(1000);
    expect(await state()).toEqual({ balances: [-500, -500], bOwes: 0, bCredit: 0 });
  });

  it("takes a contribution back once, in its open month, and leaves one that belongs to a payment", async () => {
    await contribute("a", 1000);
    const made = (await call("a", "get", `/contributions?groupId=${group}`).expect(200)).body.items[0];
    const reverse = (as: "a" | "c", id: string) => call(as, "post", `/contributions/${id}/reverse`, { reason: "Recorded twice" });
    await reverse("c", made.id).expect(403);
    expect((await Promise.all([reverse("a", made.id), reverse("a", made.id)])).map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await state()).toEqual({ balances: [0, 0], bOwes: 0, bCredit: 0 });
    const expense = await bill(1000);
    await call("a", "post", `/expenses/${expense.id}/payments`, { amountMinor: "1000", paymentDate: `${period}-10`, payerParticipantId: who.a, creditAsContribution: true }).expect(201);
    const linked = (await call("a", "get", `/contributions?groupId=${group}`).expect(200)).body.items[0];
    expect((await reverse("a", linked.id)).body.code).toBe("CONTRIBUTION_FROM_PAYMENT");
    await contribute("b", 300);
    const old = (await call("a", "get", `/contributions?groupId=${group}`).expect(200)).body.items.find((c: { amountMinor: string }) => c.amountMinor === "300");
    await next();
    expect((await reverse("a", old.id)).body.code).toBe("PERIOD_NOT_OPEN");
  });

  it("leaves balances from before covers moved them alone", async () => {
    await bill(1000); await contribute("a", 1000); await cover(500); await settle("b", 500);
    await next();
    // The statement as an earlier version closed it.
    const revision = await ctx!.prisma.periodRevision.findFirstOrThrow({ where: { period: { periodKey: "2026-12" } } });
    const snapshot = JSON.parse(revision.snapshotJson);
    delete snapshot.coversInBalances;
    snapshot.groups[group].closingBalances = { [who.a]: "500", [who.b]: "-500" };
    await ctx!.prisma.periodRevision.update({ where: { id: revision.id }, data: { snapshotJson: JSON.stringify(snapshot) } });
    expect(await state("2026-12")).toEqual({ balances: [500, -500], bOwes: 0, bCredit: 0 });
    expect(await state()).toEqual({ balances: [500, -500], bOwes: 0, bCredit: 0 });
    // Reopened and closed again, the month follows the current rules and the open one follows it.
    await call("a", "post", "/periods/2026-12/reopen", { reason: "Synthetic correction" }).expect(200);
    await call("a", "post", "/periods/2026-12/close", { acknowledgeWarnings: true }).expect(200);
    expect(await state()).toEqual({ balances: [0, 0], bOwes: 0, bCredit: 0 });
  });

  it("reopens only the latest closed month, whose changes reach the open one", async () => {
    await bill(1000);
    await next();
    await bill(400);
    const december = await ctx!.prisma.expense.findFirstOrThrow({ where: { periodKey: "2026-12" } });
    await call("a", "post", "/periods/2026-12/corrections", { referenceType: "EXPENSE", referenceId: december.id, deltaMinor: "100", description: "Late", reason: "Late invoice" }).expect(201);
    await next();
    await call("a", "post", "/periods/2026-12/reopen", { reason: "Too far back" }).expect(409).expect((r) => expect(r.body.code).toBe("ONLY_LATEST_PERIOD_REOPENS"));
    // Two at once: one is reopened, the other is told.
    const both = await Promise.all([1, 2].map(() => call("a", "post", "/periods/2027-01/reopen", { reason: "Forgotten bill" })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ctx!.prisma.period.count({ where: { status: "OPEN" } })).toBe(1);
    const january = period; period = "2027-01"; await bill(600); period = january;
    await call("a", "post", "/periods/2027-01/close", { acknowledgeWarnings: true }).expect(200);
    expect((await state()).balances).toEqual([-1050, -1050]);
    expect((await state("2026-12")).balances).toEqual([-500, -500]);
    const revisions = await ctx!.prisma.periodRevision.findMany({ where: { period: { periodKey: "2027-01" } } });
    expect(revisions).toHaveLength(2);
  });

  it("does not change a bill whose correction is booked in a later month", async () => {
    const made = await bill(1000);
    await next();
    await call("a", "post", "/periods/2026-12/corrections", { referenceType: "EXPENSE", referenceId: made.id, deltaMinor: "100", description: "Late", reason: "Late invoice" }).expect(201);
    await call("a", "post", "/periods/2026-12/reopen", { reason: "Late invoice" }).expect(200);
    await call("a", "patch", `/expenses/${made.id}`, { finalAmountMinor: "1100", version: made.version }).expect(409).expect((r) => expect(r.body.code).toBe("EXPENSE_HAS_CORRECTIONS"));
    await call("a", "post", `/expenses/${made.id}/cancel`, { version: made.version }).expect(409);
    await call("a", "patch", `/expenses/${made.id}`, { name: "Renamed", version: made.version }).expect(200);
  });

  it("accepts only people of the group, and former members only for what is old", async () => {
    const made = await bill(1000);
    const refused = (path: string, body: object) => call("a", "post", path, body).expect(400).expect((r) => expect(r.body.code).toBe("PARTICIPANT_NOT_IN_GROUP"));
    const payment = (payer: string, date = "2026-12-12") => ({ amountMinor: "100", paymentDate: date, payerParticipantId: payer });
    const contribution = (id: string, date = "2026-12-12") => ({ groupId: group, participantId: id, periodKey: "2026-12", amountMinor: "100", contributionDate: date });
    await refused(`/expenses/${made.id}/payments`, payment(who.c));
    await refused("/contributions", contribution(who.c));
    await refused("/settlements", { groupId: group, periodKey: "2026-12", fromParticipantId: who.a, toParticipantId: who.c, amountMinor: "100", settlementDate: "2026-12-12" });
    await cover(300);
    await ctx!.prisma.groupMembership.updateMany({ where: { groupId: group, participantId: who.b }, data: { status: "INACTIVE", validTo: "2026-12-15" } });
    await call("a", "post", `/expenses/${made.id}/payments`, payment(who.b)).expect(201);
    await refused(`/expenses/${made.id}/payments`, payment(who.b, "2026-12-16"));
    await refused("/contributions", contribution(who.b, "2026-12-16"));
    await call("a", "post", "/settlements", { groupId: group, periodKey: "2026-12", fromParticipantId: who.b, toParticipantId: who.a, amountMinor: "300", settlementDate: "2026-12-20" }).expect(201);
    expect((await state()).bOwes).toBe(0);
  });
});
