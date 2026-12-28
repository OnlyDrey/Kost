import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { expect, it, vi } from "vitest";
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

it("is not ready with a half-applied migration or without the web app it should serve", async () => {
  const webDir = mkdtempSync(join(tmpdir(), "kost-shell-"));
  process.env.STATIC_WEB_DIR = webDir;
  // Without a build it does not start at all; one that disappears later makes it not ready.
  await expect(createTestApp()).rejects.toThrow(/no index\.html/);
  writeFileSync(join(webDir, "index.html"), "<!doctype html>");
  const ctx = await createTestApp();
  try {
    const server = ctx.app.getHttpServer();
    rmSync(join(webDir, "index.html"));
    expect((await request(server).get("/api/v1/ready").expect(503)).body).toMatchObject({ status: "degraded", shell: "missing" });
    writeFileSync(join(webDir, "index.html"), "<!doctype html>");
    await request(server).get("/api/v1/ready").expect(200);
    await ctx.prisma.$executeRawUnsafe(
      "INSERT INTO _prisma_migrations (id,checksum,migration_name,started_at,applied_steps_count) VALUES ('x','x','29990101000000_interrupted',datetime('now'),0)",
    );
    const readiness = await request(server).get("/api/v1/ready").expect(503);
    expect(readiness.body).toMatchObject({ status: "degraded", schema: "incomplete" });
    expect(JSON.stringify(readiness.body)).not.toContain(webDir);
    await request(server).get("/api/v1/health").expect(200);
  } finally {
    await ctx.cleanup();
    delete process.env.STATIC_WEB_DIR;
    rmSync(webDir, { recursive: true, force: true });
  }
});

it("is not ready while the database cannot be reached, and recovers", async () => {
  const ctx = await createTestApp();
  try {
    const server = ctx.app.getHttpServer();
    const probe = vi.spyOn(ctx.prisma, "checkHealth").mockResolvedValue({ ok: false, latencyMs: 1 });
    expect((await request(server).get("/api/v1/ready").expect(503)).body).toMatchObject({ status: "degraded", database: "unreachable" });
    await request(server).get("/api/v1/health").expect(200);
    probe.mockRestore();
    await request(server).get("/api/v1/ready").expect(200);
  } finally {
    await ctx.cleanup();
  }
});
