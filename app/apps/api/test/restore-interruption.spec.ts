import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { configuredBackupKeys, decryptBackup } from "../src/modules/data/backup-crypto";
import { PrismaService } from "../src/prisma/prisma.service";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

/** Set to fail the next preparation of a staged copy from inside its own transaction. */
const preparation = vi.hoisted(() => ({ failNext: false }));
vi.mock("../src/modules/data/restore-candidate", async (load) => {
  const real = await load<typeof import("../src/modules/data/restore-candidate")>();
  return {
    prepareRestoreCandidate: (...[file, options]: Parameters<typeof real.prepareRestoreCandidate>) => {
      if (!preparation.failNext) return real.prepareRestoreCandidate(file, options);
      preparation.failNext = false;
      return real.prepareRestoreCandidate(file, { ...options, record: async () => { throw new Error("injected"); } });
    },
  };
});

describe("restore interruption", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  let backupId: string;
  const password = "Synthetic-only-test-password";
  const api = () => request(ctx.app.getHttpServer());
  const restore = (body: Record<string, unknown>) =>
    api().post("/api/v1/backups/restore").set(auth).send({ confirmRestore: true, ...body });
  const categories = async () => (await ctx.prisma.category.findMany({
    where: { name: { startsWith: "Fixture marker" } }, orderBy: { name: "asc" },
  })).map(c => c.name);
  const leftovers = () => readdirSync(dirname(ctx.dbPath)).filter(name => name.startsWith(".kost-restore"));
  const mark = (name: string) => api().post("/api/v1/registers/categories").set(auth).send({ name }).expect(201);
  let group = "";
  let participant = "";
  /** The figures a restore has to bring back exactly, not only rows. */
  const figures = async () => (await api().get(`/api/v1/groups/${group}/reconciliation?periodKey=2026-12`)
    .set(auth).expect(200)).body as { members: unknown[] };
  let atBackup: unknown;
  let beforeRestore: unknown;
  async function spend(name: string, amount: string, paid: string) {
    await api().post("/api/v1/expenses").set(auth)
      .send({ name, groupId: group, dueDate: "2026-12-05", finalAmountMinor: amount }).expect(201);
    await api().post("/api/v1/contributions").set(auth)
      .send({ groupId: group, participantId: participant, periodKey: "2026-12", amountMinor: paid, contributionDate: "2026-12-07" })
      .expect(201);
  }
  /** Reads what a process restarted at this instant would find on disk. */
  const onDisk = () => {
    const db = new DatabaseSync(ctx.dbPath, { readOnly: true });
    try {
      const count = (sql: string) => Number(db.prepare(sql).get()!.n);
      return {
        liveSessions: count("SELECT COUNT(*) AS n FROM sessions WHERE revoked_at IS NULL"),
        maintenance: count("SELECT COUNT(*) AS n FROM household_settings WHERE maintenance_mode = 1"),
        safetyRecords: count("SELECT COUNT(*) AS n FROM backup_records WHERE trigger = 'PRE_RESTORE'"),
      };
    } finally { db.close(); }
  };

  /** New installations seal backups; tests that look inside one open a copy first. */
  const opened = (sealedPath: string, name: string) => {
    const file = join(ctx.tempDir, name);
    writeFileSync(file, decryptBackup(readFileSync(sealedPath), configuredBackupKeys().all));
    return file;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Restore fixture", adminDisplayName: "Fixture Owner", adminUsername: "restore_owner",
        adminPassword: password, initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    // A second session that a restored copy must never bring back to life.
    await api().post("/api/v1/auth/login").send({ identifier: "restore_owner", password }).expect(200);
    group = init.body.sharedGroupId;
    participant = (await ctx.prisma.participant.findFirstOrThrow()).id;
    await mark("Fixture marker before backup");
    await spend("Before backup", "120000", "50000");
    atBackup = await figures();
    backupId = (await api().post("/api/v1/backups").set(auth).send({}).expect(201)).body.id;
    await mark("Fixture marker later change");
    await spend("After backup", "34500", "20000");
    beforeRestore = await figures();
    expect(beforeRestore).not.toEqual(atBackup);
  });
  afterAll(async () => { await ctx?.cleanup(); });

  const current = ["Fixture marker before backup", "Fixture marker later change"];

  it("leaves current data untouched when the staged copy cannot be prepared", async () => {
    preparation.failNext = true;
    const response = await restore({ backupId }).expect(400);
    expect(response.body.code).toBe("RESTORE_FAILED_ROLLED_BACK");
    expect(JSON.stringify(response.body)).not.toContain("injected");
    expect(await categories()).toEqual(current);
    expect(onDisk()).toMatchObject({ liveSessions: 2, maintenance: 0 });
    expect(leftovers()).toEqual([]);
  });

  it("has a safe database on disk at every interruption point and rolls back a failed swap", async () => {
    // The latest commits are still only in the write-ahead log; rollback must not lose them.
    expect(readFileSync(ctx.dbPath).includes("Fixture marker later change")).toBe(false);
    const seen: Array<ReturnType<typeof onDisk>> = [];
    // Assigned by hand: restoring a spy does not reliably survive the Prisma client proxy.
    const disconnect = ctx.prisma.$disconnect;
    ctx.prisma.$disconnect = async () => {
      ctx.prisma.$disconnect = disconnect;
      seen.push(onDisk());
      await disconnect.call(ctx.prisma);
    };
    const afterSwap = vi.spyOn(PrismaService.prototype, "configureSqlitePragmas")
      .mockImplementationOnce(async () => {
        seen.push(onDisk());
        throw new Error("injected");
      });
    try {
      const response = await restore({ backupId }).expect(400);
      expect(response.body.code).toBe("RESTORE_FAILED_ROLLED_BACK");
      expect(JSON.stringify(response.body)).not.toContain("injected");
    } finally {
      ctx.prisma.$disconnect = disconnect;
      afterSwap.mockRestore();
    }
    // Before the rename: the live file is the ordinary current database.
    expect(seen[0]).toMatchObject({ liveSessions: 2, maintenance: 0 });
    // Immediately after it: only the administrator's own session could survive.
    expect(seen[1]!.liveSessions).toBeLessThanOrEqual(1);
    expect(seen[1]).toMatchObject({ maintenance: 0, safetyRecords: 1 });
    // The exact prior state returns, including the record of the safety backup.
    expect(await categories()).toEqual(current);
    expect(await figures()).toEqual(beforeRestore);
    // One safety record per attempt, including the failed preparation above.
    expect(onDisk()).toMatchObject({ liveSessions: 2, maintenance: 0, safetyRecords: 2 });
    expect(leftovers()).toEqual([]);
  });

  it("restores on retry and keeps the safety backup downloadable", async () => {
    const response = await restore({ backupId }).expect(200);
    expect(await categories()).toEqual(["Fixture marker before backup"]);
    expect(await figures()).toEqual(atBackup);
    expect(onDisk()).toMatchObject({ maintenance: 0, safetyRecords: 1 });
    expect(await ctx.prisma.securityEvent.count({ where: { eventType: "BACKUP_RESTORED" } })).toBe(1);
    const safety = await ctx.prisma.backupRecord.findUniqueOrThrow({
      where: { id: response.body.preRestoreBackupId },
    });
    expect(safety.isEncrypted).toBe(true);
    const copy = new DatabaseSync(opened(safety.filePath, "safety-copy.sqlite"), { readOnly: true });
    try {
      expect(copy.prepare("SELECT COUNT(*) AS n FROM categories WHERE name LIKE 'Fixture marker%'").get()!.n).toBe(2);
    } finally { copy.close(); }
  });
});
