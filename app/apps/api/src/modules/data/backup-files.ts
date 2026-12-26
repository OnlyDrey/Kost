/**
 * Writing backup files so that an interruption never leaves something that looks
 * like a finished backup, and never leaves plaintext in the backup directory when
 * the backup is meant to be encrypted.
 */
import { createHash } from "node:crypto";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync,
  rmSync, statSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { encryptBackup } from "./backup-crypto";

const STAGING_PREFIX = ".kost-backup-staging-";
const STALE_MS = 60 * 60 * 1000;
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export interface Seal {
  seal: (plain: Buffer) => Buffer;
  open: (sealed: Buffer) => Buffer;
}

export function sqliteFilePath(databaseUrl = process.env["DATABASE_URL"] ?? ""): string | null {
  if (!databaseUrl.startsWith("file:")) return null;
  return resolve("prisma", decodeURIComponent(databaseUrl.slice("file:".length).split("?")[0]!));
}

/** The stored setting. A database from before the setting existed has it off. */
export function storedEncryptionEnabled(dbPath: string): boolean {
  if (!existsSync(dbPath)) return false;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const column = db.prepare(
      "SELECT 1 FROM pragma_table_info('household_settings') WHERE name = 'backup_encryption_enabled'",
    ).get();
    return Boolean(column && db.prepare("SELECT 1 FROM household_settings WHERE backup_encryption_enabled = 1 LIMIT 1").get());
  } finally {
    db.close();
  }
}

/** Removes what a stopped process left behind: plaintext staging and unfinished files. */
export function removeAbandonedBackupWork(stagingParent: string, backupDir: string, now = Date.now()): void {
  const sweep = (directory: string, matches: (name: string) => boolean) => {
    if (!existsSync(directory)) return;
    for (const name of readdirSync(directory)) {
      if (!matches(name)) continue;
      const path = join(directory, name);
      try {
        if (now - statSync(path).mtimeMs > STALE_MS) rmSync(path, { recursive: true, force: true });
      } catch {
        // Another process may have removed it; the next run sees what is left.
      }
    }
  };
  sweep(stagingParent, (name) => name.startsWith(STAGING_PREFIX));
  sweep(backupDir, (name) => name.endsWith(".partial"));
}

/**
 * A consistent copy of the live database under `finalPath`. The name appears
 * only when the content is complete and, if sealed, proven to open again.
 */
export async function writeSnapshot(
  db: { $executeRawUnsafe: (query: string) => PromiseLike<unknown> },
  finalPath: string,
  options: { stagingParent: string; seal?: Seal; verify?: (plainFile: string) => Promise<void> },
): Promise<{ sha256: string; sizeBytes: number }> {
  mkdirSync(dirname(finalPath), { recursive: true, mode: 0o700 });
  const partial = `${finalPath}.partial`;
  const staging = options.seal ? mkdtempSync(join(options.stagingParent, STAGING_PREFIX)) : undefined;
  const plain = staging ? join(staging, "snapshot.sqlite") : partial;
  try {
    await db.$executeRawUnsafe(`VACUUM INTO '${plain.replace(/'/g, "''")}';`);
    const content = readFileSync(plain);
    if (content.subarray(0, 16).toString("ascii") !== "SQLite format 3\0") {
      throw new Error("Generated backup failed SQLite header validation.");
    }
    await options.verify?.(plain);
    let stored: Buffer = content;
    if (options.seal) {
      stored = options.seal.seal(content);
      writeFileSync(partial, stored, { mode: 0o600, flush: true });
      if (sha256(options.seal.open(readFileSync(partial))) !== sha256(content)) {
        throw new Error("The encrypted backup could not be read back.");
      }
    }
    renameSync(partial, finalPath);
    return { sha256: sha256(stored), sizeBytes: stored.length };
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  } finally {
    if (staging) rmSync(staging, { recursive: true, force: true });
  }
}

/** Copies uploaded files beside a snapshot; with a key, each file is sealed as `<name>.kostenc`. */
export function copyUploads(source: string, target: string, key?: Buffer): void {
  if (!existsSync(source)) return;
  const partial = `${target}.partial`;
  try {
    if (!key) {
      cpSync(source, partial, { recursive: true });
    } else {
      const seal = (from: string, to: string) => {
        mkdirSync(to, { recursive: true, mode: 0o700 });
        for (const entry of readdirSync(from, { withFileTypes: true })) {
          if (entry.isDirectory()) seal(join(from, entry.name), join(to, entry.name));
          else if (entry.isFile()) {
            writeFileSync(join(to, `${entry.name}.kostenc`), encryptBackup(readFileSync(join(from, entry.name)), key), { mode: 0o600 });
          }
        }
      };
      seal(source, partial);
    }
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
}
