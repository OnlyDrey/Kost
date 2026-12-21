/**
 * Operator CLI tool for creating a consistent WAL-safe SQLite backup (with optional encryption).
 * Usage:
 *   pnpm --filter @kost/api cli:backup [--out <filePath>] [--password <pass>]
 */
import { createHash } from "crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { PrismaClient } from "@prisma/client";
import { encryptBufferWithPassword } from "../modules/auth/crypto.util";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outArg = getArg("--out") ?? `./data/backups/kost-cli-${stamp}.sqlite`;
  const password = getArg("--password");
  const targetPath = resolve(outArg);
  mkdirSync(dirname(targetPath), { recursive: true });

  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    const safeSqlPath = targetPath.replace(/'/g, "''");
    await prisma.$executeRawUnsafe(`VACUUM INTO '${safeSqlPath}';`);

    let finalPath = targetPath;
    let buf: Buffer = readFileSync(targetPath);
    if (password) {
      buf = encryptBufferWithPassword(buf, password);
      finalPath = `${targetPath}.kostenc`;
      writeFileSync(finalPath, buf);
      unlinkSync(targetPath);
    }

    const sha256 = createHash("sha256").update(buf).digest("hex");
    process.stdout.write(
      `Backup created: ${finalPath} (${buf.length} bytes, sha256=${sha256})\n`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`Backup failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
