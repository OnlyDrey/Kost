import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestApp,
  createTestAppOnExistingDb,
  issueTestSetupHeaders,
  openFinances, type TestContext, activateAccount
} from "./test-app";

describe("Participant structured names, designated member role, admin salary permission matrix, notifications & financial regression", () => {
  let ctx: TestContext;
  let adminToken = "";
  let adminPid = "";
  let sharedGroupId = "";
  let incomeRuleId = "";

  beforeAll(async () => {
    ctx = await createTestApp();
    const setupHeaders = await issueTestSetupHeaders(ctx);
    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Solberg Household",
        adminFirstName: "Emma",
        adminMiddleName: "Marie",
        adminLastName: "Solberg",
        adminDisplayName: "Emma",
        adminUsername: "emma",
        adminPassword: "EmmaLongPassphrase2026",
        initialPeriodKey: "2026-11",
      })
      .expect(201);

    adminToken = init.body.accessToken;
    adminPid = init.body.user.participantId;
    sharedGroupId = init.body.sharedGroupId;

    // Set Emma's own salary effective 2026-11-01 (600k)
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${adminPid}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-11-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "60000000",
        taxPercentBps: 3000,
      })
      .expect(201);

    const rules = await request(ctx.app.getHttpServer())
      .get("/api/v1/allocation-rules")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const incomeRule = rules.body.items.find(
      (r: { versions: Array<{ method: string }> }) => r.versions[0]?.method === "INCOME",
    );
    incomeRuleId = incomeRule.id;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("stores segregated first/middle/last names (only firstName required) and uses firstName as displayName when no separate displayName is passed", async () => {
    const meRes = await request(ctx.app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(meRes.body.displayName).toBe("Emma");
    expect(meRes.body.firstName).toBe("Emma");
    expect(meRes.body.middleName).toBe("Marie");
    expect(meRes.body.lastName).toBe("Solberg");

    const nameVersion = async () =>
      (await ctx.prisma.participant.findUniqueOrThrow({ where: { id: adminPid } })).version;

    // Reject empty firstName on profile update
    await request(ctx.app.getHttpServer())
      .patch("/api/v1/me/profile")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ firstName: "   ", version: await nameVersion() })
      .expect(400);

    // Updating firstName without sending displayName syncs displayName to firstName
    const updatedProfile = await request(ctx.app.getHttpServer())
      .patch("/api/v1/me/profile")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        firstName: "Emma",
        middleName: "",
        lastName: "Solberg",
        version: await nameVersion(),
      })
      .expect(200);
    expect(updatedProfile.body.participant.firstName).toBe("Emma");
    expect(updatedProfile.body.participant.middleName).toBe("");
    expect(updatedProfile.body.participant.lastName).toBe("Solberg");
    expect(updatedProfile.body.participant.displayName).toBe("Emma");

    // Creating participant with ONLY firstName succeeds and sets displayName = firstName
    const onlyFirst = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ firstName: "Nora" })
      .expect(201);
    expect(onlyFirst.body.firstName).toBe("Nora");
    expect(onlyFirst.body.middleName).toBe("");
    expect(onlyFirst.body.lastName).toBe("");
    expect(onlyFirst.body.displayName).toBe("Nora");
    expect(onlyFirst.body.designatedRoleKey).toBe("participant");
  });

  it("persists designated member role on create & update and blocks non-admins from escalating designated roles", async () => {
    const createdMember = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        firstName: "Jon",
        middleName: "Olav",
        lastName: "Solberg",
        designatedRoleKey: "member",
      })
      .expect(201);
    expect(createdMember.body.designatedRoleKey).toBe("member");
    expect(createdMember.body.displayName).toBe("Jon");

    // Upgrade a participant to member via PATCH
    const plain = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ firstName: "Leo", designatedRoleKey: "participant" })
      .expect(201);
    const upgraded = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/participants/${plain.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        firstName: "Leo",
        designatedRoleKey: "member",
        version: plain.body.version,
      })
      .expect(200);
    expect(upgraded.body.designatedRoleKey).toBe("member");
  });

  it("enforces the complete authorization & privacy matrix across participants, pre-account members, pending invitations, active users, custom roles, shares & temp-admin grants", async () => {
    // Create active Member (Oskar), Viewer (Vera), and Custom-role user (Sindre) with salaries/participants write grants (NOT admin)
    const oskar = await request(ctx.app.getHttpServer())
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        firstName: "Oskar",
        displayName: "Oskar",
        username: "oskar",
        roleKeyOrId: "member",
      })
      .expect(201);
    await activateAccount(ctx, oskar, "OskarLongPassphrase2026");
    const oskarToken = (
      await request(ctx.app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ identifier: "oskar", password: "OskarLongPassphrase2026" })
        .expect(200)
    ).body.accessToken as string;

    const customRole = await request(ctx.app.getHttpServer())
      .post("/api/v1/roles")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        key: "custom_helper",
        name: "Custom Helper",
        description: "Non-admin custom role with broad grants",
        grants: [
          { module: "salaries", action: "*", scopeType: "HOUSEHOLD", effect: "ALLOW" },
          { module: "participants", action: "*", scopeType: "HOUSEHOLD", effect: "ALLOW" },
        ],
      })
      .expect(201);
    const sindre = await request(ctx.app.getHttpServer())
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        firstName: "Sindre",
        displayName: "Sindre",
        username: "sindre",
        roleKeyOrId: customRole.body.id,
      })
      .expect(201);
    await activateAccount(ctx, sindre, "SindreLongPassphrase2026");
    const sindreToken = (
      await request(ctx.app.getHttpServer())
        .post("/api/v1/auth/login")
        .send({ identifier: "sindre", password: "SindreLongPassphrase2026" })
        .expect(200)
    ).body.accessToken as string;

    // Non-admin with custom role CANNOT escalate designatedRoleKey on participant creation
    await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${sindreToken}`)
      .send({ firstName: "BadEsc", designatedRoleKey: "admin" })
      .expect(403);

    // 1. Participant without account -> Admin OK with a temporary access; Member & Custom-role user get 403
    const nonLoginPart = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ firstName: "Lina", designatedRoleKey: "participant" })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${nonLoginPart.body.id}`)
      .set("Authorization", `Bearer ${oskarToken}`)
      .expect(403);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${nonLoginPart.body.id}/versions`)
      .set("Authorization", `Bearer ${sindreToken}`)
      .send({ validFrom: "2026-11-01", inputBasis: "ANNUAL", inputAmountMinor: "10000000", taxPercentBps: 2000 })
      .expect(403);

    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${nonLoginPart.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);
    await openFinances(ctx, adminToken, nonLoginPart.body.id);
    const partSal = await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${nonLoginPart.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ validFrom: "2026-11-01", inputBasis: "ANNUAL", inputAmountMinor: "20000000", taxPercentBps: 2000 })
      .expect(201);
    expect(partSal.body.notificationQueued).toBe(false);

    // 2. Pre-account Member with PENDING INVITATION -> Admin requires adminConfirmed: true; non-admin gets 403
    const invitedMember = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ firstName: "Maja", lastName: "Berg", designatedRoleKey: "member" })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        displayName: "Maja",
        participantId: invitedMember.body.id,
        roleKeyOrId: "member",
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${invitedMember.body.id}/versions`)
      .set("Authorization", `Bearer ${oskarToken}`)
      .send({ validFrom: "2026-11-01", inputBasis: "ANNUAL", inputAmountMinor: "45000000", taxPercentBps: 2500, adminConfirmed: true })
      .expect(403);
    await openFinances(ctx, adminToken, invitedMember.body.id);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${invitedMember.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ validFrom: "2026-11-01", inputBasis: "ANNUAL", inputAmountMinor: "45000000", taxPercentBps: 2500 })
      .expect(400)
      .expect((res) => expect(res.body.code).toBe("ADMIN_CONFIRMATION_REQUIRED"));

    const majaSal = await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${invitedMember.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-11-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "45000000",
        taxPercentBps: 2500,
        adminConfirmed: true,
        reason: "Pending invitation initial salary",
      })
      .expect(201);
    expect(majaSal.body.notificationQueued).toBe(true);

    // 3. Active user account (Oskar) -> Strict PD-07: Admin & Custom-role user get 403 on read & write!
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${oskar.body.participantId}/versions`)
      .set("Authorization", `Bearer ${oskarToken}`)
      .send({ validFrom: "2026-11-01", inputBasis: "ANNUAL", inputAmountMinor: "55000000", taxPercentBps: 2900 })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${oskar.body.participantId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${oskar.body.participantId}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ validFrom: "2026-11-01", inputBasis: "ANNUAL", inputAmountMinor: "56000000", taxPercentBps: 2900, adminConfirmed: true })
      .expect(403);
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${oskar.body.participantId}`)
      .set("Authorization", `Bearer ${sindreToken}`)
      .expect(403);

    // 4. Explicit owner share (read-only) + immediate revoke
    const share = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/private-shares")
      .set("Authorization", `Bearer ${oskarToken}`)
      .send({ targetUserId: sindre.body.id, resourceType: "SALARY" })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${oskar.body.participantId}`)
      .set("Authorization", `Bearer ${sindreToken}`)
      .expect(200);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${oskar.body.participantId}/versions`)
      .set("Authorization", `Bearer ${sindreToken}`)
      .send({ validFrom: "2026-11-01", inputBasis: "ANNUAL", inputAmountMinor: "56000000", taxPercentBps: 2900 })
      .expect(403);

    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/access/private-shares/${share.body.id}`)
      .set("Authorization", `Bearer ${oskarToken}`)
      .expect(200);
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${oskar.body.participantId}`)
      .set("Authorization", `Bearer ${sindreToken}`)
      .expect(403);

    // 5. Scoped TemporaryAdminAccess (WRITE) with owner approval -> STILL requires adminConfirmed + notifies Oskar; revoke & expiry immediately block!
    await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/reauthenticate")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ password: "EmmaLongPassphrase2026" })
      .expect(200);

    const tempGrant = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/temporary-admin")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        targetParticipantId: oskar.body.participantId,
        reason: "Assist Oskar with salary update",
        accessLevel: "WRITE",
        scopeModules: ["salaries"],
        durationMinutes: 30,
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/access/temporary-admin/${tempGrant.body.id}/review`)
      .set("Authorization", `Bearer ${oskarToken}`)
      .send({ decision: "APPROVED", reason: "Approved for salary update" })
      .expect(200);

    // Without adminConfirmed -> 400
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${oskar.body.participantId}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ validFrom: "2026-11-01", inputBasis: "ANNUAL", inputAmountMinor: "57000000", taxPercentBps: 2900 })
      .expect(400);

    // With adminConfirmed -> 201 + immediate notification in Oskar's inbox!
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${oskar.body.participantId}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ validFrom: "2026-11-01", inputBasis: "ANNUAL", inputAmountMinor: "57000000", taxPercentBps: 2900, adminConfirmed: true })
      .expect(201);

    const oskarNotifs = await request(ctx.app.getHttpServer())
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${oskarToken}`)
      .expect(200);
    expect(
      oskarNotifs.body.items.some((n: { type: string }) => n.type === "SALARY_CHANGED_BY_ADMIN"),
    ).toBe(true);

    // Revoke temp grant -> immediately 403
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/access/temporary-admin/${tempGrant.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${oskar.body.participantId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);

    // Expired temp grant -> immediately 403
    await ctx.prisma.temporaryAdminAccess.create({
      data: {
        householdId: (await ctx.prisma.household.findFirstOrThrow()).id,
        adminUserId: (await ctx.prisma.user.findUniqueOrThrow({ where: { username: "emma" } })).id,
        targetParticipantId: oskar.body.participantId,
        reason: "Expired test grant",
        approvalStatus: "APPROVED",
        approvedByUserId: oskar.body.id,
        accessLevel: "READ",
        scopeModulesJson: '["salaries"]',
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${oskar.body.participantId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);
  });

  it("verifies financial regression: same-day salary version tie-breaking, historical asOf queries, open-period recalculation & closed-period immutability", async () => {
    // Add pre-account member Kari to shared group with 400k effective 2026-11-01
    const kari = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ firstName: "Kari", lastName: "Solberg", designatedRoleKey: "member" })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ participantId: kari.body.id, role: "MEMBER" })
      .expect(201);
    await openFinances(ctx, adminToken, kari.body.id);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${kari.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-11-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "40000000",
        taxPercentBps: 2800,
        adminConfirmed: true,
      })
      .expect(201);

    // Create income-allocated expense in 2026-11 (600k vs 400k -> 60% / 40%)
    const novExp = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Strøm Nov",
        groupId: sharedGroupId,
        dueDate: "2026-11-15",
        finalAmountMinor: "100000",
        allocationRuleId: incomeRuleId,
      })
      .expect(201);
    expect(
      novExp.body.allocations.find((a: { participantId: string }) => a.participantId === adminPid)
        .shareMinor,
    ).toBe("60000");
    expect(
      novExp.body.allocations.find((a: { participantId: string }) => a.participantId === kari.body.id)
        .shareMinor,
    ).toBe("40000");

    // Close 2026-11 and open 2026-12
    await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-11/close")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ acknowledgeWarnings: true })
      .expect(200);
    await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/open")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ periodKey: "2026-12" })
      .expect(201);

    // Create open-period 2026-12 expense (initially 60/40)
    const decExp = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Strøm Des",
        groupId: sharedGroupId,
        dueDate: "2026-12-15",
        finalAmountMinor: "100000",
        allocationRuleId: incomeRuleId,
      })
      .expect(201);
    expect(
      decExp.body.allocations.find((a: { participantId: string }) => a.participantId === kari.body.id)
        .shareMinor,
    ).toBe("40000");

    // Add TWO salary versions for Kari on the SAME validFrom date (2026-12-01): first 500k, then 600k -> latest (600k) MUST win!
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${kari.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "50000000",
        taxPercentBps: 2900,
        adminConfirmed: true,
      })
      .expect(201);

    await new Promise((r) => setTimeout(r, 25));

    const latestVersion = await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${kari.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "60000000",
        taxPercentBps: 3000,
        adminConfirmed: true,
      })
      .expect(201);
    expect(latestVersion.body.recalculatedExpenses.some((e: { expenseId: string }) => e.expenseId === decExp.body.id)).toBe(true);

    // Historical asOf query (2026-11-20) resolves 400k; 2026-12-31 resolves latest 600k
    const novSalary = await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${kari.body.id}?asOf=2026-11-20`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(novSalary.body.effectiveVersion.grossAnnualMinor).toBe("40000000");

    const decSalary = await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${kari.body.id}?asOf=2026-12-31`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(decSalary.body.effectiveVersion.grossAnnualMinor).toBe("60000000");

    // Open period 2026-12 recalculated to 50/50 (600k vs 600k)
    const refreshedDec = await request(ctx.app.getHttpServer())
      .get(`/api/v1/expenses/${decExp.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(
      refreshedDec.body.allocations.find((a: { participantId: string }) => a.participantId === kari.body.id)
        .shareMinor,
    ).toBe("50000");

    // Closed period 2026-11 remained 100% immutable (still 60/40!)
    const refreshedNov = await request(ctx.app.getHttpServer())
      .get(`/api/v1/expenses/${novExp.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(
      refreshedNov.body.allocations.find((a: { participantId: string }) => a.participantId === kari.body.id)
        .shareMinor,
    ).toBe("40000");
  });

  it("delivers pending participant notifications exactly once after full application restart, isolates them from unrelated users, and excludes monetary amounts", async () => {
    // Create pre-account member + set salary (queues PendingParticipantNotification) + create invite
    const targetMember = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ firstName: "Silje", lastName: "Hansen", designatedRoleKey: "member" })
      .expect(201);

    await openFinances(ctx, adminToken, targetMember.body.id);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${targetMember.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "61234500",
        taxPercentBps: 3100,
        adminConfirmed: true,
        reason: "Pre-account salary setup",
      })
      .expect(201);

    const invite = await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        displayName: "Silje",
        participantId: targetMember.body.id,
        roleKeyOrId: "member",
      })
      .expect(201);

    // FULL APPLICATION RESTART on the same SQLite DB before Silje accepts her invitation
    const savedTempDir = ctx.tempDir;
    const savedDbPath = ctx.dbPath;
    await ctx.app.close();
    ctx = await createTestAppOnExistingDb(savedTempDir, savedDbPath);

    // Re-login admin after restart
    const adminRelogin = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "emma", password: "EmmaLongPassphrase2026" })
      .expect(200);
    adminToken = adminRelogin.body.accessToken;

    // Silje accepts invitation AFTER restart -> pending notification MUST survive restart and be delivered exactly once
    const accepted = await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations/accept")
      .send({
        token: invite.body.inviteToken,
        username: "silje",
        password: "SiljeLongPassphrase2026",
      })
      .expect(201);
    const siljeToken = accepted.body.accessToken as string;

    const siljeNotifs = await request(ctx.app.getHttpServer())
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${siljeToken}`)
      .expect(200);
    const salaryNotifs = siljeNotifs.body.items.filter(
      (n: { type: string }) => n.type === "SALARY_CHANGED_BY_ADMIN",
    );
    expect(salaryNotifs).toHaveLength(1);
    expect(salaryNotifs[0].titleKey).toBe("notifications.salaryChangedByAdmin");
    expect(salaryNotifs[0].paramsJson).not.toContain("612345");
    expect(salaryNotifs[0].paramsJson).not.toContain("3100");

    // Verify pending record is marked deliveredAt != null (cannot be re-delivered)
    const pendingRows = await ctx.prisma.pendingParticipantNotification.findMany({
      where: { participantId: targetMember.body.id },
    });
    expect(pendingRows).toHaveLength(1);
    expect(pendingRows[0]?.deliveredAt).not.toBeNull();

    // Unrelated user (admin) CANNOT see Silje's notification or mark it read!
    const adminNotifs = await request(ctx.app.getHttpServer())
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(
      adminNotifs.body.items.some((n: { id: string }) => n.id === salaryNotifs[0].id),
    ).toBe(false);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/notifications/${salaryNotifs[0].id}/read`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(404);

    // Silje marks her own notification read cleanly
    const marked = await request(ctx.app.getHttpServer())
      .post(`/api/v1/notifications/${salaryNotifs[0].id}/read`)
      .set("Authorization", `Bearer ${siljeToken}`)
      .expect(200);
    expect(marked.body.readAt).toBeTruthy();
  });
});
