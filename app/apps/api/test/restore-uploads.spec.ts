import { execFileSync } from "child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { DatabaseSync } from "node:sqlite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uploadsDirFor } from "../src/modules/data/scheduled-backup";
import { NotificationsAndJobsService } from "../src/modules/notifications/notifications.service";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

/** A 1x1 PNG. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** The images saved beside a scheduled backup come back with it (RESTORE-07-06). */
describe("restoring a backup with its uploaded files", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  let backupId = "";
  let sealed = "";
  const password = "Synthetic-only-restore-password";
  const api = () => request(ctx.app.getHttpServer());
  const avatars = () => join(ctx.tempDir, "uploads", "avatars");
  const restore = () => api().post("/api/v1/backups/restore").set(auth).send({ backupId, confirmRestore: true });
  const avatar = () => api().get("/api/v1/me/avatar").set(auth);
  const marks = () => ctx.prisma.category.count({ where: { name: { startsWith: "Fixture marker" } } });
  /** Writes a scheduled backup for a new day and returns its saved avatar file. */
  async function backUp(date: string) {
    const householdId = (await ctx.prisma.household.findFirstOrThrow()).id;
    await ctx.app.get(NotificationsAndJobsService).runScheduledBackupJob(
      householdId, { timeZone: "Europe/Oslo", cron: "0 3 * * *", retentionDays: 30 }, new Date(`${date}T12:00:00Z`));
    const record = await ctx.prisma.backupRecord.findFirstOrThrow({
      where: { trigger: "SCHEDULED" }, orderBy: { createdAt: "desc" },
    });
    const folder = join(uploadsDirFor(record.filePath), "avatars");
    backupId = record.id;
    return join(folder, readdirSync(folder).find((name) => !name.startsWith("added-later"))!);
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Upload fixture", adminDisplayName: "Fixture Owner", adminUsername: "upload_owner",
        adminPassword: password, initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    await api().put("/api/v1/me/avatar").set(auth).send({ imageBase64: PNG }).expect(200);
    sealed = await backUp("2026-12-10");
    // After the backup: the picture is removed, and another file arrives.
    await api().delete("/api/v1/me/avatar").set(auth).expect(200);
    writeFileSync(join(avatars(), "added-later.png"), "added after the backup");
    await api().post("/api/v1/registers/categories").set(auth).send({ name: "Fixture marker later" }).expect(201);
  }, 60_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it("changes nothing when a saved file is damaged", async () => {
    const original = readFileSync(sealed);
    const damaged = Buffer.from(original);
    damaged[damaged.length - 1]! ^= 1;
    writeFileSync(sealed, damaged);
    const refused = await restore();
    writeFileSync(sealed, original);
    expect([refused.status, refused.body.code]).toEqual([400, "INVALID_BACKUP_ARCHIVE"]);
    expect(await marks()).toBe(1);
    expect(readdirSync(avatars())).toEqual(["added-later.png"]);
  });

  it("puts the missing image back and keeps files added since", async () => {
    // A backup from before the failed sign-ins is no way to clear them (PD-IPA-12).
    const waiting = { key: "account:fixture", rounds: 1, failures: 0, blockedUntil: new Date(Date.now() + 600_000), lastFailureAt: new Date(), expiresAt: new Date(Date.now() + 900_000) };
    await ctx.prisma.authThrottle.create({ data: waiting });
    const response = await restore().expect(200);
    expect(await ctx.prisma.authThrottle.findMany()).toEqual([waiting]);
    expect(response.body.uploads).toEqual({ restored: 1, missing: 0 });
    expect(await marks()).toBe(0);
    const image = await avatar().expect(200);
    expect(Buffer.from(image.body).toString("base64")).toBe(PNG);
    expect(readFileSync(join(avatars(), "added-later.png"), "utf8")).toBe("added after the backup");
    expect(readdirSync(avatars()).filter((name) => name.endsWith(".partial"))).toEqual([]);
  });

  it("restores them from the command line into the named upload directory", async () => {
    await api().put("/api/v1/me/avatar").set(auth).send({ imageBase64: PNG }).expect(200);
    await backUp("2026-12-09");
    const record = await ctx.prisma.backupRecord.findUniqueOrThrow({ where: { id: backupId } });
    const target = join(ctx.tempDir, "cli-target");
    const root = resolve(__dirname, "..");
    const windows = process.platform === "win32";
    const database = join(ctx.tempDir, "cli-restored.db");
    const run = () => execFileSync(
      join(root, "node_modules", ".bin", windows ? "tsx.cmd" : "tsx"),
      [join(root, "src", "cli", "restore.ts"), "--confirm-stopped", "--file", record.filePath],
      {
        cwd: root, encoding: "utf8", shell: windows,
        env: { ...process.env, DATABASE_URL: `file:${database}`, UPLOAD_DIR: target },
      },
    );
    const output = run();
    // Restoring over a database keeps the waits after failed sign-ins that are in force there.
    const db = new DatabaseSync(database);
    db.prepare("INSERT INTO auth_throttles (key, rounds, last_failure_at, expires_at) VALUES ('account:fixture', 2, ?, ?)").run(Date.now(), Date.now() + 900_000);
    db.close();
    run();
    const after = new DatabaseSync(database, { readOnly: true });
    expect(after.prepare("SELECT key, rounds FROM auth_throttles").all().map((row) => ({ ...row }))).toEqual([{ key: "account:fixture", rounds: 2 }]);
    after.close();
    expect(output).toContain("uploaded file(s) restored");
    expect(output).not.toContain("Warning");
    const names = readdirSync(join(target, "avatars"));
    expect(names.map((name) => readFileSync(join(target, "avatars", name)).toString("base64"))).toContain(PNG);
    await api().delete("/api/v1/me/avatar").set(auth).expect(200);
    await api().put("/api/v1/me/avatar").set(auth).send({ imageBase64: PNG }).expect(200);
  }, 60_000);

  it("refuses a set with files gone, and restores the data alone only when the operator says so", async () => {
    const saved = await backUp("2026-12-11");
    for (const name of readdirSync(avatars())) rmSync(join(avatars(), name));
    rmSync(saved);
    const refused = await restore();
    expect([refused.status, refused.body.code]).toEqual([400, "INVALID_BACKUP_ARCHIVE"]);
    // The manifest still lists them, so losing the whole set is noticed too.
    rmSync(join(saved, "..", ".."), { recursive: true });
    expect((await restore().expect(400)).body.code).toBe("INVALID_BACKUP_ARCHIVE");
    // The data is not lost with them: the command line restores it alone and reports the images.
    const record = await ctx.prisma.backupRecord.findUniqueOrThrow({ where: { id: backupId } });
    const root = resolve(__dirname, "..");
    const windows = process.platform === "win32";
    const recover = (extra: string[]) => execFileSync(
      join(root, "node_modules", ".bin", windows ? "tsx.cmd" : "tsx"),
      [join(root, "src", "cli", "restore.ts"), "--confirm-stopped", "--file", record.filePath, ...extra],
      {
        cwd: root, encoding: "utf8", shell: windows, stdio: "pipe",
        env: {
          ...process.env, DATABASE_URL: `file:${join(ctx.tempDir, "cli-data-only.db")}`,
          UPLOAD_DIR: join(ctx.tempDir, "cli-data-only"),
        },
      },
    );
    expect(() => recover([])).toThrow(/missing, changed or unexpected/);
    expect(recover(["--database-only"])).toContain("Warning: 1 image(s)");
  }, 60_000);
});
