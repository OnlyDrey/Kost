/**
 * Operator CLI tool that restores a backup: a file in the backup directory, with its
 * images in `<backupPath>.uploads`, a downloaded `.kostset` file that carries both,
 * or a database file alone. The API must be stopped.
 *
 * Usage:
 *   pnpm --filter @kost/api cli:restore --confirm-stopped --file <backupPath> [--password <pass>]
 *
 *   --database-only           restore the data although its saved files cannot be used
 *   --accept-unauthenticated  restore a backup that cannot be proven unchanged, because it
 *                             was made with a key this installation does not have
 */
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync, unlinkSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient, type AuthThrottle } from "@prisma/client";
import { verifySqliteFile } from "./verify-db";
import { basename, dirname, join, resolve } from "node:path";
import { loadLocalDotenvIfPresent } from "../config/env";
import {
  countMissingUploads, restoreUploadSet, storedEncryptionEnabled, uploadsDirFor,
} from "../modules/data/backup-files";
import { openBackupForRestore, restoreWorkDirectory } from "../modules/data/restore-input";
import { prepareRestoreCandidate } from "../modules/data/restore-candidate";
import { verifyRestoreDatabase } from "../modules/data/restore-schema";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const fileArg = getArg("--file");
  const password = getArg("--password");
  if (!fileArg || !args.includes("--confirm-stopped")) {
    process.stderr.write("Usage: cli:restore --confirm-stopped --file <backupPath> [--password <pass>] "
      + "[--database-only] [--accept-unauthenticated]\n");
    process.exit(1);
  }

  // The database and upload directory must be named by the operator; the local .env only supplies keys.
  const dbUrl = process.env["DATABASE_URL"] ?? "";
  const uploadDir = process.env["UPLOAD_DIR"];
  loadLocalDotenvIfPresent();
  if (!dbUrl.startsWith("file:")) {
    throw new Error("DATABASE_URL must be a file: SQLite URL.");
  }
  const dbPath = resolve("prisma", decodeURIComponent(dbUrl.slice(5).split("?")[0]!));
  const workDirectory = restoreWorkDirectory(dirname(dbPath), "incoming");
  try {
    await restore(dbPath, resolve(fileArg), uploadDir, workDirectory, {
      password,
      databaseOnly: args.includes("--database-only"),
      acceptUnauthenticated: args.includes("--accept-unauthenticated"),
    });
  } finally {
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

/** What the present database knows that an older copy cannot. */
async function storedKnowledge(dbPath: string): Promise<{ throttles: AuthThrottle[]; neverHadAccount: string[] }> {
  const prisma = new PrismaClient({ datasources: { db: { url: `file:${dbPath.replace(/\\/g, "/")}?connection_limit=1` } } });
  try {
    return {
      throttles: await prisma.authThrottle.findMany({ where: { expiresAt: { gt: new Date() } } }),
      neverHadAccount: (await prisma.participant.findMany({ where: { neverHadAccount: true, user: null }, select: { id: true } })).map((row) => row.id),
    };
  } finally {
    await prisma.$disconnect();
  }
}

async function restore(
  dbPath: string, file: string, uploadDir: string | undefined, workDirectory: string,
  options: { password?: string; databaseOnly: boolean; acceptUnauthenticated: boolean },
): Promise<void> {
  // Everything about the incoming backup is verified before anything changes.
  const incoming = openBackupForRestore({ file, set: uploadsDirFor(file), ...options }, workDirectory);
  const applied = verifyRestoreDatabase(incoming.database);
  if (existsSync(dbPath)) {
    const current = await verifySqliteFile(dbPath);
    if (!current.ok || JSON.stringify(current.appliedMigrations) !== JSON.stringify(applied)) {
      throw new Error("Archive and installed schema do not match. Use the compatible application and recovery set.");
    }
  }
  const holdsUploads = incoming.files.length > 0;
  const uploads = uploadDir ? incoming.files : [];
  const missing = uploadDir ? countMissingUploads(incoming.database, uploads, resolve(uploadDir)) : 0;

  const recoveryDir = mkdtempSync(join(dirname(dbPath), ".kost-restore-"));
  const staged = join(recoveryDir, "incoming.sqlite");
  copyFileSync(incoming.database, staged);

  // Restoring old data does not change whether this installation encrypts its backups.
  await prepareRestoreCandidate(staged, {
    backupEncryptionEnabled: existsSync(dbPath) ? storedEncryptionEnabled(dbPath) : undefined,
    // It also tells which private shares are still open; without it, all of them end.
    installed: existsSync(dbPath) ? dbPath : undefined,
    // Without a database to read from, waits after failed sign-ins start afresh, and nobody is known never to have had an account.
    ...(existsSync(dbPath) ? await storedKnowledge(dbPath) : { throttles: [] }),
  });
  if (!(await verifySqliteFile(staged)).ok) throw new Error("Staged database failed final verification.");

  // Added first: an unused image is harmless if the database step then fails.
  const restored = uploadDir ? restoreUploadSet(uploads, resolve(uploadDir)) : 0;

  // API and jobs must remain stopped. The live name always holds a complete
  // database: the prior one is copied aside, then replaced by a single rename.
  if (existsSync(dbPath)) {
    const live = new DatabaseSync(dbPath);
    try {
      if (live.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy) {
        throw new Error("The database is still in use. Stop the application before restoring.");
      }
    } finally { live.close(); }
    copyFileSync(dbPath, join(recoveryDir, "previous-" + basename(dbPath)));
  }
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    if (existsSync(dbPath + suffix)) unlinkSync(dbPath + suffix);
  }
  renameSync(staged, dbPath);
  process.stdout.write("Restore verified. Sessions and setup credentials revoked; prior files retained in the recovery directory.\n");
  if (restored) process.stdout.write(`${restored} uploaded file(s) restored.\n`);
  if (missing) process.stdout.write(`Warning: ${missing} image(s) named in the database are not on this server.\n`);
  if (!uploadDir && holdsUploads) process.stdout.write("Uploaded files were not restored: set UPLOAD_DIR to restore them.\n");
}

main().catch((err: unknown) => {
  process.stderr.write(`Restore failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
