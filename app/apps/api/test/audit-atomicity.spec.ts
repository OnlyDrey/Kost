import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount, giveRecoveryCode } from "./test-app";

/** AUDIT-09-03: a change that cannot be audited must not happen at all. */
describe("audited mutations are atomic", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  let owner: string;

  const api = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Audit fixture", adminDisplayName: "Fixture Owner", adminUsername: "audit_owner",
        adminPassword: "Synthetic-only-test-password", initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    owner = init.body.user.participantId;
  });
  afterAll(async () => { await ctx?.cleanup(); });

  /** Rejects every audit insert while the request runs, then proves the same request works. */
  async function expectAllOrNothing(
    send: () => PromiseLike<request.Response>,
    snapshot: () => Promise<unknown>,
  ) {
    const before = await snapshot();
    await ctx.prisma.$executeRawUnsafe(
      "CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'injected'); END",
    );
    try {
      expect((await send()).status).toBeGreaterThanOrEqual(400);
      expect(await snapshot()).toEqual(before);
    } finally {
      await ctx.prisma.$executeRawUnsafe("DROP TRIGGER fail_audit");
    }
    const response = await send();
    expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
    expect(await snapshot()).not.toEqual(before);
    return response;
  }

  it("household name and settings", async () => {
    const household = () => ctx.prisma.household.findFirstOrThrow();
    const { version } = await household();
    await expectAllOrNothing(
      () => api().patch("/api/v1/household").set(auth).send({ name: "Renamed fixture", version }),
      household,
    );
    const settings = await api().get("/api/v1/household/settings").set(auth).expect(200);
    await expectAllOrNothing(
      () => api().patch("/api/v1/household/settings").set(auth)
        .send({ autoPaymentEnabled: true, version: settings.body.version }),
      () => ctx.prisma.householdSettings.findFirstOrThrow(),
    );
  });

  it("participants, groups, registers and salary profiles", async () => {
    await expectAllOrNothing(
      () => api().post("/api/v1/participants").set(auth).send({ displayName: "Audited person" }),
      () => ctx.prisma.participant.count(),
    );
    await expectAllOrNothing(
      () => api().post("/api/v1/groups").set(auth).send({ name: "Audited group", type: "SHARED" }),
      () => ctx.prisma.financialGroup.count(),
    );
    const vendor = await expectAllOrNothing(
      () => api().post("/api/v1/registers/vendors").set(auth).send({ name: "Audited vendor" }),
      () => ctx.prisma.vendor.count(),
    );
    await expectAllOrNothing(
      () => api().patch("/api/v1/registers/vendors/" + vendor.body.id).set(auth)
        .send({ name: "Renamed vendor", version: vendor.body.version }),
      () => ctx.prisma.vendor.findUniqueOrThrow({ where: { id: vendor.body.id } }),
    );
    await expectAllOrNothing(
      () => api().patch("/api/v1/salaries/" + owner + "/profile").set(auth)
        .send({ employerName: "Synthetic employer" }),
      () => ctx.prisma.salaryProfile.findMany(),
    );
  });

  it("recurring template status", async () => {
    const group = (await ctx.prisma.financialGroup.findFirstOrThrow({ where: { type: "SHARED" } })).id;
    const template = await api().post("/api/v1/recurring-templates").set(auth).send({
      name: "Audited template", groupId: group, amountState: "UNKNOWN", recurrenceUnit: "MONTH",
      recurrenceInterval: 1, anchorDay: 1, startDate: "2027-01-01",
    }).expect(201);
    await expectAllOrNothing(
      () => api().post("/api/v1/recurring-templates/" + template.body.id + "/pause").set(auth),
      () => ctx.prisma.expenseTemplate.findUniqueOrThrow({ where: { id: template.body.id } }),
    );
  });

  it("authentication policy, including its security event", async () => {
    const policy = await api().get("/api/v1/auth/security-policy").set(auth).expect(200);
    await expectAllOrNothing(
      () => api().patch("/api/v1/auth/security-policy").set(auth)
        .send({ lockoutDurationMinutes: 45, version: policy.body.version }),
      async () => ({
        policy: await ctx.prisma.authSecurityPolicy.findFirstOrThrow(),
        events: await ctx.prisma.securityEvent.count({ where: { eventType: "AUTH_SECURITY_POLICY_UPDATED" } }),
      }),
    );
  });

  it("account administration, password reset issue and import", async () => {
    const person = () => ctx.prisma.participant.findFirstOrThrow({ where: { displayName: "Audited person" } });
    await expectAllOrNothing(
      async () => api().patch("/api/v1/participants/" + (await person()).id).set(auth)
        .send({ displayName: "Audited person", firstName: "Audited", version: (await person()).version }),
      person,
    );
    const accounts = () => ctx.prisma.user.count();
    const created = await expectAllOrNothing(
      () => api().post("/api/v1/users").set(auth).send({
        displayName: "Audited account", username: "audited_account", roleKeyOrId: "group_manager",
      }),
      accounts,
    );
    await activateAccount(ctx, created, "Synthetic-only-test-password");
    const userId = (created.body.id ?? created.body.userId) as string;
    await giveRecoveryCode(ctx, userId);
    await expectAllOrNothing(
      () => api().post("/api/v1/auth/password-reset/issue").set(auth).send({ userId }),
      () => ctx.prisma.passwordResetToken.count({ where: { userId } }),
    );
    await expectAllOrNothing(
      () => api().patch("/api/v1/users/" + userId + "/status").set(auth).send({ isActive: false }),
      () => ctx.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { isActive: true } }),
    );
    await expectAllOrNothing(
      () => api().post("/api/v1/data/import/apply").set(auth).send({ payload: {
        format: "kost-export", schemaVersion: "3.0.0", methods: [], vendors: [],
        categories: [{
          name: "Imported fixture category", description: "", artworkKind: "icon",
          artworkValue: "heart", artworkColor: "#a54e68",
        }],
      } }),
      () => ctx.prisma.category.count(),
    );
  });
});
