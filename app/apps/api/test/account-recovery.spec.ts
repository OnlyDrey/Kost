import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import * as OTPAuth from "otpauth";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AccountRecoveryService } from "../src/modules/auth/account-recovery.service";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, passRecoveryWait, type TestContext } from "./test-app";

const ADMIN = "Synthetic-admin-password";
const FIRST = "Synthetic-first-password";
const NEXT = "Synthetic-other-password";

describe("Account recovery (PD-IPA-08)", () => {
  let ctx: TestContext; let adminId = ""; let adminToken = "";
  let serial = 0; let user = { id: "", name: "", token: "", participantId: "" };
  const http = () => request(ctx.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const login = (name: string, password: string, extra: object = {}) => http().post("/api/v1/auth/login").send({ identifier: name, password, ...extra });
  const issue = (kind: string | undefined = undefined, userId = user.id, token = adminToken) =>
    http().post("/api/v1/auth/password-reset/issue").set(as(token)).send({ userId, ...(kind ? { kind } : {}) });
  const confirm = (token: string, body: object) => http().post("/api/v1/auth/password-reset/confirm").send({ token, ...body });
  const events = async (eventType: string) => ctx.prisma.securityEvent.findMany({ where: { targetUserId: user.id, eventType } });
  const enrol = async () => {
    const { secret } = (await http().post("/api/v1/auth/totp/setup").set(as(user.token)).expect(201)).body as { secret: string };
    const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
    const { recoveryCodes } = (await http().post("/api/v1/auth/totp/enable").set(as(user.token)).send({ code: totp.generate() }).expect(200)).body as { recoveryCodes: string[] };
    // The code just used is spent; the next half minute's is accepted within the allowed clock difference.
    return { recoveryCodes, next: () => totp.generate({ timestamp: Date.now() + 30_000 }) };
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx))
      .send({ householdName: "Recovery Fixture", adminDisplayName: "Admin", adminUsername: "head_admin", adminPassword: ADMIN, initialPeriodKey: "2026-12" }).expect(201);
    adminToken = init.body.accessToken; adminId = init.body.user.id;
  }, 60000);
  afterAll(async () => { await ctx.cleanup(); });

  beforeEach(async () => {
    clearRequestLimit(ctx);
    const name = `person_${++serial}`;
    const made = await http().post("/api/v1/users").set(as(adminToken)).send({ displayName: `Person ${serial}`, username: name, roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, made, FIRST);
    user = { id: made.body.id, name, participantId: made.body.participantId, token: (await login(name, FIRST).expect(200)).body.accessToken };
  });

  it("never lets an administrator choose a password for somebody", async () => {
    const refused = await http().post("/api/v1/users").set(as(adminToken)).send({ displayName: "Fixed", username: "fixed_password", roleKeyOrId: "member", password: NEXT }).expect(400);
    expect(JSON.stringify(refused.body)).toContain("password");
    // An activation link works for an account that was never used, and not as a recovery.
    const made = (await http().post("/api/v1/users").set(as(adminToken)).send({ displayName: "New", username: "new_person", roleKeyOrId: "member" }).expect(201)).body;
    await login("new_person", NEXT).expect(401);
    await confirm(made.activationToken, { newPassword: NEXT }).expect(400);
    await issue(undefined, made.id).expect(409);
  });

  it("waits, tells the person, and makes a code only afterwards when nothing else protects the account", async () => {
    const first = (await issue().expect(201)).body;
    expect(first).toMatchObject({ state: "WAITING", kind: "PASSWORD" });
    expect(first.resetToken).toBeUndefined();
    expect(Date.parse(first.opensAt) - Date.now()).toBeGreaterThan(23 * 3600_000);
    // Asking again neither shortens nor restarts the wait.
    expect((await issue().expect(201)).body.opensAt).toBe(first.opensAt);
    // Nor does asking for something else and then again for this.
    expect((await issue("ALL").expect(400)).body.code).toBe("TOTP_NOT_ENABLED");

    const me = (await http().get("/api/v1/auth/me").set(as(user.token)).expect(200)).body;
    expect(me.pendingRecovery).toMatchObject({ kind: "PASSWORD", opensAt: first.opensAt });
    const told = await ctx.prisma.notification.findMany({ where: { userId: user.id, type: "ACCOUNT_SECURITY" } });
    expect(told.map((n) => n.titleKey)).toEqual(["notifications.recoveryRequested"]);

    await passRecoveryWait(ctx, user.id);
    const early = (await issue().expect(201)).body;
    const made = (await issue().expect(201)).body;
    expect(made).toMatchObject({ state: "READY", needs: null });
    expect(Date.parse(made.expiresAt) - Date.now()).toBeLessThanOrEqual(30 * 60_000);
    // The newest code is the only one, and a weak password does not use it up.
    expect((await confirm(early.resetToken, { newPassword: NEXT }).expect(400)).body.code).toBe("INVALID_RESET_TOKEN");
    expect((await confirm(made.resetToken, { newPassword: "short" }).expect(400)).body.code).toBe("WEAK_PASSWORD");
    await confirm(made.resetToken, { newPassword: NEXT }).expect(200);
    await http().get("/api/v1/auth/me").set(as(user.token)).expect(401);
    await login(user.name, FIRST).expect(401);
    await login(user.name, NEXT).expect(200);
    expect((await confirm(made.resetToken, { newPassword: FIRST }).expect(400)).body.code).toBe("INVALID_RESET_TOKEN");
  });

  it("does not take over an account behind its owner's back", async () => {
    await issue().expect(201);
    // The person says no.
    expect((await http().post("/api/v1/auth/recovery/cancel").set(as(user.token)).expect(200)).body).toEqual({ cancelled: true });
    await passRecoveryWait(ctx, user.id);
    expect((await issue().expect(201)).body.state).toBe("WAITING");
    // Or simply signs in, changes password, or makes recovery codes.
    await login(user.name, FIRST).expect(200);
    expect((await http().get(`/api/v1/users/${user.id}/recovery`).set(as(adminToken)).expect(200)).body).toMatchObject({ recovery: null, hasFactor: false });
    await issue().expect(201);
    await http().post("/api/v1/auth/recovery-codes/regenerate").set(as(user.token)).expect(201);
    expect(await ctx.prisma.passwordResetToken.count({ where: { userId: user.id, usedAt: null } })).toBe(0);
    expect(await events("RECOVERY_CANCELLED")).toHaveLength(3);
    // A code that was already made ends as well.
    await ctx.prisma.recoveryCode.deleteMany({ where: { userId: user.id } });
    await issue().expect(201);
    await passRecoveryWait(ctx, user.id);
    const { resetToken } = (await issue().expect(201)).body;
    await login(user.name, FIRST).expect(200);
    await confirm(resetToken, { newPassword: NEXT }).expect(400);
  });

  it("asks for a personal code when the account has one, and limits the guesses", async () => {
    const { recoveryCodes } = (await http().post("/api/v1/auth/recovery-codes/regenerate").set(as(user.token)).expect(201)).body as { recoveryCodes: string[] };
    const { state, needs, resetToken } = (await issue().expect(201)).body;
    expect({ state, needs }).toEqual({ state: "READY", needs: "CODE" });
    expect((await confirm(resetToken, { newPassword: NEXT }).expect(400)).body).toMatchObject({ code: "RECOVERY_PROOF_REQUIRED", details: { kind: "PASSWORD", needs: "CODE", newPassword: true } });
    for (let i = 0; i < 5; i++) expect((await confirm(resetToken, { newPassword: NEXT, recoveryCode: `WRONG-${i}` }).expect(401)).body.code).toBe("RECOVERY_PROOF_WRONG");
    // Used up: not even the right one works, and a new code from the administrator does not give new guesses.
    await confirm(resetToken, { newPassword: NEXT, recoveryCode: recoveryCodes[0] }).expect(401);
    clearRequestLimit(ctx);
    const second = (await issue().expect(201)).body.resetToken;
    await confirm(second, { newPassword: NEXT, recoveryCode: recoveryCodes[0] }).expect(401);
    await ctx.prisma.authThrottle.updateMany({ where: { key: `recover:${user.id}` }, data: { blockedUntil: new Date(Date.now() - 1000) } });
    await confirm(second, { newPassword: NEXT, recoveryCode: recoveryCodes[0] }).expect(200);
    expect(await ctx.prisma.recoveryCode.count({ where: { userId: user.id, usedAt: null } })).toBe(9);
    expect((await events("RECOVERY_PROOF_FAILED")).length).toBe(7);
  });

  it("keeps two-factor sign-in through a password recovery, and removes it only with the password", async () => {
    const { next } = await enrol();
    const { resetToken } = (await issue().expect(201)).body;
    await confirm(resetToken, { newPassword: NEXT }).expect(400);
    await confirm(resetToken, { newPassword: NEXT, totpCode: next() }).expect(200);
    expect((await login(user.name, NEXT).expect(401)).body.code).toBe("TOTP_REQUIRED");

    const removal = (await issue("TWO_FACTOR").expect(201)).body;
    expect(removal).toMatchObject({ state: "READY", needs: "PASSWORD" });
    await confirm(removal.resetToken, { currentPassword: FIRST }).expect(401);
    expect(await ctx.prisma.totpSecret.count({ where: { userId: user.id } })).toBe(1);
    expect((await confirm(removal.resetToken, { currentPassword: NEXT }).expect(200)).body).toEqual({ reset: true, kind: "TWO_FACTOR", passwordChanged: false, totpRemoved: true });
    await login(user.name, NEXT).expect(200);
  });

  it("waits when both the password and the second factor are lost", async () => {
    await enrol();
    expect((await issue("ALL").expect(201)).body.state).toBe("WAITING");
    // Switching to the short path does not let the long one skip its wait.
    const short = (await issue("PASSWORD").expect(201)).body;
    expect((await issue("ALL").expect(201)).body.state).toBe("WAITING");
    await confirm(short.resetToken, { newPassword: NEXT }).expect(400);
    await passRecoveryWait(ctx, user.id);
    const { resetToken } = (await issue("ALL").expect(201)).body;
    expect((await confirm(resetToken, { newPassword: NEXT }).expect(200)).body.totpRemoved).toBe(true);
    await login(user.name, NEXT).expect(200);
    expect(await ctx.prisma.recoveryCode.count({ where: { userId: user.id } })).toBe(0);
  });

  it("completes once when the same code is used in parallel", async () => {
    await issue().expect(201);
    await passRecoveryWait(ctx, user.id);
    const { resetToken } = (await issue().expect(201)).body;
    const answers = await Promise.all([1, 2, 3, 4].map((n) => confirm(resetToken, { newPassword: `${NEXT}-${n}` })));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 400, 400, 400]);
    expect(await events("PASSWORD_RESET_COMPLETED")).toHaveLength(1);
    const winner = answers.findIndex((a) => a.status === 200) + 1;
    await login(user.name, `${NEXT}-${winner}`).expect(200);
  });

  it("is only for administrators who have confirmed who they are, and never for oneself", async () => {
    await issue(undefined, adminId, user.token).expect(403);
    await http().get(`/api/v1/users/${adminId}/recovery`).set(as(user.token)).expect(403);
    await http().delete(`/api/v1/users/${adminId}/recovery`).set(as(user.token)).expect(403);
    expect((await issue(undefined, adminId).expect(409)).body.code).toBe("OWN_ACCOUNT_RECOVERY");
    await ctx.prisma.session.updateMany({ where: { userId: adminId }, data: { reauthenticatedAt: new Date(Date.now() - 3600_000) } });
    expect((await issue().expect(403)).body.code).toBe("REAUTH_REQUIRED");
    await http().post("/api/v1/auth/reauthenticate").set(as(adminToken)).send({ password: ADMIN }).expect(200);
    await http().patch(`/api/v1/users/${user.id}/status`).set(as(adminToken)).send({ isActive: false }).expect(200);
    await issue().expect(409);
  });

  it("ends an unused code, and an administrator can cancel", async () => {
    await http().post("/api/v1/auth/recovery-codes/regenerate").set(as(user.token)).expect(201);
    const first = (await issue().expect(201)).body.resetToken;
    await ctx.prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { codeExpiresAt: new Date(Date.now() - 1), expiresAt: new Date(Date.now() - 1) } });
    await confirm(first, { newPassword: NEXT }).expect(400);
    expect(await ctx.app.get(AccountRecoveryService).expireAll()).toBe(1);
    expect(await events("RECOVERY_EXPIRED")).toHaveLength(1);
    const second = (await issue().expect(201)).body.resetToken;
    expect((await http().delete(`/api/v1/users/${user.id}/recovery`).set(as(adminToken)).expect(200)).body).toEqual({ cancelled: true });
    await confirm(second, { newPassword: NEXT }).expect(400);
    const outcomes = await ctx.prisma.passwordResetToken.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" }, select: { outcome: true } });
    expect(outcomes.map((o) => o.outcome)).toEqual(["COMPLETED", "EXPIRED", "CANCELLED"]);
  });

  it("opens no private data to the administrator, and writes no secret down", async () => {
    const group = (await ctx.prisma.financialGroup.findFirstOrThrow({ where: { ownerParticipantId: user.participantId, type: "PRIVATE" } })).id;
    await http().post("/api/v1/expenses").set(as(user.token)).send({ name: "Private fixture", groupId: group, dueDate: "2026-12-10", finalAmountMinor: "4200" }).expect(201);
    const { recoveryCodes } = (await http().post("/api/v1/auth/recovery-codes/regenerate").set(as(user.token)).expect(201)).body as { recoveryCodes: string[] };
    const { resetToken } = (await issue().expect(201)).body;
    // The administrator holds the code, and still gets neither a session nor the data.
    const refused = await confirm(resetToken, { newPassword: NEXT }).expect(400);
    expect(refused.headers["set-cookie"]).toBeUndefined();
    await http().get(`/api/v1/groups/${group}`).set(as(adminToken)).expect(403);
    const search = await http().get("/api/v1/expenses?search=Private%20fixture").set(as(adminToken)).expect(200);
    expect(JSON.stringify(search.body)).not.toContain("Private fixture");
    const done = await confirm(resetToken, { newPassword: NEXT, recoveryCode: recoveryCodes[0] }).expect(200);
    expect(done.body.accessToken).toBeUndefined();

    const written = JSON.stringify([
      await ctx.prisma.auditEvent.findMany({ where: { entityId: user.id } }), await ctx.prisma.securityEvent.findMany(),
      await ctx.prisma.notification.findMany(), await ctx.prisma.passwordResetToken.findMany(),
    ]);
    for (const secret of [resetToken, recoveryCodes[0]!, NEXT, FIRST]) expect(written).not.toContain(secret);
    const actions = (await ctx.prisma.auditEvent.findMany({ where: { entityId: user.id } })).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["PASSWORD_RESET_ISSUED", "PASSWORD_RESET_COMPLETED"]));
  });

  it("recovers the last administrator from the server with a one-time code", async () => {
    const root = resolve(__dirname, "..");
    const run = (...args: string[]) => execFileSync(join(root, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx"),
      [join(root, "src", "cli", "recover-admin.ts"), ...args], { cwd: root, encoding: "utf8", stdio: "pipe", shell: process.platform === "win32", env: { ...process.env, DATABASE_URL: `file:${ctx.dbPath.replace(/\\/g, "/")}` } });
    expect(() => run("--username", "head_admin", "--password", NEXT)).toThrow();
    expect(() => run("--username", user.name)).toThrow();
    const output = run("--username", "head_admin");
    await login("head_admin", ADMIN).expect(200); // Nothing has changed yet. Signing in also ends the recovery.
    const code = (text: string) => decodeURIComponent(/token=(\S+)/.exec(text)![1]!);
    await confirm(code(output), { newPassword: NEXT }).expect(400);
    await confirm(code(run("--username", "head_admin")), { newPassword: NEXT }).expect(200);
    await login("head_admin", ADMIN).expect(401);
    adminToken = (await login("head_admin", NEXT).expect(200)).body.accessToken;
    expect(await ctx.prisma.securityEvent.count({ where: { eventType: "ADMIN_CLI_RECOVERY", targetUserId: adminId } })).toBe(2);
  }, 60000);
});
