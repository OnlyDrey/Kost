/**
 * Operator CLI tool for creating a consistent WAL-safe SQLite backup (with optional verification & encryption).
 * Reusable across local Windows PowerShell and containerized Linux/Docker deployment workflows.
 *
 * Usage:
 *   pnpm --filter @kost/api cli:backup [--out <filePath>] [--password <pass>] [--plaintext] [--database-only]
 *                                    [--verify] [--json]
 *
 * A file named with --out replaces an earlier one of that name, but never a backup that the
 * application lists.
 * The uploaded images are saved beside the database (`<file>.uploads`), sealed as it is.
 * `--database-only` leaves them out; upgrade recovery sets use it because they keep their own.
 * Follows the household's encryption setting (PD-16). `--password` seals with a
 * password instead; `--plaintext` writes an unencrypted copy on purpose, for a
 * recovery snapshot that stays on the same machine as the live database.
 */
import { createHash } from "crypto";
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { PrismaClient } from "@prisma/client";
import { loadLocalDotenvIfPresent } from "../config/env";
import { encryptBufferWithPassword, decryptBufferWithPassword } from "../modules/auth/crypto.util";
import { configuredBackupKeys, decryptBackup, encryptBackup, requireActiveKey } from "../modules/data/backup-crypto";
import { newBackupName, refuseRegisteredBackup, sqliteFilePath, storedEncryptionEnabled, writeBackupSet, type Seal } from "../modules/data/backup-files";
import { verifySqliteFile } from "./verify-db";

async function main(): Promise<void> {
  loadLocalDotenvIfPresent();
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const chosen = getArg("--out");
  const outArg = chosen ?? `./data/backups/${newBackupName("kost-cli", false)}`;
  const password = getArg("--password");
  const plaintext = args.includes("--plaintext");
  const shouldVerify = args.includes("--verify");
  const asJson = args.includes("--json");

  const database = sqliteFilePath();
  if (!database) throw new Error("DATABASE_URL must be a file: SQLite URL.");

  let seal: Seal | undefined;
  if (password) {
    seal = {
      seal: (plain) => encryptBufferWithPassword(plain, password),
      open: (sealed) => decryptBufferWithPassword(sealed, password),
    };
  } else if (!plaintext && storedEncryptionEnabled(database)) {
    const keys = configuredBackupKeys();
    const key = requireActiveKey(keys);
    seal = { seal: (plain) => encryptBackup(plain, key), open: (sealed) => decryptBackup(sealed, keys.all) };
  }
  const finalPath = resolve(seal ? `${outArg}.kostenc` : outArg);

  let integrityCheck = "not_run";
  let appliedMigrations: string[] = [];
  let latestMigration: string | null = null;
  let uploads = 0;
  const uploadDir = args.includes("--database-only") ? null : resolve(process.env["UPLOAD_DIR"] ?? "./data/uploads");

  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    if (chosen) await refuseRegisteredBackup(prisma, finalPath);
    ({ uploads } = await writeBackupSet(prisma, finalPath, {
      uploadDir,
      stagingParent: dirname(database),
      seal,
      password,
      replace: Boolean(chosen),
      verify: shouldVerify ? async (plain) => {
        const report = await verifySqliteFile(plain);
        if (!report.ok) {
          throw new Error(report.error ?? `Backup verification failed (${report.integrityCheck}).`);
        }
        integrityCheck = report.integrityCheck;
        appliedMigrations = report.appliedMigrations;
        latestMigration = report.latestMigration;
      } : undefined,
    }));
  } finally {
    await prisma.$disconnect();
  }

  const buf = readFileSync(finalPath);
  const sha256 = createHash("sha256").update(buf).digest("hex");

  if (asJson) {
    process.stdout.write(
      `${JSON.stringify({
        filePath: finalPath,
        sizeBytes: buf.length,
        sha256,
        encrypted: Boolean(seal),
        uploads,
        integrityCheck,
        appliedMigrations,
        latestMigration,
      })}\n`,
    );
  } else {
    process.stdout.write(
      `Backup created: ${finalPath} (${buf.length} bytes, ${seal ? "encrypted" : "NOT encrypted"}, `
      + `${uploadDir ? `${uploads} uploaded file(s)` : "database only"}, sha256=${sha256})\n`,
    );
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Backup failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
