/**
 * Writing backup files so that an interruption never leaves something that looks
 * like a finished backup, and never leaves plaintext in the backup directory when
 * the backup is meant to be encrypted.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync,
  renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  BackupSetError, fileMagic, filePart, isSafeBackupPath, signManifest, trustedManifest,
  type Part, type SignedManifest,
} from "./backup-bundle";
import { proveSealedFile, sealedKind } from "./backup-crypto";

export const SQLITE_HEADER = "SQLite format 3\0";
const STAGING_PREFIX = ".kost-backup-staging-";
const STALE_MS = 60 * 60 * 1000;
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const sameContent = (part: Part, other: Part) => part.size === other.size && part.sha256 === other.sha256;

export interface Seal {
  seal: (plain: Buffer) => Buffer;
  open: (sealed: Buffer) => Buffer;
}

export function sqliteFilePath(databaseUrl = process.env["DATABASE_URL"] ?? ""): string | null {
  if (!databaseUrl.startsWith("file:")) return null;
  return resolve("prisma", decodeURIComponent(databaseUrl.slice("file:".length).split("?")[0]!));
}

/** The random part keeps apart backups that are made within the same millisecond. */
export function newBackupName(kind: string, sealed: boolean, at = new Date()): string {
  return `${kind}-${at.toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.sqlite${sealed ? ".kostenc" : ""}`;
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
  options: { stagingParent: string; seal?: Seal; replace?: boolean; verify?: (plainFile: string) => Promise<void> },
): Promise<{ sha256: string; sizeBytes: number }> {
  mkdirSync(dirname(finalPath), { recursive: true, mode: 0o700 });
  const partial = `${finalPath}.partial`;
  const staging = options.seal ? mkdtempSync(join(options.stagingParent, STAGING_PREFIX)) : undefined;
  const plain = staging ? join(staging, "snapshot.sqlite") : partial;
  try {
    await db.$executeRawUnsafe(`VACUUM INTO '${plain.replace(/'/g, "''")}';`);
    const content = readFileSync(plain);
    if (content.subarray(0, 16).toString("latin1") !== SQLITE_HEADER) {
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
    publish(partial, finalPath, options.replace);
    return { sha256: sha256(stored), sizeBytes: stored.length };
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  } finally {
    if (staging) rmSync(staging, { recursive: true, force: true });
  }
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;
const nameTaken = () => new Error("A backup of that name exists already.");

/**
 * Takes a name for one writer. The partial file holds it: the file system creates it for one
 * writer only, and it goes when the backup is in place.
 */
function claimName(finalPath: string, replace?: boolean): void {
  mkdirSync(dirname(finalPath), { recursive: true, mode: 0o700 });
  const partial = `${finalPath}.partial`;
  try {
    closeSync(openSync(partial, "wx", 0o600));
  } catch (error) {
    if (codeOf(error) !== "EEXIST") throw error;
    throw new Error(`A backup of that name is being written, or was interrupted. If nothing is writing it, remove ${basename(partial)}.`);
  }
  if (replace || !existsSync(finalPath)) return;
  rmSync(partial, { force: true });
  throw nameTaken();
}

/**
 * Gives a finished file its name. A rename replaces a file without a word, and with it a backup
 * that is already registered; a link is refused by the file system when the name is in use.
 */
function publish(partial: string, finalPath: string, replace?: boolean): void {
  if (!replace) {
    try {
      linkSync(partial, finalPath);
    } catch (error) {
      if (codeOf(error) === "EEXIST") throw nameTaken();
      // Some network shares have no links. The claim keeps every other writer of Kost away.
      if (existsSync(finalPath)) throw nameTaken();
      renameSync(partial, finalPath);
      return;
    }
    try {
      rmSync(partial, { force: true });
    } catch {
      // The backup is in place; the second name is swept later.
    }
    return;
  }
  renameSync(partial, finalPath);
}

/**
 * For a file name the operator chose: refuses one that is, or lies within, a backup the database
 * lists, since its record would no longer match. Compares names, because the server may see the
 * folder under another path. Plain SQL, as an upgrade reads the database of an earlier version.
 */
export async function refuseRegisteredBackup(
  db: { $queryRawUnsafe: <T>(query: string) => PromiseLike<T> }, finalPath: string,
): Promise<void> {
  const [table] = await db.$queryRawUnsafe<unknown[]>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'backup_records'");
  if (!table) return;
  const records = await db.$queryRawUnsafe<Array<{ file_name: string }>>("SELECT file_name FROM backup_records");
  let folder = dirname(finalPath);
  while (!existsSync(folder) && dirname(folder) !== folder) folder = dirname(folder);
  const parts = [finalPath, realpathSync(folder)].flatMap((path) => path.toLowerCase().split(/[\\/]/));
  if (records.some(({ file_name: name }) => parts.some((part) => part === name.toLowerCase() || part.startsWith(`${name.toLowerCase()}.uploads`)))) {
    throw new Error("That name belongs to a registered backup. Choose another.");
  }
}

/**
 * An ordinary backup: the database snapshot and, beside it, the uploaded files and
 * their checksums, sealed alike. Manual, scheduled, pre-restore and command-line
 * backups are all written through here, so none of them leaves the images out.
 * A signed manifest beside them names every part. Upgrade recovery copies are
 * database only (`uploadDir: null`) and lay out their own folder.
 * An existing backup is replaced only with `replace`, for a file name the operator chose.
 */
export async function writeBackupSet(
  db: Parameters<typeof writeSnapshot>[0],
  finalPath: string,
  options: Parameters<typeof writeSnapshot>[2] & { uploadDir: string | null; password?: string },
): Promise<{ sha256: string; sizeBytes: number; uploads: number }> {
  const set = uploadsDirFor(finalPath);
  // Its own, so that no other writer can share or remove it.
  const partial = `${set}.${randomUUID().slice(0, 8)}.partial`;
  const { uploadDir, seal } = options;
  let written: Awaited<ReturnType<typeof writeSnapshot>> | undefined;
  claimName(finalPath, options.replace);
  try {
    // Before and after the snapshot: an image replaced or added meanwhile is held either way.
    if (uploadDir) addUploads(uploadDir, partial, seal?.seal);
    written = await writeSnapshot(db, finalPath, options);
    if (uploadDir) addUploads(uploadDir, partial, seal?.seal);
    rmSync(set, { recursive: true, force: true });
    rmSync(uploadManifestFor(set), { force: true });
    if (existsSync(partial)) renameSync(partial, set);
    // A database-only copy stays one file: recovery sets describe it themselves, and
    // retention leaves alone a folder holding anything Kost did not expect.
    if (uploadDir) writeUploadManifest(set, { size: written.sizeBytes, sha256: written.sha256 }, options.password);
    return { ...written, uploads: existsSync(set) ? storedFiles(set).length : 0 };
  } catch (error) {
    // Only what this call wrote; an earlier file of the same name stays.
    rmSync(partial, { recursive: true, force: true });
    if (written) {
      // The database last: while it is there, nobody else can take the name.
      rmSync(set, { recursive: true, force: true });
      rmSync(uploadManifestFor(set), { force: true });
      rmSync(finalPath, { force: true });
    } else {
      rmSync(`${finalPath}.partial`, { force: true });
    }
    throw error;
  }
}

/** Removes a backup and everything saved beside it. */
export function removeBackupSet(path: string): void {
  rmSync(path, { force: true });
  rmSync(uploadsDirFor(path), { recursive: true, force: true });
  rmSync(uploadManifestFor(uploadsDirFor(path)), { force: true });
}

export interface UploadFile {
  /** Relative to the upload directory, with forward slashes. */
  path: string;
  /** Where the bytes are now. */
  source: string;
}

/** Uploaded files belonging to one snapshot are kept beside it. */
export const uploadsDirFor = (snapshotPath: string) => `${snapshotPath}.uploads`;

/** The signed manifest of a backup, kept beside it. */
export const uploadManifestFor = (set: string) => `${set}.sha256.json`;

const storedFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return storedFiles(join(directory, entry.name)).map((path) => `${entry.name}/${path}`);
    return entry.isFile() ? [entry.name] : [];
  });

const filesOf = (set: string) => (existsSync(set) ? storedFiles(set).sort() : []);

export function writeUploadManifest(set: string, database: Part, password?: string): void {
  const files = filesOf(set).map((path) => ({ path, ...filePart(join(set, path)) }));
  writeFileSync(uploadManifestFor(set), JSON.stringify(signManifest({ database, files }, password)), { mode: 0o600 });
}

/**
 * The files kept beside a snapshot, as stored and verified against its manifest:
 * nothing missing, changed or added.
 * Sets written before manifests were signed hold checksums only, or nothing.
 */
export function readStoredSet(
  source: string,
  options: { database?: Part; password?: string; acceptUnauthenticated?: boolean } = {},
): { files: UploadFile[]; signed?: SignedManifest } {
  const damaged = () => new BackupSetError("A saved file is missing, changed or unexpected.");
  const manifestFile = uploadManifestFor(source);
  const listed = existsSync(manifestFile)
    ? JSON.parse(readFileSync(manifestFile, "utf8")) as Record<string, unknown>
    : {};
  const stored = filesOf(source);
  const files = (paths: string[]) => paths.map((path) => ({ path, source: join(source, path) }));
  if (typeof listed["manifest"] === "string" && typeof listed["mac"] === "string") {
    const signed = { manifest: listed["manifest"], mac: listed["mac"] };
    const manifest = trustedManifest(signed, options);
    if (options.database && !sameContent(options.database, manifest.database)) throw damaged();
    if (manifest.files.length !== stored.length || !manifest.files.every((file) =>
      stored.includes(file.path) && sameContent(filePart(join(source, file.path)), file))) throw damaged();
    return { files: files(manifest.files.map((file) => file.path)), signed };
  }
  for (const [path, sum] of Object.entries(listed)) {
    if (!isSafeBackupPath(path) || !stored.includes(path) || filePart(join(source, path)).sha256 !== sum) throw damaged();
  }
  return { files: files(stored) };
}

/**
 * DOWNLOAD     sealed with a key only the server holds, so it may leave through the application (B1)
 * SERVER_ONLY  readable, or sealed with a password: only the server operator can fetch it
 * MISSING      the file is gone
 */
export type BackupAvailability = "DOWNLOAD" | "SERVER_ONLY" | "MISSING";

/** For showing a list, from how the file begins. A download proves the whole backup. */
export function backupAvailability(path: string): BackupAvailability {
  if (!existsSync(path)) return "MISSING";
  return sealedKind(fileMagic(path)) === "key" ? "DOWNLOAD" : "SERVER_ONLY";
}

/**
 * The parts of a backup that may leave through the application: a database and files that one of
 * the server's own keys opens, every one of them. Judged from the bytes. Null when any part is
 * readable or sealed in another way; a key that is not here, and damage, are thrown.
 */
export function sealedBackup(path: string, keys: Buffer[]): { database: Part; files: UploadFile[]; signed?: SignedManifest } | null {
  const proven = (file: string) => sealedKind(fileMagic(file)) === "key" ? proveSealedFile(file, keys) : null;
  const database = proven(path);
  if (database?.start.toString("latin1") !== SQLITE_HEADER) return null;
  const part = { size: database.size, sha256: database.sha256 };
  const set = uploadsDirFor(path);
  const { files, signed } = readStoredSet(set, { database: part });
  return files.every((file) => file.path.endsWith(".kostenc") && proven(file.source)) ? { database: part, files, signed } : null;
}

/**
 * Stored files made readable in `directory`: those sealed as `<name>.kostenc` are
 * opened under their own name, and the rest are used where they are.
 */
export function openStoredFiles(
  files: UploadFile[], directory: string, open: (sealed: string, destination: string) => void,
): UploadFile[] {
  return files.map((file, index) => {
    if (!file.path.endsWith(".kostenc")) return file;
    const source = join(directory, `opened-${index}`);
    open(file.source, source);
    return { path: file.path.slice(0, -".kostenc".length), source };
  });
}

/**
 * Puts back the files of a set that are absent or differ. Upload names are unique,
 * so files added since the snapshot stay, and nothing is removed.
 */
export function restoreUploadSet(files: UploadFile[], target: string): number {
  let restored = 0;
  for (const { path, source } of files) {
    const destination = resolve(target, path);
    // A downloaded archive names its own files; none may land outside the upload directory.
    if (!destination.startsWith(resolve(target) + sep)) throw new Error("A saved file has an unsafe name.");
    if (existsSync(destination) && sameContent(filePart(destination), filePart(source))) continue;
    mkdirSync(dirname(destination), { recursive: true });
    const partial = `${destination}.partial`;
    copyFileSync(source, partial);
    renameSync(partial, destination);
    restored++;
  }
  return restored;
}

/** How many images a database names that neither the set nor the upload directory holds. */
export function countMissingUploads(dbPath: string, files: UploadFile[], uploadDir: string): number {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const named = db.prepare(`
      SELECT 'avatars/' || profile_avatar_path AS path FROM user_preferences WHERE profile_avatar_path IS NOT NULL
      UNION SELECT 'artwork/' || artwork_value FROM categories WHERE artwork_kind = 'image'
      UNION SELECT 'artwork/' || artwork_value FROM vendors WHERE artwork_kind = 'image'
      UNION SELECT 'artwork/' || artwork_value FROM payment_methods WHERE artwork_kind = 'image'`).all();
    const held = new Set(files.map((file) => file.path));
    // Only names this server gives its own files; other artwork values live in the database.
    return named.map((row) => String(row.path))
      .filter((path) => /^\w+\/[\w-]+\.(png|jpe?g|webp)$/i.test(path))
      .filter((path) => !held.has(path) && !existsSync(join(uploadDir, path))).length;
  } finally {
    db.close();
  }
}

/** Adds the files not yet in `target`; with a seal, each is stored as `<name>.kostenc`. */
function addUploads(source: string, target: string, seal?: (plain: Buffer) => Buffer): void {
  if (!existsSync(source)) return;
  mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    if (entry.isDirectory()) {
      addUploads(from, join(target, entry.name), seal);
    } else if (entry.isFile() && !entry.name.endsWith(".partial")) {
      const to = join(target, seal ? `${entry.name}.kostenc` : entry.name);
      if (existsSync(to)) continue;
      let content: Buffer;
      try {
        content = readFileSync(from);
      } catch (error) {
        // Removed since the directory was listed.
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      writeFileSync(to, seal ? seal(content) : content, { mode: 0o600 });
    }
  }
}

/** Copies uploaded files into a new directory, for an upgrade recovery set. */
export function copyUploads(source: string, target: string, seal?: (plain: Buffer) => Buffer): void {
  if (!existsSync(source)) return;
  const partial = `${target}.partial`;
  try {
    addUploads(source, partial, seal);
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
}
