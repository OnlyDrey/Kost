/**
 * Whoever asks for access never approves it, whichever account they use (IVR-5, PD-07). A person is
 * the participant behind the account. Synthetic household. Who may approve temporary access:
 * temporary-access-policy.spec.ts.
 */
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
type Who = "admin" | "admin2" | "admin3" | "owner" | "member";
const OTHERS = ["admin2", "admin3", "owner", "member"] as const;

describe("approving access", () => {
  let ctx: TestContext; let household = ""; let group = ""; let index = "";
  const token = {} as Record<Who, string>; const person = {} as Record<Who, string>; const user = {} as Record<Who, string>;
  const call = (as: Who, method: "get" | "post" | "patch" | "put" | "delete", path: string, body?: object) => {
    clearRequestLimit(ctx);
    return request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  };
  const ask = async (as: Who = "admin", target: Who = "owner") => (await call(as, "post", "/access/temporary-admin", {
    targetParticipantId: person[target], reason: "Synthetic support", accessLevel: "WRITE", scopeModules: ["salaries"], durationMinutes: 30,
  }).expect(201)).body.id as string;
  const review = (as: Who, id: string, decision = "APPROVED") => call(as, "post", `/access/temporary-admin/${id}/review`, { decision, reason: "Synthetic review" });
  const writes = (as: Who = "admin") => call(as, "patch", `/salaries/${person.owner}/profile`, { employerName: "Synthetic Employer" });
  const link = (name: Who, participantId: string) => ctx.prisma.user.update({ where: { id: user[name] }, data: { participantId } });
  const refused = async (as: Who, id: string, code = "SELF_APPROVAL_FORBIDDEN") => {
    for (const decision of ["APPROVED", "REJECTED"]) {
      const answer = await review(as, id, decision);
      expect([answer.status, answer.body.code]).toEqual([403, code]);
    }
    expect(await ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id } })).toMatchObject({ approvalStatus: "PENDING", approvedByUserId: null, approvedAt: null });
    expect(await ctx.prisma.auditEvent.count({ where: { entityId: id, action: "APPROVE" } })).toBe(0);
    await writes().expect(403);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Approval fixture", adminDisplayName: "Fixture admin", adminUsername: "admin_fixture", adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
    token.admin = init.body.accessToken; person.admin = init.body.user.participantId; user.admin = init.body.user.id; group = init.body.sharedGroupId;
    for (const name of OTHERS) {
      const made = await call("admin", "post", "/users", { displayName: `Fixture ${name}`, username: `${name}_fixture`, roleKeyOrId: name.startsWith("admin") ? "admin" : "member" }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      person[name] = made.body.participantId; user[name] = made.body.id;
      token[name] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: `${name}_fixture`, password: PASSWORD }).expect(200)).body.accessToken;
    }
    household = (await ctx.prisma.household.findFirstOrThrow()).id;
    index = (await ctx.prisma.$queryRawUnsafe<Array<{ sql: string }>>("SELECT sql FROM sqlite_master WHERE name = 'users_participant_id_key'"))[0]!.sql;
  }, 60000);
  beforeEach(async () => {
    for (const name of OTHERS) await link(name, person[name]);
    await ctx.prisma.temporaryAdminAccess.deleteMany(); await ctx.prisma.accessGrant.deleteMany();
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
  });
  afterAll(() => ctx.cleanup());

  it("keeps one account per person", async () => {
    await expect(link("admin2", person.admin)).rejects.toThrow(/Unique constraint/);
    const second = await call("admin", "post", "/users", { displayName: "Fixture admin again", username: "again_fixture", roleKeyOrId: "admin", participantId: person.admin });
    expect(second.status).toBeGreaterThanOrEqual(400);
    expect(await ctx.prisma.user.count({ where: { participantId: person.admin } })).toBe(1);
  });

  it("refuses the same account, and lets only the owner decide", async () => {
    const id = await ask();
    await refused("admin", id);
    await refused("member", id, "ACCESS_OWNER_ONLY");
    await refused("admin2", id, "ACCESS_OWNER_ONLY");
    await review("owner", id).expect(200);
    await writes().expect(200);
    const event = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { entityId: id, action: "APPROVE" } });
    expect([event.actorUserId, event.reason]).toEqual([user.owner, "Synthetic review"]);
    await review("owner", await ask("admin3"), "REJECTED").expect(200);
    await writes("admin3").expect(403);
  });

  it("refuses an administrator who asks for access to their own records", async () => {
    // The person whose records it is decides, but not when they are the one who asks.
    const answer = await call("admin", "post", "/access/temporary-admin", { targetParticipantId: person.admin, reason: "Synthetic support", durationMinutes: 30 });
    expect([answer.status, answer.body.code]).toEqual([400, "ACCESS_TO_OWN_RECORDS"]);
    // Nor when their account became the owner's after they asked.
    const asked = await ask();
    await ctx.prisma.temporaryAdminAccess.update({ where: { id: asked }, data: { targetParticipantId: person.admin } });
    await refused("admin", asked);
  });

  it("decides once, and asks for a renewed sign-in", async () => {
    const id = await ask();
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date(Date.now() - 3600_000) } });
    expect((await review("owner", id)).body.code).toBe("REAUTH_REQUIRED");
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
    const answers = await Promise.all([review("owner", id), review("owner", id), review("admin", id)]);
    expect([answers[0]!.status, answers[1]!.status].sort()).toEqual([200, 409]);
    expect(answers[2]!.status).toBe(403);
    expect(await ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id } })).toMatchObject({ approvalStatus: "APPROVED", approvedByUserId: user.owner });
    await writes().expect(200);
    await ctx.prisma.temporaryAdminAccess.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await writes().expect(403);
  });

  it("does not open anything for somebody who is no longer an administrator", async () => {
    const id = await ask("admin3");
    await call("admin", "put", `/users/${user.admin3}/roles`, { roleIdsOrKeys: ["member"] }).expect(200);
    expect((await review("owner", id).expect(409)).body.code).toBe("ACCESS_NOT_PENDING");
    await call("admin", "put", `/users/${user.admin3}/roles`, { roleIdsOrKeys: ["admin"] }).expect(200);
    // Also when the role went without the application knowing.
    const again = await ctx.prisma.temporaryAdminAccess.create({ data: { householdId: household, adminUserId: user.member, targetParticipantId: person.owner, reason: "Synthetic", expiresAt: new Date(Date.now() + 60_000), approvalStatus: "PENDING" } });
    expect((await review("owner", again.id).expect(409)).body.code).toBe("ACCESS_REQUESTER_CHANGED");
    token.admin3 = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: "admin3_fixture", password: PASSWORD }).expect(200)).body.accessToken;
  });

  describe("if the database did not keep one account per person", () => {
    beforeAll(() => ctx.prisma.$executeRawUnsafe("DROP INDEX users_participant_id_key"));
    afterAll(async () => {
      for (const name of OTHERS) await link(name, person[name]);
      await ctx.prisma.$executeRawUnsafe(index);
    });

    it("refuses another account of the same person, linked before or after the request", async () => {
      const id = await ask();
      await link("admin2", person.admin);
      await refused("admin2", id);
      const latest = await ask();
      await refused("admin2", latest);
      // The other way round: the account that asked now belongs to somebody else's person.
      await link("admin2", person.admin2);
      const theirs = await ask("admin2");
      await link("admin2", person.owner);
      await refused("owner", theirs);
      await link("admin2", person.admin2);
      // Still open for the person themselves.
      await review("owner", latest).expect(200);
    });

    it("refuses when it cannot tell who somebody is", async () => {
      const id = await ask();
      const ordinary = (await call("member", "post", "/access/requests", { module: "expenses", action: "read", groupId: group, reason: "Synthetic need" }).expect(201)).body.id;
      await ctx.prisma.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
      try {
        await ctx.prisma.$executeRawUnsafe("UPDATE temporary_admin_access SET admin_user_id = 'nobody' WHERE id = ?", id);
        await ctx.prisma.$executeRawUnsafe("UPDATE access_requests SET requester_user_id = 'nobody' WHERE id = ?", ordinary);
        expect((await review("owner", id)).status).toBeGreaterThanOrEqual(400);
        const answer = await call("admin2", "post", `/access/requests/${ordinary}/review`, { decision: "APPROVED" });
        expect([answer.status, answer.body.code]).toEqual([403, "APPROVER_IDENTITY_UNKNOWN"]);
        expect((await ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id } })).approvalStatus).toBe("PENDING");
        expect((await ctx.prisma.accessRequest.findUniqueOrThrow({ where: { id: ordinary } })).status).toBe("PENDING");
      } finally {
        await ctx.prisma.temporaryAdminAccess.deleteMany(); await ctx.prisma.accessRequest.deleteMany();
        await ctx.prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON");
      }
    });

    it("holds for ordinary requests and direct grants too", async () => {
      const wanted = { module: "expenses", action: "read", groupId: group };
      const { id } = (await call("member", "post", "/access/requests", { ...wanted, reason: "Synthetic need" }).expect(201)).body;
      await link("admin2", person.member);
      expect((await call("admin2", "post", `/access/requests/${id}/review`, { decision: "APPROVED" }).expect(403)).body.code).toBe("SELF_APPROVAL_FORBIDDEN");
      expect((await call("admin2", "post", "/access/grants", { userId: user.member, ...wanted, effect: "ALLOW" }).expect(403)).body.code).toBe("SELF_GRANT_FORBIDDEN");
      expect(await ctx.prisma.accessGrant.count({ where: { householdId: household } })).toBe(0);
      await call("admin3", "post", `/access/requests/${id}/review`, { decision: "APPROVED" }).expect(200);
    });
  });
});
