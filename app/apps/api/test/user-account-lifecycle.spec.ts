import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import * as OTPAuth from "otpauth";
import {
  createTestApp,
  issueTestSetupHeaders,
  type TestContext, passRecoveryWait } from "./test-app";

describe("User & Account Lifecycle Management (real backend)", () => {
  let ctx: TestContext;
  let adminToken: string;
  let adminUserId: string;
  let adminParticipantId: string;
  let sharedGroupId: string;
  let minaParticipantId: string;
  let minaUserId: string;
  let minaActivationToken: string;
  let expenseId: string;
  let allocationRuleId: string;
  let minaInitialAllocationMinor: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    const server = ctx.app.getHttpServer();
    const setupHeaders = await issueTestSetupHeaders(ctx);

    const init = await request(server)
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Nordås Test Household",
        adminFirstName: "Aksel",
        adminMiddleName: "Bjørk",
        adminLastName: "Nordås",
        adminDisplayName: "Aksel",
        adminUsername: "aksel",
        adminEmail: "aksel@example.test",
        adminPassword: "AkselSecurePassword123!",
        initialPeriodKey: "2026-12",
      })
      .expect(201);

    adminToken = init.body.accessToken as string;
    adminUserId = init.body.user.id as string;
    adminParticipantId = init.body.user.participantId as string;
    sharedGroupId = init.body.sharedGroupId as string;

    // Create Mina as a pre-account financial participant with designated role "member"
    const minaRes = await request(server)
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        firstName: "Mina",
        middleName: "Kristine",
        lastName: "Nordås",
        displayName: "Mina",
        designatedRoleKey: "member",
      })
      .expect(201);
    minaParticipantId = minaRes.body.id as string;

    // Add Mina to the shared group
    await request(server)
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ participantId: minaParticipantId, role: "MEMBER", status: "ACTIVE" })
      .expect(201);

    // Create a custom percentage allocation rule including Mina (60/40)
    const ruleRes = await request(server)
      .post("/api/v1/allocation-rules")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "60/40 Felles",
        scopeType: "GENERAL",
        method: "PERCENT",
        effectiveFrom: "2026-12-01",
        members: [
          { participantId: adminParticipantId, percentBps: 6000 },
          { participantId: minaParticipantId, percentBps: 4000 },
        ],
      })
      .expect(201);
    allocationRuleId = ruleRes.body.id as string;

    // Create a shared expense allocated across Aksel and Mina
    const expRes = await request(server)
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        groupId: sharedGroupId,
        name: "Strøm desember",
        dueDate: "2026-12-20",
        allocationRuleId,
        amountState: "CONFIRMED",
        finalAmountMinor: "250000",
        expectedAmountMinor: "250000",
      })
      .expect(201);
    expenseId = expRes.body.id as string;

    const alloc = await ctx.prisma.expenseAllocation.findFirstOrThrow({
      where: { expenseId, participantId: minaParticipantId },
    });
    minaInitialAllocationMinor = alloc.shareMinor.toString();
    expect(minaInitialAllocationMinor).toBe("100000");

    // Define pre-account salary for Mina (which also queues a pending participant notification)
    await request(server)
      .post(`/api/v1/salaries/${minaParticipantId}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "62000000",
        taxPercentBps: 3000,
        adminConfirmed: true,
        reason: "Initial household income split",
      })
      .expect(201);
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("18.1 converts an existing participant into a pending account atomically without duplicating participant or altering financial history", async () => {
    const server = ctx.app.getHttpServer();
    const countBefore = await ctx.prisma.participant.count();

    // Verify initial status is PARTICIPANT_ONLY
    const listBefore = await request(server)
      .get("/api/v1/participants?pageSize=20")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const minaBefore = (listBefore.body.items as Array<Record<string, unknown>>).find(
      (p) => p.id === minaParticipantId,
    );
    expect(minaBefore?.accountStatus).toBe("PARTICIPANT_ONLY");
    expect(minaBefore?.user).toBeNull();

    // Validation failures roll back cleanly without leaving orphan User records
    await request(server)
      .post(`/api/v1/participants/${minaParticipantId}/account`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ username: "system", roleKeyOrId: "member" })
      .expect(400);

    await request(server)
      .post(`/api/v1/participants/${minaParticipantId}/account`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ username: "AKSEL", roleKeyOrId: "member" })
      .expect(409);

    await request(server)
      .post(`/api/v1/participants/${minaParticipantId}/account`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ username: "mina", roleKeyOrId: "participant" })
      .expect(400);

    expect(
      await ctx.prisma.user.findUnique({ where: { participantId: minaParticipantId } }),
    ).toBeNull();

    // Fail the last insert, after user, role, preferences and private group provisioning.
    const original = await ctx.prisma.participant.findUniqueOrThrow({ where: { id: minaParticipantId } });
    const groupCount = await ctx.prisma.financialGroup.count();
    await ctx.prisma.$executeRaw`CREATE TRIGGER fail_activation_insert
      BEFORE INSERT ON password_reset_tokens BEGIN SELECT RAISE(ABORT, 'test activation failure'); END`;
    try {
      const failed = await request(server)
        .post(`/api/v1/participants/${minaParticipantId}/account`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ username: "rollback_check", roleKeyOrId: "viewer" })
        .expect(400);
      expect(failed.body.code).toBe("FOREIGN_KEY_VIOLATION");
    } finally {
      await ctx.prisma.$executeRaw`DROP TRIGGER fail_activation_insert`;
    }
    expect(await ctx.prisma.participant.findUnique({ where: { id: minaParticipantId } })).toEqual(original);
    expect(await ctx.prisma.user.findUnique({ where: { participantId: minaParticipantId } })).toBeNull();
    expect(await ctx.prisma.financialGroup.count()).toBe(groupCount);

    // Concurrent account creation attempts for the same participant: exactly one succeeds
    const [r1, r2] = await Promise.all([
      request(server)
        .post(`/api/v1/participants/${minaParticipantId}/account`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          username: "mina",
          email: "mina@example.test",
          roleKeyOrId: "member",
        }),
      request(server)
        .post(`/api/v1/participants/${minaParticipantId}/account`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          username: "mina_dup",
          roleKeyOrId: "member",
        }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const winner = r1.status === 201 ? r1 : r2;

    minaUserId = winner.body.id as string;
    minaActivationToken = winner.body.activationToken as string;
    expect(winner.body.participantId).toBe(minaParticipantId);
    expect(winner.body.accountStatus).toBe("PENDING_ACTIVATION");
    expect(minaActivationToken.length).toBeGreaterThan(20);
    expect(winner.body.activationPath).toContain("/#/activate-account?token=");

    // Normalize username to "mina" if r2 won the race
    if (winner.body.username !== "mina") {
      await request(server)
        .patch(`/api/v1/users/${minaUserId}`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ username: "mina", email: "mina@example.test" })
        .expect(200);
    }

    // No duplicate participant created
    expect(await ctx.prisma.participant.count()).toBe(countBefore);

    // Existing group membership, allocation rule, and expense allocation remain untouched
    const membership = await ctx.prisma.groupMembership.findFirst({
      where: { groupId: sharedGroupId, participantId: minaParticipantId, status: "ACTIVE" },
    });
    expect(membership).toBeTruthy();

    const allocAfter = await ctx.prisma.expenseAllocation.findFirstOrThrow({
      where: { expenseId, participantId: minaParticipantId },
    });
    expect(allocAfter.shareMinor.toString()).toBe(minaInitialAllocationMinor);

    // Username is immediately visible on /participants with PENDING_ACTIVATION status
    const listAfter = await request(server)
      .get("/api/v1/participants?pageSize=20")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const minaAfter = (listAfter.body.items as Array<{ id: string; accountStatus: string; user: { username: string; isActive: boolean } | null }>).find(
      (p) => p.id === minaParticipantId,
    );
    expect(minaAfter?.accountStatus).toBe("PENDING_ACTIVATION");
    expect(minaAfter?.user?.username).toBe("mina");
    expect(minaAfter?.user?.isActive).toBe(false);

    // Disabling first must not transform a pending account into a reactivatable one.
    await request(server)
      .patch(`/api/v1/users/${minaUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(409);

    // Pending account cannot be force-enabled directly without activation
    const enablePending = await request(server)
      .patch(`/api/v1/users/${minaUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: true })
      .expect(409);
    expect(enablePending.body.code).toBe("ACCOUNT_PENDING_ACTIVATION");

    // Audit log recorded without leaking activation token
    const audit = await ctx.prisma.auditEvent.findFirst({
      where: { entityType: "user", entityId: minaUserId, action: "CREATE_ACCOUNT" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).not.toContain(minaActivationToken);
  });

  it("18.3 enforces single-use, expiration, revocation, reissue, password policy, and pending notification delivery during activation", async () => {
    const server = ctx.app.getHttpServer();

    // Revoking activation token invalidates it immediately
    await request(server)
      .post(`/api/v1/users/${minaUserId}/activation/revoke`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({})
      .expect(200);

    await request(server)
      .post("/api/v1/auth/activate-account")
      .send({ token: minaActivationToken, newPassword: "MinaStrongPassword123!" })
      .expect(400);

    // Reissue activation token
    const reissued1 = await request(server)
      .post(`/api/v1/users/${minaUserId}/activation/reissue`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ expiresInHours: 48 })
      .expect(200);
    const expiredToken = reissued1.body.activationToken as string;

    // Backdate token to test expiration rejection
    await ctx.prisma.passwordResetToken.updateMany({
      where: { userId: minaUserId, usedAt: null },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await request(server)
      .post("/api/v1/auth/activate-account")
      .send({ token: expiredToken, newPassword: "MinaStrongPassword123!" })
      .expect(400);

    // Reissue fresh valid activation token
    const reissued2 = await request(server)
      .post(`/api/v1/users/${minaUserId}/activation/reissue`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({})
      .expect(200);
    minaActivationToken = reissued2.body.activationToken as string;

    // Reject weak password (< 15 chars)
    await request(server)
      .post("/api/v1/auth/activate-account")
      .send({ token: minaActivationToken, newPassword: "shortPassword1" })
      .expect(400);

    // Activate account with strong password
    const attempts = await Promise.all([1, 2].map(() =>
      request(server).post("/api/v1/auth/activate-account")
        .send({ token: minaActivationToken, newPassword: "MinaStrongPassword123!" }),
    ));
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 400]);
    const activated = attempts.find((r) => r.status === 200)!;
    expect(activated.body.activated).toBe(true);
    expect(activated.body.username).toBe("mina");

    // Single-use replay rejected
    await request(server)
      .post("/api/v1/auth/activate-account")
      .send({ token: minaActivationToken, newPassword: "AnotherStrongPassword123!" })
      .expect(400);

    // Mina can now authenticate and holds only "member" role (no privilege escalation)
    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina", password: "MinaStrongPassword123!" })
      .expect(200);
    expect(login.body.user.id).toBe(minaUserId);
    expect(login.body.user.participantId).toBe(minaParticipantId);
    expect(login.body.user.roles).toEqual(["member"]);

    // Queued pre-account notification was delivered upon activation
    const notifications = await request(server)
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .expect(200);
    expect((notifications.body.items as unknown[]).length).toBeGreaterThanOrEqual(1);
  });

  it("18.2 supports username availability, self-service & admin username changes, reauth enforcement, case-insensitive uniqueness, and login switchover", async () => {
    const server = ctx.app.getHttpServer();

    const minaLogin = await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina", password: "MinaStrongPassword123!" })
      .expect(200);
    const minaToken = minaLogin.body.accessToken as string;
    const minaSessionId = minaLogin.body.sessionId as string;

    // Availability checks
    const availOk = await request(server)
      .get("/api/v1/users/username-availability?username=mina_n")
      .set("Authorization", `Bearer ${minaToken}`)
      .expect(200);
    expect(availOk.body).toMatchObject({ valid: true, available: true, normalized: "mina_n" });

    const availTaken = await request(server)
      .get("/api/v1/users/username-availability?username=AKSEL")
      .set("Authorization", `Bearer ${minaToken}`)
      .expect(200);
    expect(availTaken.body).toMatchObject({ valid: true, available: false, reason: "TAKEN" });

    const availInvalid = await request(server)
      .get("/api/v1/users/username-availability?username=@mina")
      .set("Authorization", `Bearer ${minaToken}`)
      .expect(200);
    expect(availInvalid.body).toMatchObject({ valid: false, available: false, reason: "INVALID_CHARS" });

    // Stale session reauth check on self-service username change
    await ctx.prisma.session.update({
      where: { id: minaSessionId },
      data: { reauthenticatedAt: new Date(Date.now() - 30 * 60 * 1000) },
    });
    const staleRes = await request(server)
      .patch("/api/v1/me/profile")
      .set("Authorization", `Bearer ${minaToken}`)
      .send({ username: "mina_n" })
      .expect(403);
    expect(staleRes.body.code).toBe("REAUTH_REQUIRED");

    // Reauthenticate and change own username
    await request(server)
      .post("/api/v1/auth/reauthenticate")
      .set("Authorization", `Bearer ${minaToken}`)
      .send({ password: "MinaStrongPassword123!" })
      .expect(200);

    // Reject case-insensitive duplicate
    await request(server)
      .patch("/api/v1/me/profile")
      .set("Authorization", `Bearer ${minaToken}`)
      .send({ username: "AKSEL" })
      .expect(409);

    const selfUpdated = await request(server)
      .patch("/api/v1/me/profile")
      .set("Authorization", `Bearer ${minaToken}`)
      .send({ username: "mina_n" })
      .expect(200);
    expect(selfUpdated.body.id).toBe(minaUserId);
    expect(selfUpdated.body.username).toBe("mina_n");
    expect(selfUpdated.body.participant.id).toBe(minaParticipantId);

    // Old username fails login; new username succeeds
    await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina", password: "MinaStrongPassword123!" })
      .expect(401);
    await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina_n", password: "MinaStrongPassword123!" })
      .expect(200);

    // Admin updates Mina's username and email
    const adminUpdated = await request(server)
      .patch(`/api/v1/users/${minaUserId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ username: "mina.nordas", email: "mina.nordas@example.test" })
      .expect(200);
    expect(adminUpdated.body.username).toBe("mina.nordas");
    expect(adminUpdated.body.email).toBe("mina.nordas@example.test");
    expect(adminUpdated.body.participantId).toBe(minaParticipantId);

    // Verify old username rejected and updated username works
    await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina_n", password: "MinaStrongPassword123!" })
      .expect(401);
    await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina.nordas", password: "MinaStrongPassword123!" })
      .expect(200);

    // Audit records preserved under stable userId
    const auditUpdates = await ctx.prisma.auditEvent.findMany({
      where: { entityType: "user", entityId: minaUserId, action: "UPDATE" },
    });
    expect(auditUpdates.length).toBeGreaterThanOrEqual(2);
  });

  it("18.4 & 18.5 enforces deactivation, reactivation, session revocation, password & TOTP reset, admin safeguards, and authorization/privacy boundaries", async () => {
    const server = ctx.app.getHttpServer();

    const minaLogin = await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina.nordas", password: "MinaStrongPassword123!" })
      .expect(200);
    const minaToken = minaLogin.body.accessToken as string;

    // 18.5 Non-admin (Mina) cannot call any admin account management endpoint
    await request(server)
      .post(`/api/v1/participants/${minaParticipantId}/account`)
      .set("Authorization", `Bearer ${minaToken}`)
      .send({ username: "illegal_user" })
      .expect(403);
    await request(server)
      .patch(`/api/v1/users/${adminUserId}`)
      .set("Authorization", `Bearer ${minaToken}`)
      .send({ username: "hijacked" })
      .expect(403);
    await request(server)
      .patch(`/api/v1/users/${adminUserId}/status`)
      .set("Authorization", `Bearer ${minaToken}`)
      .send({ isActive: false })
      .expect(403);
    await request(server)
      .post("/api/v1/auth/password-reset/issue")
      .set("Authorization", `Bearer ${minaToken}`)
      .send({ userId: adminUserId, kind: "TWO_FACTOR" })
      .expect(403);
    await request(server)
      .get(`/api/v1/users/${adminUserId}/sessions`)
      .set("Authorization", `Bearer ${minaToken}`)
      .expect(403);

    // Privacy check: admin still cannot read Mina's private financial group
    const minaPrivateGroup = await ctx.prisma.financialGroup.findFirstOrThrow({
      where: { ownerParticipantId: minaParticipantId, type: "PRIVATE" },
    });
    await request(server)
      .get(`/api/v1/groups/${minaPrivateGroup.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);

    // Admin inspects Mina's sessions
    const sessionsRes = await request(server)
      .get(`/api/v1/users/${minaUserId}/sessions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect((sessionsRes.body.items as Array<{ isActive: boolean }>).some((s) => s.isActive)).toBe(true);

    // Deactivate Mina's account
    const deactivated = await request(server)
      .patch(`/api/v1/users/${minaUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(200);
    expect(deactivated.body.accountStatus).toBe("DISABLED");

    // Existing session is immediately rejected and login fails
    await request(server)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${minaToken}`)
      .expect(401);
    await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina.nordas", password: "MinaStrongPassword123!" })
      .expect(401);

    // Disabled accounts cannot receive password reset tokens
    await request(server)
      .post("/api/v1/auth/password-reset/issue")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ userId: minaUserId })
      .expect(409);

    // Financial history remains completely intact while disabled
    const allocWhileDisabled = await ctx.prisma.expenseAllocation.findFirstOrThrow({
      where: { expenseId, participantId: minaParticipantId },
    });
    expect(allocWhileDisabled.shareMinor.toString()).toBe(minaInitialAllocationMinor);

    // Reactivate Mina's account
    const reactivated = await request(server)
      .patch(`/api/v1/users/${minaUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: true })
      .expect(200);
    expect(reactivated.body.accountStatus).toBe("ACTIVE");

    // Previously revoked session stays revoked
    await request(server)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${minaToken}`)
      .expect(401);

    // Fresh login succeeds
    const relogin = await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina.nordas", password: "MinaStrongPassword123!" })
      .expect(200);
    const minaFreshToken = relogin.body.accessToken as string;

    // Enroll Mina in TOTP 2FA, then test admin TOTP reset (requires explicit confirmation)
    const totpSetup = await request(server)
      .post("/api/v1/auth/totp/setup")
      .set("Authorization", `Bearer ${minaFreshToken}`)
      .expect(201);
    const totpCode = new OTPAuth.TOTP({
      issuer: "Kost",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(totpSetup.body.secret as string),
    }).generate();
    await request(server)
      .post("/api/v1/auth/totp/enable")
      .set("Authorization", `Bearer ${minaFreshToken}`)
      .send({ code: totpCode })
      .expect(200);

    await request(server)
      .post("/api/v1/auth/totp/setup")
      .set("Authorization", `Bearer ${minaFreshToken}`)
      .expect(409);
    expect((await ctx.prisma.totpSecret.findUniqueOrThrow({ where: { userId: minaUserId } })).isEnabled).toBe(true);

    // Removing two-factor sign-in takes a code from the admin and Mina's own password
    const totpReset = await request(server)
      .post("/api/v1/auth/password-reset/issue")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ userId: minaUserId, kind: "TWO_FACTOR" })
      .expect(201);
    expect((await ctx.prisma.totpSecret.findUniqueOrThrow({ where: { userId: minaUserId } })).isEnabled).toBe(true);
    const removed = await request(server)
      .post("/api/v1/auth/password-reset/confirm")
      .send({ token: totpReset.body.resetToken, currentPassword: "MinaStrongPassword123!" })
      .expect(200);
    expect(removed.body).toMatchObject({ totpRemoved: true, passwordChanged: false });

    // Mina's previous session was revoked
    await request(server)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${minaFreshToken}`)
      .expect(401);

    // Admin password reset flow (request, wait, code, confirm, login with new password)
    await request(server)
      .post("/api/v1/auth/password-reset/issue")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ userId: minaUserId })
      .expect(201);
    await passRecoveryWait(ctx, minaUserId);
    const issuedReset = await request(server)
      .post("/api/v1/auth/password-reset/issue")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ userId: minaUserId })
      .expect(201);
    expect(issuedReset.body.resetPath).toContain("/#/reset-password?token=");

    await request(server)
      .post("/api/v1/auth/password-reset/confirm")
      .send({
        token: issuedReset.body.resetToken,
        newPassword: "MinaResetPassword987!",
      })
      .expect(200);

    await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "mina.nordas", password: "MinaResetPassword987!" })
      .expect(200);

    // Last-admin safeguard still returns LAST_ADMIN_PROTECTED
    const lastAdminRes = await request(server)
      .patch(`/api/v1/users/${adminUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(409);
    expect(lastAdminRes.body.code).toBe("LAST_ADMIN_PROTECTED");

    await request(server)
      .post("/api/v1/auth/password-reset/confirm")
      .send({ token: issuedReset.body.resetToken, newPassword: "AnotherResetPassword123!" })
      .expect(400);
    await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "MINA.NORDAS@EXAMPLE.TEST", password: "MinaResetPassword987!" })
      .expect(200);

    // Promote Mina to admin so Aksel is no longer last admin -> self-deactivation still blocked
    await request(server)
      .put(`/api/v1/users/${minaUserId}/roles`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ roleIdsOrKeys: ["admin"] })
      .expect(200);
    const selfDeactivateRes = await request(server)
      .patch(`/api/v1/users/${adminUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(409);
    expect(selfDeactivateRes.body.code).toBe("CANNOT_DEACTIVATE_SELF");
  });

  it("requires password recovery when removing TOTP from a short-password account", async () => {
    const server = ctx.app.getHttpServer();
    const login = await request(server).post("/api/v1/auth/login")
      .send({ identifier: "mina.nordas", password: "MinaResetPassword987!" }).expect(200);
    const auth = { Authorization: `Bearer ${login.body.accessToken}` };
    const setup = await request(server).post("/api/v1/auth/totp/setup").set(auth).expect(201);
    const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.body.secret) }).generate();
    await request(server).post("/api/v1/auth/totp/enable").set(auth).send({ code }).expect(200);
    await request(server).post("/api/v1/auth/password").set(auth)
      .send({ currentPassword: "MinaResetPassword987!", newPassword: "shortCase9" }).expect(200);
    const reset = await request(server).post("/api/v1/auth/password-reset/issue")
      .set("Authorization", `Bearer ${adminToken}`).send({ userId: minaUserId, kind: "TWO_FACTOR" }).expect(201);
    const confirm = (body: object) => request(server).post("/api/v1/auth/password-reset/confirm").send({ token: reset.body.resetToken, currentPassword: "shortCase9", ...body });
    // Nothing is removed until a password that is long enough on its own has been chosen.
    expect((await confirm({}).expect(400)).body).toMatchObject({ code: "RECOVERY_PROOF_REQUIRED", details: { needs: "PASSWORD", newPassword: true } });
    await confirm({ newPassword: "shortCase9" }).expect(400);
    expect(await ctx.prisma.totpSecret.count({ where: { userId: minaUserId } })).toBe(1);
    await confirm({ newPassword: "RestoredLongPassword987!" }).expect(200);
    await request(server).post("/api/v1/auth/login")
      .send({ identifier: "mina.nordas", password: "shortCase9" }).expect(401);
    await request(server).post("/api/v1/auth/login")
      .send({ identifier: "mina.nordas", password: "RestoredLongPassword987!" }).expect(200);
  });

  it("serializes competing identity edits and last-admin demotions", async () => {
    const server = ctx.app.getHttpServer();
    const { version } = await ctx.prisma.user.findUniqueOrThrow({ where: { id: minaUserId } });
    const edits = await Promise.all(["mina.one", "mina.two"].map((username) =>
      request(server).patch(`/api/v1/users/${minaUserId}`)
        .set("Authorization", `Bearer ${adminToken}`).send({ username, version }),
    ));
    expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
    const demotions = await Promise.all([adminUserId, minaUserId].map((id) =>
      request(server).put(`/api/v1/users/${id}/roles`)
        .set("Authorization", `Bearer ${adminToken}`).send({ roleIdsOrKeys: ["member"] }),
    ));
    expect(demotions.filter((r) => r.status === 200)).toHaveLength(1);
    expect([403, 409]).toContain(demotions.find((r) => r.status !== 200)?.status);
    expect(await ctx.prisma.userRole.count({ where: { role: { key: "admin" }, user: { isActive: true } } })).toBe(1);
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: minaUserId } })).participantId).toBe(minaParticipantId);
    expect(await ctx.prisma.groupMembership.count({
      where: { participantId: minaParticipantId, groupId: sharedGroupId, status: "ACTIVE" },
    })).toBe(1);
    expect((await ctx.prisma.expenseAllocation.findFirstOrThrow({
      where: { participantId: minaParticipantId, expenseId },
    })).shareMinor.toString()).toBe(minaInitialAllocationMinor);
  });
});
