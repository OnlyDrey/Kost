import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { configuredBackupKeys, encryptBackup, requireActiveKey } from "../modules/data/backup-crypto";
import { copyUploads, storedEncryptionEnabled } from "../modules/data/backup-files";
import { verifySqliteFile } from "./verify-db";

async function main() {
  // Container entrypoint only: the API has not started, and only one writer may
  // mount these volumes. Keep the key and Compose configuration with the operator.
  const url = process.env.DATABASE_URL ?? "";
  if (!url.startsWith("file:")) throw new Error("A SQLite file URL is required.");
  const file = resolve("prisma", decodeURIComponent(url.slice(5).split("?")[0] ?? ""));
  if (!existsSync(file) || statSync(file).size === 0) return;

  const report = await verifySqliteFile(file);
  if (!report.ok) throw new Error("Existing database did not pass pre-migration verification.");
  const candidate = readdirSync("prisma/migrations", { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  if (report.appliedMigrations.some(name => !candidate.includes(name))) {
    throw new Error("Existing database has a migration absent from this image; restore a compatible recovery set.");
  }
  if (candidate.every(name => report.appliedMigrations.includes(name))) return;

  // With encryption on, a missing key stops here: no migration without its recovery set.
  const key = storedEncryptionEnabled(file) ? requireActiveKey(configuredBackupKeys()) : undefined;
  const backups = resolve(process.env.BACKUP_DIR ?? "/backups");
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(backups, ".staging-"));
  const database = key ? "database.sqlite.kostenc" : "database.sqlite";
  // The backup tool verifies the snapshot before sealing it and follows the same setting.
  const output = execFileSync(
    process.execPath,
    // The recovery set keeps its own copy of the uploads, apart from ordinary backups.
    ["dist/cli/backup.js", "--out", join(staging, "database.sqlite"), "--database-only", "--verify", "--json"],
    { stdio: ["ignore", "pipe", "ignore"] },
  ).toString("utf8");
  const snapshot = JSON.parse(output.trim().split("\n").at(-1) ?? "{}") as { sha256?: string; appliedMigrations?: string[] };
  const sha256 = createHash("sha256").update(readFileSync(join(staging, database))).digest("hex");
  if (snapshot.sha256 !== sha256 || JSON.stringify(snapshot.appliedMigrations) !== JSON.stringify(report.appliedMigrations)) {
    throw new Error("Recovery snapshot failed verification.");
  }
  copyUploads(resolve(process.env.UPLOAD_DIR ?? "/data/uploads"), join(staging, "uploads"),
    key ? (plain) => encryptBackup(plain, key) : undefined);
  writeFileSync(join(staging, "manifest.json"), JSON.stringify({
    createdAt: new Date().toISOString(), database, sha256, encrypted: Boolean(key),
    appliedMigrations: snapshot.appliedMigrations,
  }) + "\n", { mode: 0o600 });
  renameSync(staging, join(backups, "pre-migration-" + staging.split(".staging-").at(-1)));
  process.stdout.write("Verified pre-migration recovery set recorded.\n");
}

void main().catch(() => {
  process.stderr.write("Pre-migration safety check failed. No migration was started; existing files and any staged recovery data were retained.\n");
  process.exitCode = 1;
});
