/**
 * Turns anything that can be restored — a backup on the server, an uploaded or
 * downloaded set, or a single database file — into a readable database and files
 * in a private working directory. Nothing is held in memory and nothing outside
 * that directory changes. The database is not yet validated; see restore-schema.
 */
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isBackupBundle, unpackBackupBundle, fileMagic, notFromServer, BackupSetError } from "./backup-bundle";
import { configuredBackupKeys, openSealedFile, sealedKind } from "./backup-crypto";
import { openStoredFiles, readStoredSet, SQLITE_HEADER, uploadManifestFor, type UploadFile } from "./backup-files";

const isDatabase = (file: string) => fileMagic(file).toString("latin1") === SQLITE_HEADER;
/** Readable copies of an incoming backup, and the upload being received. */
const WORK_PREFIXES = [".kost-restore-incoming-", ".kost-restore-upload-"] as const;

export const restoreWorkDirectory = (parent: string, kind: "incoming" | "upload"): string =>
  mkdtempSync(join(parent, `.kost-restore-${kind}-`));

/**
 * Removes what an interrupted restore left. These hold only copies of a backup the
 * operator still has, so none is needed for recovery. Call only when no restore runs.
 */
export function removeAbandonedRestoreWork(parent: string): void {
  if (!existsSync(parent)) return;
  for (const name of readdirSync(parent)) {
    if (WORK_PREFIXES.some((prefix) => name.startsWith(prefix))) rmSync(join(parent, name), { recursive: true, force: true });
  }
}

export interface IncomingBackup {
  database: string;
  files: UploadFile[];
}

export function openBackupForRestore(
  backup: {
    file: string;
    /** The directory of files kept beside a backup on the server. */
    set?: string;
    password?: string;
    acceptUnauthenticated?: boolean;
    databaseOnly?: boolean;
    /** For a file somebody uploads: take only what a key of this server proves, so that they cannot have made or changed it (B5). */
    fromServerOnly?: boolean;
  },
  workDirectory: string,
): IncomingBackup {
  const { password, acceptUnauthenticated } = backup;
  const open = (sealed: string, destination: string) => openSealedFile(sealed, destination, {
    keys: () => configuredBackupKeys().all, password,
  });

  let database = backup.file;
  let files: UploadFile[] = [];
  if (isBackupBundle(backup.file)) {
    const parts = unpackBackupBundle(backup.file, (index) => join(workDirectory, `part-${index}`), {
      password, acceptUnauthenticated, fromServerOnly: backup.fromServerOnly,
    });
    database = parts.database;
    files = parts.files;
  } else if (backup.fromServerOnly && (sealedKind(fileMagic(backup.file)) === "password" || isDatabase(backup.file))) {
    throw notFromServer();
  } else if (backup.set && !backup.databaseOnly
    && (existsSync(backup.set) || existsSync(uploadManifestFor(backup.set)))) {
    // The password is asked for before anything else about a password backup is judged.
    if (sealedKind(fileMagic(backup.file)) !== "password" || password) {
      files = readStoredSet(backup.set, { password, acceptUnauthenticated }).files;
    }
  }
  if (backup.databaseOnly) files = [];

  const sealed = sealedKind(fileMagic(database));
  if (sealed === "password" && !password) {
    throw new BackupSetError("Backup archive is encrypted; password is required.", "BACKUP_PASSWORD_REQUIRED");
  }
  // A sealed backup holds only sealed files; a plain one among them was put there later.
  if (sealed && files.some((file) => !file.path.endsWith(".kostenc"))) {
    throw new BackupSetError("The backup file is damaged: an encrypted backup cannot hold a readable file.");
  }

  const readable = join(workDirectory, "database.sqlite");
  if (sealed) open(database, readable);
  else copyFileSync(database, readable);
  if (!isDatabase(readable)) {
    throw new BackupSetError("Archive is not a valid SQLite database backup.");
  }
  return { database: readable, files: openStoredFiles(files, workDirectory, open) };
}
