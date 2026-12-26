import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import request from "supertest";
import { verifySqliteFile } from "../src/cli/verify-db";
import { resetEnvCache } from "../src/config/env";
import { configuredBackupKeys, decryptBackup } from "../src/modules/data/backup-crypto";
import { dueBackupDate, uploadsDirFor } from "../src/modules/data/scheduled-backup";
import { NotificationsAndJobsService } from "../src/modules/notifications/notifications.service";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("scheduled backup schedule", () => {
  it("is due from the household's local time, including a window missed earlier", () => {
    const at = (iso: string) => dueBackupDate("0 3 * * *", "Europe/Oslo", new Date(iso));
    // 03:00 in Oslo is 02:00 UTC in winter and 01:00 UTC in summer.
    expect(at("2026-01-15T01:59:00Z")).toBe("2026-01-14");
    expect(at("2026-01-15T02:00:00Z")).toBe("2026-01-15");
    expect(at("2026-07-15T01:00:00Z")).toBe("2026-07-15");
    expect(at("2026-07-15T20:00:00Z")).toBe("2026-07-15");
    // The skipped hour on the spring change still yields that day's backup.
    expect(dueBackupDate("30 2 * * *", "Europe/Oslo", new Date("2026-03-29T01:05:00Z"))).toBe("2026-03-29");
    expect(() => dueBackupDate("*/5 * * * *", "Europe/Oslo")).toThrow();
  });
});

describe("scheduled backup job", () => {
  let ctx: TestContext;
  let jobs: NotificationsAndJobsService;
  let token = "";
  let householdId = "";
  const options = { timeZone: "Europe/Oslo", cron: "0 3 * * *", retentionDays: 30 };
  const day = (date: string) => new Date(`${date}T12:00:00Z`);
  const run = (date: string, over: Partial<typeof options> = {}) =>
    jobs.runScheduledBackupJob(householdId, { ...options, ...over }, day(date));
  const records = () => ctx.prisma.backupRecord.findMany({ orderBy: { createdAt: "asc" } });

  beforeAll(async () => {
    ctx = await createTestApp();
    jobs = ctx.app.get(NotificationsAndJobsService);
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Backup fixture", adminDisplayName: "Admin One", adminUsername: "adminone",
        adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-10",
      }).expect(201);
    token = init.body.accessToken;
    householdId = (await ctx.prisma.household.findFirstOrThrow()).id;
    mkdirSync(join(ctx.tempDir, "uploads", "avatars"), { recursive: true });
    writeFileSync(join(ctx.tempDir, "uploads", "avatars", "synthetic.txt"), "synthetic upload");
  }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("writes one verified snapshot with the uploads per due day", async () => {
    await run("2026-10-01");
    expect(await run("2026-10-01")).toEqual({ skipped: true, reason: "already_succeeded" });
    const [record, ...others] = await records();
    expect(others).toEqual([]);
    // A new installation seals the snapshot and the uploads beside it (PD-16).
    expect(record).toMatchObject({ trigger: "SCHEDULED", status: "COMPLETED", createdByUserId: null, isEncrypted: true });
    const keys = configuredBackupKeys().all;
    const sealed = readFileSync(record!.filePath);
    expect(createHash("sha256").update(sealed).digest("hex")).toBe(record!.checksumSha256);
    const opened = join(ctx.tempDir, "opened.sqlite");
    writeFileSync(opened, decryptBackup(sealed, keys));
    expect(await verifySqliteFile(opened)).toMatchObject({ ok: true });
    const upload = readFileSync(join(uploadsDirFor(record!.filePath), "avatars", "synthetic.txt.kostenc"));
    expect(upload.includes("synthetic upload")).toBe(false);
    expect(decryptBackup(upload, keys).toString()).toBe("synthetic upload");
    const status = await request(ctx.app.getHttpServer()).get("/api/v1/system/status")
      .set({ Authorization: `Bearer ${token}` }).expect(200);
    expect(status.body.lastSuccessfulBackup.id).toBe(record!.id);
  });

  it("removes only its own expired snapshots and keeps manual backups", async () => {
    const manual = (await request(ctx.app.getHttpServer()).post("/api/v1/backups")
      .set({ Authorization: `Bearer ${token}` }).send({}).expect(201)).body as { id: string };
    await ctx.prisma.backupRecord.update({ where: { id: manual.id }, data: { createdAt: day("2026-01-01") } });
    const [first] = (await records()).filter((r) => r.trigger === "SCHEDULED");

    await run("2026-10-31");
    expect(existsSync(first!.filePath)).toBe(true);
    const result = await run("2026-11-02");
    expect(result).toMatchObject({ prunedCount: 1 });
    expect(existsSync(first!.filePath)).toBe(false);
    expect(existsSync(uploadsDirFor(first!.filePath))).toBe(false);
    const left = await records();
    expect(left.map((r) => r.trigger)).toEqual(["MANUAL", "SCHEDULED", "SCHEDULED"]);
  });

  it("records a failure, tells the administrator, keeps earlier copies and retries", async () => {
    const before = await records();
    await ctx.prisma.$executeRawUnsafe(
      "CREATE TRIGGER fail_backup BEFORE INSERT ON backup_records BEGIN SELECT RAISE(ABORT,'injected'); END",
    );
    await expect(run("2027-01-15", { retentionDays: 1 })).rejects.toThrow();
    await ctx.prisma.$executeRawUnsafe("DROP TRIGGER fail_backup");

    expect(await records()).toEqual(before);
    for (const record of before) expect(existsSync(record.filePath)).toBe(true);
    const failed = await ctx.prisma.backgroundJobRun.findUniqueOrThrow({
      where: { runKey: `backup:${householdId}:2027-01-15` },
    });
    expect(failed.status).toBe("FAILED");
    expect(failed.errorMessage).not.toContain(ctx.tempDir);
    expect(await ctx.prisma.notification.count({ where: { type: "BACKUP_FAILED" } })).toBe(1);

    // The newest intact copy survives even when every earlier one has expired.
    const retried = await run("2027-01-15", { retentionDays: 1 });
    expect(retried).toMatchObject({ prunedCount: 2 });
    expect((await records()).filter((r) => r.trigger === "SCHEDULED")).toHaveLength(1);
  });

  it("keeps the last intact copy when the newer file is damaged or missing", async () => {
    const [intact] = (await records()).filter((r) => r.trigger === "SCHEDULED");
    await run("2027-03-01", { retentionDays: 3650 });
    const newest = (await records()).at(-1)!;
    rmSync(newest.filePath);
    const { pruneScheduledBackups } = await import("../src/modules/data/scheduled-backup");
    await pruneScheduledBackups(ctx.prisma, householdId, 1, day("2028-01-01"));
    expect(existsSync(intact!.filePath)).toBe(true);
  });

  it("reports a backup volume that cannot be written and records nothing", async () => {
    const before = await records();
    const blocked = join(ctx.tempDir, "not-a-directory");
    writeFileSync(blocked, "synthetic");
    const usual = process.env["BACKUP_DIR"]!;
    process.env["BACKUP_DIR"] = blocked;
    resetEnvCache();
    try {
      await expect(run("2027-05-01")).rejects.toThrow();
    } finally {
      process.env["BACKUP_DIR"] = usual;
      resetEnvCache();
    }
    expect(await records()).toEqual(before);
    const failed = await ctx.prisma.backgroundJobRun.findUniqueOrThrow({
      where: { runKey: `backup:${householdId}:2027-05-01` },
    });
    expect(failed.status).toBe("FAILED");
  });

  it("accepts only a daily schedule in the household settings", async () => {
    const settings = await ctx.prisma.householdSettings.findUniqueOrThrow({ where: { householdId } });
    const patch = (backupScheduleCron: string) => request(ctx.app.getHttpServer())
      .patch("/api/v1/household/settings").set({ Authorization: `Bearer ${token}` })
      .send({ backupScheduleCron, version: settings.version });
    await patch("*/5 * * * *").expect(400);
    await patch("30 4 * * *").expect(200);
  });
});
