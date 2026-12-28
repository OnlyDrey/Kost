import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

describe("WP-03 Authorization, Private Isolation, Households, Groups & Settings", () => {
  let ctx: TestContext;
  let adminToken = "";
  let adminUserId = "";
  let memberToken = "";
  let memberUserId = "";
  let memberParticipantId = "";
  let memberPrivateGroupId = "";

  beforeAll(async () => {
    ctx = await createTestApp();

    const setupHeaders = await issueTestSetupHeaders(ctx);
    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Solberg Household",
        adminDisplayName: "Emma Solberg",
        adminUsername: "emma",
        adminPassword: "AdminPassword!2026",
        initialPeriodKey: "2026-12",
      })
      .expect(201);
    adminToken = init.body.accessToken;
    adminUserId = init.body.user.id;

    // Create member Jon
    const jonRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        displayName: "Jon Solberg",
        username: "jon",
        email: "jon@example.test",
        roleKeyOrId: "member",
      })
      .expect(201);
    await activateAccount(ctx, jonRes, "MemberPassword!2026");
    memberUserId = jonRes.body.id;
    memberParticipantId = jonRes.body.participantId;

    const jonLogin = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "jon", password: "MemberPassword!2026" })
      .expect(200);
    memberToken = jonLogin.body.accessToken;

    const jonGroups = await request(ctx.app.getHttpServer())
      .get("/api/v1/groups")
      .set("Authorization", `Bearer ${memberToken}`)
      .expect(200);
    memberPrivateGroupId = jonGroups.body.items.find(
      (g: { type: string }) => g.type === "PRIVATE",
    ).id;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("denies admin access to member private group by default, allows during time-limited access the member approved, and revokes cleanly", async () => {
    // Admin CANNOT view Jon's private group by default
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${memberPrivateGroupId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);

    // Admin requests reasoned temporary private access (already recently re-authenticated from setup)
    const grantRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/temporary-admin")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        targetParticipantId: memberParticipantId,
        reason: "Support review requested by Jon for private group verification",
        durationMinutes: 15,
      })
      .expect(201);

    // It opens nothing until Jon approves it.
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${memberPrivateGroupId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/access/temporary-admin/${grantRes.body.id}/review`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ decision: "APPROVED" })
      .expect(200);

    // Admin now CAN access Jon's private group
    const allowedRes = await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${memberPrivateGroupId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(allowedRes.body.id).toBe(memberPrivateGroupId);

    // Jon sees the temporary access event in his own access history (FR-006)
    const jonHistory = await request(ctx.app.getHttpServer())
      .get("/api/v1/access/temporary-admin")
      .set("Authorization", `Bearer ${memberToken}`)
      .expect(200);
    expect(jonHistory.body.items).toHaveLength(1);
    expect(jonHistory.body.items[0].reason).toContain("Support review");

    // Admin revokes temporary access immediately -> access returns to 403
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/access/temporary-admin/${grantRes.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${memberPrivateGroupId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(403);
  });

  it("enforces explicit DENY precedence over role ALLOW grants", async () => {
    // Member can create an access request and also read participants normally
    await request(ctx.app.getHttpServer())
      .get("/api/v1/groups")
      .set("Authorization", `Bearer ${memberToken}`)
      .expect(200);

    // Admin adds an explicit DENY on groups:read for Jon
    const denyGrant = await request(ctx.app.getHttpServer())
      .post("/api/v1/access/grants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        userId: memberUserId,
        groupId: memberPrivateGroupId,
        module: "groups",
        action: "read",
        effect: "DENY",
        reason: "Testing explicit deny precedence",
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${memberPrivateGroupId}`)
      .set("Authorization", `Bearer ${memberToken}`)
      .expect(403);

    // Revoke DENY -> Jon regains access
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/access/grants/${denyGrant.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${memberPrivateGroupId}`)
      .set("Authorization", `Bearer ${memberToken}`)
      .expect(200);
  });

  it("protects the last active administrator from deactivation and demotion", async () => {
    const deactivateRes = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/users/${adminUserId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(409);
    expect(deactivateRes.body.code).toBe("LAST_ADMIN_PROTECTED");

    const demoteRes = await request(ctx.app.getHttpServer())
      .put(`/api/v1/users/${adminUserId}/roles`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ roleIdsOrKeys: ["member"] })
      .expect(409);
    expect(demoteRes.body.code).toBe("LAST_ADMIN_PROTECTED");
  });

  it("enforces admin-only settings, validates IANA timezone, and checks optimistic locking", async () => {
    const settingsRes = await request(ctx.app.getHttpServer())
      .get("/api/v1/household/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    // Member cannot update household settings
    await request(ctx.app.getHttpServer())
      .patch("/api/v1/household/settings")
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ currencySymbol: "€", version: settingsRes.body.version })
      .expect(403);

    // Invalid IANA time zone rejected
    await request(ctx.app.getHttpServer())
      .patch("/api/v1/household/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ timeZone: "Mars/Olympus", version: settingsRes.body.version })
      .expect(400);

    // Valid update increments version
    const updated = await request(ctx.app.getHttpServer())
      .patch("/api/v1/household/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        currencySymbol: "€",
        timeZone: "Europe/Stockholm",
        version: settingsRes.body.version,
      })
      .expect(200);
    expect(updated.body.currencySymbol).toBe("€");
    expect(updated.body.version).toBe(settingsRes.body.version + 1);

    // Stale version returns 409 VERSION_CONFLICT
    const stale = await request(ctx.app.getHttpServer())
      .patch("/api/v1/household/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ currencySymbol: "kr", version: settingsRes.body.version })
      .expect(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
    expect(stale.body.currentVersion).toBe(updated.body.version);
  });

  it("supports custom roles, access request approval, non-login participants, and user preferences", async () => {
    // Non-login participant (e.g., child)
    const child = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ displayName: "Nora Solberg" })
      .expect(201);
    expect(child.body.displayName).toBe("Nora Solberg");

    // Unused test participant can be permanently deleted by admin with re-auth
    const temp = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ displayName: "Temp Participant" })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/participants/${temp.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    // Custom role
    const customRole = await request(ctx.app.getHttpServer())
      .post("/api/v1/roles")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        key: "auditor",
        name: "Household Auditor",
        grants: [{ module: "audit", action: "read", scopeType: "HOUSEHOLD", effect: "ALLOW" }],
      })
      .expect(201);
    expect(customRole.body.key).toBe("auditor");

    // User preferences
    const prefs = await request(ctx.app.getHttpServer())
      .patch("/api/v1/me/preferences")
      .set("Authorization", `Bearer ${memberToken}`)
      .send({
        language: "en",
        theme: "dark",
        accentColor: "#42698f",
        dashboardLayout: ["expenses", "income", "debt"],
      })
      .expect(200);
    expect(prefs.body.theme).toBe("dark");
    expect(prefs.body.dashboardLayout).toEqual(["expenses", "income", "debt"]);
  });
});
