/**
 * The authenticated list of what a backup holds, and the single file that carries
 * a backup away from the server:
 *
 *   "KOSTSET2" (8) | manifest length (4, big endian) | manifest (JSON) | MAC (32) | database | files
 *
 * The MAC is HMAC-SHA256 over everything before it. The manifest names every part
 * in order with its size and checksum, so a part that is missing, replaced, moved
 * or added is found. The database and each file are the bytes kept on the server,
 * so an encrypted backup stays encrypted. The manifest is not sealed: it holds
 * sizes, checksums and the server's own file names, nothing from the household.
 *
 * The same manifest and MAC are kept beside a backup on the server.
 */
import { createHash, createHmac, hkdfSync, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { closeSync, createReadStream, fstatSync, openSync, readSync, writeSync } from "node:fs";
import { applicationKeys } from "../../config/app-keys";
import { getEnv } from "../../config/env";
import { configuredBackupKeys } from "./backup-crypto";

const MAGIC = Buffer.from("KOSTSET2", "ascii");
/** Written only by development builds: checksums without a MAC. */
const UNSIGNED_MAGIC = Buffer.from("KOSTSET1", "ascii");
const MAC_BYTES = 32;
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;

export type BackupSetErrorCode = "BACKUP_KEY_UNKNOWN" | "INVALID_BACKUP_ARCHIVE" | "BACKUP_UNAUTHENTICATED" | "BACKUP_PASSWORD_REQUIRED" | "BACKUP_DECRYPT_FAILED" | "BACKUP_NOT_FROM_SERVER";

/** Messages name no key, path or content, so they are safe to log and to return. */
export class BackupSetError extends Error {
  override readonly name = "BackupSetError";
  constructor(message: string, readonly code: BackupSetErrorCode = "INVALID_BACKUP_ARCHIVE") {
    super(message);
  }
}

const damaged = () => new BackupSetError("The backup file is damaged or incomplete.");
export const notFromServer = () => new BackupSetError(
  "No key of this server proves this file, so it may have been made or changed by whoever sends it. The server operator can restore it with the server command.",
  "BACKUP_NOT_FROM_SERVER");

export interface Part { size: number; sha256: string }
export interface FilePart extends Part { path: string }
export interface Parts { database: Part; files: FilePart[] }

type ManifestKey =
  | { kind: "backup" | "application"; id: string }
  | { kind: "password"; salt: string };

export interface Manifest extends Parts { version: 2; key: ManifestKey }

/** The manifest exactly as it was signed, and its MAC in hex. */
export interface SignedManifest { manifest: string; mac: string }

/** A relative name with forward slashes that cannot point outside the directory it is put in. */
export const isSafeBackupPath = (path: unknown): path is string => typeof path === "string"
  && path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !/[\\:\0]/.test(part));

const isPart = (value: unknown): value is Part => {
  const part = value as Part | null;
  return Boolean(part) && Number.isSafeInteger(part!.size) && part!.size >= 0
    && typeof part!.sha256 === "string" && /^[0-9a-f]{64}$/.test(part!.sha256);
};

function parseParts(value: unknown): Parts {
  const header = value as Parts | null;
  if (!header || !isPart(header.database) || !Array.isArray(header.files)
    || !header.files.every((file) => isPart(file) && isSafeBackupPath(file.path))
    || new Set(header.files.map((file) => file.path)).size !== header.files.length) throw damaged();
  return { database: header.database, files: header.files };
}

export function parseManifest(text: string): Manifest {
  let value: Partial<Manifest>;
  try {
    value = JSON.parse(text) as Partial<Manifest>;
  } catch {
    throw damaged();
  }
  const key = value?.key as ManifestKey | undefined;
  const hex = (text: unknown) => typeof text === "string" && /^[0-9a-f]+$/.test(text);
  if (value?.version !== 2 || !key || !(key.kind === "password" ? hex(key.salt)
    : (key.kind === "backup" || key.kind === "application") && hex(key.id))) throw damaged();
  return { version: 2, key, ...parseParts(value) };
}

const macKey = (secret: Buffer) =>
  Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), "kost-backup-manifest-v2", 32));
const keyId = (secret: Buffer) => createHash("sha256").update(macKey(secret)).digest("hex").slice(0, 16);

function prefix(manifest: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(manifest.length);
  return Buffer.concat([MAGIC, length, manifest]);
}

const macOf = (secret: Buffer, manifest: string) =>
  createHmac("sha256", macKey(secret)).update(prefix(Buffer.from(manifest, "utf8"))).digest();

const applicationSecret = () => Buffer.from(getEnv().APP_ENCRYPTION_KEY, "hex");

/**
 * Signs with the password of a password backup; otherwise with the backup key, or
 * with the application key where no backup key is configured.
 */
export function signManifest(parts: Parts, password?: string): SignedManifest {
  let key: ManifestKey;
  let secret: Buffer;
  if (password === undefined) {
    const backup = configuredBackupKeys().active;
    secret = backup ?? applicationSecret();
    key = { kind: backup ? "backup" : "application", id: keyId(secret) };
  } else {
    const salt = randomBytes(16);
    secret = scryptSync(password, salt, 32);
    key = { kind: "password", salt: salt.toString("hex") };
  }
  const manifest = JSON.stringify({ version: 2, key, database: parts.database, files: parts.files } satisfies Manifest);
  return { manifest, mac: macOf(secret, manifest).toString("hex") };
}

/** The manifest, once its MAC has been proven with a key or password held here. */
export function verifyManifest(signed: SignedManifest, password?: string): Manifest {
  const manifest = parseManifest(signed.manifest);
  const { key } = manifest;
  let secret: Buffer | undefined;
  if (key.kind === "password") {
    if (password) secret = scryptSync(password, Buffer.from(key.salt, "hex"), 32);
  } else {
    const held = key.kind === "backup" ? configuredBackupKeys().all : applicationKeys(getEnv()).map((hex) => Buffer.from(hex, "hex"));
    secret = held.find((candidate) => keyId(candidate) === key.id);
  }
  if (!secret && key.kind === "password") {
    throw new BackupSetError("Backup archive is encrypted; password is required.", "BACKUP_PASSWORD_REQUIRED");
  }
  // The same code as for a sealed database whose key is not here.
  if (!secret && key.kind === "backup") {
    throw new BackupSetError("None of the configured backup keys is the one this backup was made with.", "BACKUP_KEY_UNKNOWN");
  }
  if (!secret) {
    throw new BackupSetError(
      "This backup was made with a key that this installation does not have, so it cannot be proven unchanged.",
      "BACKUP_UNAUTHENTICATED");
  }
  const mac = Buffer.from(signed.mac, "hex");
  if (mac.length !== MAC_BYTES || !timingSafeEqual(mac, macOf(secret, signed.manifest))) {
    throw key.kind === "password"
      ? new BackupSetError("Could not decrypt backup archive. Check password or archive integrity.", "BACKUP_DECRYPT_FAILED")
      : damaged();
  }
  return manifest;
}

/**
 * The manifest of a backup about to be opened. An operator may accept one that
 * cannot be proven for want of its key; one that is proven wrong is never accepted.
 */
export function trustedManifest(
  signed: SignedManifest, options: { password?: string; acceptUnauthenticated?: boolean } = {},
): Manifest {
  try {
    return verifyManifest(signed, options.password);
  } catch (error) {
    if (options.acceptUnauthenticated && error instanceof BackupSetError
      && (error.code === "BACKUP_UNAUTHENTICATED" || error.code === "BACKUP_KEY_UNKNOWN")) {
      return parseManifest(signed.manifest);
    }
    throw error;
  }
}

/** Reads `size` bytes from `offset`, handing each chunk on, and returns their checksum. */
function readRange(fd: number, offset: number, size: number, onChunk?: (chunk: Buffer) => void): string {
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(Math.min(CHUNK_BYTES, Math.max(size, 1)));
  for (let done = 0; done < size;) {
    const read = readSync(fd, buffer, 0, Math.min(buffer.length, size - done), offset + done);
    if (!read) throw damaged();
    const chunk = buffer.subarray(0, read);
    hash.update(chunk);
    onChunk?.(chunk);
    done += read;
  }
  return hash.digest("hex");
}

/** Size and checksum of a file, without holding it in memory. */
export function filePart(path: string): Part {
  const fd = openSync(path, "r");
  try {
    const { size } = fstatSync(fd);
    return { size, sha256: readRange(fd, 0, size) };
  } finally {
    closeSync(fd);
  }
}

/** The first bytes of a file, which say how it was written. */
export function fileMagic(path: string, length = 16): Buffer {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, readSync(fd, buffer, 0, length, 0));
  } finally {
    closeSync(fd);
  }
}

export function isBackupBundle(path: string): boolean {
  const magic = fileMagic(path, MAGIC.length);
  return magic.equals(MAGIC) || magic.equals(UNSIGNED_MAGIC);
}

export const bundleHeader = (signed: SignedManifest): Buffer =>
  Buffer.concat([prefix(Buffer.from(signed.manifest, "utf8")), Buffer.from(signed.mac, "hex")]);

/** The bytes of a bundle, read from disk as they are sent. */
export async function* bundleChunks(signed: SignedManifest, sources: string[]): AsyncGenerator<Buffer> {
  yield bundleHeader(signed);
  for (const source of sources) yield* createReadStream(source) as AsyncIterable<Buffer>;
}

/**
 * Splits a bundle into its parts, written to the paths `target` names. The MAC is
 * proven before any part is read. Throws when any part is damaged, missing or extra.
 */
export function unpackBackupBundle(
  bundle: string,
  target: (index: number) => string,
  options: { password?: string; acceptUnauthenticated?: boolean; fromServerOnly?: boolean } = {},
): { database: string; files: Array<{ path: string; source: string }> } {
  const fd = openSync(bundle, "r");
  try {
    const { size } = fstatSync(fd);
    let offset = 0;
    const take = (length: number) => {
      if (length > size - offset) throw damaged();
      const buffer = Buffer.alloc(length);
      if (readSync(fd, buffer, 0, length, offset) !== length) throw damaged();
      offset += length;
      return buffer;
    };
    const magic = take(MAGIC.length);
    const unsigned = magic.equals(UNSIGNED_MAGIC);
    if (!unsigned && !magic.equals(MAGIC)) throw damaged();
    const length = take(4).readUInt32BE(0);
    if (length > MAX_MANIFEST_BYTES) throw damaged();
    const text = take(length).toString("utf8");
    let parts: Parts;
    if (unsigned) {
      if (!options.acceptUnauthenticated) {
        throw new BackupSetError("This backup file is not authenticated.", "BACKUP_UNAUTHENTICATED");
      }
      try {
        parts = parseParts(JSON.parse(text));
      } catch {
        throw damaged();
      }
    } else {
      const signed = { manifest: text, mac: take(MAC_BYTES).toString("hex") };
      if (options.fromServerOnly && parseManifest(text).key.kind === "password") throw notFromServer();
      parts = trustedManifest(signed, options);
    }
    const write = (part: Part, path: string) => {
      if (part.size > size - offset) throw damaged();
      const out = openSync(path, "wx", 0o600);
      try {
        if (readRange(fd, offset, part.size, (chunk) => writeSync(out, chunk)) !== part.sha256) throw damaged();
      } finally {
        closeSync(out);
      }
      offset += part.size;
      return path;
    };
    const database = write(parts.database, target(0));
    const files = parts.files.map((file, index) => ({ path: file.path, source: write(file, target(index + 1)) }));
    if (offset !== size) throw damaged();
    return { database, files };
  } finally {
    closeSync(fd);
  }
}
