/**
 * Who opens a person's private finances to an administrator (IVR-5, PD-IPA-17 to PD-IPA-21): the
 * person themselves, or for somebody who never had an account a reason and an end. Synthetic household.
 */
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NotificationsAndJobsService } from "../src/modules/notifications/notifications.service";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
const SECRET_EMPLOYER = "Synthetic Secret Employer";
type Who = "admin" | "admin2" | "owner" | "member";
const OTHERS = ["admin2", "owner", "member"] as const;

describe("temporary access to private finances", () => {
  let ctx: TestContext; let serial = 0;
  const token = {} as Record<string, string>; const person = {} as Record<Who, string>; const user = {} as Record<Who, string>;
  const http = () => request(ctx.app.getHttpServer());
  const call = (as: string, method: "get" | "post" | "patch" | "put" | "delete", path: string, body?: object) => {
    clearRequestLimit(ctx);
    return http()[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  };
  const login = async (name: string) => {
    clearRequestLimit(ctx);
    token[name] = (await http().post("/api/v1/auth/login").send({ identifier: `${name}_fixture`, password: PASSWORD }).expect(200)).body.accessToken;
  };
  const ask = (target: string, extra: object = {}, as = "admin") => call(as, "post", "/access/temporary-admin", {
    targetParticipantId: target, reason: "Synthetic support", accessLevel: "READ", scopeModules: ["salaries"], durationMinutes: 30, ...extra,
  });
  const asked = async (extra: object = {}, target = person.owner, as = "admin") => (await ask(target, extra, as).expect(201)).body.id as string;
  const answer = (as: string, id: string, decision = "APPROVED") => call(as, "post", `/access/temporary-admin/${id}/review`, { decision });
  const reads = async (target = person.owner, as = "admin") => (await call(as, "get", `/salaries/${target}`)).status;
  const writes = async (target = person.owner, as = "admin") => (await call(as, "patch", `/salaries/${target}/profile`, { employerName: SECRET_EMPLOYER })).status;
  const activate = (isActive: boolean, who: Who = "owner") => call("admin", "patch", `/users/${user[who]}/status`, { isActive });
  const stored = (id: string) => ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id } });
  const open = (targetParticipantId = person.owner) => ctx.prisma.temporaryAdminAccess.count({ where: { targetParticipantId, revokedAt: null, endedReason: null, approvalStatus: { in: ["PENDING", "APPROVED", "EXCEPTION"] } } });
  const events = async (id: string) => (await ctx.prisma.auditEvent.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } })).map((event) => event.action);
  const refusals = (because: string) => ctx.prisma.securityEvent.count({ where: { eventType: "TEMPORARY_ADMIN_ACCESS_DENIED", metadataJson: { contains: because } } });
  /** Somebody without an account, with a salary that is theirs. */
  const child = async () => {
    const { id } = (await call("admin", "post", "/participants", { firstName: `Fixture child ${++serial}` }).expect(201)).body;
    return id as string;
  };
  const account = (participantId: string) => call("admin", "post", `/participants/${participantId}/account`, { username: `late${++serial}_fixture`, roleKeyOrId: "member" });

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Access fixture", adminDisplayName: "Fixture admin", adminUsername: "admin_fixture", adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
    token.admin = init.body.accessToken; person.admin = init.body.user.participantId; user.admin = init.body.user.id;
    for (const name of OTHERS) {
      const made = await call("admin", "post", "/users", { displayName: `Fixture ${name}`, username: `${name}_fixture`, roleKeyOrId: name.startsWith("admin") ? "admin" : "member" }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      person[name] = made.body.participantId; user[name] = made.body.id;
      await login(name);
    }
    expect(await writes(person.owner, "owner")).toBe(200);
  }, 60000);
  beforeEach(async () => {
    await ctx.prisma.temporaryAdminAccess.deleteMany(); await ctx.prisma.notification.deleteMany(); await ctx.prisma.securityEvent.deleteMany();
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
  });
  afterAll(() => ctx.cleanup());

  describe("for somebody with an active account", () => {
    it("opens nothing until the person approves, and tells them without details", async () => {
      const id = await asked();
      expect([await reads(), await writes()]).toEqual([403, 403]);
      const [notice] = (await call("owner", "get", "/notifications").expect(200)).body.items;
      expect([notice.type, notice.titleKey]).toEqual(["PRIVATE_ACCESS", "notifications.accessRequested"]);
      expect(JSON.stringify(notice)).not.toMatch(/Synthetic (support|Secret)|salar/);
      const [mine] = (await call("owner", "get", "/access/temporary-admin").expect(200)).body.items;
      expect(mine).toMatchObject({ id, state: "PENDING", accessLevel: "READ", scopeModules: ["salaries"], reason: "Synthetic support", durationMinutes: 30, administrator: { displayName: "Fixture admin" } });
      expect((await call("member", "get", "/access/temporary-admin").expect(200)).body.items).toEqual([]);

      const before = Date.now();
      await answer("owner", id).expect(200);
      expect([await reads(), await writes()]).toEqual([200, 403]);
      // The time runs from the approval, not from the request.
      const minutes = ((await stored(id)).expiresAt.getTime() - before) / 60_000;
      expect(minutes).toBeGreaterThan(29.9); expect(minutes).toBeLessThan(31);
      expect(await events(id)).toEqual(["REQUEST", "APPROVE"]);
    });

    it("is not approved by another administrator, one made for the purpose, a member or the one who asks", async () => {
      const id = await asked({ accessLevel: "WRITE" });
      // The original IVR-5: a new person with an administrator account, made by the one who asks.
      const made = await call("admin", "post", "/users", { displayName: "Fixture accomplice", username: "accomplice_fixture", roleKeyOrId: "admin" }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      await login("accomplice");
      for (const [as, code] of [["accomplice", "ACCESS_OWNER_ONLY"], ["admin2", "ACCESS_OWNER_ONLY"], ["member", "ACCESS_OWNER_ONLY"], ["admin", "SELF_APPROVAL_FORBIDDEN"]] as const) {
        for (const decision of ["APPROVED", "REJECTED"]) {
          const refused = await answer(as, id, decision);
          expect([refused.status, refused.body.code], as).toEqual([403, code]);
        }
      }
      expect(await stored(id)).toMatchObject({ approvalStatus: "PENDING", approvedByUserId: null, approvedAt: null });
      expect([await reads(), await writes()]).toEqual([403, 403]);
      expect([await refusals("ACCESS_OWNER_ONLY"), await refusals("SELF_APPROVAL_FORBIDDEN")]).toEqual([6, 2]);
      await answer("owner", id).expect(200);
      expect(await writes()).toBe(200);
    });

    it("can be rejected, once, and only with a renewed sign-in", async () => {
      const id = await asked();
      await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date(Date.now() - 3600_000) } });
      expect((await answer("owner", id).expect(403)).body.code).toBe("REAUTH_REQUIRED");
      expect((await ask(person.owner).expect(403)).body.code).toBe("REAUTH_REQUIRED");
      await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
      await answer("owner", id, "REJECTED").expect(200);
      expect((await answer("owner", id).expect(409)).body.code).toBe("ACCESS_NOT_PENDING");
      expect(await reads()).toBe(403);
      const answers = await Promise.all([answer("owner", second), answer("owner", second)]);
      expect(answers.map((entry) => entry.status).sort()).toEqual([200, 409]);
    });
    let second = "";
    beforeEach(async () => { second = await asked({}, person.owner, "admin2"); });

    it("keeps reading, writing and the areas apart, and never changes what was approved", async () => {
      const id = await asked();
      await answer("owner", id).expect(200);
      expect(await writes()).toBe(403);
      await call("admin", "get", `/groups/${(await ctx.prisma.financialGroup.findFirstOrThrow({ where: { ownerParticipantId: person.owner } })).id}`).expect(403);
      // More, longer or another area is a new question, and what was approved stays as it was.
      const { expiresAt } = await stored(id);
      const more = await asked({ accessLevel: "WRITE", durationMinutes: 240, scopeModules: ["salaries", "groups"] });
      expect(await writes()).toBe(403);
      expect(await stored(id)).toMatchObject({ accessLevel: "READ", scopeModulesJson: '["salaries"]', expiresAt, approvalStatus: "APPROVED" });
      // Asking again replaces what waited: nobody answers an outdated question.
      const latest = await asked({ accessLevel: "WRITE" });
      expect((await answer("owner", more).expect(409)).body.code).toBe("ACCESS_NOT_PENDING");
      expect((await stored(more)).endedReason).toBe("REPLACED");
      expect(await writes()).toBe(403);
      await answer("owner", latest).expect(200);
      expect(await writes()).toBe(200);
      // It belongs to the account that asked.
      expect(await reads(person.owner, "admin2")).toBe(403);
    });

    it("ends at once when the person ends it, when it runs out, and when the request lapses", async () => {
      const id = await asked();
      await answer("owner", id).expect(200);
      await call("member", "delete", `/access/temporary-admin/${id}`).expect(403);
      expect((await call("owner", "delete", `/access/temporary-admin/${id}`).expect(200)).body).toMatchObject({ state: "ENDED", endedReason: "REVOKED" });
      expect(await reads()).toBe(403);
      expect((await answer("owner", id).expect(409)).body.code).toBe("ACCESS_NOT_PENDING");

      const late = await asked();
      await answer("owner", late).expect(200);
      const unanswered = await asked();
      await ctx.prisma.temporaryAdminAccess.updateMany({ where: { id: { in: [late, unanswered] } }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect(await reads()).toBe(403);
      expect((await answer("owner", unanswered).expect(409)).body.code).toBe("ACCESS_NOT_PENDING");
      // The background job writes it down.
      await ctx.app.get(NotificationsAndJobsService).runAllScheduledJobs();
      expect([await events(late), await events(unanswered)]).toEqual([["REQUEST", "APPROVE", "EXPIRE"], ["REQUEST", "EXPIRE"]]);
      await ctx.app.get(NotificationsAndJobsService).runAllScheduledJobs();
      expect(await events(late)).toHaveLength(3);
    });

    it("needs an administrator who still is one, a reason, a time and named areas", async () => {
      expect((await ask(person.owner, {}, "member").expect(403)).body.code).toBe("FORBIDDEN");
      expect(await refusals("FORBIDDEN")).toBe(1);
      for (const bad of [{ reason: "" }, { reason: undefined }, { reason: "        " }, { durationMinutes: undefined }, { durationMinutes: 0 }, { durationMinutes: 100_000 }, { scopeModules: ["*"] }, { scopeModules: [] }, { scopeModules: ["users"] }]) {
        await ask(person.owner, bad).expect(400);
      }
      expect((await ask(person.admin).expect(400)).body.code).toBe("ACCESS_TO_OWN_RECORDS");

      const id = await asked({}, person.owner, "admin2");
      await answer("owner", id).expect(200);
      expect(await reads(person.owner, "admin2")).toBe(200);
      const waiting = await asked({ accessLevel: "WRITE" }, person.owner, "admin2");
      for (const role of ["member", "admin"]) await call("admin", "put", `/users/${user.admin2}/roles`, { roleIdsOrKeys: [role] }).expect(200);
      await login("admin2");
      expect(await reads(person.owner, "admin2")).toBe(403);
      expect([(await stored(id)).endedReason, (await stored(waiting)).endedReason]).toEqual(["REQUESTER_CHANGED", "REQUESTER_CHANGED"]);
    });

    it("does not count an approval that somebody else is recorded for", async () => {
      // As left by the former rule, or written straight into the database.
      const base = { householdId: (await ctx.prisma.household.findFirstOrThrow()).id, adminUserId: user.admin, targetParticipantId: person.owner, accessLevel: "WRITE", reason: "Synthetic", expiresAt: new Date(Date.now() + 3600_000) };
      for (const data of [{ approvalStatus: "APPROVED", approvedByUserId: user.admin2 }, { approvalStatus: "NONE" }, { approvalStatus: "EXCEPTION" }, { approvalStatus: "APPROVED", approvedByUserId: user.owner, scopeModulesJson: "damaged" }]) {
        await ctx.prisma.temporaryAdminAccess.create({ data: { ...base, ...data } });
      }
      expect([await reads(), await writes()]).toEqual([403, 403]);
    });

    it("cannot be reached by another route", async () => {
      const group = (await ctx.prisma.financialGroup.findFirstOrThrow({ where: { ownerParticipantId: person.owner } })).id;
      expect((await call("admin", "post", "/access/grants", { userId: user.admin2, module: "salaries", action: "read", effect: "ALLOW" }).expect(403)).body.code).toBe("PRIVATE_ACCESS_REQUIRES_OWNER");
      await call("admin", "post", "/access/grants", { userId: user.admin2, groupId: group, module: "expenses", action: "read", effect: "ALLOW" }).expect(403);
      await call("admin", "post", "/access/private-shares", { targetUserId: user.admin2, resourceType: "PRIVATE_GROUP", resourceId: group }).expect(403);
      const role = await call("admin", "post", "/roles", { key: "peeker", name: "Peeker", grants: [{ module: "*", action: "*", scopeType: "HOUSEHOLD", effect: "ALLOW" }] }).expect(201);
      await call("admin", "put", `/users/${user.member}/roles`, { roleIdsOrKeys: [role.body.id] }).expect(200);
      expect(await reads(person.owner, "member")).toBe(403);
      await call("admin", "put", `/users/${user.member}/roles`, { roleIdsOrKeys: ["member"] }).expect(200);
      await call("admin", "post", `/access/temporary-admin/${await asked()}/review-write`, { decision: "APPROVED", reason: "Synthetic" }).expect(404);
    });
  });

  describe("when the account is deactivated", () => {
    afterAll(async () => { await activate(true); await login("owner"); });

    it("ends every access and request, refuses new ones, and restores nothing afterwards", async () => {
      const read = await asked({}, person.owner, "admin2"); const write = await asked({ accessLevel: "WRITE" });
      for (const id of [read, write]) await answer("owner", id).expect(200);
      const waiting = await asked({ accessLevel: "WRITE", scopeModules: ["private_loans"] });
      expect([await reads(person.owner, "admin2"), await writes()]).toEqual([200, 200]);

      await activate(false).expect(200);
      expect([await reads(person.owner, "admin2"), await writes(), await open()]).toEqual([403, 403, 0]);
      for (const id of [read, write, waiting]) expect([(await stored(id)).endedReason, (await events(id)).at(-1)]).toEqual(["OWNER_DEACTIVATED", "END"]);
      for (const accessLevel of ["READ", "WRITE"]) expect((await ask(person.owner, { accessLevel }).expect(409)).body.code).toBe("ACCESS_OWNER_DEACTIVATED");
      expect(await refusals("ACCESS_OWNER_DEACTIVATED")).toBe(2);
      for (const as of ["admin", "admin2"]) expect((await answer(as, waiting)).status).toBe(403);
      await answer("owner", waiting).expect(401);

      await activate(true).expect(200);
      await login("owner");
      expect([await reads(person.owner, "admin2"), await writes()]).toEqual([403, 403]);
      expect((await answer("owner", waiting).expect(409)).body.code).toBe("ACCESS_NOT_PENDING");
      const fresh = await asked();
      expect(await reads()).toBe(403);
      await answer("owner", fresh).expect(200);
      expect(await reads()).toBe(200);
    });

    it("leaves nothing open when approval and deactivation meet", async () => {
      for (let round = 0; round < 4; round++) {
        const id = await asked({ accessLevel: "WRITE" });
        const requests = [() => answer("owner", id), () => activate(false)];
        await Promise.all((round % 2 ? requests.reverse() : requests).map((send) => send()));
        expect([await reads(), await writes(), await open()], `round ${round}`).toEqual([403, 403, 0]);
        // Asking while it happens does not slip through either.
        await activate(true).expect(200);
        await Promise.all([activate(false), ask(person.owner)]);
        expect([await reads(), await open()], `round ${round}`).toEqual([403, 0]);
        await activate(true).expect(200);
        await login("owner");
        await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
        expect(await open()).toBe(0);
      }
    });
  });

  describe("for somebody without an account", () => {
    it("opens at once for an administrator, with a reason and an end, and says so in the history", async () => {
      const id = await child();
      expect([await reads(id), await writes(id)]).toEqual([403, 403]);
      for (const bad of [{ reason: undefined }, { reason: "     x" }, { durationMinutes: undefined }, { durationMinutes: 241 }]) await ask(id, bad).expect(400);
      await ask(id, {}, "member").expect(403);
      expect([await reads(id), await open(id)]).toEqual([403, 0]);

      const read = (await ask(id).expect(201)).body;
      expect(read).toMatchObject({ state: "ACTIVE", isException: true, accessLevel: "READ" });
      expect([await reads(id), await writes(id), await reads(id, "admin2")]).toEqual([200, 403, 403]);
      const write = await asked({ accessLevel: "WRITE", durationMinutes: 5 }, id);
      expect(await writes(id)).toBe(200);
      const event = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { entityId: write, action: "GRANT" } });
      expect([event.actorUserId, event.reason]).toEqual([user.admin, "Synthetic support"]);
      expect(JSON.parse(event.metadataJson)).toMatchObject({ exception: "NO_ACCOUNT", targetParticipantId: id, accessLevel: "WRITE", scopeModules: ["salaries"], durationMinutes: 5 });
      await ctx.prisma.temporaryAdminAccess.updateMany({ where: { targetParticipantId: id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect([await reads(id), await writes(id)]).toEqual([403, 403]);
    });

    it("hands over to the person when they get an account, for good", async () => {
      const id = await child();
      const before = await ctx.prisma.participant.findUniqueOrThrow({ where: { id } });
      const access = await asked({ accessLevel: "WRITE" }, id);
      expect(await writes(id)).toBe(200);
      const made = await account(id).expect(201);
      expect([await reads(id), await writes(id), await open(id)]).toEqual([403, 403, 0]);
      expect((await stored(access)).endedReason).toBe("ACCOUNT_CREATED");
      expect(await ctx.prisma.auditEvent.count({ where: { entityId: id, action: "OWNER_CONTROLS_ACCESS" } })).toBe(1);
      expect((await ask(id).expect(409)).body.code).toBe("ACCESS_OWNER_NOT_ACTIVATED");
      // The records and the person are the same.
      expect((await ctx.prisma.salaryProfile.findUniqueOrThrow({ where: { participantId: id } })).employerName).toBe(SECRET_EMPLOYER);
      expect(await ctx.prisma.participant.findUniqueOrThrow({ where: { id } })).toMatchObject({ displayName: before.displayName, createdAt: before.createdAt, neverHadAccount: false });

      const name = made.body.username.replace("_fixture", "");
      await activateAccount(ctx, made, PASSWORD);
      await login(name);
      const next = await asked({}, id);
      expect(await reads(id)).toBe(403);
      await answer(name, next).expect(200);
      expect(await reads(id)).toBe(200);
    });

    it("hands over when an invitation is accepted too", async () => {
      const id = await child();
      const invitation = await call("admin", "post", "/invitations", { displayName: "Fixture invited", participantId: id, roleKeyOrId: "member" }).expect(201);
      const access = await asked({}, id);
      expect(await reads(id)).toBe(200);
      const joined = await http().post("/api/v1/invitations/accept").send({ token: invitation.body.inviteToken, username: `invited${++serial}_fixture`, password: PASSWORD });
      expect(joined.status, JSON.stringify(joined.body)).toBeLessThan(300);
      expect([await reads(id), (await stored(access)).endedReason]).toEqual([403, "ACCOUNT_CREATED"]);
      expect((await ask(id).expect(201)).body.state).toBe("PENDING");
    });

    it("does not apply to somebody who had an account, whatever became of it", async () => {
      const id = await child();
      const made = await account(id).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      await call("admin", "patch", `/users/${made.body.id}/status`, { isActive: false }).expect(200);
      expect((await ask(id).expect(409)).body.code).toBe("ACCESS_OWNER_DEACTIVATED");
      // The application removes an account only together with a person nobody has records of.
      await ctx.prisma.salaryProfile.create({ data: { householdId: (await ctx.prisma.household.findFirstOrThrow()).id, participantId: id } });
      expect((await call("admin", "delete", `/participants/${id}`)).status).toBeGreaterThanOrEqual(400);
      expect(await ctx.prisma.user.count({ where: { participantId: id } })).toBe(1);
      // Should an account go missing anyway, the person is not taken for somebody who never had one.
      await ctx.prisma.userRole.deleteMany({ where: { userId: made.body.id } });
      await ctx.prisma.user.delete({ where: { id: made.body.id } });
      expect((await ask(id).expect(409)).body.code).toBe("ACCESS_OWNER_HISTORY_UNKNOWN");
      expect(await reads(id)).toBe(403);
      // A new account in its place changes nothing.
      await account(id).expect(201);
      expect((await ask(id).expect(409)).body.code).toBe("ACCESS_OWNER_NOT_ACTIVATED");
      await call("admin", "post", `/participants/${id}/archive`).expect((r) => expect(r.status).toBeLessThan(300));
      expect((await ask(id).expect(409)).body.code).toBe("ACCESS_OWNER_DEACTIVATED");
    });

    it("refuses when it is not known whether there was an account", async () => {
      const id = await child();
      const access = await asked({}, id);
      await ctx.prisma.participant.update({ where: { id }, data: { neverHadAccount: false } });
      expect(await reads(id)).toBe(403);
      expect((await ask(id).expect(409)).body.code).toBe("ACCESS_OWNER_HISTORY_UNKNOWN");
      expect((await stored(access)).approvalStatus).toBe("EXCEPTION");
      const listed = (await call("admin", "get", "/participants?pageSize=100").expect(200)).body.items as Array<{ id: string; accessPolicy: string }>;
      expect([listed.find((row) => row.id === id)?.accessPolicy, listed.find((row) => row.id === person.owner)?.accessPolicy]).toEqual(["UNKNOWN", "OWNER_APPROVAL"]);
      const seen = (await call("member", "get", "/participants?pageSize=100").expect(200)).body.items as object[];
      expect(JSON.stringify(seen)).not.toMatch(/accessPolicy|neverHadAccount/);
    });

    it("leaves nothing open when the account and the access are made at once", async () => {
      for (let round = 0; round < 4; round++) {
        const id = await child();
        const requests = [() => ask(id, { accessLevel: "WRITE" }), () => account(id)];
        await Promise.all((round % 2 ? requests.reverse() : requests).map((send) => send()));
        expect([await reads(id), await writes(id), await open(id)], `round ${round}`).toEqual([403, 403, 0]);
      }
    });
  });

  it("stays inside the household, and keeps private contents out of every trace", async () => {
    const elsewhere = await ctx.prisma.household.create({ data: { name: "Other fixture" } });
    const stranger = await ctx.prisma.participant.create({ data: { householdId: elsewhere.id, displayName: "Fixture stranger", neverHadAccount: true } });
    expect((await ask(stranger.id).expect(404)).body.code).toBe("PARTICIPANT_NOT_FOUND");
    const foreign = await ctx.prisma.temporaryAdminAccess.create({ data: { householdId: elsewhere.id, adminUserId: user.admin, targetParticipantId: stranger.id, reason: "Synthetic", approvalStatus: "EXCEPTION", expiresAt: new Date(Date.now() + 3600_000) } });
    await answer("owner", foreign.id).expect(404);
    await call("admin", "delete", `/access/temporary-admin/${foreign.id}`).expect(404);
    expect(await reads(stranger.id)).toBe(404);

    const id = await asked({ accessLevel: "WRITE" });
    await answer("owner", id).expect(200);
    await writes();
    await call("owner", "delete", `/access/temporary-admin/${id}`).expect(200);
    const audit = await ctx.prisma.auditEvent.findMany({ where: { entityType: "temporary_admin_access" } });
    const security = await ctx.prisma.securityEvent.findMany({ where: { eventType: { startsWith: "TEMPORARY" } } });
    expect(security.map((event) => event.eventType)).toEqual(expect.arrayContaining(["TEMPORARY_ADMIN_ACCESS_REQUESTED", "TEMPORARY_ADMIN_ACCESS_APPROVED", "TEMPORARY_ADMIN_ACCESS_REVOKED"]));
    expect(JSON.stringify([audit, security, await ctx.prisma.notification.findMany()])).not.toMatch(new RegExp(`${SECRET_EMPLOYER}|${PASSWORD}`));
    // Both sides find it in their own history.
    for (const as of ["owner", "admin"]) expect(JSON.stringify((await call(as, "get", "/security-events?pageSize=100").expect(200)).body)).toContain(id);
  });
});
