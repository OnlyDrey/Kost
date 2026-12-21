/**
 * Operator CLI tool for restoring a validated SQLite backup (supports encrypted .kostenc files).
 * Usage:
 *   pnpm --filter @kost/api cli:restore --file <backupPath> [--password <pass>]
 */
import { copyFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { resolve } from "path";
import { PrismaClient } from "@prisma/client";
import { decryptBufferWithPassword } from "../modules/auth/crypto.util";

const SQLITE_HEADER = "SQLite format 3\0";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const fileArg = getArg("--file");
  const password = getArg("--password");
  if (!fileArg) {
    process.stderr.write("Usage: cli:restore --file <backupPath> [--password <pass>]\n");
    process.exit(1);
  }

  const dbUrl = process.env["DATABASE_URL"] ?? "";
  if (!dbUrl.startsWith("file:")) {
    throw new Error("DATABASE_URL must be a file: SQLite URL.");
  }
  const dbPath = resolve(dbUrl.slice("file:".length).split("?")[0]!);
  const raw = readFileSync(resolve(fileArg));
  const isEncrypted = raw.subarray(0, 8).toString("ascii") === "KOSTENC1";

  const sqliteBuf = isEncrypted
    ? (() => {
        if (!password) throw new Error("Encrypted backup requires --password");
        return decryptBufferWithPassword(raw, password);
      })()
    : raw;

  if (sqliteBuf.subarray(0, 16).toString("ascii") !== SQLITE_HEADER) {
    throw new Error("Invalid SQLite backup archive.");
  }

  const safetyPath = `${dbPath}.pre-restore.bak`;
  if (existsSync(dbPath)) {
    copyFileSync(dbPath, safetyPath);
  }

  for (const suffix of ["-wal", "-shm"]) {
    if (existsSync(`${dbPath}${suffix}`)) unlinkSync(`${dbPath}${suffix}`);
  }
  writeFileSync(dbPath, sqliteBuf);

  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    const res = await prisma.$queryRawUnsafe<Array<{ integrity_check: string }>>(
      "PRAGMA integrity_check;",
    );
    if (res[0]?.integrity_check !== "ok") {
      throw new Error("Restored DB failed PRAGMA integrity_check");
    }
    const restoreNow = new Date();
    await prisma.session.updateMany({
      where: { revokedAt: null },
      data: { revokedAt: restoreNow },
    });
    await prisma.setupActivationCode.updateMany({
      where: { consumedAt: null, invalidatedAt: null },
      data: { invalidatedAt: restoreNow },
    });
    await prisma.setupSession.updateMany({
      where: { revokedAt: null },
      data: { revokedAt: restoreNow },
    });
    process.stdout.write(
      `Restore succeeded and verified (integrity=ok). All existing sessions and setup credentials revoked.\n`,
    );
  } catch (err) {
    if (existsSync(safetyPath)) {
      copyFileSync(safetyPath, dbPath);
    }
    throw err;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Restore failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
