/**
 * Operator CLI tool for restoring a validated SQLite backup (supports encrypted .kostenc files,
 * sealed with a configured backup key or with a password).
 * Usage:
 *   pnpm --filter @kost/api cli:restore --file <backupPath> [--password <pass>]
 *
 * The file is a backup on the server, with its images in `<backupPath>.uploads`, or a
 * downloaded `.kostset` file that carries both.
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { verifySqliteFile } from "./verify-db";
import { basename, dirname, join, resolve } from "node:path";
import { loadLocalDotenvIfPresent } from "../config/env";
import { decryptBufferWithPassword } from "../modules/auth/crypto.util";
import { configuredBackupKeys, decryptBackup, isKeyEncryptedBackup } from "../modules/data/backup-crypto";
import { isBackupBundle, unpackBackupBundle } from "../modules/data/backup-bundle";
import {
  countMissingUploads, openStoredFiles, readStoredSet, restoreUploadSet, storedEncryptionEnabled,
} from "../modules/data/backup-files";
import { prepareRestoreCandidate } from "../modules/data/restore-candidate";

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

  // The database and upload directory must be named by the operator; the local .env only supplies keys.
  const dbUrl = process.env["DATABASE_URL"] ?? "";
  const uploadDir = process.env["UPLOAD_DIR"];
  loadLocalDotenvIfPresent();
  if (!dbUrl.startsWith("file:")) {
    throw new Error("DATABASE_URL must be a file: SQLite URL.");
  }
  const dbPath = resolve("prisma", decodeURIComponent(dbUrl.slice(5).split("?")[0]!));
  const file = readFileSync(resolve(fileArg));
  const bundle = isBackupBundle(file) ? unpackBackupBundle(file) : undefined;
  const raw = bundle?.database ?? file;
  const isEncrypted = raw.subarray(0, 8).toString("ascii") === "KOSTENC1";

  const sqliteBuf = isKeyEncryptedBackup(raw)
    ? decryptBackup(raw, configuredBackupKeys().all)
    : isEncrypted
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

  // Images saved beside the backup are verified before anything changes.
  const uploadSet = `${resolve(fileArg)}.uploads`;
  const holdsUploads = bundle ? bundle.files.length > 0 : existsSync(uploadSet);
  if (bundle && /^KOSTENC[12]/.test(raw.subarray(0, 8).toString("ascii"))
    && bundle.files.some((saved) => !saved.path.endsWith(".kostenc"))) {
    throw new Error("The backup file is damaged: an encrypted backup cannot hold a readable file.");
  }
  const uploads = uploadDir && holdsUploads
    ? openStoredFiles(bundle?.files ?? readStoredSet(uploadSet), (sealed) => isKeyEncryptedBackup(sealed)
      ? decryptBackup(sealed, configuredBackupKeys().all)
      : decryptBufferWithPassword(sealed, password ?? ""))
    : [];
  const missing = uploadDir ? countMissingUploads(staged, uploads, resolve(uploadDir)) : 0;

  // Restoring old data does not change whether this installation encrypts its backups.
  await prepareRestoreCandidate(staged, {
    backupEncryptionEnabled: existsSync(dbPath) ? storedEncryptionEnabled(dbPath) : undefined,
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
