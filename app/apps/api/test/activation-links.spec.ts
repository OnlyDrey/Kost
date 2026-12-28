import { createHash } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "../src/modules/auth/auth.service";
import { clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-activation-password";

/**
 * The link that opens a new account (B7): short-lived, for one person and one use, and written down nowhere.
 * Whoever holds it can take the account, so what is tested here is that nobody else is handed one.
 */
describe("account activation links", () => {
  let ctx: TestContext; let admin = ""; let member = ""; let serial = 0;
  const http = () => request(ctx.app.getHttpServer());
  const call = (token: string, method: "get" | "post", path: string, body?: object) => {
    clearRequestLimit(ctx);
    return http()[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`).send(body);
  };
  const add = async (extra: object = {}) => {
    const username = `person_${++serial}`;
    return (await call(admin, "post", "/users", { displayName: `Fixture ${username}`, username, roleKeyOrId: "member", ...extra }).expect(201)).body as { id: string; username: string; participantId: string; activationToken: string; activationExpiresAt: string };
  };
  const activate = (token: string, newPassword = PASSWORD) => { clearRequestLimit(ctx); return http().post("/api/v1/auth/activate-account").send({ token, newPassword }); };
  const login = async (identifier: string, password = PASSWORD) => { clearRequestLimit(ctx); return http().post("/api/v1/auth/login").send({ identifier, password }); };

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = (await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx))
      .send({ householdName: "Link Fixture", adminDisplayName: "Fixture admin", adminUsername: "admin", adminPassword: PASSWORD, initialPeriodKey: "2026-12" }).expect(201)).body.accessToken;
    const made = await add();
    await activate(made.activationToken).expect(200);
    member = (await login(made.username)).body.accessToken;
  }, 60_000);
  beforeEach(async () => { await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } }); });
  afterAll(async () => { await ctx?.cleanup(); });

  it("last at most three days, whichever way they are made", async () => {
    const made = await add();
    const hours = (Date.parse(made.activationExpiresAt) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(71.9); expect(hours).toBeLessThanOrEqual(72);
    const child = (await call(admin, "post", "/participants", { firstName: "Fixture child" }).expect(201)).body.id;
    for (const [path, body] of [
      [`/users/${made.id}/activation/reissue`, {}],
      ["/users", { displayName: "Fixture late", username: "late", roleKeyOrId: "member" }],
      [`/participants/${child}/account`, { username: "late", roleKeyOrId: "member" }],
      ["/invitations", { displayName: "Fixture late", roleKeyOrId: "member" }],
    ] as const) await call(admin, "post", path, { ...body, expiresInHours: 73 }).expect(400);
    await activate(made.activationToken).expect(200);
  });

  it("are kept only as a fingerprint, and appear in no log, history, event or later answer", async () => {
    const lines: string[] = [];
    const keep = (...parts: unknown[]) => { lines.push(parts.map(String).join(" ")); return true; };
    const spies = [
      vi.spyOn(process.stdout, "write").mockImplementation(keep), vi.spyOn(process.stderr, "write").mockImplementation(keep),
      ...(["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(keep)),
    ];
    let made: Awaited<ReturnType<typeof add>>; let invite = ""; const answers: string[] = [];
    try {
      made = await add();
      invite = (await call(admin, "post", "/invitations", { displayName: "Fixture invited", roleKeyOrId: "member" }).expect(201)).body.inviteToken;
      for (const path of ["/users", "/participants", "/invitations", "/notifications", "/audit", "/security/events"]) answers.push((await call(admin, "get", path)).text);
      // A failure nobody expected is logged, but not what was being handled.
      const broken = vi.spyOn(ctx.app.get(AuthService), "activateAccount").mockRejectedValueOnce(new Error(`Synthetic failure ${made.activationToken}`));
      await activate(made.activationToken).expect(500);
      broken.mockRestore();
      await activate(made.activationToken, "short").expect(400);
      await activate(made.activationToken).expect(200);
      await activate(made.activationToken).expect(400);
    } finally { for (const spy of spies) spy.mockRestore(); }
    const written = [lines, answers, await ctx.prisma.auditEvent.findMany(), await ctx.prisma.securityEvent.findMany(), await ctx.prisma.notification.findMany(), await ctx.prisma.passwordResetToken.findMany(), await ctx.prisma.invitation.findMany()].map((part) => JSON.stringify(part)).join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const secret of [made.activationToken, invite, PASSWORD]) {
      expect(secret.length).toBeGreaterThan(25);
      expect(written.includes(secret)).toBe(false);
    }
    expect(written).toContain(createHash("sha256").update(made.activationToken).digest("hex"));
  });

  it("are made, made again and withdrawn only by an administrator who has just signed in again", async () => {
    const made = await add();
    const actions = [["/users", { displayName: "Fixture other", username: "other", roleKeyOrId: "member" }], [`/users/${made.id}/activation/reissue`, {}], [`/users/${made.id}/activation/revoke`, {}], ["/invitations", { displayName: "Fixture other", roleKeyOrId: "member" }]] as const;
    for (const [path, body] of actions) expect((await call(member, "post", path, body)).status, path).toBe(403);
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date(Date.now() - 3_600_000) } });
    for (const [path, body] of actions) expect((await call(admin, "post", path, body).expect(403)).body.code, path).toBe("REAUTH_REQUIRED");
    await activate(made.activationToken).expect(200);
  });

  it("never let an administrator choose the password", async () => {
    await call(admin, "post", "/users", { displayName: "Fixture given", username: "given", roleKeyOrId: "member", password: PASSWORD }).expect(400);
    const made = await add();
    await call(admin, "post", `/users/${made.id}/activation/reissue`, { newPassword: PASSWORD }).expect(400);
    expect((await login(made.username)).status).toBe(401);
  });

  it("open one account once, also when two people use the link at the same time", async () => {
    const made = await add(); const other = await add();
    const passwords = [1, 2, 3, 4].map((n) => `${PASSWORD}-${n}`);
    const answers = await Promise.all(passwords.map((password) => activate(made.activationToken, password)));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400, 400, 400]);
    const signedIn = await Promise.all(passwords.map(async (password) => (await login(made.username, password)).status));
    expect(signedIn).toEqual(answers.map((answer) => (answer.status === 200 ? 200 : 401)));
    // Bound to its own account: the other is still waiting for its owner.
    expect(await ctx.prisma.user.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ isActive: false, participantId: other.participantId });
  });

  it("end when a new one is made, when they are withdrawn and when the person is archived", async () => {
    const made = await add();
    const next = (await call(admin, "post", `/users/${made.id}/activation/reissue`, {}).expect(200)).body.activationToken as string;
    await activate(made.activationToken).expect(400);
    await call(admin, "post", `/users/${made.id}/activation/revoke`, {}).expect(200);
    await activate(next).expect(400);
    const last = (await call(admin, "post", `/users/${made.id}/activation/reissue`, {}).expect(200)).body.activationToken as string;
    await call(admin, "post", `/participants/${made.participantId}/archive`).expect((response) => expect(response.status).toBeLessThan(300));
    await activate(last).expect(400);
  });

  it("do not reach an account that has an owner, or its factors for recovery", async () => {
    const made = await add();
    // Not a recovery code, before or after use.
    const recover = () => { clearRequestLimit(ctx); return http().post("/api/v1/auth/password-reset/confirm").send({ token: made.activationToken, newPassword: `${PASSWORD}-new`, totpCode: "000000" }); };
    expect((await recover()).body.code).toBe("INVALID_RESET_TOKEN");
    await activate(made.activationToken).expect(200);
    expect((await recover()).body.code).toBe("INVALID_RESET_TOKEN");
    // Once the owner has the account, no new link can be made for it.
    await call(admin, "post", `/users/${made.id}/activation/reissue`, {}).expect(409);
    const own = (await login(made.username)).body.accessToken as string;
    await call(own, "post", "/auth/totp/setup", {}).expect((response) => expect(response.status).toBeLessThan(300));
    await call(admin, "post", `/users/${made.id}/activation/reissue`, {}).expect(409);
    expect((await login(made.username)).status).toBe(200);
  });
});
