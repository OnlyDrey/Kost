/**
 * Whoever pays never confirms the repayment for the receiver (IVR-2, FR-042), whatever their role and
 * whether or not the receiver can sign in. Somebody else still may, with a reason. Synthetic household.
 */
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
const PERIOD = "2026-12";
type Who = "admin" | "admin2" | "manager" | "receiver" | "custom";
type Row = Record<string, string>;

describe("confirming a repayment", () => {
  let ctx: TestContext; let group = ""; let paper = "";
  const token = {} as Record<Who, string>; const person = {} as Record<Who, string>; const user = {} as Record<Who, string>;
  const call = (as: Who, method: "get" | "post" | "patch", path: string, body?: object) => {
    clearRequestLimit(ctx);
    return request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  };
  const login = async (as: Who, name = `${as}_fixture`) => {
    token[as] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: name, password: PASSWORD }).expect(200)).body.accessToken;
  };
  const owe = (from: string, to: string, amount: number) => ctx.prisma.coverageAttribution.create({
    data: { householdId, groupId: group, periodId, periodKey: PERIOD, coveredByParticipantId: to, coveredForParticipantId: from, amountMinor: BigInt(amount), createdByUserId: user.admin },
  });
  let householdId = ""; let periodId = "";
  const debt = async (from: string, to: string) => {
    const { peerDebts } = (await call("admin", "get", `/groups/${group}/reconciliation?periodKey=${PERIOD}`).expect(200)).body;
    return Number(peerDebts.find((d: Row) => d.fromParticipantId === from && d.toParticipantId === to)?.amountMinor ?? 0);
  };
  const pay = async (as: Who, from: string, to: string, amount: number) => (await call(as, "post", "/settlements", {
    groupId: group, periodKey: PERIOD, fromParticipantId: from, toParticipantId: to, amountMinor: String(amount), settlementDate: `${PERIOD}-20`,
  }).expect(201)).body as { id: string; status: string };
  const review = (as: Who, id: string, verb: "approve" | "reject" = "approve", reason: string | undefined = "Handed over in cash") => call(as, "post", `/settlements/${id}/${verb}`, { reason });
  const setLogin = (id: string, isActive: boolean) => call("admin", "patch", `/users/${id}/status`, { isActive });
  const refused = async (as: Who, id: string) => {
    const audits = await ctx.prisma.auditEvent.count({ where: { entityId: id, action: "APPROVE" } });
    const answer = await review(as, id);
    expect([answer.status, answer.body.code]).toEqual([403, "PAYER_CANNOT_CONFIRM"]);
    expect(await ctx.prisma.settlement.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "PENDING", approvedByUserId: null, approvedAt: null, version: 1 });
    expect(await ctx.prisma.auditEvent.count({ where: { entityId: id, action: "APPROVE" } })).toBe(audits);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Repayment fixture", adminDisplayName: "Fixture admin", adminUsername: "admin_fixture", adminPassword: PASSWORD, initialPeriodKey: PERIOD,
    }).expect(201);
    token.admin = init.body.accessToken; person.admin = init.body.user.participantId; user.admin = init.body.user.id; group = init.body.sharedGroupId;
    // A role of its own with everything a role can be given for settlements.
    await call("admin", "post", "/roles", { key: "settler", name: "Settler", grants: ["read", "write"].map((action) => ({ module: "settlements", action })) }).expect(201);
    for (const [name, role] of [["admin2", "admin"], ["manager", "member"], ["receiver", "member"], ["custom", "settler"]] as const) {
      const made = await call("admin", "post", "/users", { displayName: `Fixture ${name}`, username: `${name}_fixture`, roleKeyOrId: role }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      person[name] = made.body.participantId; user[name] = made.body.id;
      await call("admin", "post", `/groups/${group}/members`, { participantId: person[name], ...(name === "manager" ? { role: "MANAGER" } : {}) });
      await login(name);
    }
    paper = (await ctx.prisma.participant.create({ data: { householdId: (await ctx.prisma.household.findFirstOrThrow()).id, displayName: "Fixture without login" } })).id;
    await call("admin", "post", `/groups/${group}/members`, { participantId: paper }).expect(201);
    ({ id: householdId } = await ctx.prisma.household.findFirstOrThrow());
    ({ id: periodId } = await ctx.prisma.period.findFirstOrThrow());
    expect((await ctx.prisma.groupMembership.findFirstOrThrow({ where: { participantId: person.manager, groupId: group } })).role).toBe("MANAGER");
  }, 60000);
  beforeEach(async () => {
    await ctx.prisma.periodCorrection.deleteMany(); await ctx.prisma.settlement.deleteMany(); await ctx.prisma.coverageAttribution.deleteMany();
    await ctx.prisma.user.updateMany({ data: { isActive: true, deactivatedAt: null } });
    await login("receiver");
  });
  afterAll(() => ctx.cleanup());

  it("does not let the payer close the receiver's login, confirm, and open it again", async () => {
    await owe(person.admin, person.receiver, 50000);
    const { id } = await pay("admin", person.admin, person.receiver, 50000);
    await review("admin", id).expect(403);
    await setLogin(user.receiver, false).expect(200);
    await refused("admin", id);
    await setLogin(user.receiver, true).expect(200);
    await refused("admin", id);
    expect(await debt(person.admin, person.receiver)).toBe(50000);
    // The receiver decides, as before.
    await login("receiver");
    await call("receiver", "post", `/settlements/${id}/approve`, {}).expect(200);
    expect(await debt(person.admin, person.receiver)).toBe(0);
  });

  it.each(["admin", "manager"] as const)("does not let the payer confirm as %s for somebody who has no login", async (payer) => {
    await owe(person[payer], paper, 700);
    const { id } = await pay(payer, person[payer], paper, 700);
    await refused(payer, id);
    expect(await debt(person[payer], paper)).toBe(700);
    // Somebody else with the right to do so confirms it, with a reason, and it is on record.
    const other = payer === "admin" ? "manager" : "admin";
    expect((await call(other, "post", `/settlements/${id}/approve`, {}).expect(400)).body.code).toBe("PROXY_REASON_REQUIRED");
    await review(other, id).expect(200);
    expect(await debt(person[payer], paper)).toBe(0);
    const event = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { entityId: id, action: "APPROVE" } });
    expect([event.actorUserId, event.reason, JSON.parse(event.metadataJson)]).toMatchObject([user[other], "Handed over in cash", { proxyApproval: true }]);
  });

  it("does not let it depend on who recorded the repayment", async () => {
    const { id, status } = await pay("admin2", person.admin, paper, 500);
    expect(status).toBe("PENDING");
    await refused("admin", id);
    await review("admin2", id).expect(200);
  });

  it("gives own permissions no more than that", async () => {
    const { id } = await pay("custom", person.custom, paper, 300);
    await refused("custom", id);
    const other = await pay("admin", person.admin, paper, 300);
    expect((await review("custom", other.id).expect(403)).body.code).toBe("PROXY_APPROVAL_FORBIDDEN");
    const active = await pay("admin", person.admin, person.receiver, 300);
    expect((await review("admin2", active.id).expect(403)).body.code).toBe("RECIPIENT_CONFIRMATION_REQUIRED");
    await request(ctx.app.getHttpServer()).post(`/api/v1/settlements/${id}/approve`).send({ reason: "No sign-in" }).expect(401);
  });

  it("judges the person, not the account", async () => {
    // The database allows one account per person. This is what would happen without that.
    const { sql } = (await ctx.prisma.$queryRawUnsafe<Array<{ sql: string }>>("SELECT sql FROM sqlite_master WHERE name = 'users_participant_id_key'"))[0]!;
    const own = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.admin2 } });
    await ctx.prisma.$executeRawUnsafe("DROP INDEX users_participant_id_key");
    try {
      await ctx.prisma.user.update({ where: { id: user.admin2 }, data: { participantId: person.admin } });
      const { id } = await pay("admin", person.admin, paper, 900);
      await refused("admin2", id);
    } finally {
      await ctx.prisma.user.update({ where: { id: user.admin2 }, data: { participantId: own.participantId } });
      await ctx.prisma.$executeRawUnsafe(sql);
    }
  });

  it("does not let the payer change a confirmed amount for the receiver either", async () => {
    const { id } = await pay("admin", person.admin, paper, 1000);
    await review("admin2", id).expect(200);
    const body = { type: "SETTLEMENT", transactionId: id, correctedAmountMinor: "5000" };
    const record = { ...body, reason: "Synthetic", expectedCurrentAmountMinor: "1000", idempotencyKey: "synthetic-correction" };
    for (const [path, sent] of [["/transaction-corrections/preview", body], ["/transaction-corrections", record]] as const) {
      const answer = await call("admin", "post", path, sent);
      expect([answer.status, answer.body.code], path).toEqual([403, "PAYER_CANNOT_CONFIRM"]);
    }
    expect(await ctx.prisma.periodCorrection.count()).toBe(0);
    await call("admin2", "post", "/transaction-corrections", { ...record, idempotencyKey: "synthetic-correction-2" }).expect(201);
  });

  it("holds while the login is closed at the same time", async () => {
    await owe(person.admin, person.receiver, 400);
    const { id } = await pay("admin", person.admin, person.receiver, 400);
    const [, ...answers] = await Promise.all([setLogin(user.receiver, false), review("admin", id), review("admin", id), setLogin(user.receiver, true), review("admin", id)]);
    expect(answers.filter((_, i) => i !== 2).map((a) => a.body.code)).toEqual(Array(3).fill("PAYER_CANNOT_CONFIRM"));
    expect(await debt(person.admin, person.receiver)).toBe(400);
  });

  it("lets a payer call it off for somebody who has no login, which moves nothing", async () => {
    await owe(person.admin, paper, 600);
    const { id } = await pay("admin", person.admin, paper, 600);
    await review("admin", id, "reject").expect(200);
    expect(await debt(person.admin, paper)).toBe(600);
  });
});
