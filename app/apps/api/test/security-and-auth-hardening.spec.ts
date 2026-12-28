import * as OTPAuth from "otpauth";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

describe("QA-06, PD-07, PD-12 & PD-14 Security, Privacy, Authorization & Auth Policy Hardening", () => {
  let ctx: TestContext;
  let adminToken = "";
  let jonToken = "";
  let viewerToken = "";
  let adminUserId = "";
  let jonUserId = "";
  let jonPid = "";
  let viewerUserId = "";
  let sharedGroupId = "";
  let jonPrivateGroupId = "";
  let jonPrivateCardId = "";
  let jonPrivateLoanId = "";

  beforeAll(async () => {
    ctx = await createTestApp();

    const setupHeaders = await issueTestSetupHeaders(ctx);
    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Security Hardening Household",
        adminDisplayName: "Emma Admin",
        adminUsername: "emma",
        adminPassword: "EmmaLongPassphrase2026",
        initialPeriodKey: "2026-12",
      })
      .expect(201);
    adminToken = init.body.accessToken;
    adminUserId = init.body.user.id;
    sharedGroupId = init.body.sharedGroupId;

    // Create Jon (member) and Vera (viewer)
    const jonCreate = await request(ctx.app.getHttpServer())
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        displayName: "Jon Member",
        username: "jon",
        roleKeyOrId: "member",
      })
      .expect(201);
    await activateAccount(ctx, jonCreate, "JonLongPassphrase2026");
    jonUserId = jonCreate.body.id;
    jonPid = jonCreate.body.participantId;

    const viewerCreate = await request(ctx.app.getHttpServer())
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        displayName: "Vera Viewer",
        username: "vera",
        roleKeyOrId: "viewer",
      })
      .expect(201);
    await activateAccount(ctx, viewerCreate, "VeraLongPassphrase2026");
    viewerUserId = viewerCreate.body.id;

    // Add both to shared group
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ participantId: jonPid, role: "MEMBER" })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ participantId: viewerCreate.body.participantId, role: "MEMBER" })
      .expect(201);

    const jonLogin = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "jon", password: "JonLongPassphrase2026" })
      .expect(200);
    jonToken = jonLogin.body.accessToken;

    const viewerLogin = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "vera", password: "VeraLongPassphrase2026" })
      .expect(200);
    viewerToken = viewerLogin.body.accessToken;

    // Jon populates private salary, private expense, private credit card, and private loan
    const jonGroups = await request(ctx.app.getHttpServer())
      .get("/api/v1/groups")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    jonPrivateGroupId = jonGroups.body.items.find(
      (g: { type: string; ownerParticipantId: string }) =>
        g.type === "PRIVATE" && g.ownerParticipantId === jonPid,
    ).id;

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${jonPid}/versions`)
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "65000000",
        taxPercentBps: 3000,
        reason: "Private base salary",
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        name: "Jon Secret Therapy",
        groupId: jonPrivateGroupId,
        dueDate: "2026-12-10",
        finalAmountMinor: "150000",
      })
      .expect(201);

    const card = await request(ctx.app.getHttpServer())
      .post("/api/v1/credit-cards")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ name: "Jon Secret Visa", creditLimitMinor: "5000000", carriedDebtMinor: "500000" })
      .expect(201);
    jonPrivateCardId = card.body.id;

    const pl = await request(ctx.app.getHttpServer())
      .post("/api/v1/private-loans")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        name: "Jon Private Family Loan",
        direction: "BORROWED",
        counterpartyName: "Uncle Bob",
        initialPrincipalMinor: "1000000",
        loanDate: "2026-12-01",
      })
      .expect(201);
    jonPrivateLoanId = pl.body.id;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("PD-12: admin without authorized access sees ZERO private audit records, counts, or search hits (DEF-003)", async () => {
    const adminAudit = await request(ctx.app.getHttpServer())
      .get("/api/v1/audit?pageSize=200")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    const subjects = adminAudit.body.items.map((e: { subject: string }) => e.subject);
    const modules = adminAudit.body.items.map((e: { module: string }) => e.module);
    expect(subjects.join(" ")).not.toContain("Jon Secret Therapy");
    expect(subjects.join(" ")).not.toContain("Jon Secret Visa");
    expect(subjects.join(" ")).not.toContain("Jon Private Family Loan");
    expect(modules).not.toContain("salaries");
    expect(modules).not.toContain("credit_cards");
    expect(modules).not.toContain("private_loans");

    // Searching specifically for private terms returns total=0!
    const searchPrivate = await request(ctx.app.getHttpServer())
      .get("/api/v1/audit?search=Secret")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(searchPrivate.body.total).toBe(0);
    expect(searchPrivate.body.items).toEqual([]);
  });

  it("PD-07: owner-controlled read-only private sharing works for SALARY, PRIVATE_GROUP, CREDIT_CARD, PRIVATE_LOAN, PRIVATE_AUDIT and revokes immediately", async () => {
    // Vera cannot read Jon's salary or private group by default
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${jonPid}`)
      .set("Authorization", `Bearer ${viewerToken}`)
      .expect(403);

    // Jon shares his SALARY and PRIVATE_AUDIT read-only with Vera
    const salShare = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/private-shares")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ targetUserId: viewerUserId, resourceType: "SALARY" })
      .expect(201);
    const cardShare = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/private-shares")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ targetUserId: viewerUserId, resourceType: "CREDIT_CARD", resourceId: jonPrivateCardId })
      .expect(201);
    const plShare = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/private-shares")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ targetUserId: viewerUserId, resourceType: "PRIVATE_LOAN", resourceId: jonPrivateLoanId })
      .expect(201);
    const auditShare = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/private-shares")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ targetUserId: viewerUserId, resourceType: "PRIVATE_AUDIT" })
      .expect(201);

    // Vera can now READ Jon's salary, shared card, shared private loan, and private audit...
    const sharedSalary = await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${jonPid}`)
      .set("Authorization", `Bearer ${viewerToken}`)
      .expect(200);
    expect(sharedSalary.body.effectiveVersion.grossAnnualMinor).toBe("65000000");

    const sharedCards = await request(ctx.app.getHttpServer())
      .get("/api/v1/credit-cards")
      .set("Authorization", `Bearer ${viewerToken}`)
      .expect(200);
    expect(sharedCards.body.items.some((c: { id: string }) => c.id === jonPrivateCardId)).toBe(true);

    const sharedPL = await request(ctx.app.getHttpServer())
      .get("/api/v1/private-loans")
      .set("Authorization", `Bearer ${viewerToken}`)
      .expect(200);
    expect(sharedPL.body.items.some((l: { id: string }) => l.id === jonPrivateLoanId)).toBe(true);

    const sharedAudit = await request(ctx.app.getHttpServer())
      .get("/api/v1/audit?module=salaries")
      .set("Authorization", `Bearer ${viewerToken}`)
      .expect(200);
    expect(sharedAudit.body.items.length).toBeGreaterThanOrEqual(1);

    // ...but Vera is STRICTLY denied WRITE access!
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${jonPid}/versions`)
      .set("Authorization", `Bearer ${viewerToken}`)
      .send({ validFrom: "2027-01-01", inputBasis: "ANNUAL", inputAmountMinor: "1000", taxPercentBps: 2000 })
      .expect(403);

    // Unrelated private group is NOT exposed
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${jonPrivateGroupId}`)
      .set("Authorization", `Bearer ${viewerToken}`)
      .expect(403);

    // Owner lists shares and immediately revokes all of them
    const listed = await request(ctx.app.getHttpServer())
      .get("/api/v1/access/private-shares")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    expect(listed.body.items.length).toBeGreaterThanOrEqual(4);

    for (const id of [salShare.body.id, cardShare.body.id, plShare.body.id, auditShare.body.id]) {
      await request(ctx.app.getHttpServer())
        .delete(`/api/v1/access/private-shares/${id}`)
        .set("Authorization", `Bearer ${jonToken}`)
        .expect(200);
    }

    // Revocation takes effect immediately
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${jonPid}`)
      .set("Authorization", `Bearer ${viewerToken}`)
      .expect(403);
  });

  it("PD-07: scoped temporary admin access defaults to READ, rejects self-approval for WRITE, activates after target owner approval, and revokes cleanly", async () => {
    // Re-auth admin first
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/reauthenticate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ password: "EmmaLongPassphrase2026" })
      .expect(200);

    // Admin requests scoped WRITE access limited ONLY to ["salaries"]
    const grant = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/temporary-admin")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        targetParticipantId: jonPid,
        reason: "Support ticket: help Jon adjust salary record",
        accessLevel: "WRITE",
        scopeModules: ["salaries"],
      })
      .expect(201);
    expect(grant.body.writeApprovalStatus).toBe("PENDING");

    // Admin can READ Jon's salary immediately, but CANNOT read Jon's unscoped private_loans, and CANNOT write salary yet!
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${jonPid}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const adminPL = await request(ctx.app.getHttpServer())
      .get("/api/v1/private-loans")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(adminPL.body.items.some((l: { id: string }) => l.id === jonPrivateLoanId)).toBe(false);
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/salaries/${jonPid}/profile`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ employerName: "Unauthorized Early Write" })
      .expect(403);

    // Self-approval by Emma is strictly rejected!
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/access/temporary-admin/${grant.body.id}/review-write`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ decision: "APPROVED", reason: "Trying self approval" })
      .expect(403)
      .expect((res) => expect(res.body.code).toBe("SELF_APPROVAL_FORBIDDEN"));

    // Target owner (Jon) explicitly approves temporary write access
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/access/temporary-admin/${grant.body.id}/review-write`)
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ decision: "APPROVED", reason: "Approved for support update" })
      .expect(200);

    // Admin can now write Jon's salary profile within scope!
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/salaries/${jonPid}/profile`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ employerName: "Approved Support Update Corp" })
      .expect(200);

    // Revoke immediately blocks both read and write
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/access/temporary-admin/${grant.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${jonPid}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);
  });

  it("PD-07: former group member retains read-only access to own historical records <= validTo and is denied post-departure records & writes", async () => {
    // Create a shared expense BEFORE departure (2026-12-10)
    const beforeExp = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Pre-Departure Shared Bill",
        groupId: sharedGroupId,
        dueDate: "2026-12-10",
        finalAmountMinor: "100000",
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/contributions")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        groupId: sharedGroupId,
        participantId: jonPid,
        periodKey: "2026-12",
        amountMinor: "50000",
        contributionDate: "2026-12-10",
      })
      .expect(201);

    // Mark Jon INACTIVE in sharedGroup with validTo = 2026-12-15
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ participantId: jonPid, status: "INACTIVE" })
      .expect(201);
    await ctx.prisma.groupMembership.update({
      where: { groupId_participantId: { groupId: sharedGroupId, participantId: jonPid } },
      data: { validTo: "2026-12-15" },
    });

    // Create a new shared expense AFTER Jon's departure (2026-12-20)
    const afterExp = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Post-Departure Shared Bill",
        groupId: sharedGroupId,
        dueDate: "2026-12-20",
        finalAmountMinor: "200000",
      })
      .expect(201);

    // Jon CAN read pre-departure expense (with all write capabilities false)...
    const histRead = await request(ctx.app.getHttpServer())
      .get(`/api/v1/expenses/${beforeExp.body.id}`)
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    expect(histRead.body.capabilities.mayEdit).toBe(false);
    expect(histRead.body.capabilities.mayPay).toBe(false);

    // ...and Jon sees pre-departure bill & own contribution in list endpoints, NOT post-departure bill!
    const jonList = await request(ctx.app.getHttpServer())
      .get(`/api/v1/expenses?groupId=${sharedGroupId}`)
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    const ids = jonList.body.items.map((e: { id: string }) => e.id);
    expect(ids).toContain(beforeExp.body.id);
    expect(ids).not.toContain(afterExp.body.id);

    // Direct GET on post-departure bill is 403
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/expenses/${afterExp.body.id}`)
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(403);

    // Writes to former group are 403
    await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ name: "Sneaky Write", groupId: sharedGroupId, dueDate: "2026-12-12", finalAmountMinor: "100" })
      .expect(403);

    // Restore Jon ACTIVE for any subsequent checks
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ participantId: jonPid, status: "ACTIVE" })
      .expect(201);
  });

  it("QA-06: viewer role denied on all writes, explicit DENY overrides ALLOW, reauth expiry enforced, CSV injection neutralized, DTO validation active", async () => {
    // DEF-008: viewer cannot create private group
    await request(ctx.app.getHttpServer())
      .post("/api/v1/groups")
      .set("Authorization", `Bearer ${viewerToken}`)
      .send({ name: "Viewer Private", type: "PRIVATE" })
      .expect(403);

    // DEF-006: non-admin cannot preview import
    await request(ctx.app.getHttpServer())
      .post("/api/v1/data/import/preview")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ payload: { schemaVersion: "3.0.0", categories: [] } })
      .expect(403);

    // DEF-001: malformed payloads rejected cleanly by DTO validation
    await request(ctx.app.getHttpServer())
      .post("/api/v1/reports/saved")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "" })
      .expect(400);
    await request(ctx.app.getHttpServer())
      .post("/api/v1/notifications/push-subscriptions")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ endpoint: "not-a-url" })
      .expect(400);

    // Explicit DENY grant overrides member ALLOW on expenses:write
    const denyGrant = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/grants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        userId: jonUserId,
        groupId: sharedGroupId,
        module: "expenses",
        action: "write",
        effect: "DENY",
        reason: "Testing explicit DENY precedence",
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ name: "Denied Expense", groupId: sharedGroupId, dueDate: "2026-12-12", finalAmountMinor: "100" })
      .expect(403);

    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/access/grants/${denyGrant.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    // CSV formula injection neutralization (=SUM(A1) -> '=SUM(A1))
    await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "=CMD|' /C calc'!A0",
        groupId: sharedGroupId,
        dueDate: "2026-12-18",
        finalAmountMinor: "1000",
      })
      .expect(201);

    const csv = await request(ctx.app.getHttpServer())
      .get("/api/v1/reports/export.csv?fromPeriod=2026-12&toPeriod=2026-12")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(csv.text).toContain("'=CMD");
    expect(csv.text).not.toContain(",=CMD");

    // Reauthentication window expiry enforced on @RequireReauth() routes
    await ctx.prisma.session.updateMany({
      where: { userId: adminUserId },
      data: { reauthenticatedAt: new Date(Date.now() - 60 * 60 * 1000) },
    });
    await request(ctx.app.getHttpServer())
      .post("/api/v1/access/temporary-admin")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ targetParticipantId: jonPid, reason: "Expired reauth check" })
      .expect(403)
      .expect((res) => expect(res.body.code).toBe("REAUTH_REQUIRED"));

    // Re-authenticate restores access
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/reauthenticate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ password: "EmmaLongPassphrase2026" })
      .expect(200);
  });

  it("PD-14: conditional 15/8 password policy, TOTP disable password-upgrade guard, configurable lockout & concurrent brute-force protection", async () => {
    // 1. Password-only account creation rejects 14-char password, accepts 15-char lowercase passphrase (no arbitrary composition rules!)
    const shortUser = await request(ctx.app.getHttpServer())
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ displayName: "Short Pw User", username: "shortpw", roleKeyOrId: "member" })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/activate-account")
      .send({ token: shortUser.body.activationToken, newPassword: "fourteenchars1" }) // 14 chars -> rejected!
      .expect(400)
      .expect((res) => expect(res.body.code).toBe("WEAK_PASSWORD"));

    const passUser = await request(ctx.app.getHttpServer())
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        displayName: "Passphrase User",
        username: "passphraseuser",
        roleKeyOrId: "member",
      })
      .expect(201);
    await activateAccount(ctx, passUser, "correct horse battery staple");

    const loginPass = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "passphraseuser", password: "correct horse battery staple" })
      .expect(200);
    const pToken = loginPass.body.accessToken;

    // 2. Enable TOTP on passphraseuser, then change password to 8 chars (allowed with active TOTP!)
    const totpSetup = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/totp/setup")
      .set("Authorization", `Bearer ${pToken}`)
      .expect(201);
    const totpGen = new OTPAuth.TOTP({
      issuer: "Kost",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(totpSetup.body.secret),
    });
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/totp/enable")
      .set("Authorization", `Bearer ${pToken}`)
      .send({ code: totpGen.generate() })
      .expect(200);

    // 7-char password still rejected even with TOTP
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/password")
      .set("Authorization", `Bearer ${pToken}`)
      .send({ currentPassword: "correct horse battery staple", newPassword: "seven77" })
      .expect(400)
      .expect((res) => expect(res.body.code).toBe("WEAK_PASSWORD"));

    // 8-char password ACCEPTED because TOTP is active!
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/password")
      .set("Authorization", `Bearer ${pToken}`)
      .send({ currentPassword: "correct horse battery staple", newPassword: "eight888" })
      .expect(200);

    // 3. Disabling TOTP WITHOUT upgrading the 8-char password is BLOCKED (PD-14)!
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/reauthenticate")
      .set("Authorization", `Bearer ${pToken}`)
      .send({ password: "eight888", totpCode: totpGen.generate({ timestamp: Date.now() + 30_000 }) })
      .expect(200);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/totp/disable")
      .set("Authorization", `Bearer ${pToken}`)
      .send({})
      .expect(400)
      .expect((res) => expect(res.body.code).toBe("PASSWORD_UPGRADE_REQUIRED"));

    // Disabling TOTP WITH a >=15 char newPassword succeeds atomically!
    const disabled = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/totp/disable")
      .set("Authorization", `Bearer ${pToken}`)
      .send({ newPassword: "upgraded fifteen char passphrase" })
      .expect(200);
    expect(disabled.body.enabled).toBe(false);
    expect(disabled.body.passwordUpgraded).toBe(true);

    // 4. Admin configurable auth security policy bounds + concurrent lockout race check
    const pol = await request(ctx.app.getHttpServer())
      .get("/api/v1/auth/security-policy")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(pol.body.maxFailedLoginAttempts).toBe(5);
    expect(pol.body.lockoutDurationMinutes).toBe(15);

    // Invalid bounds rejected (<3 attempts or <15 minPasswordOnlyLength)
    await request(ctx.app.getHttpServer())
      .patch("/api/v1/auth/security-policy")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ maxFailedLoginAttempts: 1, version: pol.body.version })
      .expect(400);

    // Non-admin rejected
    await request(ctx.app.getHttpServer())
      .patch("/api/v1/auth/security-policy")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ maxFailedLoginAttempts: 3, version: pol.body.version })
      .expect(403);

    // Tighten lockout to 3 attempts / 10 minutes
    await request(ctx.app.getHttpServer())
      .patch("/api/v1/auth/security-policy")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ maxFailedLoginAttempts: 3, lockoutDurationMinutes: 10, version: pol.body.version })
      .expect(200);

    // Fire 4 concurrent bad logins on passphraseuser -> must lock account cleanly!
    await Promise.all(
      Array.from({ length: 4 }, () =>
        request(ctx.app.getHttpServer())
          .post("/api/v1/auth/login")
          .send({ identifier: "passphraseuser", password: "wrong password value" }),
      ),
    );
    const lockedAttempt = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "passphraseuser", password: "upgraded fifteen char passphrase" })
      .expect(401);
    expect(lockedAttempt.body.code).toBe("INVALID_CREDENTIALS");

    // The lock is stored, not only held in memory.
    const lock = await ctx.prisma.authThrottle.findUniqueOrThrow({ where: { key: `account:${passUser.body.id}` } });
    expect(lock.blockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });
});
