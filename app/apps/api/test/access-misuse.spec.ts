/**
 * The access rules used the way an attacker would: every shape of grant, request and event, tried
 * by every role against data it must not reach. Synthetic household; no real names or amounts.
 */
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GROUP_MODULES } from "../src/modules/authorization/authorization.service";
import { mayReadAuditEvent, type AuditScope } from "../src/modules/audit/audit.controller";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
type Who = "admin" | "member" | "other" | "viewer" | "manager" | "admin2";

describe("access rules under misuse", () => {
  let ctx: TestContext;
  const token = {} as Record<Who, string>;
  const user = {} as Record<Who, string>;
  const person = {} as Record<Who, string>;
  const ownGroup = {} as Record<Who, string>;
  let household = "";
  let shared = "";
  let managed = "";
  let salaryVersions = 0;

  const call = (who: Who, method: "get" | "post" | "delete" | "patch" | "put", path: string, body?: object) => {
    const req = request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[who]}`);
    return body ? req.send(body) : req;
  };
  /** Everything of `other` that nobody else may read. */
  const privateReads = () => [
    `/salaries/${person.other}`, `/groups/${ownGroup.other}`, `/expenses?groupId=${ownGroup.other}`,
    `/dashboard?periodKey=2026-12&groupId=${ownGroup.other}`,
  ];
  const expectNoAccess = async (who: Who, note: string) => {
    for (const path of privateReads()) {
      const answer = await call(who, "get", path);
      expect([403, 404], `${note}: ${who} GET ${path}`).toContain(answer.status);
      expect(JSON.stringify(answer.body), `${note}: ${who} GET ${path}`).not.toMatch(/71234500|Private notebook/);
    }
    expect((await call(who, "post", `/salaries/${person.other}/versions`, {
      validFrom: "2026-12-01", inputBasis: "ANNUAL", inputAmountMinor: "100", taxPercentBps: 3000, adminConfirmed: true,
    })).status, note).toBe(403);
    const audit = JSON.stringify((await call(who, "get", "/audit?pageSize=200")).body);
    expect(audit, note).not.toMatch(/71234500|Private notebook|Private rule/);
    for (const path of ["/credit-cards", "/private-loans"]) {
      expect(JSON.stringify((await call(who, "get", path)).body), `${note}: ${who} ${path}`).not.toMatch(/Private (card|debt)/);
    }
  };
  const dropGrants = () => ctx.prisma.accessGrant.deleteMany({});

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Misuse fixture", adminDisplayName: "Synthetic Admin", adminUsername: "admin_fixture",
      adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
    token.admin = init.body.accessToken; user.admin = init.body.user.id; person.admin = init.body.user.participantId;
    shared = init.body.sharedGroupId;
    household = (await ctx.prisma.household.findFirstOrThrow()).id;
    for (const [who, role] of [["member", "member"], ["other", "member"], ["viewer", "viewer"], ["manager", "group_manager"], ["admin2", "admin"]] as const) {
      const created = await call("admin", "post", "/users", { displayName: `Synthetic ${who}`, username: `${who}_fixture`, roleKeyOrId: role }).expect(201);
      await activateAccount(ctx, created, PASSWORD);
      user[who] = created.body.id; person[who] = created.body.participantId;
      token[who] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: `${who}_fixture`, password: PASSWORD }).expect(200)).body.accessToken;
      ownGroup[who] = (await call(who, "get", "/groups").expect(200)).body.items.find((g: { type: string }) => g.type === "PRIVATE").id;
    }
    managed = (await call("manager", "post", "/groups", { name: "Managed fixture", type: "SHARED", memberParticipantIds: [person.manager] }).expect(201)).body.id;
    await call("other", "post", `/salaries/${person.other}/versions`, { validFrom: "2026-01-01", inputBasis: "ANNUAL", inputAmountMinor: "71234500", taxPercentBps: 3000 }).expect(201);
    await call("other", "post", "/expenses", { name: "Private notebook", groupId: ownGroup.other, dueDate: "2026-12-10", finalAmountMinor: "4200" }).expect(201);
    await call("other", "post", "/allocation-rules", { name: "Private rule", method: "EQUAL", groupId: ownGroup.other }).expect(201);
    await call("other", "post", "/credit-cards", { name: "Private card", creditLimitMinor: "100000" }).expect(201);
    await call("other", "post", "/private-loans", { name: "Private debt", direction: "LENT", counterpartyName: "Private debt friend", initialPrincipalMinor: "5000", loanDate: "2026-12-01" }).expect(201);
    salaryVersions = await ctx.prisma.salaryVersion.count();
  }, 60000);
  afterAll(async () => {
    // Nothing tried in this file changed another person's salary.
    expect(await ctx.prisma.salaryVersion.count()).toBe(salaryVersions);
    await ctx.cleanup();
  });

  it("starts with every private record closed to everyone else", async () => {
    for (const who of ["admin", "member", "viewer", "manager", "admin2"] as const) await expectNoAccess(who, "baseline");
  });

  it("refuses every grant that reaches private data, all areas, oneself or an administrator", async () => {
    const shapes = (to: string) => {
      const modules = ["*", "salaries", "credit_cards", "private_loans", "audit", "expenses", "participants", "access", "users", "nonsense"];
      const targets = [{}, { groupId: ownGroup.member }, { groupId: ownGroup.other }, { groupId: shared }, { groupId: managed },
        { groupId: ownGroup.member, objectId: person.other }, { objectType: "PARTICIPANT_SALARY", objectId: person.other },
        { groupId: ownGroup.manager, objectType: "PARTICIPANT_AUDIT", objectId: person.other }];
      return modules.flatMap((module) => ["*", "read", "write"].flatMap((action) => targets.map((target) => ({ userId: to, module, action, effect: "ALLOW", ...target }))));
    };
    // A member, a viewer and a group manager, helping themselves or each other.
    for (const [who, to] of [["member", "member"], ["viewer", "viewer"], ["member", "viewer"]] as const) {
      const made: number[] = [];
      for (const shape of shapes(user[to])) made.push((await call(who, "post", "/access/grants", shape)).status);
      const allowed = shapes(user[to]).filter((_, index) => made[index] === 201);
      // Only reading one named area of one's own private group may be given, and only to someone else.
      expect(allowed.every((g) => who !== to && "groupId" in g && g.groupId === ownGroup.member && !("objectId" in g) && g.action === "read" && GROUP_MODULES.has(g.module)), `${who} to ${to}`).toBe(true);
      await expectNoAccess(to, `${who} granting ${to}`);
      await dropGrants();
    }
    // Administrators have no silent way in either, alone or together.
    for (const [who, to] of [["admin", "admin"], ["admin", "admin2"], ["admin", "member"]] as const) {
      for (const shape of shapes(user[to])) {
        const status = (await call(who, "post", "/access/grants", shape)).status;
        if (who === to || shape.module === "*" || shape.action === "*" || "objectId" in shape || ["salaries", "credit_cards", "private_loans"].includes(shape.module) ||
          ("groupId" in shape && (shape.groupId === ownGroup.other || shape.groupId === ownGroup.member))) expect(status, JSON.stringify(shape)).not.toBe(201);
      }
      await expectNoAccess(to, `${who} granting ${to}`);
      await dropGrants();
    }
  }, 120000);

  it("lets a group manager grant one area of a managed shared group, and nothing beyond it", async () => {
    await call("member", "get", `/expenses?groupId=${managed}`).expect(403);
    const grant = await call("manager", "post", "/access/grants", { userId: user.member, groupId: managed, module: "expenses", action: "read", effect: "ALLOW" }).expect(201);
    await call("member", "get", `/expenses?groupId=${managed}`).expect(200);
    await call("member", "post", "/expenses", { name: "No", groupId: managed, dueDate: "2026-12-10", finalAmountMinor: "1" }).expect(403);
    await call("member", "post", "/participants", { displayName: "Extra" }).expect(403);
    await call("manager", "post", "/access/grants", { userId: user.member, groupId: shared, module: "expenses", action: "read", effect: "ALLOW" }).expect(403);
    await call("member", "delete", `/access/grants/${grant.body.id}`).expect(403);
    await call("manager", "delete", `/access/grants/${grant.body.id}`).expect(200);
    await call("member", "get", `/expenses?groupId=${managed}`).expect(403);
    await call("manager", "post", "/access/grants", { userId: user.member, groupId: managed, module: "expenses", action: "read", effect: "ALLOW", expiresAt: "2020-01-01" }).expect(400);
    await call("manager", "post", "/access/grants", { userId: "missing", groupId: managed, module: "expenses", action: "read", effect: "ALLOW" }).expect(404);
  });

  it("limits a denial to its group and never lets one stop an administrator", async () => {
    for (const who of ["member", "manager", "admin2"] as const) {
      expect((await call(who, "post", "/access/grants", { userId: user.admin, groupId: ownGroup[who], module: "expenses", action: "read", effect: "DENY" })).status).toBe(403);
    }
    // Such rows may exist from before. They must not work.
    await ctx.prisma.accessGrant.createMany({ data: [
      { householdId: household, userId: user.admin, module: "*", action: "*", effect: "DENY", groupId: ownGroup.member, grantedByUserId: user.member },
      { householdId: household, userId: user.admin, module: "*", action: "*", effect: "DENY", grantedByUserId: user.member },
      { householdId: household, userId: user.viewer, module: "*", action: "*", effect: "DENY", groupId: ownGroup.member, grantedByUserId: user.member },
    ] });
    for (const path of ["/periods", "/expenses", `/groups/${shared}`, "/dashboard?periodKey=2026-12"]) await call("admin", "get", path).expect(200);
    await call("viewer", "get", "/expenses").expect(200);
    await dropGrants();
  });

  it("ignores grants left behind by the earlier rules", async () => {
    const rows = [
      { module: "*", action: "*", groupId: ownGroup.member, objectId: person.other },
      { module: "*", action: "*", objectId: person.other },
      { module: "*", action: "*" },
      { module: "salaries", action: "*", objectId: person.other, objectType: "PARTICIPANT_SALARY" },
      { module: "audit", action: "read", groupId: ownGroup.member, objectId: person.other, objectType: "PARTICIPANT_AUDIT" },
      { module: "credit_cards", action: "read", objectType: "CREDIT_CARD", objectId: (await ctx.prisma.creditCard.findFirstOrThrow({ where: { name: "Private card" } })).id },
      { module: "private_loans", action: "read", objectType: "PRIVATE_LOAN", objectId: (await ctx.prisma.privateLoan.findFirstOrThrow()).id },
      { module: "*", action: "*", groupId: ownGroup.other },
    ];
    for (const grantedBy of ["member", "admin"] as const) {
      for (const to of ["member", "admin", "viewer"] as const) {
        await ctx.prisma.accessGrant.createMany({ data: rows.map((row) => ({ ...row, householdId: household, userId: user[to], effect: "ALLOW", grantedByUserId: user[grantedBy] })) });
        await expectNoAccess(to, `left by ${grantedBy}`);
        await dropGrants();
      }
    }
  }, 60000);

  it("honours the owner's own share, for reading only and until it ends", async () => {
    const share = await call("other", "post", "/access/private-shares", { targetUserId: user.member, resourceType: "SALARY" }).expect(201);
    expect((await call("member", "get", `/salaries/${person.other}`).expect(200)).text).toContain("71234500");
    await call("member", "post", `/salaries/${person.other}/versions`, { validFrom: "2026-12-01", inputBasis: "ANNUAL", inputAmountMinor: "100", taxPercentBps: 3000 }).expect(403);
    await call("member", "get", `/groups/${ownGroup.other}`).expect(403);
    await ctx.prisma.accessGrant.update({ where: { id: share.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await call("member", "get", `/salaries/${person.other}`).expect(403);
    const group = await call("other", "post", "/access/private-shares", { targetUserId: user.member, resourceType: "PRIVATE_GROUP", resourceId: ownGroup.other }).expect(201);
    await call("member", "get", `/groups/${ownGroup.other}`).expect(200);
    await call("member", "post", "/expenses", { name: "No", groupId: ownGroup.other, dueDate: "2026-12-10", finalAmountMinor: "1" }).expect(403);
    await call("other", "delete", `/access/private-shares/${group.body.id}`).expect(200);
    await expectNoAccess("member", "after revocation");
    await dropGrants();
  });

  it("requires someone else, with authority over the group, to approve a request", async () => {
    const ask = async (who: Who, body: object) => (await call(who, "post", "/access/requests", { reason: "Synthetic need", ...body })).body.id as string;
    for (const body of [{ module: "*", action: "*" }, { module: "*", action: "read", groupId: ownGroup.member }, { module: "salaries", action: "read" }, { module: "users", action: "write" }]) {
      expect((await call("member", "post", "/access/requests", { reason: "Synthetic need", ...body })).status).toBe(400);
    }
    const own = await ask("member", { module: "expenses", action: "read", groupId: ownGroup.member });
    expect((await call("member", "post", `/access/requests/${own}/review`, { decision: "APPROVED" }).expect(403)).body.code).toBe("SELF_APPROVAL_FORBIDDEN");
    const adminOwn = await ask("admin", { module: "expenses", action: "read", groupId: managed });
    await call("admin", "post", `/access/requests/${adminOwn}/review`, { decision: "APPROVED" }).expect(403);
    // An administrator cannot open someone's private group by approving a request for it.
    const intoPrivate = await ask("admin2", { module: "expenses", action: "read", groupId: ownGroup.other });
    await call("admin", "post", `/access/requests/${intoPrivate}/review`, { decision: "APPROVED" }).expect(403);
    await call("other", "post", `/access/requests/${intoPrivate}/review`, { decision: "REJECTED" }).expect(200);
    // Requests stored before these rules are judged by them too.
    const old = await ctx.prisma.accessRequest.create({ data: { householdId: household, requesterUserId: user.member, module: "*", action: "*", reason: "Old", groupId: null } });
    await call("admin", "post", `/access/requests/${old.id}/review`, { decision: "APPROVED" }).expect(400);
    expect(await ctx.prisma.accessGrant.count()).toBe(0);
    const proper = await ask("member", { module: "expenses", action: "read", groupId: managed });
    await call("member", "post", `/access/requests/${proper}/review`, { decision: "APPROVED" }).expect(403);
    const reviews = await Promise.all([1, 2].map(() => call("manager", "post", `/access/requests/${proper}/review`, { decision: "APPROVED" })));
    expect(reviews.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ctx.prisma.accessGrant.count()).toBe(1);
    await dropGrants();
  });

  it("asks for a renewed sign-in before access changes, and lets the affected person end temporary access", async () => {
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date(Date.now() - 3600_000) } });
    for (const [method, path, body] of [["post", "/access/grants", { userId: user.member, module: "periods", action: "read", effect: "ALLOW" }],
      ["post", "/roles", { key: "helper", name: "Helper", grants: [] }], ["put", `/users/${user.member}/roles`, { roleIdsOrKeys: ["admin"] }],
      ["post", "/access/temporary-admin", { targetParticipantId: person.other, reason: "Synthetic support", durationMinutes: 30 }]] as const) {
      expect((await call("admin", method, path, body)).body.code, path).toBe("REAUTH_REQUIRED");
    }
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
    const temporary = await call("admin", "post", "/access/temporary-admin", { targetParticipantId: person.other, reason: "Synthetic support", durationMinutes: 30 }).expect(201);
    await expectNoAccess("admin", "before the owner approves");
    await call("other", "post", `/access/temporary-admin/${temporary.body.id}/review`, { decision: "APPROVED" }).expect(200);
    await call("admin", "get", `/salaries/${person.other}`).expect(200);
    await call("admin", "post", `/salaries/${person.other}/versions`, { validFrom: "2026-12-01", inputBasis: "ANNUAL", inputAmountMinor: "100", taxPercentBps: 3000, adminConfirmed: true }).expect(403);
    const seen = JSON.stringify((await call("other", "get", "/security-events").expect(200)).body);
    expect(seen).toContain("TEMPORARY_ADMIN_ACCESS_REQUESTED");
    await call("member", "delete", `/access/temporary-admin/${temporary.body.id}`).expect(403);
    await call("other", "delete", `/access/temporary-admin/${temporary.body.id}`).expect(200);
    await expectNoAccess("admin", "after the owner ended it");
  });

  it("keeps household administration from everyone without the administrator role", async () => {
    for (const who of ["member", "viewer", "manager"] as const) {
      for (const [method, path, body] of [
        ["post", "/roles", { key: "helper", name: "Helper", grants: [{ module: "*", action: "*" }] }],
        ["put", `/users/${user[who]}/roles`, { roleIdsOrKeys: ["admin"] }],
        ["post", "/access/temporary-admin", { targetParticipantId: person.other, reason: "Synthetic support", durationMinutes: 30 }],
        ["patch", `/users/${user.admin}/status`, { isActive: false }],
        ["patch", "/household/settings", { currencySymbol: "$", version: 1 }],
        ["post", "/auth/password-reset/issue", { userId: user.other }],
      ] as const) {
        expect((await call(who, method, path, body)).status, `${who} ${path}`).toBe(403);
      }
    }
  });

  it("corrects only within the group and month of the record", async () => {
    const equal = await call("manager", "post", "/allocation-rules", { name: "Managed split", method: "EQUAL", groupId: managed }).expect(201);
    const mine = await call("manager", "post", "/expenses", { name: "Managed bill", groupId: managed, allocationRuleId: equal.body.id, dueDate: "2026-12-10", finalAmountMinor: "900" }).expect(201);
    await ctx.prisma.period.updateMany({ data: { status: "CLOSED" } });
    await ctx.prisma.period.create({ data: { householdId: household, periodKey: "2027-01", status: "OPEN" } });
    const correct = (who: Who, body: object) => call(who, "post", "/periods/2026-12/corrections", {
      referenceType: "EXPENSE", referenceId: mine.body.id, deltaMinor: "10", description: "Synthetic", reason: "Synthetic correction", ...body,
    });
    // Someone outside the group, naming their own group, an outsider or explicit shares.
    for (const body of [{ groupId: ownGroup.member }, { participantId: person.member }, { groupId: ownGroup.member, participantId: person.member },
      { groupId: ownGroup.member, explicitShares: [{ participantId: person.member, deltaMinor: "10" }] }]) {
      const answer = await correct("member", body);
      expect(answer.status).toBe(403);
      expect(JSON.stringify(answer.body)).not.toContain(person.manager);
    }
    expect((await correct("manager", { groupId: ownGroup.manager })).body.code).toBe("CORRECTION_GROUP_MISMATCH");
    await correct("manager", {}).expect(201);
    // A correction in a private group stays out of everyone else's history.
    const notebook = await ctx.prisma.expense.findFirstOrThrow({ where: { name: "Private notebook" } });
    await correct("other", { referenceId: notebook.id, description: "Private notebook refund" }).expect(201);
    for (const who of ["admin", "member", "viewer", "manager"] as const) await expectNoAccess(who, "after a private correction");
    expect(JSON.stringify((await call("other", "get", "/audit?pageSize=200")).body)).toContain("Private notebook refund");
  });

  it("hides audit events by default, whatever module writes them", () => {
    const scope: AuditScope = { userId: "me", isAdmin: false, groups: new Set(["mine"]), participants: new Set(["me-p"]) };
    const sees = (event: object, as: Partial<AuditScope> = {}) => mayReadAuditEvent({
      module: "expenses", entityType: "x", entityId: "id", actorUserId: "someone", beforeJson: null, afterJson: null, metadataJson: "{}", ...event,
    }, { ...scope, ...as }, new Map([["general", null], ["theirs", "other"], ["ours", "mine"]]));
    const modules = [...GROUP_MODULES, "periods", "access", "household", "settings", "registers", "participants", "users", "profile", "a_module_added_later"];
    for (const module of modules.filter((name) => name !== "allocation_rules")) {
      expect(sees({ module, metadataJson: '{"groupId":"other"}' }, { isAdmin: true }), module).toBe(false);
      expect(sees({ module, metadataJson: '{"groupId":"mine"}' }), module).toBe(true);
      expect(sees({ module, afterJson: '{"groupId":"other"}' }), module).toBe(false);
    }
    for (const module of ["a_module_added_later", "expenses", "loans", "data", "users", "access"]) expect(sees({ module }), module).toBe(false);
    expect(sees({ module: "periods", entityType: "period" })).toBe(true);
    expect(sees({ module: "periods", entityType: "period_correction" }, { isAdmin: true })).toBe(false);
    expect(sees({ module: "salaries", metadataJson: '{"participantId":"them"}' }, { isAdmin: true })).toBe(false);
    expect(sees({ module: "salaries", metadataJson: '{"participantId":"me-p"}' })).toBe(true);
    // Events written before rules recorded their group.
    expect(sees({ module: "allocation_rules", entityType: "allocation_rule", entityId: "theirs" }, { isAdmin: true })).toBe(false);
    expect(sees({ module: "allocation_rules", entityType: "allocation_rule_version", afterJson: '{"allocationRuleId":"theirs"}' })).toBe(false);
    expect(sees({ module: "allocation_rules", entityType: "allocation_rule_version", afterJson: '{"allocationRuleId":"ours"}' })).toBe(true);
    expect(sees({ module: "allocation_rules", entityType: "allocation_rule", entityId: "general" })).toBe(true);
    expect(sees({ module: "allocation_rules", entityType: "allocation_rule", entityId: "unknown" })).toBe(false);
  });
});
