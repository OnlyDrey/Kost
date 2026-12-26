/**
 * Writing backup files so that an interruption never leaves something that looks
 * like a finished backup, and never leaves plaintext in the backup directory when
 * the backup is meant to be encrypted.
 */
import { createHash } from "node:crypto";
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync,
  rmSync, statSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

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

/**
 * An ordinary backup: the database snapshot and, beside it, the uploaded files and
 * their checksums, sealed alike. Manual, scheduled, pre-restore and command-line
 * backups are all written through here, so none of them leaves the images out.
 * Upgrade recovery copies are separate and lay out their own folder.
 */
export async function writeBackupSet(
  db: Parameters<typeof writeSnapshot>[0],
  finalPath: string,
  options: Parameters<typeof writeSnapshot>[2] & { uploadDir: string | null },
): Promise<{ sha256: string; sizeBytes: number; uploads: number }> {
  const set = uploadsDirFor(finalPath);
  const partial = `${set}.partial`;
  const { uploadDir, seal } = options;
  let written: Awaited<ReturnType<typeof writeSnapshot>> | undefined;
  let published = false;
  try {
    // Before and after the snapshot: an image replaced or added meanwhile is held either way.
    if (uploadDir) addUploads(uploadDir, partial, seal?.seal);
    written = await writeSnapshot(db, finalPath, options);
    if (uploadDir) addUploads(uploadDir, partial, seal?.seal);
    rmSync(set, { recursive: true, force: true });
    rmSync(uploadManifestFor(set), { force: true });
    if (existsSync(partial)) {
      renameSync(partial, set);
      published = true;
    }
    writeUploadManifest(set);
    return { ...written, uploads: existsSync(set) ? storedFiles(set).length : 0 };
  } catch (error) {
    // Only what this call wrote; an earlier file of the same name stays.
    rmSync(partial, { recursive: true, force: true });
    if (written) rmSync(finalPath, { force: true });
    if (published) rmSync(set, { recursive: true, force: true });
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
  content: Buffer;
}

/** Uploaded files belonging to one snapshot are kept beside it. */
export const uploadsDirFor = (snapshotPath: string) => `${snapshotPath}.uploads`;

/** Checksums of a set as stored, kept beside it. */
export const uploadManifestFor = (set: string) => `${set}.sha256.json`;

const storedFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return storedFiles(join(directory, entry.name)).map((path) => `${entry.name}/${path}`);
    return entry.isFile() ? [entry.name] : [];
  });

export function writeUploadManifest(set: string): void {
  if (!existsSync(set)) return;
  const sums = storedFiles(set).map((path) => [path, sha256(readFileSync(join(set, path)))]);
  writeFileSync(uploadManifestFor(set), JSON.stringify(Object.fromEntries(sums)), { mode: 0o600 });
}

/**
 * The files kept beside a snapshot, as stored and verified against their checksums.
 * Throws when one named in the manifest is missing or changed. Sets written before
 * there was a manifest have none to check.
 */
export function readStoredSet(source: string): UploadFile[] {
  const manifest = uploadManifestFor(source);
  const expected = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) as Record<string, string> : {};
  for (const [path, sum] of Object.entries(expected)) {
    const file = join(source, path);
    if (!existsSync(file) || sha256(readFileSync(file)) !== sum) throw new Error("A saved file is missing or damaged.");
  }
  if (!existsSync(source)) return [];
  return storedFiles(source).map((path) => ({ path, content: readFileSync(join(source, path)) }));
}

/** Stored files made readable: those sealed as `<name>.kostenc` are opened under their own name. */
export function openStoredFiles(files: UploadFile[], open: (sealed: Buffer) => Buffer): UploadFile[] {
  return files.map(({ path, content }) => path.endsWith(".kostenc")
    ? { path: path.slice(0, -".kostenc".length), content: open(content) }
    : { path, content });
}

export const readUploadSet = (source: string, open: (sealed: Buffer) => Buffer): UploadFile[] =>
  openStoredFiles(readStoredSet(source), open);

/**
 * Puts back the files of a set that are absent or differ. Upload names are unique,
 * so files added since the snapshot stay, and nothing is removed.
 */
export function restoreUploadSet(files: UploadFile[], target: string): number {
  let restored = 0;
  for (const { path, content } of files) {
    const destination = resolve(target, path);
    // A downloaded archive names its own files; none may land outside the upload directory.
    if (!destination.startsWith(resolve(target) + sep)) throw new Error("A saved file has an unsafe name.");
    if (existsSync(destination) && readFileSync(destination).equals(content)) continue;
    mkdirSync(dirname(destination), { recursive: true });
    const partial = `${destination}.partial`;
    writeFileSync(partial, content, { mode: 0o600, flush: true });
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
