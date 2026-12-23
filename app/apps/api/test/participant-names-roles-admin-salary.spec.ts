import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("Participant structured names, designated member role, and admin salary management with confirmation & notifications", () => {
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
        initialPeriodKey: "2026-12",
      })
      .expect(201);

    adminToken = init.body.accessToken;
    adminPid = init.body.user.participantId;
    sharedGroupId = init.body.sharedGroupId;

    // Set Emma's own salary to 600,000 kr/year
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${adminPid}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "60000000",
        taxPercentBps: 3000,
      })
      .expect(201);

    // Find income-based allocation rule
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

  it("stores segregated first/middle/last names (only firstName required) and exposes displayName across the app and structured names on profile", async () => {
    const meRes = await request(ctx.app.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(meRes.body.displayName).toBe("Emma");
    expect(meRes.body.firstName).toBe("Emma");
    expect(meRes.body.middleName).toBe("Marie");
    expect(meRes.body.lastName).toBe("Solberg");

    // Reject empty firstName on profile update
    await request(ctx.app.getHttpServer())
      .patch("/api/v1/me/profile")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ firstName: "   " })
      .expect(400);

    // Update profile with only firstName (optional middle/last cleared, displayName customized)
    const updatedProfile = await request(ctx.app.getHttpServer())
      .patch("/api/v1/me/profile")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        firstName: "Emma",
        middleName: "",
        lastName: "Solberg",
        displayName: "Em",
      })
      .expect(200);
    expect(updatedProfile.body.participant.firstName).toBe("Emma");
    expect(updatedProfile.body.participant.middleName).toBe("");
    expect(updatedProfile.body.participant.lastName).toBe("Solberg");
    expect(updatedProfile.body.participant.displayName).toBe("Em");

    // Creating participant with ONLY firstName succeeds and defaults displayName to firstName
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

  it("persists designated member role when adding or editing a pre-account member (does not revert to participant)", async () => {
    const createdMember = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        firstName: "Jon",
        middleName: "Olav",
        lastName: "Solberg",
        displayName: "Jon",
        designatedRoleKey: "member",
      })
      .expect(201);
    expect(createdMember.body.designatedRoleKey).toBe("member");
    expect(createdMember.body.displayName).toBe("Jon");

    // Verify GET /participants returns designatedRoleKey = "member"
    const listRes = await request(ctx.app.getHttpServer())
      .get("/api/v1/participants?pageSize=50")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const found = listRes.body.items.find((p: { id: string }) => p.id === createdMember.body.id);
    expect(found).toBeDefined();
    expect(found.designatedRoleKey).toBe("member");
    expect(found.firstName).toBe("Jon");
    expect(found.middleName).toBe("Olav");
    expect(found.lastName).toBe("Solberg");

    // Create plain participant and upgrade to member via PATCH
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

  it("lets admin define salary for non-login participant directly, and requires confirmation + audit + user notification for pre-account member", async () => {
    // 1. Non-login Participant -> admin sets salary directly without adminConfirmed
    const nonLoginPart = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ firstName: "Lina", designatedRoleKey: "participant" })
      .expect(201);

    const partSalary = await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${nonLoginPart.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "20000000",
        taxPercentBps: 2000,
      })
      .expect(201);
    expect(partSalary.body.version.grossAnnualMinor).toBe("20000000");
    expect(partSalary.body.notificationQueued).toBe(false);

    // 2. Pre-account Member -> add to shared group and create an income-allocated expense
    const preAccountMember = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        firstName: "Kari",
        lastName: "Solberg",
        displayName: "Kari",
        designatedRoleKey: "member",
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ participantId: preAccountMember.body.id, role: "MEMBER" })
      .expect(201);

    // Attempt to set salary WITHOUT adminConfirmed -> MUST be rejected (400 ADMIN_CONFIRMATION_REQUIRED)
    const missingConfirm = await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${preAccountMember.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "40000000",
        taxPercentBps: 2800,
      })
      .expect(400);
    expect(missingConfirm.body.code).toBe("ADMIN_CONFIRMATION_REQUIRED");

    // Set salary WITH adminConfirmed: true -> succeeds, logs audit & security event, queues notification
    const confirmedSalary = await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${preAccountMember.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "40000000",
        taxPercentBps: 2800,
        adminConfirmed: true,
        reason: "Initial household income split before Kari creates account",
      })
      .expect(201);
    expect(confirmedSalary.body.version.grossAnnualMinor).toBe("40000000");
    expect(confirmedSalary.body.notificationQueued).toBe(true);

    // Verify income-based allocation uses 600k vs 400k (60% / 40%)
    const expense = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Felles strøm",
        groupId: sharedGroupId,
        dueDate: "2026-12-15",
        finalAmountMinor: "100000",
        allocationRuleId: incomeRuleId,
      })
      .expect(201);
    const emmaShare = expense.body.allocations.find(
      (a: { participantId: string }) => a.participantId === adminPid,
    );
    const kariShare = expense.body.allocations.find(
      (a: { participantId: string }) => a.participantId === preAccountMember.body.id,
    );
    expect(emmaShare.shareMinor).toBe("60000");
    expect(kariShare.shareMinor).toBe("40000");

    // Verify audit event & security event were recorded
    const auditRes = await request(ctx.app.getHttpServer())
      .get("/api/v1/audit?module=salaries")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const salaryAudit = auditRes.body.items.find(
      (evt: { entityId: string; action: string }) =>
        evt.entityId === confirmedSalary.body.version.id && evt.action === "ADMIN_UPDATE",
    );
    expect(salaryAudit).toBeDefined();

    const secRes = await request(ctx.app.getHttpServer())
      .get("/api/v1/security-events?eventType=ADMIN_MODIFIED_MEMBER_SALARY")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(secRes.body.items.length).toBeGreaterThanOrEqual(1);

    // 3. When Kari receives an account via invitation, the queued notification is delivered immediately
    const invite = await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        displayName: "Kari",
        participantId: preAccountMember.body.id,
        roleKeyOrId: "member",
      })
      .expect(201);

    const accepted = await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations/accept")
      .send({
        token: invite.body.inviteToken,
        username: "kari",
        password: "KariLongPassphrase2026",
      })
      .expect(201);
    const kariToken = accepted.body.accessToken;

    const notifRes = await request(ctx.app.getHttpServer())
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${kariToken}`)
      .expect(200);
    const salaryNotif = notifRes.body.items.find(
      (n: { type: string }) => n.type === "SALARY_CHANGED_BY_ADMIN",
    );
    expect(salaryNotif).toBeDefined();
    expect(salaryNotif.titleKey).toBe("notifications.salaryChangedByAdmin");
    // FR-064 / NFR-06: Notification payload must NEVER contain raw salary amounts
    expect(salaryNotif.paramsJson).not.toContain("400000");

    // 4. Now that Kari has an active login account, PD-07 private boundary is enforced again!
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${preAccountMember.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);
  });
});
