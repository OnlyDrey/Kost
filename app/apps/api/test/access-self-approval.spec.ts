/**
 * Whoever asks for access never approves it, whichever account they use (IVR-5, PD-07). A person is
 * the participant behind the account. Synthetic household.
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
  const review = (as: Who, id: string, decision = "APPROVED") => call(as, "post", `/access/temporary-admin/${id}/review-write`, { decision, reason: "Synthetic review" });
  const writes = (as: Who = "admin") => call(as, "patch", `/salaries/${person.owner}/profile`, { employerName: "Synthetic Employer" });
  const link = (name: Who, participantId: string) => ctx.prisma.user.update({ where: { id: user[name] }, data: { participantId } });
  const refused = async (as: Who, id: string, code = "SELF_APPROVAL_FORBIDDEN") => {
    for (const decision of ["APPROVED", "REJECTED"]) {
      const answer = await review(as, id, decision);
      expect([answer.status, answer.body.code]).toEqual([403, code]);
    }
    expect(await ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id } })).toMatchObject({ writeApprovalStatus: "PENDING", writeApprovedByUserId: null, writeApprovedAt: null });
    expect(await ctx.prisma.auditEvent.count({ where: { entityId: id, action: "APPROVE_WRITE" } })).toBe(0);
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

  it("refuses the same account, and lets another person or the owner decide", async () => {
    const id = await ask();
    await refused("admin", id);
    await review("member", id).expect(403);
    await review("admin2", id).expect(200);
    await writes().expect(200);
    const event = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { entityId: id, action: "APPROVE_WRITE" } });
    expect([event.actorUserId, event.reason]).toEqual([user.admin2, "Synthetic review"]);
    await review("owner", await ask("admin2")).expect(200);
    await review("owner", await ask("admin3"), "REJECTED").expect(200);
    await writes("admin3").expect(403);
  });

  it("refuses an administrator who asks for access to their own records", async () => {
    // The person whose records it is may decide, but not when they are the one who asks.
    await refused("admin", await ask("admin", "admin"));
  });

  it("decides once, keeps the expiry and asks for a renewed sign-in", async () => {
    const id = await ask();
    const { expiresAt } = await ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id } });
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date(Date.now() - 3600_000) } });
    expect((await review("admin2", id)).body.code).toBe("REAUTH_REQUIRED");
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
    const answers = await Promise.all([review("admin2", id), review("admin3", id), review("admin", id)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, answers[2]!.status].sort());
    expect([403, 409]).toContain(answers[2]!.status);
    const stored = await ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id } });
    expect(stored).toMatchObject({ writeApprovalStatus: "APPROVED", expiresAt });
    expect([user.admin2, user.admin3]).toContain(stored.writeApprovedByUserId);
    await writes().expect(200);
    await ctx.prisma.temporaryAdminAccess.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await writes().expect(403);
  });

  it("does not accept an approver whose rights have ended", async () => {
    const id = await ask();
    await call("admin", "put", `/users/${user.admin3}/roles`, { roleIdsOrKeys: ["member"] }).expect(200);
    await review("admin3", id).expect((r) => expect([401, 403]).toContain(r.status));
    expect((await ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id } })).writeApprovalStatus).toBe("PENDING");
    await writes().expect(403);
    await call("admin", "put", `/users/${user.admin3}/roles`, { roleIdsOrKeys: ["admin"] }).expect(200);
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
      await refused("admin2", await ask());
      // The other way round: the account that asked now belongs to somebody else's person.
      await link("admin2", person.admin2);
      const theirs = await ask("admin2");
      await link("admin2", person.admin3);
      await refused("admin3", theirs);
      // Still open for somebody who is another person.
      await review("owner", id).expect(200);
    });

    it("refuses when it cannot tell who somebody is", async () => {
      const id = await ask();
      await ctx.prisma.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
      try {
        await ctx.prisma.$executeRawUnsafe("UPDATE temporary_admin_access SET admin_user_id = 'nobody' WHERE id = ?", id);
        const answer = await review("admin2", id);
        expect([answer.status, answer.body.code]).toEqual([403, "APPROVER_IDENTITY_UNKNOWN"]);
        expect((await ctx.prisma.temporaryAdminAccess.findUniqueOrThrow({ where: { id } })).writeApprovalStatus).toBe("PENDING");
      } finally {
        await ctx.prisma.temporaryAdminAccess.deleteMany();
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
