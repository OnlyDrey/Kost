import { createHash, randomUUID } from "crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { dirname, join, resolve, sep } from "path";
import { verifySqliteFile } from "../../cli/verify-db";
import { getEnv } from "../../config/env";
import { addDaysIso, todayInTimeZone } from "../../domain/dates";
import type { PrismaService } from "../../prisma/prisma.service";
import { configuredBackupKeys, decryptBackup, encryptBackup, requireActiveKey } from "./backup-crypto";
import {
  copyUploads, removeAbandonedBackupWork, sqliteFilePath, uploadManifestFor, writeSnapshot, writeUploadManifest,
} from "./backup-files";
import { BACKUP_SCHEMA_VERSION } from "./backup-format";

/** The one schedule form supported: a daily time, "minute hour * * *". */
export const DAILY_BACKUP_CRON = /^([0-5]?\d) ([01]?\d|2[0-3]) \* \* \*$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The household date whose scheduled time most recently passed. A window missed
 * while the server was down is therefore still due when it starts again.
 */
export function dueBackupDate(cron: string, timeZone: string, now = new Date()): string {
  const match = DAILY_BACKUP_CRON.exec(cron.trim());
  if (!match) throw new Error("Unsupported backup schedule.");
  const scheduled = `${match[2]!.padStart(2, "0")}:${match[1]!.padStart(2, "0")}`;
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(now);
  const today = todayInTimeZone(timeZone, now);
  return clock >= scheduled ? today : addDaysIso(today, -1);
}

/** Uploaded files belonging to one snapshot are kept beside it. */
export const uploadsDirFor = (snapshotPath: string) => `${snapshotPath}.uploads`;

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/**
 * Writes one verified snapshot with a copy of the uploads and records it. A
 * snapshot that fails verification is removed, never recorded as a backup.
 */
export async function writeScheduledBackup(prisma: PrismaService, householdId: string, now = new Date()) {
  const env = getEnv();
  const directory = resolve(env.BACKUP_DIR);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const settings = await prisma.householdSettings.findUnique({
    where: { householdId }, select: { backupEncryptionEnabled: true },
  });
  // Without a key this fails here: an encrypted backup is never replaced by a plain one.
  const keys = configuredBackupKeys();
  const key = settings?.backupEncryptionEnabled ? requireActiveKey(keys) : undefined;
  const database = sqliteFilePath();
  const stagingParent = database ? dirname(database) : directory;
  removeAbandonedBackupWork(stagingParent, directory);
  const fileName = `kost-scheduled-${now.toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.sqlite${key ? ".kostenc" : ""}`;
  const path = join(directory, fileName);
  try {
    const written = await writeSnapshot(prisma, path, {
      stagingParent,
      seal: key ? { seal: (plain) => encryptBackup(plain, key), open: (sealed) => decryptBackup(sealed, keys.all) } : undefined,
      verify: async (plain) => {
        if (!(await verifySqliteFile(plain)).ok) throw new Error("Scheduled backup failed verification.");
      },
    });
    copyUploads(resolve(env.UPLOAD_DIR), uploadsDirFor(path), key);
    writeUploadManifest(uploadsDirFor(path));
    return await prisma.backupRecord.create({
      data: {
        householdId,
        fileName,
        filePath: path,
        sizeBytes: BigInt(written.sizeBytes),
        checksumSha256: written.sha256,
        isEncrypted: Boolean(key),
        trigger: "SCHEDULED",
        schemaVersion: BACKUP_SCHEMA_VERSION,
        status: "COMPLETED",
        createdAt: now,
      },
    });
  } catch (error) {
    rmSync(path, { force: true });
    rmSync(uploadsDirFor(path), { recursive: true, force: true });
    rmSync(uploadManifestFor(uploadsDirFor(path)), { force: true });
    throw error;
  }
}

/**
 * Removes the job's own expired snapshots. Manual and pre-migration backups are
 * never touched, and the newest intact scheduled snapshot is kept at any age.
 */
export async function pruneScheduledBackups(
  prisma: PrismaService, householdId: string, retentionDays: number, now = new Date(),
): Promise<number> {
  const directory = resolve(getEnv().BACKUP_DIR) + sep;
  const records = await prisma.backupRecord.findMany({
    where: { householdId, trigger: "SCHEDULED", createdByUserId: null },
    orderBy: { createdAt: "desc" },
  });
  const lastGood = records.find((record) =>
    existsSync(record.filePath) && sha256(record.filePath) === record.checksumSha256);
  if (!lastGood) return 0;
  const cutoff = now.getTime() - retentionDays * DAY_MS;
  let removed = 0;
  for (const record of records) {
    if (record.id === lastGood.id || record.createdAt.getTime() >= cutoff) continue;
    const path = resolve(record.filePath);
    // A record restored from another installation may point outside this volume.
    if (path.startsWith(directory)) {
      rmSync(path, { force: true });
      rmSync(uploadsDirFor(path), { recursive: true, force: true });
      rmSync(uploadManifestFor(uploadsDirFor(path)), { force: true });
    }
    await prisma.backupRecord.delete({ where: { id: record.id } });
    removed++;
  }
  return removed;
}
