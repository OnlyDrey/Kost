/**
 * Operator CLI tool for restoring a validated SQLite backup (supports encrypted .kostenc files).
 * Usage:
 *   pnpm --filter @kost/api cli:restore --file <backupPath> [--password <pass>]
 */
import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { verifySqliteFile } from "./verify-db";
import { basename, dirname, join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { decryptBufferWithPassword } from "../modules/auth/crypto.util";

const SQLITE_HEADER = "SQLite format 3\0";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const fileArg = getArg("--file");
  const password = getArg("--password");
  if (!fileArg || !args.includes("--confirm-stopped")) {
    process.stderr.write("Usage: cli:restore --confirm-stopped --file <backupPath> [--password <pass>]\n");
    process.exit(1);
  }

  const dbUrl = process.env["DATABASE_URL"] ?? "";
  if (!dbUrl.startsWith("file:")) {
    throw new Error("DATABASE_URL must be a file: SQLite URL.");
  }
  const dbPath = resolve("prisma", decodeURIComponent(dbUrl.slice(5).split("?")[0]!));
  const raw = readFileSync(resolve(fileArg));
  const isEncrypted = raw.subarray(0, 8).toString("ascii") === "KOSTENC1";

  const sqliteBuf = isEncrypted
    ? (() => {
        if (!password) throw new Error("Encrypted backup requires --password");
        return decryptBufferWithPassword(raw, password);
      })()
    : raw;

  if (sqliteBuf.subarray(0, 16).toString("ascii") !== SQLITE_HEADER) {
    throw new Error("Invalid SQLite backup archive.");
  }

  const recoveryDir = mkdtempSync(join(dirname(dbPath), ".kost-restore-"));
  const staged = join(recoveryDir, "incoming.sqlite");
  writeFileSync(staged, sqliteBuf, { mode: 0o600 });
  const incoming = await verifySqliteFile(staged);
  if (!incoming.ok || !incoming.appliedMigrations.length) throw new Error("Archive integrity or schema verification failed.");
  if (existsSync(dbPath)) {
    const current = await verifySqliteFile(dbPath);
    if (!current.ok || JSON.stringify(current.appliedMigrations) !== JSON.stringify(incoming.appliedMigrations)) {
      throw new Error("Archive and installed schema do not match. Use the compatible application and recovery set.");
    }
  }
  const stageDb = new DatabaseSync(staged, { readOnly: true });
  try {
    if (stageDb.prepare("PRAGMA foreign_key_check").get()) throw new Error("Archive has invalid references.");
  } finally { stageDb.close(); }

  const prisma = new PrismaClient({ datasources: { db: { url: "file:" + staged.replace(/\\/g, "/") } } });
  try {
    await prisma.$queryRawUnsafe("PRAGMA journal_mode=DELETE");
    const now = new Date();
    await prisma.$transaction([
      prisma.session.updateMany({ where: { revokedAt: null }, data: { revokedAt: now } }),
      prisma.setupActivationCode.updateMany({ where: { consumedAt: null, invalidatedAt: null }, data: { invalidatedAt: now } }),
      prisma.setupSession.updateMany({ where: { revokedAt: null }, data: { revokedAt: now } }),
      prisma.householdSettings.updateMany({ data: { maintenanceMode: false } }),
    ]);
  } finally { await prisma.$disconnect(); }
  if (!(await verifySqliteFile(staged)).ok) throw new Error("Staged database failed final verification.");

  // API and jobs must remain stopped. Preserve the original DB and journal
  // under the same base name so it can be put back as a complete file set.
  const moved: Array<{ original: string; preserved: string }> = [];
  try {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      const original = dbPath + suffix;
      if (!existsSync(original)) continue;
      const preserved = join(recoveryDir, "previous-" + basename(original));
      renameSync(original, preserved);
      moved.push({ original, preserved });
    }
    renameSync(staged, dbPath);
  } catch (error) {
    for (const entry of moved.reverse()) renameSync(entry.preserved, entry.original);
    throw error;
  }
  process.stdout.write("Restore verified. Sessions and setup credentials revoked; prior files retained in the recovery directory.\n");
}

main().catch((err: unknown) => {
  process.stderr.write(`Restore failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
