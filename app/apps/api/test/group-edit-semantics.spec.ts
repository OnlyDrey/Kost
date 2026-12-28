import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { activateAccount, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

interface Member { participantId: string; status: string; validFrom: string; validTo: string | null }
interface Group { id: string; version: number; memberships: Member[] }

/** Membership and default-rule edits: explicit, versioned and without rewriting history. */
describe("group edit semantics", () => {
  let ctx: TestContext;
  const admin = { token: "", id: "" };
  const second = { token: "", id: "" };
  const third = { token: "", id: "" };
  let group = "";

  const http = () => request(ctx.app.getHttpServer());
  const as = (who: { token: string }) => ({ Authorization: `Bearer ${who.token}` });
  const post = (path: string, body: object, who = admin) => http().post(`/api/v1/${path}`).set(as(who)).send(body);
  const patch = (body: object, who = admin) => http().patch(`/api/v1/groups/${group}`).set(as(who)).send(body);
  const current = async (): Promise<Group> =>
    ((await http().get("/api/v1/groups").set(as(admin)).expect(200)).body.items as Group[]).find((g) => g.id === group)!;
  const visibleExpenses = async (who: { token: string }, periodKey: string) =>
    ((await http().get(`/api/v1/expenses?periodKey=${periodKey}`).set(as(who)).expect(200)).body.items as Array<{ name: string }>)
      .map((row) => row.name);
  const shares = async (expenseId: string) =>
    (await ctx.prisma.expenseAllocation.findMany({ where: { expenseId }, orderBy: { participantId: "asc" } }))
      .map((row) => [row.participantId, row.shareMinor]);
  const addUser = async (name: string) => {
    const created = await post("users", {
      displayName: name, username: name.toLowerCase(), roleKeyOrId: "member",
    }).expect(201);
    await activateAccount(ctx, created, "MemberPassword!2026");
    const login = await http().post("/api/v1/auth/login")
      .send({ identifier: name.toLowerCase(), password: "MemberPassword!2026" }).expect(200);
    return { id: created.body.participantId as string, token: login.body.accessToken as string };
  };

  let closedExpense = "";

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Group fixture", adminDisplayName: "Admin One", adminUsername: "adminone",
      adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-10",
    }).expect(201);
    admin.token = init.body.accessToken;
    admin.id = init.body.user.participantId;
    group = init.body.sharedGroupId;
    Object.assign(second, await addUser("Second"));
    Object.assign(third, await addUser("Third"));
    await patch({ version: (await current()).version, memberParticipantIds: [admin.id, second.id] }).expect(200);
    closedExpense = (await post("expenses", {
      name: "Before the change", groupId: group, dueDate: "2026-10-05", finalAmountMinor: "1001",
    }).expect(201)).body.id;
  }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("adds and removes members as one versioned change that both sides see after reload", async () => {
    const before = await current();
    const closed = await shares(closedExpense);
    await post("periods/2026-10/close", { acknowledgeWarnings: true }).expect(200);
    const statement = (await http().get("/api/v1/periods/2026-10").set(as(admin)).expect(200)).body.revisions[0].snapshotJson;
    await post("periods/open", { periodKey: "2026-11" }).expect(201);
    await post("expenses", { name: "Shared now", groupId: group, dueDate: "2026-11-05", finalAmountMinor: "900" }).expect(201);
    expect(await visibleExpenses(third, "2026-11")).toEqual([]);

    await patch({ version: before.version, memberParticipantIds: [admin.id, third.id] }).expect(200);
    const after = await current();
    expect(after.version).toBe(before.version + 1);
    const member = (id: string) => after.memberships.find((m) => m.participantId === id)!;
    expect(member(second.id)).toMatchObject({ status: "INACTIVE", validTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(member(third.id)).toMatchObject({ status: "ACTIVE", validTo: null });
    expect(await visibleExpenses(third, "2026-11")).toContain("Shared now");
    // PD-07: a former member keeps read-only sight of their own share, and nothing registered afterwards.
    await post("expenses", { name: "After leaving", groupId: group, dueDate: "2026-11-07", finalAmountMinor: "600" }).expect(201);
    expect(await visibleExpenses(second, "2026-11")).toEqual(["Shared now"]);
    const kept = await ctx.prisma.expense.findFirstOrThrow({ where: { name: "Shared now" } });
    await post(`expenses/${kept.id}/payments`, {
      amountMinor: "100", paymentDate: "2026-11-06", payerParticipantId: second.id,
    }, second).expect(403);

    // History keeps the shares and the statement it was closed with.
    expect(await shares(closedExpense)).toEqual(closed);
    expect((await http().get("/api/v1/periods/2026-10").set(as(admin)).expect(200)).body.revisions[0].snapshotJson)
      .toBe(statement);
  });

  it("changes nothing for a stale version, an unavailable participant or a reader without rights", async () => {
    const before = await current();
    await patch({ version: before.version - 1, memberParticipantIds: [admin.id] }).expect(409);
    await patch({ version: before.version, name: "Renamed", memberParticipantIds: [admin.id, "no-such-participant"] }).expect(400);
    await patch({ version: before.version, memberParticipantIds: [third.id] }, third).expect(403);
    await post(`groups/${group}/members`, { participantId: third.id, role: "MANAGER" }, third).expect(403);
    await ctx.prisma.participant.update({ where: { id: second.id }, data: { isArchived: true } });
    await post(`groups/${group}/members`, { participantId: second.id }).expect(400);
    await patch({ version: before.version, memberParticipantIds: [admin.id, second.id] }).expect(400);
    await ctx.prisma.participant.update({ where: { id: second.id }, data: { isArchived: false } });
    expect(await current()).toEqual(before);
  });

  it("accepts only a default rule this group can use, and leaves existing shares alone", async () => {
    const own = await ctx.prisma.financialGroup.findFirstOrThrow({ where: { type: "PRIVATE", ownerParticipantId: admin.id } });
    const foreign = (await post("allocation-rules", {
      name: "Private only", scopeType: "GROUP", groupId: own.id, method: "EQUAL",
      members: [{ participantId: admin.id }],
    }).expect(201)).body.id as string;
    const version = (await current()).version;
    await patch({ version, defaultAllocationRuleId: foreign }).expect(400);
    await patch({ version, defaultAllocationRuleId: "no-such-rule" }).expect(400);

    const weighted = (await post("allocation-rules", {
      name: "Three to one", method: "WEIGHT",
      members: [{ participantId: admin.id, weight: "3" }, { participantId: third.id, weight: "1" }],
    }).expect(201)).body.id as string;
    const existing = (await ctx.prisma.expense.findFirstOrThrow({ where: { name: "Shared now" } })).id;
    const frozen = await shares(existing);
    await patch({ version, defaultAllocationRuleId: weighted }).expect(200);
    expect(await shares(existing)).toEqual(frozen);
    const next = (await post("expenses", {
      name: "After the rule", groupId: group, dueDate: "2026-11-08", finalAmountMinor: "1000",
    }).expect(201)).body.id as string;
    expect((await shares(next)).map(([, amount]) => amount).sort()).toEqual([250n, 750n]);
  });
});
