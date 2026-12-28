import * as OTPAuth from "otpauth";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext, passRecoveryWait } from "./test-app";

describe("WP-02 Identity, Auth, Sessions, TOTP & Invitations", () => {
  let ctx: TestContext;
  let adminToken = "";
  let jonToken = "";
  let jonUserId = "";

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("completes first-time setup once and rejects duplicate initialization", async () => {
    const status1 = await request(ctx.app.getHttpServer())
      .get("/api/v1/setup/status")
      .expect(200);
    expect(status1.body.initialized).toBe(false);

    const setupHeaders = await issueTestSetupHeaders(ctx);
    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Solberg Household",
        adminDisplayName: "Emma Solberg",
        adminUsername: "emma",
        adminEmail: "emma@example.test",
        adminPassword: "StrongPassword!2026",
        currencySymbol: "kr",
        timeZone: "Europe/Oslo",
        language: "nb",
        initialPeriodKey: "2026-12",
      })
      .expect(201);

    expect(init.body.user.username).toBe("emma");
    expect(init.body.activePeriodKey).toBe("2026-12");
    expect(init.body.accessToken).toBeTruthy();
    adminToken = init.body.accessToken;

    const status2 = await request(ctx.app.getHttpServer())
      .get("/api/v1/setup/status")
      .expect(200);
    expect(status2.body.initialized).toBe(true);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .send({
        householdName: "Other",
        adminDisplayName: "Hacker",
        adminUsername: "hacker",
        adminPassword: "StrongPassword!2026",
      })
      .expect(409);
  });

  it("denies unauthenticated requests and enforces CSRF on cookie-authenticated mutations", async () => {
    await request(ctx.app.getHttpServer()).get("/api/v1/auth/me").expect(401);

    const loginRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "emma@example.test", password: "StrongPassword!2026" })
      .expect(200);

    const cookies = loginRes.headers["set-cookie"] as unknown as string[];
    expect(cookies).toBeDefined();
    const csrfToken = loginRes.body.csrfToken as string;

    // Cookie mutation WITHOUT CSRF header must fail with 403
    const noCsrf = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/logout")
      .set("Cookie", cookies)
      .expect(403);
    expect(noCsrf.body.code).toBe("CSRF_TOKEN_INVALID");

    // Cookie mutation WITH valid CSRF header succeeds
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/logout")
      .set("Cookie", cookies)
      .set("X-CSRF-Token", csrfToken)
      .expect(200);
  });

  it("invites a new member, accepts once, and enforces anti-enumeration + brute-force lockout", async () => {
    const inviteRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        displayName: "Jon Solberg",
        email: "jon@example.test",
        roleKeyOrId: "member",
      })
      .expect(201);

    const inviteToken = inviteRes.body.inviteToken as string;
    expect(inviteToken).toBeTruthy();

    const accepted = await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations/accept")
      .send({
        token: inviteToken,
        username: "jon",
        password: "JonPassword!2026",
      })
      .expect(201);

    expect(accepted.body.user.username).toBe("jon");
    jonToken = accepted.body.accessToken;
    jonUserId = accepted.body.user.id;

    // Replay of one-time invitation must fail
    await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations/accept")
      .send({
        token: inviteToken,
        username: "jon2",
        password: "JonPassword!2026",
      })
      .expect(400);

    // Non-existent user vs wrong password produce identical error code/message
    const unknownRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "nonexistent", password: "WrongPassword123!" })
      .expect(401);
    const wrongPwRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "jon", password: "WrongPassword123!" })
      .expect(401);
    expect(unknownRes.body.code).toBe("INVALID_CREDENTIALS");
    expect(wrongPwRes.body.code).toBe("INVALID_CREDENTIALS");
    expect(unknownRes.body.message).toBe(wrongPwRes.body.message);

    // Trigger brute-force lockout after 5 failed attempts
    for (let i = 0; i < 4; i++) {
      await request(ctx.app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ identifier: "jon", password: "WrongPassword123!" })
        .expect(401);
    }
    const lockedRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "jon", password: "JonPassword!2026" })
      .expect(401);
    // The right password is refused with the same answer, which does not reveal the lock (IPA-23).
    expect(lockedRes.body.code).toBe("INVALID_CREDENTIALS");
    expect(lockedRes.body.message).toBe(unknownRes.body.message);
  });

  it("supports admin one-time password reset unlocking the account and revoking old sessions", async () => {
    // Jon has no other factor, so the code comes after the waiting period.
    const waiting = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/password-reset/issue")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ userId: jonUserId })
      .expect(201);
    expect(waiting.body).toMatchObject({ state: "WAITING" });
    await passRecoveryWait(ctx, jonUserId);
    const resetIssue = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/password-reset/issue")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ userId: jonUserId })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/password-reset/confirm")
      .send({
        token: resetIssue.body.resetToken,
        newPassword: "JonNewPassword!2026",
      })
      .expect(200);

    // Old token must be revoked
    await request(ctx.app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(401);

    // Login with new password succeeds
    const relogin = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "jon", password: "JonNewPassword!2026" })
      .expect(200);
    jonToken = relogin.body.accessToken;
  });

  it("enrolls TOTP 2FA, requires 2FA on login, and consumes single-use recovery codes", async () => {
    const setupRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/totp/setup")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(201);

    const secretBase32 = setupRes.body.secret as string;
    const totp = new OTPAuth.TOTP({
      issuer: "Kost",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    });

    const enrolmentCode = totp.generate();
    const enableRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/totp/enable")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ code: enrolmentCode })
      .expect(200);

    expect(enableRes.body.enabled).toBe(true);
    const recoveryCodes = enableRes.body.recoveryCodes as string[];
    expect(recoveryCodes).toHaveLength(10);

    // Login without TOTP code must return TOTP_REQUIRED
    const needTotp = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "jon", password: "JonNewPassword!2026" })
      .expect(401);
    expect(needTotp.body.code).toBe("TOTP_REQUIRED");

    const signIn = (totpCode: string) => request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "jon", password: "JonNewPassword!2026", totpCode });
    // The code that enrolled has been used.
    expect((await signIn(enrolmentCode).expect(401)).body.code).toBe("INVALID_TOTP_CODE");

    // Login with a later live code succeeds, once, also when sent twice at the same time.
    const next = totp.generate({ timestamp: Date.now() + 30_000 });
    const both = await Promise.all([signIn(next), signIn(next)]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 401]);

    // Login with a recovery code succeeds once
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({
        identifier: "jon",
        password: "JonNewPassword!2026",
        recoveryCode: recoveryCodes[0],
      })
      .expect(200);

    // Reusing the same recovery code must fail
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({
        identifier: "jon",
        password: "JonNewPassword!2026",
        recoveryCode: recoveryCodes[0],
      })
      .expect(401);
  });

  it("lists sessions and supports remote session revocation + logout-all", async () => {
    const sessionsRes = await request(ctx.app.getHttpServer())
      .get("/api/v1/sessions")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);

    expect(sessionsRes.body.items.length).toBeGreaterThanOrEqual(2);
    const otherSession = sessionsRes.body.items.find(
      (s: { isCurrent: boolean; isActive: boolean }) => !s.isCurrent && s.isActive,
    );
    expect(otherSession).toBeDefined();

    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/sessions/${otherSession.id}`)
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/logout-all")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);

    await request(ctx.app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(401);
  });
});
