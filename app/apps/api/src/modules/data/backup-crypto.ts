/**
 * Key-based backup encryption (PD-16): AES-256-GCM from Node's crypto library.
 *
 * File layout: "KOSTENC2" (8) | key id (8) | IV (12) | tag (16) | ciphertext.
 * The first 16 bytes are authenticated with the content, so a changed header,
 * a changed byte or a truncated file is refused. Password archives (KOSTENC1)
 * are a separate, older format and stay readable.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, type DecipherGCM } from "node:crypto";
import { closeSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { PASSWORD_ARCHIVE_HEADER_BYTES, passwordArchiveDecipher, passwordArchiveFailure } from "../auth/crypto.util";

const MAGIC = Buffer.from("KOSTENC2", "ascii");
const ID_END = MAGIC.length + 8;
const IV_END = ID_END + 12;
const TAG_END = IV_END + 16;
const HEX_KEY = /^[0-9a-f]{64}$/i;

export type BackupKeyErrorCode =
  | "BACKUP_ENCRYPTION_KEY_MISSING"
  | "BACKUP_KEY_UNKNOWN"
  | "BACKUP_ARCHIVE_DAMAGED";

/** Messages name no key, path or content, so they are safe to log and to return. */
export class BackupKeyError extends Error {
  override readonly name = "BackupKeyError";
  constructor(readonly code: BackupKeyErrorCode, message: string) {
    super(message);
  }
}

export interface BackupKeys {
  /** Seals new backups. */
  active?: Buffer;
  /** Every key that may open an existing backup, the active one first. */
  all: Buffer[];
}

export function configuredBackupKeys(env: Record<string, string | undefined> = process.env): BackupKeys {
  const parse = (value: string) => {
    if (!HEX_KEY.test(value)) {
      throw new BackupKeyError("BACKUP_ENCRYPTION_KEY_MISSING", "A backup encryption key must be 64 hex characters.");
    }
    return Buffer.from(value, "hex");
  };
  const activeText = env["BACKUP_ENCRYPTION_KEY"]?.trim();
  const previous = (env["BACKUP_ENCRYPTION_PREVIOUS_KEYS"] ?? "")
    .split(",").map((value) => value.trim()).filter(Boolean).map(parse);
  const active = activeText ? parse(activeText) : undefined;
  return { active, all: active ? [active, ...previous] : previous };
}

export function requireActiveKey(keys = configuredBackupKeys()): Buffer {
  if (!keys.active) {
    throw new BackupKeyError(
      "BACKUP_ENCRYPTION_KEY_MISSING",
      "Backup encryption is on, but BACKUP_ENCRYPTION_KEY is not set. No backup was written.",
    );
  }
  return keys.active;
}

/** A short public fingerprint that tells which key sealed a file. */
export const backupKeyId = (key: Buffer): Buffer =>
  createHash("sha256").update("kost-backup-key-id").update(key).digest().subarray(0, 8);

export const isKeyEncryptedBackup = (payload: Buffer): boolean =>
  payload.subarray(0, MAGIC.length).equals(MAGIC);

export function encryptBackup(data: Buffer, key: Buffer): Buffer {
  const header = Buffer.concat([MAGIC, backupKeyId(key)]);
  const iv = randomBytes(IV_END - ID_END);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(header);
  const sealed = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([header, iv, cipher.getAuthTag(), sealed]);
}

const damaged = () => new BackupKeyError("BACKUP_ARCHIVE_DAMAGED", "The encrypted backup is damaged or has been changed.");

/** A decipher for an archive from its header: magic, key id, IV and tag. */
function keyDecipher(header: Buffer, keys: Buffer[]): DecipherGCM {
  if (!isKeyEncryptedBackup(header) || header.length < TAG_END) throw damaged();
  const id = header.subarray(MAGIC.length, ID_END);
  const key = keys.find((candidate) => backupKeyId(candidate).equals(id));
  if (!key) {
    throw new BackupKeyError("BACKUP_KEY_UNKNOWN", "None of the configured backup keys can open this backup.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(ID_END, IV_END), { authTagLength: 16 });
  decipher.setAAD(header.subarray(0, ID_END));
  decipher.setAuthTag(header.subarray(IV_END, TAG_END));
  return decipher;
}

export function decryptBackup(payload: Buffer, keys: Buffer[]): Buffer {
  const decipher = keyDecipher(payload.subarray(0, TAG_END), keys);
  try {
    return Buffer.concat([decipher.update(payload.subarray(TAG_END)), decipher.final()]);
  } catch {
    throw damaged();
  }
}

export const sealedKind = (magic: Buffer): "key" | "password" | null => {
  const name = magic.subarray(0, 8).toString("ascii");
  return name === "KOSTENC2" ? "key" : name === "KOSTENC1" ? "password" : null;
};

/**
 * Reads a whole file through one of these keys and keeps nothing of the content but its first bytes.
 * Only then is it certain that the file is sealed, whatever its name or first bytes say.
 */
export function proveSealedFile(source: string, keys: Buffer[]): { size: number; sha256: string; start: Buffer } {
  const input = openSync(source, "r");
  try {
    const header = Buffer.alloc(TAG_END);
    const read = readSync(input, header, 0, header.length, 0);
    const decipher = keyDecipher(header.subarray(0, read), keys);
    const hash = createHash("sha256").update(header);
    const buffer = Buffer.alloc(1024 * 1024);
    let start = Buffer.alloc(0);
    let size = TAG_END;
    for (let length: number; (length = readSync(input, buffer, 0, buffer.length, size)) > 0; size += length) {
      const part = buffer.subarray(0, length);
      hash.update(part);
      const plain = decipher.update(part);
      if (start.length < 16) start = Buffer.concat([start, plain.subarray(0, 16 - start.length)]);
      plain.fill(0);
    }
    try {
      decipher.final();
    } catch {
      throw damaged();
    }
    return { size, sha256: hash.digest("hex"), start };
  } finally {
    closeSync(input);
  }
}

/**
 * Writes the readable content of a sealed file, a part at a time. The content is
 * authentic only once the whole file has been read, so a failure removes the output.
 */
export function openSealedFile(
  source: string, destination: string, secrets: { keys: () => Buffer[]; password?: string },
): void {
  const input = openSync(source, "r");
  let output: number | undefined;
  let complete = false;
  try {
    const header = Buffer.alloc(PASSWORD_ARCHIVE_HEADER_BYTES);
    const read = readSync(input, header, 0, header.length, 0);
    const byKey = sealedKind(header) === "key";
    const headerBytes = byKey ? TAG_END : PASSWORD_ARCHIVE_HEADER_BYTES;
    if (read < headerBytes) throw damaged();
    const decipher = byKey
      ? keyDecipher(header.subarray(0, TAG_END), secrets.keys())
      : passwordArchiveDecipher(header, secrets.password ?? "");
    output = openSync(destination, "wx", 0o600);
    const buffer = Buffer.alloc(1024 * 1024);
    for (let offset = headerBytes, length: number; (length = readSync(input, buffer, 0, buffer.length, offset)) > 0; offset += length) {
      writeSync(output, decipher.update(buffer.subarray(0, length)));
    }
    try {
      writeSync(output, decipher.final());
    } catch {
      throw byKey ? damaged() : passwordArchiveFailure();
    }
    complete = true;
  } finally {
    closeSync(input);
    if (output !== undefined) {
      closeSync(output);
      if (!complete) rmSync(destination, { force: true });
    }
  }
}
