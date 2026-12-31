import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filePart } from "../src/modules/data/backup-bundle";
import { readStoredSet, refuseRegisteredBackup, uploadsDirFor, writeBackupSet } from "../src/modules/data/backup-files";

const links = vi.hoisted(() => ({ available: true }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, linkSync: (from: string, to: string) => {
    // As some network shares answer.
    if (!links.available) throw Object.assign(new Error("not supported"), { code: "ENOTSUP" });
    fs.linkSync(from, to);
  } };
});

/** One backup never takes the place of another by accident, whoever writes and whenever. */
describe("the names of backups", () => {
  let folder = ""; let target = ""; let db: DatabaseSync;
  const executor = { $executeRawUnsafe: async (query: string) => db.exec(query) };
  const write = (over: Partial<Parameters<typeof writeBackupSet>[2]> = {}) =>
    writeBackupSet(executor, target, { uploadDir: join(folder, "uploads"), stagingParent: folder, ...over });
  const entries = () => readdirSync(join(folder, "backups")).sort();
  const whole = ["one.sqlite", "one.sqlite.uploads", "one.sqlite.uploads.sha256.json"];
  const complete = () => {
    expect(entries()).toEqual(whole);
    expect(readStoredSet(uploadsDirFor(target), { database: filePart(target) }).files).toHaveLength(1);
  };

  beforeEach(() => {
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "7c".repeat(32));
    folder = mkdtempSync(join(tmpdir(), "kost-names-"));
    target = join(folder, "backups", "one.sqlite");
    mkdirSync(join(folder, "uploads"));
    writeFileSync(join(folder, "uploads", "image.png"), "synthetic image");
    db = new DatabaseSync(join(folder, "live.db"));
    db.exec("CREATE TABLE example (value TEXT)");
  });
  afterEach(() => { db.close(); rmSync(folder, { recursive: true, force: true }); vi.unstubAllEnvs(); links.available = true; });

  for (const available of [true, false]) {
    describe(available ? "with hard links" : "on a file system without hard links", () => {
      beforeEach(() => { links.available = available; });

      it("does not replace a file that appears after the name was free", async () => {
        await expect(write({ verify: async () => writeFileSync(target, "somebody else's backup") })).rejects.toThrow("exists already");
        expect(readFileSync(target, "utf8")).toBe("somebody else's backup");
        expect(entries()).toEqual(["one.sqlite"]);
      });

      it("lets one of several writers through, and leaves its backup whole", async () => {
        const results = await Promise.allSettled([write(), write(), write({ replace: true }), write()]);
        expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        complete();
        await expect(write()).rejects.toThrow("exists already");
        complete();
      });
    });
  }

  it("keeps the name taken while it is written, also against a writer that may replace", async () => {
    let refused: unknown;
    await write({ verify: async () => { refused = await write({ replace: true }).catch((error: unknown) => error); } });
    expect(String(refused)).toContain("being written");
    complete();
  });

  it("replaces a file only when told to", async () => {
    const first = await write();
    db.exec("INSERT INTO example VALUES ('changed since')");
    const second = await write({ replace: true });
    expect(second.sha256).not.toBe(first.sha256);
    expect(filePart(target).sha256).toBe(second.sha256);
    complete();
  });

  it("refuses a chosen name that belongs to a registered backup, on any database version", async () => {
    const reader = { $queryRawUnsafe: async <T>(query: string) => db.prepare(query).all() as T };
    const refuse = (...path: string[]) => refuseRegisteredBackup(reader, join(folder, ...path));
    // A database from before backups were registered has nothing to protect.
    await refuse("backups", "one.sqlite");
    db.exec("CREATE TABLE backup_records (file_name TEXT)");
    await refuse("backups", "one.sqlite");
    db.exec("INSERT INTO backup_records VALUES ('one.sqlite')");
    for (const path of [["one.sqlite"], ["ONE.sqlite"], ["one.sqlite.uploads"], ["one.sqlite.uploads.sha256.json"], ["one.sqlite.uploads", "avatars", "new.sqlite"]]) {
      await expect(refuse("backups", ...path), path.join("/")).rejects.toThrow("registered");
    }
    await refuse("backups", "another.sqlite");
  });
});
