import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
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

  const backups = resolve(process.env.BACKUP_DIR ?? "/backups");
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(backups, ".staging-"));
  const snapshot = join(staging, "database.sqlite");
  execFileSync(process.execPath, ["dist/cli/backup.js", "--out", snapshot, "--verify"], { stdio: "ignore" });
  const verified = await verifySqliteFile(snapshot);
  if (!verified.ok || JSON.stringify(verified.appliedMigrations) !== JSON.stringify(report.appliedMigrations)) {
    throw new Error("Recovery snapshot failed verification.");
  }
  const uploads = resolve(process.env.UPLOAD_DIR ?? "/data/uploads");
  if (existsSync(uploads)) cpSync(uploads, join(staging, "uploads"), { recursive: true, errorOnExist: true, force: false });
  writeFileSync(join(staging, "manifest.json"), JSON.stringify({
    createdAt: new Date().toISOString(), database: "database.sqlite", sha256: verified.sha256,
    appliedMigrations: verified.appliedMigrations,
  }) + "\n", { mode: 0o600 });
  renameSync(staging, join(backups, "pre-migration-" + staging.split(".staging-").at(-1)));
  process.stdout.write("Verified pre-migration recovery set recorded.\n");
}

void main().catch(() => {
  process.stderr.write("Pre-migration safety check failed. No migration was started; existing files and any staged recovery data were retained.\n");
  process.exitCode = 1;
});
