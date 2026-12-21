import { Test } from "@nestjs/testing";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.factory";
import { loadEnv, resetEnvCache } from "../src/config/env";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("WP-12 Data Import/Export, Consistent Encrypted Backup/Restore & Restart Persistence", () => {
  let ctx: TestContext;
  let adminToken = "";

  beforeAll(async () => {
    ctx = await createTestApp();
    const setupHeaders = await issueTestSetupHeaders(ctx);
    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Backup Test Household",
        adminDisplayName: "Admin User",
        adminUsername: "admin",
        adminPassword: "AdminStrongPassword!2026",
        initialPeriodKey: "2026-12",
      })
      .expect(201);
    adminToken = init.body.accessToken;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("exports versioned own-format JSON, validates import preview, and atomically applies valid imports", async () => {
    const exported = await request(ctx.app.getHttpServer())
      .get("/api/v1/data/export")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(exported.body.format).toBe("kost-export");
    expect(exported.body.schemaVersion).toBe("3.0.0");

    // Invalid schema preview rejected without modifying DB
    const badPreview = await request(ctx.app.getHttpServer())
      .post("/api/v1/data/import/preview")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ payload: { format: "unknown", schemaVersion: "1.0" } })
      .expect(200);
    expect(badPreview.body.valid).toBe(false);

    // Valid preview & atomic apply
    const importPayload = {
      format: "kost-export",
      schemaVersion: "3.0.0",
      categories: [
        { name: "Imported Health", description: "Medical", artworkKind: "icon", artworkValue: "heart", artworkColor: "#a54e68" },
      ],
      vendors: [
        { name: "Imported Pharmacy", description: "", artworkKind: "auto", artworkValue: "", artworkColor: "auto" },
      ],
      methods: [],
    };

    const goodPreview = await request(ctx.app.getHttpServer())
      .post("/api/v1/data/import/preview")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ payload: importPayload })
      .expect(200);
    expect(goodPreview.body.valid).toBe(true);
    expect(goodPreview.body.counts.categories).toBe(1);

    const applied = await request(ctx.app.getHttpServer())
      .post("/api/v1/data/import/apply")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ payload: importPayload })
      .expect(200);
    expect(applied.body.applied).toBe(true);
    expect(applied.body.categoriesCreated).toBe(1);
    expect(applied.body.vendorsCreated).toBe(1);
  });

  it("creates consistent encrypted SQLite backup, rejects wrong password, and restores exact pre-mutation state", async () => {
    // Create encrypted backup BEFORE adding a sentinel category
    const backupRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/backups")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ password: "BackupSecretPassword!2026" })
      .expect(201);
    expect(backupRes.body.isEncrypted).toBe(true);
    expect(backupRes.body.checksumSha256).toHaveLength(64);
    const backupId = backupRes.body.id as string;

    // Verified download with checksum header
    const dl = await request(ctx.app.getHttpServer())
      .get(`/api/v1/backups/${backupId}/download`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(dl.headers["x-backup-sha256"]).toBe(backupRes.body.checksumSha256);

    // Mutate live DB AFTER backup
    await request(ctx.app.getHttpServer())
      .post("/api/v1/registers/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "PostBackupCategory" })
      .expect(201);

    // Wrong password rejected cleanly
    await request(ctx.app.getHttpServer())
      .post("/api/v1/backups/restore")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        backupId,
        password: "WrongBackupPassword",
        confirmRestore: true,
      })
      .expect(400);

    // Valid password restores exact pre-mutation snapshot
    const restored = await request(ctx.app.getHttpServer())
      .post("/api/v1/backups/restore")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        backupId,
        password: "BackupSecretPassword!2026",
        confirmRestore: true,
      })
      .expect(200);
    expect(restored.body.restored).toBe(true);
    expect(restored.body.integrity).toBe("ok");

    // PostBackupCategory must no longer exist after restore!
    const cats = await request(ctx.app.getHttpServer())
      .get("/api/v1/registers/categories?search=PostBackupCategory")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(cats.body.total).toBe(0);

    // Operational status reports DB healthy and backup metadata
    const status = await request(ctx.app.getHttpServer())
      .get("/api/v1/system/status")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(status.body.database.ok).toBe(true);
    expect(status.body.maintenanceMode).toBe(false);
  });

  it("persists all data and sessions across a full application restart", async () => {
    await ctx.app.close();

    resetEnvCache();
    const env = loadEnv(process.env);
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const restartedApp = mod.createNestApplication();
    configureApp(restartedApp, env);
    await restartedApp.init();
    ctx.app = restartedApp;

    const ready = await request(restartedApp.getHttpServer())
      .get("/api/v1/ready")
      .expect(200);
    expect(ready.body.initialized).toBe(true);

    const me = await request(restartedApp.getHttpServer())
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(me.body.username).toBe("admin");
  });
});
