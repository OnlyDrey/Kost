import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadEnv, resetEnvCache } from "../src/config/env";
import { pruneRecoveryCopies, RECOVERY_MARKER } from "../src/modules/data/recovery-retention";
import { NotificationsAndJobsService } from "../src/modules/notifications/notifications.service";
import { createTestApp, type TestContext } from "./test-app";

const NOW = new Date("2026-06-30T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
const sha256 = (content: string) => createHash("sha256").update(content).digest("hex");
const sqlite = (label: string) => `SQLite format 3\0 synthetic ${label}`;

let root = "";
let backups = "";
let databaseFile = "";

function folder(parent: string, name: string, files: Record<string, string>, ageDays: number): string {
  const path = join(parent, name);
  mkdirSync(path, { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(path, file)), { recursive: true });
    writeFileSync(join(path, file), content);
  }
  utimesSync(path, daysAgo(ageDays), daysAgo(ageDays));
  return name;
}

/** As `kost-local.ps1 upgrade` writes it: PowerShell records upper-case hashes and a byte order mark is possible. */
function upgradeSet(ageDays: number, suffix: string, tamper: "database" | "upload" | "no-manifest" | null = null) {
  const name = `upgrade-20260101-000000-${suffix}`;
  const database = sqlite(name);
  const manifest = {
    version: 1,
    backupId: name,
    createdAtUtc: daysAgo(ageDays).toISOString(),
    database: { file: "kost-vacuum.sqlite", sha256: sha256(database).toUpperCase() },
    configFiles: [{ relativePath: "api.env", sha256: sha256("SYNTHETIC=1").toUpperCase() }],
    uploads: [{ relativePath: "avatars/a.txt", sha256: sha256("synthetic upload").toUpperCase() }],
  };
  return folder(backups, name, {
    "kost-vacuum.sqlite": tamper === "database" ? `${database} changed` : database,
    "config/api.env": "SYNTHETIC=1",
    "uploads/avatars/a.txt": tamper === "upload" ? "changed" : "synthetic upload",
    ...(tamper === "no-manifest" ? {} : { "manifest.json": `\uFEFF${JSON.stringify(manifest)}` }),
  }, ageDays);
}

function preMigrationSet(ageDays: number, suffix: string) {
  const database = sqlite(suffix);
  return folder(backups, `pre-migration-${suffix}`, {
    "database.sqlite": database,
    "manifest.json": JSON.stringify({
      createdAt: daysAgo(ageDays).toISOString(), database: "database.sqlite", sha256: sha256(database), encrypted: false,
    }),
  }, ageDays);
}

const run = (over: Partial<Parameters<typeof pruneRecoveryCopies>[0]> = {}) =>
  pruneRecoveryCopies({ backupDir: backups, databaseFile, retentionDays: 30, now: NOW, ...over });
const left = (parent = backups) => readdirSync(parent).sort();

describe("recovery copy retention (PD-20)", () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kost-recovery-"));
    backups = join(root, "backups");
    databaseFile = join(root, "database", "kost.db");
    mkdirSync(backups, { recursive: true });
    mkdirSync(dirname(databaseFile), { recursive: true });
  });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it("removes expired copies and keeps the newest verified one at any age", () => {
    const oldest = upgradeSet(200, "0001");
    const older = upgradeSet(90, "0002");
    const newest = upgradeSet(60, "0003");
    expect(run()).toEqual({ status: "done", removed: [older, oldest], failed: [] });
    expect(left()).toEqual([newest]);
  });

  it("keeps everything younger than the retention period", () => {
    upgradeSet(29, "0001");
    upgradeSet(1, "0002");
    expect(run().removed).toEqual([]);
    expect(left()).toHaveLength(2);
  });

  it.each(["database", "upload", "no-manifest"] as const)(
    "does not count a copy with a bad %s as verified, and keeps it while it is the newest",
    (tamper) => {
      const expired = upgradeSet(120, "0001");
      const verified = upgradeSet(90, "0002");
      const unfinished = upgradeSet(40, "0003", tamper);
      expect(run().removed).toEqual([expired]);
      expect(left()).toEqual([verified, unfinished].sort());
    },
  );

  it("removes nothing of a kind when no copy of it verifies", () => {
    upgradeSet(90, "0001", "database");
    upgradeSet(60, "0002", "no-manifest");
    expect(run().removed).toEqual([]);
    expect(left()).toHaveLength(2);
  });

  it("holds every copy while an upgrade or rollback is unfinished", () => {
    const older = upgradeSet(90, "0001");
    upgradeSet(60, "0002");
    writeFileSync(join(backups, RECOVERY_MARKER), "upgrade\n");
    expect(run()).toEqual({ status: "held", removed: [], failed: [] });
    expect(left()).toHaveLength(3);
    rmSync(join(backups, RECOVERY_MARKER));
    expect(run().removed).toEqual([older]);
  });

  it("can be turned off", () => {
    upgradeSet(90, "0001");
    upgradeSet(60, "0002");
    expect(run({ retentionDays: 0 }).status).toBe("disabled");
    expect(left()).toHaveLength(2);
  });

  it("handles each kind of copy on its own", () => {
    preMigrationSet(120, "AbC001");
    const migration = preMigrationSet(90, "AbC002");
    // Left by a pre-migration that failed before the newest complete set.
    folder(backups, ".staging-AbC000", { "database.sqlite": sqlite("staging") }, 150);
    const upgrade = upgradeSet(80, "0001");
    folder(backups, "failed-upgrade-20260101-000000-0001", { "kost.db": sqlite("a"), "api.env": "SYNTHETIC=1" }, 100);
    const rolledBack = folder(backups, "failed-upgrade-20260101-000000-0002", { "kost.db": sqlite("b"), "kost.db-wal": "wal" }, 70);
    const beside = dirname(databaseFile);
    folder(beside, ".kost-restore-AbC001", { "previous-kost.db": sqlite("c") }, 100);
    const replaced = folder(beside, ".kost-restore-AbC002", { "previous-kost.db": sqlite("d") }, 70);

    expect(run().removed.sort()).toEqual([
      ".kost-restore-AbC001", ".staging-AbC000", "failed-upgrade-20260101-000000-0001", "pre-migration-AbC001",
    ]);
    expect(left()).toEqual([rolledBack, migration, upgrade].sort());
    expect(left(beside)).toEqual([replaced]);
  });

  it("leaves everything it does not recognise", () => {
    upgradeSet(60, "ffff");
    const kept = [
      folder(backups, "upgrade-notes", { "kost-vacuum.sqlite": sqlite("e") }, 200),
      folder(backups, "upgrade-20260101-000000-0001", { "kost-vacuum.sqlite": sqlite("f"), "my-notes.txt": "mine" }, 200),
      folder(backups, "family-photos", { "a.txt": "mine" }, 200),
    ];
    writeFileSync(join(backups, "kost-scheduled-2026.sqlite"), sqlite("g"));
    writeFileSync(join(backups, "upgrade-20260101-000000-0002"), "a file, not a folder");
    // A failed restore leaves its swap folder for the operator; it is never expired.
    const beside = dirname(databaseFile);
    folder(beside, ".kost-restore-swap-AbC123", { "previous.sqlite": sqlite("h") }, 200);
    folder(beside, ".kost-restore-check-AbC123", { "candidate.sqlite": sqlite("i") }, 200);

    expect(run().removed).toEqual([]);
    expect(left()).toEqual(expect.arrayContaining(kept));
    expect(left(beside)).toHaveLength(2);
  });

  it("never follows a link or junction out of the backup directory", () => {
    const outside = join(root, "outside");
    folder(root, "outside", { "kost-vacuum.sqlite": sqlite("outside"), "keep.txt": "keep" }, 200);
    folder(outside, "config", { "api.env": "SYNTHETIC=1" }, 200);
    symlinkSync(outside, join(backups, "upgrade-20260101-000000-0001"), "junction");
    const older = upgradeSet(90, "0002");
    symlinkSync(outside, join(backups, older, "uploads", "linked"), "junction");
    utimesSync(join(backups, older), daysAgo(90), daysAgo(90));
    const newest = upgradeSet(60, "0003");

    expect(run().removed).toEqual([older]);
    expect(left()).toEqual(["upgrade-20260101-000000-0001", newest]);
    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep");
    expect(existsSync(join(outside, "config", "api.env"))).toBe(true);
  });

  it("reports a copy it could not remove, carries on, and retries later", () => {
    const stuck = upgradeSet(120, "0001");
    const other = upgradeSet(90, "0002");
    upgradeSet(60, "0003");
    const result = run({
      remove: (path) => {
        if (path.endsWith(stuck)) throw new Error("EPERM");
        rmSync(path, { recursive: true, force: true });
      },
    });
    expect(result).toEqual({ status: "done", removed: [other], failed: [stuck] });
    expect(run()).toEqual({ status: "done", removed: [stuck], failed: [] });
  });

  it("defaults to 30 days and treats an empty setting as the default", () => {
    const days = (value?: string) => loadEnv({ RECOVERY_RETENTION_DAYS: value }).RECOVERY_RETENTION_DAYS;
    expect([days(), days(""), days("7"), days("0")]).toEqual([30, 30, 7, 0]);
    expect(() => days("-1")).toThrow();
  });
});

describe("recovery copy retention job", () => {
  let ctx: TestContext;
  let previous: string | undefined;

  beforeAll(async () => {
    previous = process.env["BACKUP_DIR"];
    ctx = await createTestApp();
    backups = join(ctx.tempDir, "recovery-job");
    mkdirSync(backups, { recursive: true });
    process.env["BACKUP_DIR"] = backups;
    resetEnvCache();
  }, 60_000);
  afterAll(async () => {
    if (previous === undefined) delete process.env["BACKUP_DIR"];
    else process.env["BACKUP_DIR"] = previous;
    resetEnvCache();
    await ctx?.cleanup();
  });

  it("runs with the scheduled jobs, sharing one record between quiet runs and keeping each removal", async () => {
    const jobs = ctx.app.get(NotificationsAndJobsService);
    const records = () => ctx.prisma.backgroundJobRun.findMany({
      where: { jobName: "recovery-retention", summaryJson: { not: JSON.stringify({ removed: [], failed: [] }) } },
    });
    const quiet = () => ctx.prisma.backgroundJobRun.findMany({
      where: { jobName: "recovery-retention", summaryJson: JSON.stringify({ removed: [], failed: [] }) },
    });
    expect((await jobs.runAllScheduledJobs())["recoveryCopies"]).toEqual({ status: "done", removed: [], failed: [] });
    await jobs.runAllScheduledJobs();
    expect(await quiet()).toHaveLength(1);
    expect(await records()).toEqual([]);

    const expired = upgradeSet(90, "0001");
    const newest = upgradeSet(60, "0002");
    await jobs.runRecoveryRetentionJob(NOW);
    const [record, ...others] = await records();
    expect(others).toEqual([]);
    expect(record).toMatchObject({ status: "SUCCEEDED", summaryJson: JSON.stringify({ removed: [expired], failed: [] }) });
    expect(left()).toEqual([newest]);
  });
});
