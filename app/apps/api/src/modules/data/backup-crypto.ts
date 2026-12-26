/**
 * Key-based backup encryption (PD-16): AES-256-GCM from Node's crypto library.
 *
 * File layout: "KOSTENC2" (8) | key id (8) | IV (12) | tag (16) | ciphertext.
 * The first 16 bytes are authenticated with the content, so a changed header,
 * a changed byte or a truncated file is refused. Password archives (KOSTENC1)
 * are a separate, older format and stay readable.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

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

export function decryptBackup(payload: Buffer, keys: Buffer[]): Buffer {
  const damaged = () => new BackupKeyError("BACKUP_ARCHIVE_DAMAGED", "The encrypted backup is damaged or has been changed.");
  if (!isKeyEncryptedBackup(payload) || payload.length < TAG_END) throw damaged();
  const id = payload.subarray(MAGIC.length, ID_END);
  const key = keys.find((candidate) => backupKeyId(candidate).equals(id));
  if (!key) {
    throw new BackupKeyError("BACKUP_KEY_UNKNOWN", "None of the configured backup keys can open this backup.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, payload.subarray(ID_END, IV_END), { authTagLength: 16 });
    decipher.setAAD(payload.subarray(0, ID_END));
    decipher.setAuthTag(payload.subarray(IV_END, TAG_END));
    return Buffer.concat([decipher.update(payload.subarray(TAG_END)), decipher.final()]);
  } catch {
    throw damaged();
  }
}
