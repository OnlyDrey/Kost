import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import * as OTPAuth from "otpauth";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AccountRecoveryService } from "../src/modules/auth/account-recovery.service";
import { legacyRecoveryCodeHash } from "../src/modules/auth/crypto.util";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const ADMIN = "Synthetic-admin-password";
const FIRST = "Synthetic-first-password";
const NEXT = "Synthetic-other-password";

describe("Account recovery (PD-IPA-08, PD-IPA-15)", () => {
  let ctx: TestContext; let adminId = ""; let adminToken = "";
  let serial = 0; let user = { id: "", name: "", token: "", participantId: "" };
  const http = () => request(ctx.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const login = (name: string, password: string, extra: object = {}) => http().post("/api/v1/auth/login").send({ identifier: name, password, ...extra });
  const issue = (userId = user.id, token = adminToken) => http().post("/api/v1/auth/password-reset/issue").set(as(token)).send({ userId });
  const makeCodes = async () => ((await http().post("/api/v1/auth/recovery-codes/regenerate").set(as(user.token)).expect(201)).body as { recoveryCodes: string[] }).recoveryCodes;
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
    await issue(made.id).expect(409);
  });

  it("fails closed for an account without a factor of its own, however often and however it is asked", async () => {
    const before = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    for (let i = 0; i < 2; i++) expect((await issue().expect(409)).body.code).toBe("NO_RECOVERY_FACTOR");
    // The earlier ways around it are gone, not only hidden.
    for (const kind of ["PASSWORD", "TWO_FACTOR", "ALL"]) {
      await http().post("/api/v1/auth/password-reset/issue").set(as(adminToken)).send({ userId: user.id, kind }).expect(400);
    }
    expect((await http().get(`/api/v1/users/${user.id}/recovery`).set(as(adminToken)).expect(200)).body).toEqual({ userId: user.id, hasFactor: false, recovery: null });
    expect(await ctx.prisma.passwordResetToken.count({ where: { userId: user.id, purpose: { not: "ACTIVATION" } } })).toBe(0);
    expect(await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toEqual(before);
    expect(await events("RECOVERY_REFUSED")).toHaveLength(2);
    // The person is told that they have nothing to recover the account with.
    expect((await http().get("/api/v1/auth/me").set(as(user.token)).expect(200)).body).toMatchObject({ unusedRecoveryCodes: 0, totpEnabled: false, pendingRecovery: null });
    await login(user.name, FIRST).expect(200);
  });

  it("does not count a code that could be worked out from a copy of the database", async () => {
    await ctx.prisma.recoveryCode.create({ data: { userId: user.id, codeHash: legacyRecoveryCodeHash(user.id, "ABCD-EFGH") } });
    expect((await issue().expect(409)).body.code).toBe("NO_RECOVERY_FACTOR");
    expect((await http().get("/api/v1/auth/me").set(as(user.token)).expect(200)).body.unusedRecoveryCodes).toBe(0);
    // Nor when the account has another factor.
    await enrol();
    await ctx.prisma.recoveryCode.create({ data: { userId: user.id, codeHash: legacyRecoveryCodeHash(user.id, "ABCD-EFGH") } });
    const { resetToken } = (await issue().expect(201)).body;
    await confirm(resetToken, { newPassword: NEXT, recoveryCode: "ABCD-EFGH" }).expect(401);
  });

  it("recovers without two-factor sign-in with a personal code, and ends every session", async () => {
    const recoveryCodes = await makeCodes();
    expect(recoveryCodes).toHaveLength(10);
    for (const code of recoveryCodes) expect(code).toMatch(/^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
    const second = (await login(user.name, FIRST).expect(200)).body.accessToken as string;
    const early = (await issue().expect(201)).body;
    const made = (await issue().expect(201)).body;
    expect(Object.keys(made).sort()).toEqual(["expiresAt", "resetPath", "resetToken", "userId"]);
    expect(Date.parse(made.expiresAt) - Date.now()).toBeLessThanOrEqual(30 * 60_000);
    expect((await http().get("/api/v1/auth/me").set(as(user.token)).expect(200)).body.pendingRecovery).toEqual({ requestedAt: expect.any(String) });
    // The newest code is the only one, and neither a weak password nor a missing proof uses it up.
    expect((await confirm(early.resetToken, { newPassword: NEXT, recoveryCode: recoveryCodes[0] }).expect(400)).body.code).toBe("INVALID_RESET_TOKEN");
    expect((await confirm(made.resetToken, { newPassword: "short", recoveryCode: recoveryCodes[0] }).expect(400)).body.code).toBe("WEAK_PASSWORD");
    expect((await confirm(made.resetToken, { newPassword: NEXT }).expect(400)).body.code).toBe("RECOVERY_PROOF_REQUIRED");
    expect((await confirm(made.resetToken, { newPassword: NEXT, recoveryCode: recoveryCodes[0] }).expect(200)).body).toEqual({ reset: true, totpRemoved: false, codesLeft: 9 });
    for (const token of [user.token, second]) await http().get("/api/v1/auth/me").set(as(token)).expect(401);
    await login(user.name, FIRST).expect(401);
    await login(user.name, NEXT).expect(200);
    expect((await confirm(made.resetToken, { newPassword: FIRST, recoveryCode: recoveryCodes[1] }).expect(400)).body.code).toBe("INVALID_RESET_TOKEN");
    // The personal code is spent as well.
    const again = (await issue().expect(201)).body.resetToken;
    await confirm(again, { newPassword: FIRST, recoveryCode: recoveryCodes[0] }).expect(401);
    await confirm(again, { newPassword: FIRST, recoveryCode: recoveryCodes[1] }).expect(200);
  });

  it("gives an administrator no way to make, replace or remove somebody else's factor", async () => {
    const mine = await makeCodes();
    const kept = async () => ({
      codes: await ctx.prisma.recoveryCode.findMany({ where: { userId: user.id }, orderBy: { id: "asc" } }),
      totp: await ctx.prisma.totpSecret.findUnique({ where: { userId: user.id } }),
      hash: (await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash,
    });
    const before = await kept();
    // Each of these works on the administrator's own account, whatever else is sent along.
    await http().post("/api/v1/auth/recovery-codes/regenerate").set(as(adminToken)).send({ userId: user.id });
    await http().post("/api/v1/auth/totp/setup").set(as(adminToken)).send({ userId: user.id });
    await http().post("/api/v1/auth/totp/disable").set(as(adminToken)).send({ userId: user.id });
    await http().post("/api/v1/auth/password").set(as(adminToken)).send({ userId: user.id, currentPassword: ADMIN, newPassword: NEXT }).expect(400);
    // Editing the account, its address, its role or its status changes nothing it is proven with.
    const edit = (body: object) => http().patch(`/api/v1/users/${user.id}`).set(as(adminToken)).send(body);
    await edit({ email: "taken-over@example.test", username: `${user.name}_x` }).expect(200);
    for (const extra of [{ password: NEXT }, { passwordHash: "x" }, { totpEnabled: false }, { recoveryCodes: [] }]) await edit(extra).expect(400);
    await http().put(`/api/v1/users/${user.id}/roles`).set(as(adminToken)).send({ roleIdsOrKeys: ["viewer"] }).expect(200);
    for (const isActive of [false, true]) await http().patch(`/api/v1/users/${user.id}/status`).set(as(adminToken)).send({ isActive }).expect(200);
    // An account in use cannot be activated, invited or made again.
    await http().post(`/api/v1/users/${user.id}/activation/reissue`).set(as(adminToken)).send({}).expect(409);
    await http().post(`/api/v1/participants/${user.participantId}/account`).set(as(adminToken)).send({ username: "another_one" }).expect(409);
    const invited = await http().post("/api/v1/invitations").set(as(adminToken)).send({ displayName: "Again", participantId: user.participantId, roleKeyOrId: "member" });
    expect(invited.status).toBeGreaterThanOrEqual(400);
    expect(await kept()).toEqual(before);

    // The administrator's own code proves nothing for somebody else.
    const own = ((await http().post("/api/v1/auth/recovery-codes/regenerate").set(as(adminToken)).expect(201)).body as { recoveryCodes: string[] }).recoveryCodes;
    const { resetToken } = (await issue().expect(201)).body;
    await confirm(resetToken, { newPassword: NEXT, recoveryCode: own[0] }).expect(401);
    await confirm(resetToken, { newPassword: NEXT, recoveryCode: mine[0] }).expect(200);
    await ctx.prisma.recoveryCode.deleteMany({ where: { userId: adminId } });
  });

  it("ends when the person shows that they have their account", async () => {
    await makeCodes();
    await issue().expect(201);
    expect((await http().post("/api/v1/auth/recovery/cancel").set(as(user.token)).expect(200)).body).toEqual({ cancelled: true });
    const { resetToken } = (await issue().expect(201)).body;
    await login(user.name, FIRST).expect(200);
    const [code] = await makeCodes();
    await confirm(resetToken, { newPassword: NEXT, recoveryCode: code }).expect(400);
    await issue().expect(201);
    await makeCodes();
    expect(await ctx.prisma.passwordResetToken.count({ where: { userId: user.id, usedAt: null } })).toBe(0);
    expect(await events("RECOVERY_CANCELLED")).toHaveLength(3);
  });

  it("asks for a personal code, and limits the guesses", async () => {
    const recoveryCodes = await makeCodes();
    const { resetToken } = (await issue().expect(201)).body;
    expect((await confirm(resetToken, { newPassword: NEXT }).expect(400)).body).toMatchObject({ code: "RECOVERY_PROOF_REQUIRED", details: { needsProof: true, totpEnabled: false } });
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

  it("keeps two-factor sign-in through a recovery, and removes it only with a personal code", async () => {
    const { next, recoveryCodes } = await enrol();
    const { resetToken } = (await issue().expect(201)).body;
    const code = next();
    await confirm(resetToken, { newPassword: NEXT }).expect(400);
    // The present password is no recovery factor, and the app proves that it is not lost.
    await confirm(resetToken, { newPassword: NEXT, currentPassword: FIRST }).expect(400);
    expect((await confirm(resetToken, { newPassword: NEXT, totpCode: code, removeTotp: true }).expect(400)).body.code).toBe("RECOVERY_CODE_REQUIRED");
    expect((await confirm(resetToken, { newPassword: NEXT, totpCode: code }).expect(200)).body.totpRemoved).toBe(false);
    expect((await login(user.name, NEXT).expect(401)).body.code).toBe("TOTP_REQUIRED");
    // A two-factor code is not accepted twice, in a recovery either.
    const second = (await issue().expect(201)).body.resetToken;
    await confirm(second, { newPassword: FIRST, totpCode: code }).expect(401);

    // Both the password and the phone are lost, and the codes are not.
    expect((await confirm(second, { newPassword: "Short-one-1", recoveryCode: recoveryCodes[0], removeTotp: true }).expect(400)).body.code).toBe("WEAK_PASSWORD");
    expect((await confirm(second, { newPassword: FIRST, recoveryCode: recoveryCodes[0], removeTotp: true }).expect(200)).body).toEqual({ reset: true, totpRemoved: true, codesLeft: 9 });
    await login(user.name, FIRST).expect(200);
    expect(await events("TOTP_RESET_COMPLETED")).toHaveLength(1);
  });

  it("lets somebody who has lost only the phone turn two-factor sign-in off alone, with the password and codes", async () => {
    const { recoveryCodes } = await enrol();
    const token = (await login(user.name, FIRST, { recoveryCode: recoveryCodes[0] }).expect(200)).body.accessToken as string;
    await http().post("/api/v1/auth/reauthenticate").set(as(token)).send({ password: FIRST, recoveryCode: recoveryCodes[0] }).expect(401);
    await http().post("/api/v1/auth/reauthenticate").set(as(token)).send({ password: NEXT, recoveryCode: recoveryCodes[1] }).expect(401);
    await http().post("/api/v1/auth/reauthenticate").set(as(token)).send({ password: FIRST, recoveryCode: recoveryCodes[1] }).expect(200);
    await http().post("/api/v1/auth/totp/disable").set(as(token)).send({}).expect(200);
    // The remaining codes still recover the account.
    expect((await http().get("/api/v1/auth/me").set(as(token)).expect(200)).body).toMatchObject({ totpEnabled: false, unusedRecoveryCodes: 8 });
  });

  it("completes once when the same code is used in parallel", async () => {
    const recoveryCodes = await makeCodes();
    const { resetToken } = (await issue().expect(201)).body;
    const answers = await Promise.all([1, 2, 3, 4].map((n) => confirm(resetToken, { newPassword: `${NEXT}-${n}`, recoveryCode: recoveryCodes[n] })));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(1);
    expect(await events("PASSWORD_RESET_COMPLETED")).toHaveLength(1);
    const winner = answers.findIndex((a) => a.status === 200) + 1;
    await login(user.name, `${NEXT}-${winner}`).expect(200);

    // Nor does one personal code complete anything twice.
    const second = (await issue().expect(201)).body.resetToken;
    const same = await Promise.all([1, 2, 3].map((n) => confirm(second, { newPassword: `${NEXT}-${n}`, recoveryCode: recoveryCodes[9] })));
    expect(same.filter((a) => a.status === 200)).toHaveLength(1);
    expect(await events("PASSWORD_RESET_COMPLETED")).toHaveLength(2);
  });

  it("is only for administrators who have confirmed who they are, and never for oneself", async () => {
    await makeCodes();
    await issue(adminId, user.token).expect(403);
    await http().get(`/api/v1/users/${adminId}/recovery`).set(as(user.token)).expect(403);
    await http().delete(`/api/v1/users/${adminId}/recovery`).set(as(user.token)).expect(403);
    expect((await issue(adminId).expect(409)).body.code).toBe("OWN_ACCOUNT_RECOVERY");
    await ctx.prisma.session.updateMany({ where: { userId: adminId }, data: { reauthenticatedAt: new Date(Date.now() - 3600_000) } });
    expect((await issue().expect(403)).body.code).toBe("REAUTH_REQUIRED");
    await http().post("/api/v1/auth/reauthenticate").set(as(adminToken)).send({ password: ADMIN }).expect(200);
    await http().patch(`/api/v1/users/${user.id}/status`).set(as(adminToken)).send({ isActive: false }).expect(200);
    await issue().expect(409);
  });

  it("ends an unused code, and an administrator can cancel", async () => {
    const [code] = await makeCodes();
    const first = (await issue().expect(201)).body.resetToken;
    await ctx.prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect((await confirm(first, { newPassword: NEXT, recoveryCode: code }).expect(400)).body.code).toBe("INVALID_RESET_TOKEN");
    expect(await ctx.app.get(AccountRecoveryService).expireAll()).toBe(1);
    expect(await events("RECOVERY_EXPIRED")).toHaveLength(1);
    const second = (await issue().expect(201)).body.resetToken;
    expect((await http().delete(`/api/v1/users/${user.id}/recovery`).set(as(adminToken)).expect(200)).body).toEqual({ cancelled: true });
    expect((await confirm(second, { newPassword: NEXT, recoveryCode: code }).expect(400)).body.code).toBe("INVALID_RESET_TOKEN");
    const outcomes = await ctx.prisma.passwordResetToken.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" }, select: { outcome: true } });
    expect(outcomes.map((o) => o.outcome)).toEqual(["COMPLETED", "EXPIRED", "CANCELLED"]);
  });

  it("opens no private data to the administrator, and writes no secret down", async () => {
    const group = (await ctx.prisma.financialGroup.findFirstOrThrow({ where: { ownerParticipantId: user.participantId, type: "PRIVATE" } })).id;
    await http().post("/api/v1/expenses").set(as(user.token)).send({ name: "Private fixture", groupId: group, dueDate: "2026-12-10", finalAmountMinor: "4200" }).expect(201);
    const recoveryCodes = await makeCodes();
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
    // Not for members: without a factor of their own there is no recovery, on the server either.
    expect(() => run("--username", user.name, "--disable-totp")).toThrow();
    const output = run("--username", "head_admin");
    await login("head_admin", ADMIN).expect(200); // Nothing has changed yet. Signing in also ends the recovery.
    const code = (text: string) => decodeURIComponent(/token=(\S+)/.exec(text)![1]!);
    await confirm(code(output), { newPassword: NEXT }).expect(400);
    await confirm(code(run("--username", "head_admin")), { newPassword: NEXT }).expect(200);
    await login("head_admin", ADMIN).expect(401);
    adminToken = (await login("head_admin", NEXT).expect(200)).body.accessToken;
    // With a factor, the server's code alone is not enough either, unless its operator gives the factor up.
    const own = ((await http().post("/api/v1/auth/recovery-codes/regenerate").set(as(adminToken)).expect(201)).body as { recoveryCodes: string[] }).recoveryCodes;
    const guarded = code(run("--username", "head_admin"));
    await confirm(guarded, { newPassword: ADMIN }).expect(400);
    await confirm(guarded, { newPassword: ADMIN, recoveryCode: own[0] }).expect(200);
    expect((await confirm(code(run("--username", "head_admin", "--disable-totp")), { newPassword: NEXT }).expect(200)).body.codesLeft).toBe(0);
    await login("head_admin", NEXT).expect(200);
    expect(await ctx.prisma.securityEvent.count({ where: { eventType: "ADMIN_CLI_RECOVERY", targetUserId: adminId } })).toBe(4);
  }, 60000);
});
