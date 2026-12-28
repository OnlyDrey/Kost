import { execFileSync } from "child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { DatabaseSync } from "node:sqlite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { backupKeyId, configuredBackupKeys, decryptBackup, encryptBackup } from "../src/modules/data/backup-crypto";
import { removeAbandonedBackupWork, writeSnapshot } from "../src/modules/data/backup-files";
import { NotificationsAndJobsService } from "../src/modules/notifications/notifications.service";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

const API_ROOT = resolve(__dirname, "..");
const KEY = "7c".repeat(32);
const NEXT_KEY = "d4".repeat(32);
const HOUSEHOLD = "Synthetic sealed household";

describe("backup encryption (PD-16)", () => {
  let ctx: TestContext;
  let token = "";
  let householdId = "";
  const http = () => request(ctx.app.getHttpServer());
  const as = () => ({ Authorization: `Bearer ${token}` });
  const backups = () => join(ctx.tempDir, "backups");
  const files = () => (existsSync(backups()) ? readdirSync(backups()).sort() : []);
  const leftovers = () => [...readdirSync(ctx.tempDir), ...files()]
    .filter((name) => name.startsWith(".kost-backup-staging-") || name.endsWith(".partial"));
  const keys = (active: string, previous = "") => {
    process.env["BACKUP_ENCRYPTION_KEY"] = active;
    process.env["BACKUP_ENCRYPTION_PREVIOUS_KEYS"] = previous;
  };
  const create = () => http().post("/api/v1/backups").set(as()).send({});
  const restore = (body: object) => http().post("/api/v1/backups/restore").set(as()).send({ confirmRestore: true, ...body });
  const record = (id: string) => ctx.prisma.backupRecord.findUniqueOrThrow({ where: { id } });
  const encryption = async () => (await http().get("/api/v1/system/status").set(as()).expect(200)).body.backupEncryption;
  const turn = (body: object, who = as()) => http().put("/api/v1/backups/encryption").set(who).send(body);

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: HOUSEHOLD, adminDisplayName: "Admin One", adminUsername: "adminone",
      adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-10",
    }).expect(201);
    token = init.body.accessToken;
    householdId = (await ctx.prisma.household.findFirstOrThrow()).id;
  }, 90_000);
  afterAll(async () => { keys(KEY); await ctx?.cleanup(); });

  it("is on for a new installation and writes nothing readable into the backup directory", async () => {
    expect(await encryption()).toEqual({ enabled: true, keyConfigured: true, keyId: backupKeyId(Buffer.from(KEY, "hex")).toString("hex") });
    const made = (await create().expect(201)).body;
    expect(made).toMatchObject({ isEncrypted: true });
    const stored = readFileSync((await record(made.id)).filePath);
    expect(stored.subarray(0, 8).toString("ascii")).toBe("KOSTENC2");
    for (const secret of ["SQLite format 3", HOUSEHOLD, "adminone"]) expect(stored.includes(secret)).toBe(false);
    // Beside it, only the signed list of its parts, which holds nothing from the household.
    const manifest = `${made.fileName}.uploads.sha256.json`;
    expect(files()).toEqual([made.fileName, manifest]);
    const listed = readFileSync(join(ctx.tempDir, "backups", manifest), "utf8");
    for (const secret of [HOUSEHOLD, "adminone"]) expect(listed).not.toContain(secret);
    expect(leftovers()).toEqual([]);
  });

  it("restores with the key, keeps the current encryption choice and still opens after a key change", async () => {
    const made = (await create().expect(201)).body;
    await http().post("/api/v1/registers/categories").set(as()).send({ name: "Added afterwards" }).expect(201);
    keys(NEXT_KEY, KEY);
    await restore({ backupId: made.id }).expect(200);
    const categories = await http().get("/api/v1/registers/categories?search=Added").set(as()).expect(200);
    expect(categories.body.total).toBe(0);
    const after = (await create().expect(201)).body;
    const sealed = readFileSync((await record(after.id)).filePath);
    expect(sealed.subarray(8, 16).equals(backupKeyId(Buffer.from(NEXT_KEY, "hex")))).toBe(true);
    expect((await encryption()).enabled).toBe(true);
    keys(KEY);
  });

  it("refuses a wrong key, a missing key and a changed or cut file without touching anything", async () => {
    const made = (await create().expect(201)).body;
    const sealed = readFileSync((await record(made.id)).filePath);
    const count = await ctx.prisma.backupRecord.count();
    const before = files();
    const codeFor = async (body: object) => (await restore(body).expect(400)).body.code;

    keys(NEXT_KEY);
    expect(await codeFor({ backupId: made.id })).toBe("BACKUP_KEY_UNKNOWN");
    keys("");
    expect(await codeFor({ backupId: made.id })).toBe("BACKUP_KEY_UNKNOWN");
    keys(KEY);
    const changed = Buffer.from(sealed);
    changed[changed.length - 1]! ^= 1;
    expect(await codeFor({ archiveBase64: changed.toString("base64") })).toBe("BACKUP_ARCHIVE_DAMAGED");
    expect(await codeFor({ archiveBase64: sealed.subarray(0, 40).toString("base64") })).toBe("BACKUP_ARCHIVE_DAMAGED");

    expect(await ctx.prisma.backupRecord.count()).toBe(count);
    expect(files()).toEqual(before);
    expect((await ctx.prisma.household.findFirstOrThrow()).name).toBe(HOUSEHOLD);
  });

  it("writes no backup at all when encryption is on and the key is gone, and says so", async () => {
    const before = files();
    keys("");
    expect((await encryption()).keyConfigured).toBe(false);
    expect((await create().expect(409)).body.code).toBe("BACKUP_ENCRYPTION_KEY_MISSING");
    const jobs = ctx.app.get(NotificationsAndJobsService);
    await expect(jobs.runScheduledBackupJob(householdId, { timeZone: "Europe/Oslo", cron: "0 3 * * *", retentionDays: 30 }))
      .rejects.toMatchObject({ code: "BACKUP_ENCRYPTION_KEY_MISSING" });
    expect(await ctx.prisma.notification.count({ where: { type: "BACKUP_FAILED" } })).toBe(1);
    expect(files()).toEqual(before);
    expect(leftovers()).toEqual([]);
    keys(KEY);
  });

  it("is turned off only by an administrator who accepts the consequence, and leaves old files sealed", async () => {
    const memberAccount = await http().post("/api/v1/users").set(as())
      .send({ displayName: "Member", username: "membertwo", roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, memberAccount, "MemberPassword!2026");
    const made = (await create().expect(201)).body;
    const path = (await record(made.id)).filePath;
    const sealed = readFileSync(path);
    const member = (await http().post("/api/v1/auth/login").send({ identifier: "membertwo", password: "MemberPassword!2026" }).expect(200)).body.accessToken;
    await turn({ enabled: false, acknowledgeUnencrypted: true }, { Authorization: `Bearer ${member}` }).expect(403);
    expect((await turn({ enabled: false }).expect(400)).body.code).toBe("ENCRYPTION_ACKNOWLEDGEMENT_REQUIRED");
    expect((await turn({ enabled: false, acknowledgeUnencrypted: true }).expect(200)).body.enabled).toBe(false);
    expect(await ctx.prisma.auditEvent.count({ where: { subject: "Backup encryption turned off" } })).toBe(1);

    const plain = (await create().expect(201)).body;
    expect(plain.isEncrypted).toBe(false);
    expect(readFileSync((await record(plain.id)).filePath).subarray(0, 15).toString()).toBe("SQLite format 3");
    expect(readFileSync(path).equals(sealed)).toBe(true);
    // A sealed backup made earlier restores, and the choice to leave encryption off stands.
    await restore({ backupId: made.id }).expect(200);
    expect((await encryption()).enabled).toBe(false);

    keys("");
    expect((await turn({ enabled: true }).expect(409)).body.code).toBe("BACKUP_ENCRYPTION_KEY_MISSING");
    keys(KEY);
    await turn({ enabled: true }).expect(200);
  });

  it("never prints a key", async () => {
    const written: string[] = [];
    const capture = (chunk: unknown) => { written.push(String(chunk)); return true; };
    const out = vi.spyOn(process.stdout, "write").mockImplementation(capture as never);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(capture as never);
    try {
      const made = (await create().expect(201)).body;
      keys(NEXT_KEY);
      await restore({ backupId: made.id }).expect(400);
      keys("not-a-key-7c7c7c");
      await create().expect(409);
    } finally {
      keys(KEY);
      out.mockRestore();
      err.mockRestore();
    }
    const text = written.join("");
    for (const secret of [KEY, NEXT_KEY, "not-a-key-7c7c7c"]) expect(text).not.toContain(secret);
  });

  it("leaves no usable or readable leftover when writing is interrupted", async () => {
    const target = join(backups(), "interrupted.sqlite.kostenc");
    const key = configuredBackupKeys().active!;
    await expect(writeSnapshot(ctx.prisma, target, {
      stagingParent: ctx.tempDir,
      seal: { seal: (plain) => encryptBackup(plain, key), open: () => { throw new Error("disk full"); } },
    })).rejects.toThrow("disk full");
    expect(existsSync(target)).toBe(false);
    expect(leftovers()).toEqual([]);

    // What a killed process leaves is removed by the next run, once it is old.
    const staging = join(ctx.tempDir, ".kost-backup-staging-killed");
    const partial = join(backups(), "killed.sqlite.kostenc.partial");
    mkdirSync(staging);
    writeFileSync(join(staging, "snapshot.sqlite"), "synthetic");
    writeFileSync(partial, "synthetic");
    removeAbandonedBackupWork(ctx.tempDir, backups());
    expect(existsSync(staging) && existsSync(partial)).toBe(true);
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(staging, old, old);
    utimesSync(partial, old, old);
    await create().expect(201);
    expect(leftovers()).toEqual([]);
  });

  it("lets only an administrator reach backups, and asks for the password before a file leaves", async () => {
    const made = (await create().expect(201)).body;
    const memberAccount2 = await http().post("/api/v1/users").set(as())
      .send({ displayName: "Reader", username: "readerthree", roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, memberAccount2, "MemberPassword!2026");
    const member = (await http().post("/api/v1/auth/login").send({ identifier: "readerthree", password: "MemberPassword!2026" }).expect(200)).body.accessToken;
    const theirs = { Authorization: `Bearer ${member}` };
    await http().get("/api/v1/backups").set(theirs).expect(403);
    await http().post("/api/v1/backups").set(theirs).send({}).expect(403);
    await http().get(`/api/v1/backups/${made.id}/download`).set(theirs).expect(403);
    await http().post("/api/v1/backups/restore").set(theirs).send({ backupId: made.id, confirmRestore: true }).expect(403);
    await http().get("/api/v1/backups").expect(401);

    const stale = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: stale } });
    expect((await http().get(`/api/v1/backups/${made.id}/download`).set(as()).expect(403)).body.code).toBe("REAUTH_REQUIRED");
    expect((await turn({ enabled: false, acknowledgeUnencrypted: true }).expect(403)).body.code).toBe("REAUTH_REQUIRED");
    await http().post("/api/v1/auth/reauthenticate").set(as()).send({ password: "AdminPassword!2026" }).expect(200);
    await http().get(`/api/v1/backups/${made.id}/download`).set(as()).expect(200);
  });

  it("refuses an archive from a different database version", async () => {
    const made = (await create().expect(201)).body;
    const older = join(ctx.tempDir, "older.sqlite");
    writeFileSync(older, decryptBackup(readFileSync((await record(made.id)).filePath), configuredBackupKeys().all));
    const db = new DatabaseSync(older);
    db.exec("DELETE FROM _prisma_migrations WHERE migration_name LIKE '20261226010000%'");
    db.close();
    const response = await restore({ archiveBase64: encryptBackup(readFileSync(older), configuredBackupKeys().active!).toString("base64") }).expect(400);
    expect(response.body.code).toBe("INVALID_BACKUP_ARCHIVE");
  });

  it("follows the same rules from the command line", async () => {
    const tsx = join(API_ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
    const run = (script: string, args: string[], env: Record<string, string> = {}) => execFileSync(
      tsx, [join(API_ROOT, "src", "cli", script), ...args],
      { cwd: API_ROOT, env: { ...process.env, ...env }, encoding: "utf8", stdio: "pipe", shell: process.platform === "win32" },
    );
    const out = join(ctx.tempDir, "cli.sqlite");
    expect(() => run("backup.ts", ["--out", out], { BACKUP_ENCRYPTION_KEY: "" })).toThrow();
    expect(existsSync(out) || existsSync(`${out}.kostenc`)).toBe(false);

    run("backup.ts", ["--out", out, "--verify"]);
    expect(existsSync(out)).toBe(false);
    const sealed = readFileSync(`${out}.kostenc`);
    expect(decryptBackup(sealed, configuredBackupKeys().all).subarray(0, 15).toString()).toBe("SQLite format 3");

    const opened = join(ctx.tempDir, "cli-opened.sqlite");
    expect(() => run("decrypt-backup.ts", ["--in", `${out}.kostenc`, "--out", opened], { BACKUP_ENCRYPTION_KEY: NEXT_KEY })).toThrow();
    expect(existsSync(opened)).toBe(false);
    run("decrypt-backup.ts", ["--in", `${out}.kostenc`, "--out", opened]);
    expect(readFileSync(opened).subarray(0, 15).toString()).toBe("SQLite format 3");

    // Restoring onto an empty volume, as after losing a server.
    const fresh = join(ctx.tempDir, "fresh", "kost.db");
    mkdirSync(join(ctx.tempDir, "fresh"));
    run("restore.ts", ["--confirm-stopped", "--file", `${out}.kostenc`], { DATABASE_URL: `file:${fresh.replace(/\\/g, "/")}` });
    expect(readFileSync(fresh).subarray(0, 15).toString()).toBe("SQLite format 3");

    // The uploads beside a sealed set come back as ordinary files.
    const uploads = join(ctx.tempDir, "cli-uploads.uploads");
    mkdirSync(join(uploads, "avatars"), { recursive: true });
    writeFileSync(join(uploads, "avatars", "one.txt.kostenc"), encryptBackup(Buffer.from("synthetic upload"), configuredBackupKeys().active!));
    run("decrypt-backup.ts", ["--in", uploads, "--out", join(ctx.tempDir, "uploads-restored")]);
    expect(readFileSync(join(ctx.tempDir, "uploads-restored", "avatars", "one.txt"), "utf8")).toBe("synthetic upload");

    const recovery = join(ctx.tempDir, "recovery.sqlite");
    run("backup.ts", ["--out", recovery, "--plaintext"]);
    expect(readFileSync(recovery).subarray(0, 15).toString()).toBe("SQLite format 3");
  }, 120_000);
});
