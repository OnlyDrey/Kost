/**
 * Operator CLI tool that writes a readable copy of an encrypted backup file, or
 * of a directory of encrypted uploads. A downloaded `.kostset` file becomes a
 * directory with `database.sqlite` and `uploads/`. The originals are not changed.
 *
 * Usage:
 *   pnpm --filter @kost/api cli:decrypt-backup --in <file or directory> --out <new path> [--password <pass>]
 *
 *   --accept-unauthenticated  open a `.kostset` made with a key this installation does not have
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadLocalDotenvIfPresent } from "../config/env";
import { fileMagic, isBackupBundle, unpackBackupBundle } from "../modules/data/backup-bundle";
import { configuredBackupKeys, openSealedFile, sealedKind } from "../modules/data/backup-crypto";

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
  const target = resolve(output);
  if (existsSync(target)) throw new Error("The output path already exists. Choose a new one.");
  const open = (from: string, to: string) => {
    const kind = sealedKind(fileMagic(from));
    if (!kind) throw new Error("The file is not an encrypted Kost backup.");
    if (kind === "password" && !password) throw new Error("This backup is sealed with a password; pass --password.");
    openSealedFile(from, to, { keys: () => configuredBackupKeys().all, password });
  };

  // Everything is opened beside the output and moved into place, so a failure leaves no partial output.
  mkdirSync(dirname(target), { recursive: true });
  const work = mkdtempSync(`${target}.partial-`);
  let count = 0;
  try {
    const result = join(work, "result");
    const readable = (from: string, to: string) => {
      mkdirSync(dirname(to), { recursive: true });
      // A download of an unencrypted backup holds readable parts, which are only copied.
      if (sealedKind(fileMagic(from))) open(from, to);
      else copyFileSync(from, to);
      count++;
    };
    const source = resolve(input);
    if (statSync(source).isFile() && isBackupBundle(source)) {
      const bundle = unpackBackupBundle(source, (index) => join(work, `part-${index}`), {
        password, acceptUnauthenticated: args.includes("--accept-unauthenticated"),
      });
      readable(bundle.database, join(result, "database.sqlite"));
      for (const file of bundle.files) readable(file.source, join(result, "uploads", file.path.replace(/\.kostenc$/, "")));
    } else {
      const collect = (from: string, to: string) => {
        if (statSync(from).isDirectory()) {
          mkdirSync(to, { recursive: true });
          for (const name of readdirSync(from)) collect(join(from, name), join(to, name.replace(/\.kostenc$/, "")));
        } else {
          open(from, to);
          count++;
        }
      };
      collect(source, result);
    }
    renameSync(result, target);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  process.stdout.write(`Decrypted ${count} file(s). The copy is NOT encrypted; delete it when done.\n`);
}

try {
  main();
} catch (err) {
  process.stderr.write(`Decryption failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
