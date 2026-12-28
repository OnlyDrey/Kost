import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import {
  createTestApp,
  issueTestSetupHeaders,
  type TestContext, activateAccount
} from "./test-app";

describe("UI-008: Real backend username availability & visibility boundaries", () => {
  let ctx: TestContext;
  let adminAgent: ReturnType<typeof request.agent>;
  let adminCsrf: string;
  let memberAgent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    ctx = await createTestApp();
    const server = ctx.app.getHttpServer();
    adminAgent = request.agent(server);
    const setupHeaders = await issueTestSetupHeaders(ctx);

    const initRes = await adminAgent
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Nordås Household",
        adminDisplayName: "Aksel",
        adminUsername: "aksel",
        adminEmail: "aksel@example.test",
        adminPassword: "AkselSecurePassword123!",
        currencySymbol: "kr",
        timeZone: "Europe/Oslo",
        language: "nb",
        initialPeriodKey: "2026-12",
      })
      .expect(201);
    adminCsrf = String(initRes.body.csrfToken);

    // 1. Create a second household member WITH an associated login account & persisted username
    const createUserRes = await adminAgent
      .post("/api/v1/users")
      .set("X-CSRF-Token", adminCsrf)
      .send({
        firstName: "Mina",
        middleName: "Kristine",
        lastName: "Nordås",
        displayName: "Mina",
        username: "mina_n",
        email: "mina@example.test",
        roleKeyOrId: "member",
      })
      .expect(201);
    await activateAccount(ctx, createUserRes, "MinaSecurePassword123!");
    expect(createUserRes.body.username).toBe("mina_n");

    // 2. Create a pre-account participant WITHOUT a login account
    await adminAgent
      .post("/api/v1/participants")
      .set("X-CSRF-Token", adminCsrf)
      .send({
        firstName: "Sander",
        lastName: "Nordås",
        designatedRoleKey: "member",
      })
      .expect(201);

    // 3. Seed an unrelated second household + participant + user directly via Prisma (outside visibility scope)
    const otherHousehold = await ctx.prisma.household.create({
      data: { name: "Other Household" },
    });
    const otherParticipant = await ctx.prisma.participant.create({
      data: {
        householdId: otherHousehold.id,
        firstName: "Outside",
        lastName: "Stranger",
        displayName: "Outside",
        designatedRoleKey: "member",
      },
    });
    await ctx.prisma.user.create({
      data: {
        participantId: otherParticipant.id,
        username: "stranger_secret",
        usernameNorm: "stranger_secret",
        passwordHash: "not-a-real-hash",
        isActive: true,
      },
    });

    // 4. Sign in as the non-admin member (mina_n)
    memberAgent = request.agent(server);
    await memberAgent
      .post("/api/v1/auth/login")
      .send({
        identifier: "mina_n",
        password: "MinaSecurePassword123!",
      })
      .expect(200);
  });

  it("rejects account management across households without changing the target", async () => {
    const target = await ctx.prisma.user.findUniqueOrThrow({ where: { usernameNorm: "stranger_secret" } });
    const userPath = `/api/v1/users/${target.id}`;
    for (const operation of [
      adminAgent.patch(userPath).send({ username: "new_name" }),
      adminAgent.patch(userPath + "/status").send({ isActive: false }),
      adminAgent.post(userPath + "/activation/reissue").send({}),
      adminAgent.post(userPath + "/activation/revoke").send({}),
      adminAgent.get(userPath + "/recovery"),
      adminAgent.delete(userPath + "/recovery"),
      adminAgent.post("/api/v1/auth/password-reset/issue").send({ userId: target.id, kind: "ALL" }),
      adminAgent.get(userPath + "/sessions"),
      adminAgent.post("/api/v1/auth/password-reset/issue").send({ userId: target.id }),
      adminAgent.post(`/api/v1/participants/${target.participantId}/account`).send({ username: "another" }),
    ]) {
      await operation.set("X-CSRF-Token", adminCsrf).expect(404);
    }
    expect(await ctx.prisma.user.findUnique({ where: { id: target.id } })).toEqual(target);
    expect(await ctx.prisma.passwordResetToken.count({ where: { userId: target.id } })).toBe(0);
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("returns persisted usernames for all household users with accounts, null user for pre-account participants, and excludes external households", async () => {
    const res = await adminAgent
      .get("/api/v1/participants?pageSize=100")
      .expect(200);

    const items = res.body.items as Array<{
      firstName: string;
      lastName: string | null;
      designatedRoleKey: string;
      user: { username: string; isActive: boolean } | null;
    }>;

    // External household participant must never be leaked
    expect(items.some((p) => p.firstName === "Outside")).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain("stranger_secret");

    const aksel = items.find((p) => p.firstName === "Aksel");
    const mina = items.find((p) => p.firstName === "Mina");
    const sander = items.find((p) => p.firstName === "Sander");

    expect(aksel?.user?.username).toBe("aksel");
    expect(mina?.user?.username).toBe("mina_n");
    expect(mina?.lastName).toBe("Nordås");
    expect(sander?.user).toBeNull();
    expect(sander?.designatedRoleKey).toBe("member");
  });

  it("exposes authorized household usernames to non-admin members via /participants without requiring /users admin access", async () => {
    // Non-admin cannot access /users
    await memberAgent.get("/api/v1/users?pageSize=100").expect(403);

    // Non-admin CAN read household participants including linked usernames
    const res = await memberAgent
      .get("/api/v1/participants?pageSize=100")
      .expect(200);

    const items = res.body.items as Array<{
      firstName: string;
      user: { username: string } | null;
    }>;
    const other = items.find((p) => p.firstName === "Aksel")?.user;
    for (const field of ["email", "lastLoginAt", "totpEnabled", "activeSessionCount", "pendingActivationExpiresAt"]) {
      expect(other).not.toHaveProperty(field);
    }
    expect(items.find((p) => p.firstName === "Aksel")?.user?.username).toBe(
      "aksel",
    );
    expect(items.find((p) => p.firstName === "Mina")?.user?.username).toBe(
      "mina_n",
    );
    expect(items.find((p) => p.firstName === "Sander")?.user).toBeNull();
    expect(items.some((p) => p.firstName === "Outside")).toBe(false);
  });
});
