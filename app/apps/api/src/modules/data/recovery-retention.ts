/**
 * Expiry of the database copies Kost makes around upgrades and restores (PD-20).
 *
 * A folder is considered only when both its name and its content match what Kost
 * writes. It is removed only when it has expired AND is older than the newest copy
 * of its kind that verifies, so newer unfinished or unreadable copies stay.
 */
import { createHash } from "node:crypto";
import {
  closeSync, type Dirent, existsSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync,
} from "node:fs";
import { basename, join, resolve, sep } from "node:path";

/** While this file is in the backup directory an upgrade or rollback is unfinished: nothing is removed. */
export const RECOVERY_MARKER = ".recovery-operation";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RecoveryCleanupResult {
  status: "disabled" | "held" | "done";
  /** Folder names only; full paths are never reported. */
  removed: string[];
  failed: string[];
}

interface Kind {
  name: RegExp;
  /** Anything else in the folder means a person has used it, so it is left alone. */
  allows: (entry: Dirent, databaseName: string) => boolean;
  verify: (folder: string) => boolean;
}

const isFile = (entry: Dirent, names: RegExp) => entry.isFile() && names.test(entry.name);
const isFolder = (entry: Dirent, names: RegExp) => entry.isDirectory() && names.test(entry.name);

const fileSha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

function hasSqliteHeader(path: string): boolean {
  const header = Buffer.alloc(16);
  const file = openSync(path, "r");
  try {
    readSync(file, header, 0, header.length, 0);
  } finally {
    closeSync(file);
  }
  return header.toString("ascii") === "SQLite format 3\0";
}

/** `null` when there is no readable manifest; a file system error is left to the caller. */
function readManifest(folder: string): Record<string, unknown> | null {
  const path = join(folder, "manifest.json");
  if (!existsSync(path)) return null;
  const content = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  try {
    const parsed: unknown = JSON.parse(content);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function matches(folder: string, relativePath: unknown, checksum: unknown): boolean {
  if (typeof relativePath !== "string" || typeof checksum !== "string") return false;
  const path = resolve(folder, relativePath);
  return path.startsWith(resolve(folder) + sep) && existsSync(path) && fileSha256(path) === checksum.toLowerCase();
}

/** `upgrade-*`, written and verified by `kost-local.ps1 upgrade`. The same checks a rollback makes. */
const upgradeSet: Kind = {
  name: /^upgrade-\d{8}-\d{6}-[0-9a-f]{4}$/,
  allows: (entry) => isFile(entry, /^(manifest\.json|kost-vacuum\.sqlite)$/) || isFolder(entry, /^(config|uploads)$/),
  verify: (folder) => {
    const manifest = readManifest(folder);
    if (!manifest || manifest.backupId !== basename(folder)) return false;
    const database = manifest.database as { file?: unknown; sha256?: unknown } | undefined;
    const listed = (part: string, entries: unknown) =>
      [entries].flat().filter(Boolean).every((entry) => {
        const { relativePath, sha256 } = entry as { relativePath?: unknown; sha256?: unknown };
        return matches(join(folder, part), relativePath, sha256);
      });
    return database?.file === "kost-vacuum.sqlite" && matches(folder, database.file, database.sha256) &&
      listed("config", manifest.configFiles) && listed("uploads", manifest.uploads);
  },
};

/** The container's pre-migration sets, with the staging folder a failed one leaves behind. */
const preMigrationSet: Kind = {
  name: /^(pre-migration|\.staging)-[A-Za-z0-9]{6}$/,
  allows: (entry) => isFile(entry, /^(manifest\.json|database\.sqlite(\.kostenc)?(\.partial)?)$/) ||
    isFolder(entry, /^uploads(\.partial)?$/),
  verify: (folder) => {
    if (!basename(folder).startsWith("pre-migration-")) return false;
    const manifest = readManifest(folder);
    return Boolean(manifest) && (manifest!.database === "database.sqlite" || manifest!.database === "database.sqlite.kostenc") &&
      matches(folder, manifest!.database, manifest!.sha256);
  },
};

/** The state a rollback set aside. It has no manifest, so a database file must at least be SQLite. */
const rolledBackState: Kind = {
  name: /^failed-upgrade-\d{8}-\d{6}-[0-9a-f]{4}$/,
  allows: (entry, databaseName) =>
    isFile(entry, /^(api\.env|web\.env\.local)$/) || isFolder(entry, /^uploads$/) ||
    (entry.isFile() && (entry.name.startsWith(databaseName) || /\.(db|sqlite3?)(-wal|-shm|-journal)?$/i.test(entry.name))),
  verify: (folder) => readdirSync(folder, { withFileTypes: true })
    .some((entry) => entry.isFile() && !["api.env", "web.env.local"].includes(entry.name) && hasSqliteHeader(join(folder, entry.name))),
};

/** The database `cli:restore` replaced, beside the live file. */
const replacedByRestore: Kind = {
  name: /^\.kost-restore-[A-Za-z0-9]{6}$/,
  allows: (entry) => isFile(entry, /^(incoming\.sqlite(-wal|-shm|-journal)?|previous-.+)$/),
  verify: (folder) => readdirSync(folder)
    .some((name) => name.startsWith("previous-") && hasSqliteHeader(join(folder, name))),
};

interface Copy {
  name: string;
  path: string;
  created: number;
  touched: number;
}

/** Folders of one kind, newest first. Links and junctions are not folders here and are never followed. */
function copiesOf(root: string, kind: Kind, databaseName: string): Copy[] {
  if (!existsSync(root)) return [];
  const copies: Copy[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !kind.name.test(entry.name)) continue;
    const path = join(root, entry.name);
    try {
      if (!readdirSync(path, { withFileTypes: true }).every((child) => kind.allows(child, databaseName))) continue;
      const manifest = readManifest(path);
      const stated = Date.parse(String(manifest?.createdAtUtc ?? manifest?.createdAt ?? ""));
      const modified = statSync(path).mtimeMs;
      copies.push({
        name: entry.name,
        path,
        created: Number.isNaN(stated) ? modified : stated,
        // The later of the two: a copy moved or touched since is kept longer, never shorter.
        touched: Number.isNaN(stated) ? modified : Math.max(stated, modified),
      });
    } catch {
      // Unreadable now; it is not counted and not removed.
    }
  }
  return copies.sort((a, b) => b.created - a.created);
}

export function pruneRecoveryCopies(options: {
  backupDir: string;
  /** The live SQLite file, or null when the database is not one. */
  databaseFile: string | null;
  retentionDays: number;
  now?: Date;
  remove?: (path: string) => void;
}): RecoveryCleanupResult {
  const result: RecoveryCleanupResult = { status: "done", removed: [], failed: [] };
  if (options.retentionDays <= 0) return { ...result, status: "disabled" };
  const backupDir = resolve(options.backupDir);
  if (existsSync(join(backupDir, RECOVERY_MARKER))) return { ...result, status: "held" };

  const remove = options.remove ?? ((path: string) => rmSync(path, { recursive: true, force: true }));
  const cutoff = (options.now ?? new Date()).getTime() - options.retentionDays * DAY_MS;
  const databaseName = options.databaseFile ? basename(options.databaseFile) : "";
  const places: Array<[string, Kind]> = [
    [backupDir, upgradeSet],
    [backupDir, preMigrationSet],
    [backupDir, rolledBackState],
  ];
  if (options.databaseFile) places.push([resolve(options.databaseFile, ".."), replacedByRestore]);

  for (const [root, kind] of places) {
    const copies = copiesOf(root, kind, databaseName);
    if (!copies.some((copy) => copy.touched < cutoff)) continue;
    const newestVerified = copies.findIndex((copy) => {
      try {
        return kind.verify(copy.path);
      } catch {
        result.failed.push(copy.name);
        return false;
      }
    });
    // Without a copy that verifies there is nothing safe to fall back on: keep them all.
    if (newestVerified < 0) continue;
    for (const copy of copies.slice(newestVerified + 1)) {
      if (copy.touched >= cutoff) continue;
      try {
        remove(copy.path);
        result.removed.push(copy.name);
      } catch {
        result.failed.push(copy.name);
      }
    }
  }
  return result;
}
