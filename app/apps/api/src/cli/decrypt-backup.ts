/**
 * Operator CLI tool that writes a readable copy of an encrypted backup file, or
 * of a directory of encrypted uploads. A downloaded `.kostset` file becomes a
 * directory with `database.sqlite` and `uploads/`. The originals are not changed.
 *
 * Usage:
 *   pnpm --filter @kost/api cli:decrypt-backup --in <file or directory> --out <new path> [--password <pass>]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadLocalDotenvIfPresent } from "../config/env";
import { isBackupBundle, unpackBackupBundle } from "../modules/data/backup-bundle";
import { decryptBufferWithPassword } from "../modules/auth/crypto.util";
import { configuredBackupKeys, decryptBackup, isKeyEncryptedBackup } from "../modules/data/backup-crypto";

function main(): void {
  loadLocalDotenvIfPresent();
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const input = getArg("--in");
  const output = getArg("--out");
  const password = getArg("--password");
  if (!input || !output) {
    throw new Error("Usage: cli:decrypt-backup --in <file or directory> --out <new path> [--password <pass>]");
  }
  if (existsSync(resolve(output))) throw new Error("The output path already exists. Choose a new one.");
  const keys = configuredBackupKeys().all;
  const open = (sealed: Buffer) => {
    if (isKeyEncryptedBackup(sealed)) return decryptBackup(sealed, keys);
    if (sealed.subarray(0, 8).toString("ascii") === "KOSTENC1") {
      if (!password) throw new Error("This backup is sealed with a password; pass --password.");
      return decryptBufferWithPassword(sealed, password);
    }
    throw new Error("The file is not an encrypted Kost backup.");
  };

  // Everything is opened before anything is written, so a wrong key leaves no partial output.
  const planned: Array<{ to: string; content: Buffer }> = [];
  const collect = (from: string, to: string) => {
    if (statSync(from).isDirectory()) {
      for (const name of readdirSync(from)) collect(join(from, name), join(to, name.replace(/\.kostenc$/, "")));
    } else {
      planned.push({ to, content: open(readFileSync(from)) });
    }
  };
  const source = resolve(input);
  const whole = statSync(source).isFile() ? readFileSync(source) : undefined;
  if (whole && isBackupBundle(whole)) {
    const bundle = unpackBackupBundle(whole);
    const readable = (content: Buffer) => content.subarray(0, 7).toString("ascii") === "KOSTENC" ? open(content) : content;
    planned.push({ to: join(resolve(output), "database.sqlite"), content: readable(bundle.database) });
    for (const file of bundle.files) {
      planned.push({ to: join(resolve(output), "uploads", file.path.replace(/\.kostenc$/, "")), content: readable(file.content) });
    }
  } else {
    collect(source, resolve(output));
  }
  for (const { to, content } of planned) {
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, content, { mode: 0o600, flag: "wx" });
  }
  process.stdout.write(`Decrypted ${planned.length} file(s). The copy is NOT encrypted; delete it when done.\n`);
}

try {
  main();
} catch (err) {
  process.stderr.write(`Decryption failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
