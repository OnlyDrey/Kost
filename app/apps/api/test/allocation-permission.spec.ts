/**
 * Who may change how costs are shared (PD-IPA-07): a permission somebody gave, never membership
 * alone, and no way around it through groups, categories, refinancing, templates or old dates.
 */
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
type Who = "admin" | "member" | "keeper" | "viewer" | "manager" | "outsider";

describe("permission to change allocation rules", () => {
  let ctx: TestContext;
  const token = {} as Record<Who, string>;
  const user = {} as Record<Who, string>;
  const person = {} as Record<Who, string>;
  let shared = ""; let other = ""; let household = ""; let groupRule = ""; let otherRule = "";

  const call = (who: Who, method: "get" | "post" | "delete" | "patch", path: string, body?: object) => {
    const req = request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[who]}`);
    return body ? req.send(body) : req;
  };
  const rule = (name: string, groupId?: string) => ({ name, method: "EQUAL", ...(groupId ? { groupId } : {}) });
  const version = (effectiveFrom = "2027-01-01") => ({ effectiveFrom, method: "EQUAL" });
  const grant = (to: Who, groupId = shared) => ({ userId: user[to], groupId, module: "allocation_rules", action: "write", effect: "ALLOW" });

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Allocation fixture", adminDisplayName: "Synthetic Admin", adminUsername: "admin_fixture",
      adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
    token.admin = init.body.accessToken; user.admin = init.body.user.id; person.admin = init.body.user.participantId;
    shared = init.body.sharedGroupId;
    await call("admin", "post", "/roles", { key: "rule_keeper", name: "Rule keeper", grants: [
      { module: "allocation_rules", action: "write" }, { module: "allocation_rules", action: "read" }, { module: "groups", action: "read" },
    ] }).expect(201);
    for (const [who, role] of [["member", "member"], ["keeper", "rule_keeper"], ["viewer", "viewer"], ["manager", "group_manager"], ["outsider", "member"]] as const) {
      const created = await call("admin", "post", "/users", { displayName: `Synthetic ${who}`, username: `${who}_fixture`, roleKeyOrId: role }).expect(201);
      await activateAccount(ctx, created, PASSWORD);
      user[who] = created.body.id; person[who] = created.body.participantId;
      token[who] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: `${who}_fixture`, password: PASSWORD }).expect(200)).body.accessToken;
      if (who !== "outsider") await call("admin", "post", `/groups/${shared}/members`, { participantId: person[who] }).expect(201);
    }
    other = (await call("manager", "post", "/groups", { name: "Managed fixture", type: "SHARED", memberParticipantIds: [person.member] }).expect(201)).body.id;
    groupRule = (await call("admin", "post", "/allocation-rules", rule("Shared rule", shared)).expect(201)).body.id;
    otherRule = (await call("manager", "post", "/allocation-rules", rule("Managed rule", other)).expect(201)).body.id;
    household = (await ctx.prisma.allocationRule.findFirstOrThrow({ where: { groupId: null } })).id;
  }, 60000);
  afterAll(async () => { await ctx.cleanup(); });

  it("gives an ordinary member nothing, and an explicit role or grant only its own group", async () => {
    for (const who of ["member", "viewer", "outsider"] as const) {
      expect((await call(who, "post", "/allocation-rules", rule("No", shared))).status, who).toBe(403);
      expect([403, 404], who).toContain((await call(who, "post", `/allocation-rules/${groupRule}/versions`, version())).status);
    }
    expect((await call("member", "post", `/allocation-rules/${groupRule}/versions`, version())).body.code).toBe("ALLOCATION_CHANGE_FORBIDDEN");
    // A custom role counts in the groups its holder takes part in.
    await call("keeper", "post", `/allocation-rules/${groupRule}/versions`, version()).expect(201);
    await call("keeper", "post", "/allocation-rules", rule("No", other)).expect(403);
    await call("keeper", "post", `/allocation-rules/${otherRule}/versions`, version()).expect(404);
    // Nobody but an administrator changes the rules that every group uses.
    for (const who of ["member", "keeper", "viewer", "manager"] as const) {
      await call(who, "post", "/allocation-rules", rule("No")).expect(403);
      await call(who, "post", `/allocation-rules/${household}/versions`, version()).expect(403);
    }
    await call("admin", "post", `/allocation-rules/${household}/versions`, version()).expect(201);
  });

  it("follows a personal grant while it lasts, and records who made each change", async () => {
    const given = await call("admin", "post", "/access/grants", grant("member")).expect(201);
    const made = await call("member", "post", "/allocation-rules", rule("Granted rule", shared)).expect(201);
    await call("member", "post", `/allocation-rules/${otherRule}/versions`, version()).expect(403);
    await call("member", "post", "/allocation-rules", rule("No")).expect(403);
    const event = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { entityType: "allocation_rule", entityId: made.body.id } });
    expect(event).toMatchObject({ actorUserId: user.member, action: "CREATE" });

    const mine = await call("member", "get", "/allocation-rules").expect(200);
    expect(mine.body.writableGroupIds).toContain(shared);
    expect(mine.body.canCreateForHousehold).toBe(false);
    expect(mine.body.items.find((r: { id: string }) => r.id === household).canWrite).toBe(false);
    expect(mine.body.items.find((r: { id: string }) => r.id === groupRule).canWrite).toBe(true);

    await call("admin", "delete", `/access/grants/${given.body.id}`).expect(200);
    await call("member", "post", `/allocation-rules/${made.body.id}/versions`, version()).expect(403);
    await ctx.prisma.accessGrant.create({ data: {
      householdId: (await ctx.prisma.household.findFirstOrThrow()).id, userId: user.member, groupId: shared, module: "allocation_rules",
      action: "write", effect: "ALLOW", grantedByUserId: user.admin, expiresAt: new Date(Date.now() - 1000),
    } });
    await call("member", "post", `/allocation-rules/${made.body.id}/versions`, version()).expect(403);
  });

  it("cannot be raised by oneself, or by somebody who does not hold it", async () => {
    for (const who of ["member", "viewer", "keeper"] as const) {
      await call(who, "post", "/access/grants", grant(who)).expect(403);
      await call(who, "post", `/users/${user[who]}/roles`, { roleIdsOrKeys: ["admin"] }).expect((res) => expect([403, 404]).toContain(res.status));
      await call(who, "post", `/groups/${shared}/members`, { participantId: person[who], role: "MANAGER" }).expect(403);
    }
    // Being marked as the group's manager without the permission does not let a member give it away.
    await call("admin", "post", `/groups/${shared}/members`, { participantId: person.member, role: "MANAGER" }).expect(201);
    expect((await call("member", "post", "/access/grants", grant("outsider")).expect(403)).body.code).toBe("GRANT_EXCEEDS_OWN_ACCESS");
    await call("member", "post", "/allocation-rules", rule("No", shared)).expect(403);
    await call("admin", "post", `/groups/${shared}/members`, { participantId: person.member, role: "MEMBER" }).expect(201);
    // A request is only a wish until somebody else approves it.
    const wish = await call("member", "post", "/access/requests", { groupId: shared, module: "allocation_rules", action: "write", reason: "Fixture" }).expect(201);
    await call("member", "post", `/access/requests/${wish.body.id}/review`, { decision: "APPROVED" }).expect(403);
    await call("member", "post", "/allocation-rules", rule("No", shared)).expect(403);
    // Only those who may give access see what is in force in a group.
    await call("member", "get", `/access/grants?groupId=${shared}`).expect(403);
    await call("admin", "get", `/access/grants?groupId=${shared}`).expect(200);
  });

  it("closes the ways around it: group default, category default, refinancing and another group's rule", async () => {
    const categories = await call("manager", "post", "/registers/categories", { name: "Plain category" }).expect(201);
    await call("manager", "post", "/registers/categories", { name: "No", defaultAllocationRuleId: household }).expect(403);
    await call("manager", "patch", `/registers/categories/${categories.body.id}`, { version: 1, defaultAllocationRuleId: household }).expect(403);
    await call("manager", "patch", `/registers/categories/${categories.body.id}`, { version: 1, name: "Renamed" }).expect(200);
    await call("admin", "patch", `/registers/categories/${categories.body.id}`, { version: 2, defaultAllocationRuleId: groupRule }).expect(400);
    await call("admin", "patch", `/registers/categories/${categories.body.id}`, { version: 2, defaultAllocationRuleId: household }).expect(200);

    await call("admin", "post", "/roles", { key: "namer", name: "Group namer", grants: [
      { module: "groups", action: "write" }, { module: "groups", action: "read" }] }).expect(201);
    const before = await ctx.prisma.financialGroup.findUniqueOrThrow({ where: { id: shared } });
    await call("admin", "post", `/users/${user.keeper}/roles`, { roleIdsOrKeys: ["namer"] });
    await ctx.prisma.userRole.deleteMany({ where: { userId: user.keeper } });
    await ctx.prisma.userRole.create({ data: { userId: user.keeper, roleId: (await ctx.prisma.role.findFirstOrThrow({ where: { key: "namer" } })).id } });
    await call("keeper", "patch", `/groups/${shared}`, { version: before.version, defaultAllocationRuleId: groupRule }).expect(403);
    await call("keeper", "patch", `/groups/${shared}`, { version: before.version, name: "Renamed group" }).expect(200);

    const rules = await ctx.prisma.allocationRule.count();
    const refinance = { oldDebts: [{ label: "Old", amountMinor: "100000", ownershipBps: { [person.member]: 10000 } }], newLoanName: "Swapped", groupId: shared,
      repaymentModel: "ANNUITY", nominalRateBps: 400, startDate: "2027-01-01", remainingMonths: 12 };
    expect((await call("member", "post", "/loans/refinance", refinance)).body.code).toBe("ALLOCATION_CHANGE_FORBIDDEN");
    expect(await ctx.prisma.allocationRule.count()).toBe(rules);

    for (const [path, body] of [
      ["/expenses", { name: "No", groupId: shared, dueDate: "2026-12-10", finalAmountMinor: "100", allocationRuleId: otherRule }],
      ["/recurring-templates", { name: "No", groupId: shared, amountMinor: "100", recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 1, startDate: "2026-12-01", allocationRuleId: otherRule }],
      ["/subscriptions", { name: "No", groupId: shared, amountMinor: "100", startDate: "2026-12-01", allocationRuleId: otherRule }],
    ] as const) expect((await call("member", "post", path, body)).body.code, path).toBe("INVALID_ALLOCATION_RULE");
    // Choosing an existing rule for one's own bill is still an ordinary registration.
    await call("member", "post", "/expenses", { name: "Yes", groupId: shared, dueDate: "2026-12-10", finalAmountMinor: "100", allocationRuleId: groupRule }).expect(201);
  });

  it("lets everyone decide in their own private group, and only there", async () => {
    const own = (await call("member", "get", "/groups").expect(200)).body.items.find((g: { type: string }) => g.type === "PRIVATE").id;
    await call("member", "post", "/allocation-rules", rule("Mine", own)).expect(201);
    await call("admin", "post", "/allocation-rules", rule("Theirs", own)).expect(403);
    await call("manager", "post", "/allocation-rules", rule("Theirs", own)).expect(403);
  });

  it("never reaches into a closed month", async () => {
    const bill = await call("admin", "post", "/expenses", { name: "Shared bill", groupId: shared, dueDate: "2026-12-11", finalAmountMinor: "1000", allocationRuleId: groupRule }).expect(201);
    const shares = () => ctx.prisma.expenseAllocation.findMany({ where: { expenseId: bill.body.id }, orderBy: { participantId: "asc" } });
    const before = await shares();
    const month = await ctx.prisma.period.findFirstOrThrow({ where: { periodKey: "2026-12" } });
    await ctx.prisma.period.update({ where: { id: month.id }, data: { status: "CLOSED" } });
    const refused = await call("admin", "post", `/allocation-rules/${groupRule}/versions`, version("2026-12-01")).expect(409);
    expect(refused.body).toMatchObject({ code: "ALLOCATION_DATE_CLOSED", details: { lastClosedPeriod: "2026-12" } });
    await call("admin", "post", `/allocation-rules/${groupRule}/versions`, version("2027-01-01")).expect(201);
    expect(await shares()).toEqual(before);
    await ctx.prisma.period.update({ where: { id: month.id }, data: { status: "OPEN" } });
  });
});
