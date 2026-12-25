import { execFileSync } from "child_process";
import { rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { describe, expect, it } from "vitest";
import { verifySqliteFile } from "../src/cli/verify-db";
import { createTestDatabase } from "./test-app";

const API_ROOT = resolve(__dirname, "..");

describe("Reusable SQLite backup & DB verification CLI (cli:backup / cli:verify-db)", () => {
  it("verifies a valid SQLite DB, creates a verified VACUUM INTO JSON backup, and rejects tampered or missing files", async () => {
    const { tempDir, dbPath, dbUrl } = createTestDatabase();
    try {
      const report = await verifySqliteFile(dbPath);
      expect(report.ok).toBe(true);
      expect(report.integrityCheck).toBe("ok");
      expect(report.sqliteHeaderValid).toBe(true);
      expect(report.appliedMigrations.length).toBeGreaterThanOrEqual(4);
      expect(report.latestMigration).toBe(
        "20261223070000_participant_names_role_pending_notifications",
      );
      expect(report.failedMigrations).toEqual([]);

      // Run cli:backup --verify --json
      const backupOut = join(tempDir, "verified-backup.sqlite");
      const tsxBin =
        process.platform === "win32"
          ? join(API_ROOT, "node_modules", ".bin", "tsx.cmd")
          : join(API_ROOT, "node_modules", ".bin", "tsx");
      const raw = execFileSync(
        tsxBin,
        [join(API_ROOT, "src", "cli", "backup.ts"), "--out", backupOut, "--verify", "--json"],
        {
          cwd: API_ROOT,
          env: { ...process.env, DATABASE_URL: dbUrl },
          encoding: "utf8",
          shell: process.platform === "win32",
        },
      );
      const jsonLine = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.startsWith("{") && l.endsWith("}"));
      expect(jsonLine).toBeTruthy();
      const parsed = JSON.parse(jsonLine!) as {
        filePath: string;
        sizeBytes: number;
        sha256: string;
        integrityCheck: string;
        latestMigration: string;
      };
      expect(parsed.integrityCheck).toBe("ok");
      expect(parsed.sizeBytes).toBeGreaterThan(4096);
      expect(parsed.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(parsed.latestMigration).toBe(
        "20261223070000_participant_names_role_pending_notifications",
      );

      // Corrupt file -> verifySqliteFile rejects cleanly
      const corruptPath = join(tempDir, "corrupt.sqlite");
      writeFileSync(corruptPath, "not a sqlite database");
      const corruptReport = await verifySqliteFile(corruptPath);
      expect(corruptReport.ok).toBe(false);
      expect(corruptReport.sqliteHeaderValid).toBe(false);

      // Missing file -> verifySqliteFile rejects cleanly
      const missingReport = await verifySqliteFile(join(tempDir, "missing.sqlite"));
      expect(missingReport.ok).toBe(false);
      expect(missingReport.integrityCheck).toBe("missing");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
