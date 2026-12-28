import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-share-password";

/** What somebody shares of their private finances ends with their account, and stays ended (B6). */
describe("private shares when an account is deactivated", () => {
  let ctx: TestContext; let householdId = ""; let shared = "";
  const token: Record<string, string> = {}; const user: Record<string, string> = {}; const person: Record<string, string> = {};
  const http = () => request(ctx.app.getHttpServer());
  const call = (who: string, method: "get" | "post" | "put" | "patch" | "delete", path: string, body?: object) => {
    const sent = http()[method](`/api/v1${path}`).set({ Authorization: `Bearer ${token[who]}` });
    return body ? sent.send(body) : sent;
  };
  const login = async (who: string) => { token[who] = (await http().post("/api/v1/auth/login").send({ identifier: who, password: PASSWORD }).expect(200)).body.accessToken; };
  const setActive = (who: string, isActive: boolean) => call("admin", "patch", `/users/${user[who]}/status`, { isActive });
  const share = (who: string, resourceType: string, resourceId?: string, target = "reader") => call(who, "post", "/access/private-shares", { targetUserId: user[target], resourceType, ...(resourceId ? { resourceId } : {}) });
  const add = async (who: string) => {
    const made = await call("admin", "post", "/users", { displayName: `Fixture ${who}`, username: who, roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, made, PASSWORD);
    user[who] = made.body.id; person[who] = made.body.participantId;
    await login(who);
  };
  /** An owner with one of everything that can be shared, shared with the reader. */
  const owner = async () => {
    const name = `owner_${randomUUID().slice(0, 8)}`;
    await add(name);
    const group = (await ctx.prisma.financialGroup.findFirstOrThrow({ where: { ownerParticipantId: person[name]! } })).id;
    const loan = (await call(name, "post", "/private-loans", { name: "Fixture debt", direction: "LENT", counterpartyName: "Fixture", initialPrincipalMinor: "1000", loanDate: "2026-12-01" }).expect(201)).body.id as string;
    await share(name, "PRIVATE_GROUP", group).expect(201);
    await share(name, "SALARY").expect(201);
    await share(name, "PRIVATE_LOAN", loan).expect(201);
    return { name, group, loan };
  };
  /** Which of the shared things the reader can see now. */
  const sees = async (o: { name: string; group: string; loan: string }) => [
    (await call("reader", "get", `/groups/${o.group}`)).status === 200,
    (await call("reader", "get", `/salaries/${person[o.name]}`)).status === 200,
    ((await call("reader", "get", "/private-loans").expect(200)).body.items as Array<{ id: string }>).some((row) => row.id === o.loan),
  ];
  const ALL = [true, true, true]; const NONE = [false, false, false];
  const open = (who: string) => ctx.prisma.accessGrant.count({ where: { grantedByUserId: user[who]!, revokedAt: null } });

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx))
      .send({ householdName: "Share Fixture", adminDisplayName: "Fixture admin", adminUsername: "admin", adminPassword: PASSWORD, initialPeriodKey: "2026-12" }).expect(201);
    token["admin"] = init.body.accessToken; user["admin"] = init.body.user.id;
    householdId = (await ctx.prisma.household.findFirstOrThrow()).id;
    await add("reader");
    shared = (await call("admin", "post", "/groups", { name: "Fixture shared", type: "SHARED", memberParticipantIds: [person["reader"]] }).expect(201)).body.id;
  }, 60_000);
  beforeEach(async () => { clearRequestLimit(ctx); await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } }); });
  afterAll(async () => { await ctx?.cleanup(); });

  it("ends every share at once, keeps the history, and brings none back with the account", async () => {
    const o = await owner();
    expect(await sees(o)).toEqual(ALL);
    await setActive(o.name, false).expect(200);
    expect(await sees(o)).toEqual(NONE);

    const rows = await ctx.prisma.accessGrant.findMany({ where: { grantedByUserId: user[o.name]! } });
    expect(rows.map((row) => row.revokedAt !== null)).toEqual(ALL);
    const history = await ctx.prisma.auditEvent.findMany({ where: { entityType: "private_share", action: "REVOKE", entityId: { in: rows.map((row) => row.id) } } });
    expect(history.map((event) => [event.actorUserId, (JSON.parse(event.metadataJson) as { because: string }).because])).toEqual(Array(3).fill([user["admin"], "OWNER_DEACTIVATED"]));
    expect(await ctx.prisma.securityEvent.count({ where: { eventType: "PRIVATE_RESOURCE_SHARE_REVOKED", targetUserId: user["reader"]!, actorUserId: user["admin"]! } })).toBeGreaterThanOrEqual(3);

    await setActive(o.name, true).expect(200);
    expect(await sees(o)).toEqual(NONE);
    // The owner may decide anew, and only for what they choose.
    await login(o.name);
    await share(o.name, "SALARY").expect(201);
    expect(await sees(o)).toEqual([false, true, false]);
  });

  it("does the same when the person is archived", async () => {
    const o = await owner();
    await call("admin", "post", `/participants/${person[o.name]}/archive`).expect((response) => expect(response.status).toBeLessThan(300));
    expect([await sees(o), await open(o.name)]).toEqual([NONE, 0]);
  });

  it("does not open shares that an earlier version left standing, before or after reactivation", async () => {
    const o = await owner();
    // As earlier versions left it: the account closed, and the shares untouched.
    await ctx.prisma.user.update({ where: { id: user[o.name]! }, data: { isActive: false, deactivatedAt: new Date() } });
    expect(await open(o.name)).toBe(3);
    expect(await sees(o)).toEqual(NONE);
    await setActive(o.name, true).expect(200);
    expect([await sees(o), await open(o.name)]).toEqual([NONE, 0]);
  });

  it("brings none back when the server command opens a closed administrator account", async () => {
    const o = await owner();
    await call("admin", "put", `/users/${user[o.name]}/roles`, { roleIdsOrKeys: ["admin"] }).expect((response) => expect(response.status).toBeLessThan(300));
    await ctx.prisma.user.update({ where: { id: user[o.name]! }, data: { isActive: false, deactivatedAt: new Date() } });
    const windows = process.platform === "win32"; const root = resolve(__dirname, "..");
    execFileSync(join(root, "node_modules", ".bin", windows ? "tsx.cmd" : "tsx"), [join(root, "src", "cli", "recover-admin.ts"), "--username", o.name], { cwd: root, encoding: "utf8", shell: windows, stdio: "pipe" });
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: user[o.name]! } })).isActive).toBe(true);
    expect([await sees(o), await open(o.name)]).toEqual([NONE, 0]);
  }, 60_000);

  it("ends requests that only the owner could have answered", async () => {
    const o = await owner();
    const asked = async (groupId: string) => (await call("reader", "post", "/access/requests", { groupId, module: "expenses", action: "read", reason: "Synthetic need" }).expect(201)).body.id as string;
    const [mine, other] = [await asked(o.group), await asked(shared)];
    await setActive(o.name, false).expect(200);
    const status = async (id: string) => (await ctx.prisma.accessRequest.findUniqueOrThrow({ where: { id } })).status;
    expect([await status(mine), await status(other)]).toEqual(["CANCELLED", "PENDING"]);
    await setActive(o.name, true).expect(200);
    await login(o.name);
    await call(o.name, "post", `/access/requests/${mine}/review`, { decision: "APPROVED" }).expect(409);
  });

  it("leaves nothing open when sharing and deactivation meet", async () => {
    for (let round = 0; round < 4; round++) {
      const o = await owner();
      await Promise.all([setActive(o.name, false), share(o.name, "SALARY"), share(o.name, "PRIVATE_AUDIT"), setActive(o.name, false), share(o.name, "PRIVATE_GROUP", o.group)]);
      if ((await ctx.prisma.user.findUniqueOrThrow({ where: { id: user[o.name]! } })).isActive) await setActive(o.name, false).expect(200);
      expect(await open(o.name)).toBe(0);
      await setActive(o.name, true).expect(200);
      expect(await sees(o)).toEqual(NONE);
    }
  });

  it("follows the account that shared, not the person, and ends when the account goes away", async () => {
    const o = await owner();
    // The person linked to another account, whichever way that came about: the old shares are not that account's.
    const spare = await owner();
    await ctx.prisma.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
    await ctx.prisma.user.update({ where: { id: user[o.name]! }, data: { participantId: "elsewhere" } });
    await ctx.prisma.user.update({ where: { id: user[spare.name]! }, data: { participantId: person[o.name]! } });
    expect(await sees(o)).toEqual(NONE);
    await ctx.prisma.user.update({ where: { id: user[spare.name]! }, data: { participantId: person[spare.name]! } });
    await ctx.prisma.user.update({ where: { id: user[o.name]! }, data: { participantId: person[o.name]! } });
    await ctx.prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON");

    // Somebody without any records can be deleted, and the shares they gave are ended, not left behind.
    await add("short_lived");
    await share("short_lived", "SALARY").expect(201);
    const group = await ctx.prisma.financialGroup.findFirst({ where: { ownerParticipantId: person["short_lived"]! } });
    if (group) { await ctx.prisma.groupMembership.deleteMany({ where: { groupId: group.id } }); await ctx.prisma.financialGroup.delete({ where: { id: group.id } }); }
    await call("admin", "delete", `/participants/${person["short_lived"]}`).expect(200);
    expect(await open("short_lived")).toBe(0);
  });

  it("does not touch shared groups, what was granted there, or what the person owes", async () => {
    const o = await owner();
    await call("admin", "post", `/groups/${shared}/members`, { participantId: person[o.name], role: "MANAGER" }).expect((response) => expect(response.status).toBeLessThan(300));
    const granted = await ctx.prisma.accessGrant.create({ data: { householdId, userId: user["reader"]!, groupId: shared, module: "loans", action: "read", grantedByUserId: user[o.name]! } });
    const rule = (await call("admin", "post", "/allocation-rules", { name: "Fixture split", method: "EQUAL", groupId: shared }).expect(201)).body.id as string;
    const expense = await call("admin", "post", "/expenses", { name: "Fixture bill", groupId: shared, allocationRuleId: rule, dueDate: "2026-12-10", finalAmountMinor: "3000" }).expect(201);
    const shares = () => ctx.prisma.expenseAllocation.findMany({ where: { expenseId: expense.body.id }, orderBy: { id: "asc" } });
    const before = await shares();
    expect(before.some((row) => row.participantId === person[o.name])).toBe(true);
    await setActive(o.name, false).expect(200);
    expect(await shares()).toEqual(before);
    expect((await ctx.prisma.groupMembership.findFirstOrThrow({ where: { groupId: shared, participantId: person[o.name]! } })).status).toBe("ACTIVE");
    expect((await ctx.prisma.accessGrant.findUniqueOrThrow({ where: { id: granted.id } })).revokedAt).toBeNull();
    // Somebody else's shares go on.
    const other = await owner();
    expect(await sees(other)).toEqual(ALL);
  });
});
