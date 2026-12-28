import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { activateAccount, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

interface Balance {
  participantId: string; openingBalanceMinor: string; periodShareMinor: string; contributionsMinor: string;
  closingBalanceMinor: string; recommendedContributionMinor: string; settlementsNetMinor: string;
  groupShortfallMinor: string; carryForwardCreditMinor: string;
}
interface Reconciliation {
  unmatchedFundingMinor: string;
  peerDebts: Array<{ fromParticipantId: string; toParticipantId: string; amountMinor: string }>;
  settlementCredits: Array<{ participantId: string; withParticipantId: string; amountMinor: string }>;
  participantBalances: Balance[];
}

/** AC-05: shortfalls, genuine peer debt, confirmation and carry-forward, read from the server's figures. */
describe("settlement reconciliation matrix", () => {
  let ctx: TestContext;
  const admin = { token: "", id: "" };
  const second = { token: "", id: "" };
  let absent = "";
  let group = "";

  const http = () => request(ctx.app.getHttpServer());
  const post = async (path: string, body: object, who = admin, status = 201) => {
    const res = await http().post(`/api/v1/${path}`).set("Authorization", `Bearer ${who.token}`).send(body);
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(status);
    return res.body;
  };
  const figures = async (periodKey: string) => (await http()
    .get(`/api/v1/groups/${group}/reconciliation?periodKey=${periodKey}`)
    .set("Authorization", `Bearer ${admin.token}`).expect(200)).body as Reconciliation;
  const of = (result: Reconciliation, id: string) => result.participantBalances.find((row) => row.participantId === id)!;
  const debts = (result: Reconciliation) =>
    result.peerDebts.map((debt) => [debt.fromParticipantId, debt.toParticipantId, debt.amountMinor]);
  const bill = (name: string, amount: string, date: string) =>
    post("expenses", { name, groupId: group, dueDate: date, finalAmountMinor: amount });
  const settle = (from: string, to: string, amount: string, who: { token: string; id: string }) =>
    post("settlements", { groupId: group, periodKey: "2026-10", fromParticipantId: from, toParticipantId: to, amountMinor: amount, settlementDate: "2026-10-20" }, who);

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Matrix fixture", adminDisplayName: "Admin One", adminUsername: "adminone",
      adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-10",
    }).expect(201);
    admin.token = init.body.accessToken;
    admin.id = init.body.user.participantId;
    group = init.body.sharedGroupId;
    const made = await post("users", { displayName: "Second", username: "second", roleKeyOrId: "member" });
    await activateAccount(ctx, { body: made }, "MemberPassword!2026");
    second.id = made.participantId;
    second.token = (await post("auth/login", { identifier: "second", password: "MemberPassword!2026" }, admin, 200)).accessToken;
    absent = (await post("participants", { displayName: "Without login" })).id;
    await http().patch(`/api/v1/groups/${group}`).set("Authorization", `Bearer ${admin.token}`)
      .send({ version: 1, memberParticipantIds: [admin.id, second.id] }).expect(200);
    await bill("Odd amount", "1001", "2026-10-05");
  }, 90_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("shows two underfunded participants as shortfalls and never as debt to each other", async () => {
    const result = await figures("2026-10");
    const shares = [admin.id, second.id].map((id) => BigInt(of(result, id).periodShareMinor));
    expect(shares[0]! + shares[1]!).toBe(1001n);
    for (const id of [admin.id, second.id]) {
      const row = of(result, id);
      expect(row.groupShortfallMinor).toBe(row.periodShareMinor);
      expect(row.recommendedContributionMinor).toBe(row.periodShareMinor);
    }
    expect(debts(result)).toEqual([]);
  });

  it("reports a bill paid by one person as unmatched funding until the cover is stated", async () => {
    const expense = await ctx.prisma.expense.findFirstOrThrow();
    await post(`expenses/${expense.id}/payments`, { amountMinor: "1001", paymentDate: "2026-10-06", payerParticipantId: admin.id });
    let result = await figures("2026-10");
    expect(result.unmatchedFundingMinor).toBe("1001");
    expect(debts(result)).toEqual([]);

    await post("contributions/coverage", { groupId: group, periodKey: "2026-10", coveredByParticipantId: admin.id, coveredForParticipantId: second.id, amountMinor: "500" });
    result = await figures("2026-10");
    expect(debts(result)).toEqual([[second.id, admin.id, "500"]]);
  });

  it("moves a debt only when the receiver confirms, by the same amount on both sides", async () => {
    const pending = await settle(second.id, admin.id, "200", second);
    expect(pending.status).toBe("PENDING");
    expect(debts(await figures("2026-10"))).toEqual([[second.id, admin.id, "500"]]);
    await post(`settlements/${pending.id}/approve`, {}, second, 403);
    await post(`settlements/${pending.id}/approve`, {}, admin, 200);
    let result = await figures("2026-10");
    expect(debts(result)).toEqual([[second.id, admin.id, "300"]]);
    expect([of(result, second.id).settlementsNetMinor, of(result, admin.id).settlementsNetMinor]).toEqual(["200", "-200"]);

    const refused = await settle(second.id, admin.id, "300", second);
    await post(`settlements/${refused.id}/reject`, {}, admin, 200);
    result = await figures("2026-10");
    expect(debts(result)).toEqual([[second.id, admin.id, "300"]]);
  });

  it("lets an administrator confirm for a receiver without sign-in, with a reason on record", async () => {
    // Somebody outside the group cannot be paid in it.
    expect((await post("settlements", { groupId: group, periodKey: "2026-10", fromParticipantId: second.id, toParticipantId: absent,
      amountMinor: "50", settlementDate: "2026-10-20" }, second, 400)).code).toBe("PARTICIPANT_NOT_IN_GROUP");
    await post(`groups/${group}/members`, { participantId: absent });
    const pending = await settle(second.id, absent, "50", second);
    await post(`settlements/${pending.id}/approve`, {}, admin, 400);
    await post(`settlements/${pending.id}/approve`, { reason: "Handed over in cash" }, admin, 200);
    const entry = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { entityId: pending.id, action: "APPROVE" } });
    expect(JSON.stringify(entry)).toContain("Handed over in cash");
    // Paid without a debt: a credit, not a debt the other way.
    const result = await figures("2026-10");
    expect(result.settlementCredits).toEqual([{ participantId: second.id, withParticipantId: absent, amountMinor: "50" }]);
    expect(debts(result)).toEqual([[second.id, admin.id, "300"]]);
    await ctx.prisma.groupMembership.updateMany({ where: { groupId: group, participantId: absent }, data: { status: "INACTIVE", validTo: "2026-10-31" } });
  });

  it("carries a shortfall and a credit into the next month and applies them there", async () => {
    await post("contributions", { groupId: group, participantId: admin.id, periodKey: "2026-10", amountMinor: "100", contributionDate: "2026-10-07" });
    await post("contributions", { groupId: group, participantId: second.id, periodKey: "2026-10", amountMinor: "900", contributionDate: "2026-10-07" });
    const closing = await figures("2026-10");
    const short = BigInt(of(closing, admin.id).closingBalanceMinor);
    const credit = BigInt(of(closing, second.id).closingBalanceMinor);
    expect(short).toBe(100n - 500n - BigInt(of(closing, admin.id).periodShareMinor)); // covered 500 for the other
    expect(credit).toBe(900n + 500n - BigInt(of(closing, second.id).periodShareMinor));
    expect(short < 0n && credit > 0n).toBe(true);

    await post("periods/2026-10/close", { acknowledgeWarnings: true }, admin, 200);
    await post("periods/open", { periodKey: "2026-11" });
    await bill("Next month", "600", "2026-11-05");
    const next = await figures("2026-11");
    expect(of(next, admin.id).openingBalanceMinor).toBe(short.toString());
    expect(of(next, second.id).openingBalanceMinor).toBe(credit.toString());
    expect(of(next, admin.id).recommendedContributionMinor).toBe((300n - short).toString());
    expect(of(next, second.id).recommendedContributionMinor).toBe("0");
    expect(of(next, second.id).carryForwardCreditMinor).toBe((credit - 300n).toString());
  });

  it("keeps a debt from a closed month until it is settled, without rewriting the statement", async () => {
    const statement = () => ctx.prisma.periodRevision.findMany({ orderBy: { createdAt: "asc" } });
    const closed = await statement();
    // Only the pair under test; an earlier case left a settlement to the third person.
    const owed = (result: Reconciliation) => debts(result).filter(([from, to]) => from === second.id && to === admin.id);
    expect(owed(await figures("2026-11"))).toEqual([[second.id, admin.id, "300"]]);
    expect(of(await figures("2026-11"), second.id).settlementsNetMinor).toBe("0");

    const settle11 = (amount: string) => post("settlements", {
      groupId: group, periodKey: "2026-11", fromParticipantId: second.id, toParticipantId: admin.id,
      amountMinor: amount, settlementDate: "2026-11-03",
    }, second);
    await post(`settlements/${(await settle11("100")).id}/approve`, {}, admin, 200);
    expect(owed(await figures("2026-11"))).toEqual([[second.id, admin.id, "200"]]);

    // A later correction of that settlement follows the debt into the following months.
    const first = await ctx.prisma.settlement.findFirstOrThrow({ where: { periodKey: "2026-11" } });
    await post("periods/2026-11/close", { acknowledgeWarnings: true }, admin, 200);
    await post("periods/open", { periodKey: "2026-12" });
    await post("transaction-corrections", {
      type: "SETTLEMENT", transactionId: first.id, correctedAmountMinor: "150",
      expectedCurrentAmountMinor: "100", reason: "Counted wrong", idempotencyKey: "matrix-debt-correction",
    });
    expect(owed(await figures("2026-12"))).toEqual([[second.id, admin.id, "150"]]);
    await post("periods/2026-12/close", { acknowledgeWarnings: true }, admin, 200);
    await post("periods/open", { periodKey: "2027-01" });
    expect(owed(await figures("2027-01"))).toEqual([[second.id, admin.id, "150"]]);

    // Earlier figures and stored statements are as they were.
    expect(owed(await figures("2026-10"))).toEqual([[second.id, admin.id, "300"]]);
    expect((await statement()).slice(0, closed.length)).toEqual(closed);
  });
});
