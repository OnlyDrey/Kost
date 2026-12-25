/**
 * Operator CLI tool for creating a consistent WAL-safe SQLite backup (with optional verification & encryption).
 * Reusable across local Windows PowerShell and containerized Linux/Docker deployment workflows.
 *
 * Usage:
 *   pnpm --filter @kost/api cli:backup [--out <filePath>] [--password <pass>] [--verify] [--json]
 */
import { createHash } from "crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { PrismaClient } from "@prisma/client";
import { encryptBufferWithPassword } from "../modules/auth/crypto.util";
import { verifySqliteFile } from "./verify-db";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outArg = getArg("--out") ?? `./data/backups/kost-cli-${stamp}.sqlite`;
  const password = getArg("--password");
  const shouldVerify = args.includes("--verify");
  const asJson = args.includes("--json");

  const targetPath = resolve(outArg);
  mkdirSync(dirname(targetPath), { recursive: true });

  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    const safeSqlPath = targetPath.replace(/'/g, "''");
    await prisma.$executeRawUnsafe(`VACUUM INTO '${safeSqlPath}';`);
  } finally {
    await prisma.$disconnect();
  }

  let integrityCheck = "not_run";
  let appliedMigrations: string[] = [];
  let latestMigration: string | null = null;

  if (shouldVerify) {
    const report = await verifySqliteFile(targetPath);
    if (!report.ok) {
      throw new Error(report.error ?? `Backup verification failed (${report.integrityCheck}).`);
    }
    integrityCheck = report.integrityCheck;
    appliedMigrations = report.appliedMigrations;
    latestMigration = report.latestMigration;
  }

  let finalPath = targetPath;
  let buf: Buffer = readFileSync(targetPath);
  if (password) {
    buf = encryptBufferWithPassword(buf, password);
    finalPath = `${targetPath}.kostenc`;
    writeFileSync(finalPath, buf);
    unlinkSync(targetPath);
  }

  const sha256 = createHash("sha256").update(buf).digest("hex");

  if (asJson) {
    process.stdout.write(
      `${JSON.stringify({
        filePath: finalPath,
        sizeBytes: buf.length,
        sha256,
        encrypted: Boolean(password),
        integrityCheck,
        appliedMigrations,
        latestMigration,
      })}\n`,
    );
  } else {
    process.stdout.write(
      `Backup created: ${finalPath} (${buf.length} bytes, sha256=${sha256})\n`,
    );
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Backup failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
