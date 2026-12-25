import request from "supertest";
import { expect, it } from "vitest";
import { createTestApp, issueTestSetupHeaders } from "./test-app";

it("keeps liveness available but reports maintenance as not ready", async () => {
  const ctx = await createTestApp();
  try {
    const server = ctx.app.getHttpServer();
    await request(server).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Readiness fixture", adminDisplayName: "Synthetic Owner",
        adminUsername: "readiness_fixture", adminPassword: "Synthetic-readiness-password",
        initialPeriodKey: "2026-12",
      }).expect(201);
    await request(server).get("/api/v1/ready").expect(200);
    const household = await ctx.prisma.household.findFirstOrThrow();
    await ctx.prisma.householdSettings.update({
      where: { householdId: household.id }, data: { maintenanceMode: true },
    });
    await request(server).get("/api/v1/health").expect(200);
    const readiness = await request(server).get("/api/v1/ready").expect(503);
    expect(readiness.body).toMatchObject({ status: "maintenance", maintenanceMode: true, database: "ok" });
  } finally {
    await ctx.cleanup();
  }
});
