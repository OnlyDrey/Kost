import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt,
  scryptSync,
  timingSafeEqual,
  type ScryptOptions,
} from "crypto";
import { promisify } from "util";
import { HttpStatus } from "@nestjs/common";
import { DomainException } from "../../common/errors";

const scryptAsync = promisify<string, Buffer, number, ScryptOptions, Buffer>(scrypt);
// 32 MB and three passes, one of the settings OWASP recommends. More memory would be hard on small machines.
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 3;
const SCRYPT_COST = { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 };
const SCRYPT_KEYLEN = 64;

const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const DEFAULT_MIN_PASSWORD_ONLY_LENGTH = 15;
export const DEFAULT_MIN_PASSWORD_WITH_TOTP_LENGTH = 8;

export interface PasswordPolicyOptions {
  totpEnabled?: boolean;
  minPasswordOnlyLength?: number;
  minPasswordWithTotpLength?: number;
}

export function meetsPasswordOnlyPolicy(
  password: string,
  minPasswordOnlyLength = DEFAULT_MIN_PASSWORD_ONLY_LENGTH,
): boolean {
  return (
    typeof password === "string" &&
    password.length >= minPasswordOnlyLength &&
    password.length <= 128 &&
    password.trim().length >= minPasswordOnlyLength
  );
}

/**
 * PD-14 Conditional password length policy:
 * - Minimum 15 characters for password-only accounts (default, configurable >= 15).
 * - Minimum 8 characters when TOTP two-factor authentication is genuinely active (default, configurable >= 8).
 * - No mandatory character-class composition rules; supports long passphrases up to 128 chars.
 */
export function validatePasswordStrength(
  password: string,
  options?: PasswordPolicyOptions,
): void {
  const minPasswordOnly = options?.minPasswordOnlyLength ?? DEFAULT_MIN_PASSWORD_ONLY_LENGTH;
  const minWithTotp = options?.minPasswordWithTotpLength ?? DEFAULT_MIN_PASSWORD_WITH_TOTP_LENGTH;
  const requiredMin = options?.totpEnabled ? minWithTotp : minPasswordOnly;

  if (typeof password !== "string" || password.length < requiredMin) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "WEAK_PASSWORD",
      options?.totpEnabled
        ? `Password must be at least ${requiredMin} characters long (TOTP-protected account).`
        : `Password must be at least ${requiredMin} characters long for password-only authentication (PD-14).`,
      {
        fieldErrors: [
          {
            field: "password",
            code: "MIN_LENGTH",
            message: `Password must be at least ${requiredMin} characters`,
          },
        ],
      },
    );
  }
  if (password.length > 128) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "PASSWORD_TOO_LONG",
      "Password must not exceed 128 characters.",
    );
  }
  if (password.trim().length < requiredMin) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "WEAK_PASSWORD",
      "Password cannot consist primarily of whitespace.",
    );
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN, SCRYPT_COST);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

const LEGACY_N = 16384;

/**
 * The derivations that checking a password against this hash takes. An earlier hash is cheaper to
 * check, which told accounts from before apart from unknown names; a second derivation makes up the
 * difference, so that every check costs the same N x r x p. The cost is stored with the hash, so that
 * earlier passwords keep working. Undefined for a value that is not a password hash.
 */
export function passwordWork(storedHash: string): Array<{ N: number; r: number; p: number }> | undefined {
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt" || !parts[4] || !parts[5]) return undefined;
  const [N, r, p] = parts.slice(1, 4).map(Number) as [number, number, number];
  if (r !== SCRYPT_R) return undefined;
  if (N === SCRYPT_N && p === SCRYPT_P) return [{ N, r, p }];
  if (N === LEGACY_N && p === 1) return [{ N, r, p }, { N, r, p: (SCRYPT_N / LEGACY_N) * SCRYPT_P - 1 }];
  return undefined;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const work = passwordWork(storedHash);
  if (!work) {
    await verifyAgainstDummyPassword(password);
    return false;
  }
  const [saltHex, hashHex] = storedHash.split("$").slice(4) as [string, string];
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  const [first, ...rest] = work;
  const derived = await scryptAsync(password, salt, expected.length, { ...SCRYPT_COST, ...first });
  for (const cost of rest) await scryptAsync(password, salt, expected.length, { ...SCRYPT_COST, ...cost });
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/** Whether a password hash was made with an earlier, lower cost. */
export const needsRehash = (storedHash: string) => !storedHash.startsWith(`scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$`);

/**
 * How the hash of a recovery code starts when it cannot be guessed from a copy of the database. An
 * administrator can take such a copy, so only these codes prove anything in a recovery (PD-IPA-15).
 */
export const STRONG_RECOVERY_CODE = "scrypt$";

/**
 * A recovery code is short, so a leaked database must not allow it to be guessed quickly. The salt
 * follows from the account, because the code is looked up by its hash.
 */
export async function recoveryCodeHash(userId: string, code: string): Promise<string> {
  const derived = await scryptAsync(normalizeRecoveryCode(code), Buffer.from(`kost-recovery-code:${userId}`), 32, SCRYPT_COST);
  return `${STRONG_RECOVERY_CODE}${derived.toString("hex")}`;
}

/** How codes were kept before. They still work together with the password at sign-in, but not in a recovery. */
export const legacyRecoveryCodeHash = (userId: string, code: string) => sha256Hex(`${userId}:${normalizeRecoveryCode(code)}`);

// Checked when no account matches, so that the answer takes as long as for one that does.
let dummyHash: Promise<string> | undefined;
export const dummyPasswordHash = () => (dummyHash ??= hashPassword("kost-dummy-timing-equalization-value"));
export async function verifyAgainstDummyPassword(password: string): Promise<void> {
  await verifyPassword(password, await dummyPasswordHash());
}

export function generateSecureToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function timingSafeEqualHex(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, "hex");
  const b = Buffer.from(bHex, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function encryptSecret(plaintext: string, hexKey: string): string {
  const key = Buffer.from(hexKey, "hex");
  if (key.length !== 32) {
    throw new Error("Encryption key must be 32 bytes (64 hex chars)");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(payload: string, hexKey: string): string {
  const parts = payload.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted secret format");
  }
  const [ivHex, tagHex, dataHex] = parts as [string, string, string];
  const key = Buffer.from(hexKey, "hex");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/** Opens a secret with the first key that fits, and says which one it was. */
export function openSecret(payload: string, hexKeys: string[]): { plaintext: string; keyIndex: number } {
  for (const [keyIndex, key] of hexKeys.entries()) {
    try {
      return { plaintext: decryptSecret(payload, key), keyIndex };
    } catch {
      // Sealed with another key.
    }
  }
  throw new Error("No configured key opens this secret");
}

/** 80 random bits each, in four groups: a code can stand alone against whoever holds the database. */
export function generateRecoveryCodes(count = 10): string[] {
  return Array.from({ length: count }, () =>
    Array.from(randomBytes(16), (byte) => RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length]!).join("").match(/.{4}/g)!.join("-"));
}

export function normalizeRecoveryCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function encryptBufferWithPassword(data: Buffer, password: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const derivedKey = deriveBackupKeySync(password, salt);
  const cipher = createCipheriv("aes-256-gcm", derivedKey, iv);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  const tag = cipher.getAuthTag();
  const header = Buffer.from("KOSTENC1", "ascii");
  return Buffer.concat([header, salt, iv, tag, encrypted]);
}

export function decryptBufferWithPassword(payload: Buffer, password: string): Buffer {
  const header = payload.subarray(0, 8).toString("ascii");
  if (header !== "KOSTENC1" || payload.length < 8 + 16 + 12 + 16) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_ENCRYPTED_BACKUP",
      "Backup file is not a valid Kost encrypted archive.",
    );
  }
  const salt = payload.subarray(8, 24);
  const iv = payload.subarray(24, 36);
  const tag = payload.subarray(36, 52);
  const encrypted = payload.subarray(52);
  const derivedKey = deriveBackupKeySync(password, salt);
  try {
    const decipher = createDecipheriv("aes-256-gcm", derivedKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
  } catch {
    throw passwordArchiveFailure();
  }
}

export const passwordArchiveFailure = () => new DomainException(
  HttpStatus.BAD_REQUEST,
  "BACKUP_DECRYPT_FAILED",
  "Could not decrypt backup archive. Check password or archive integrity.",
);

/** Magic, salt, IV and tag: what precedes the ciphertext of a password archive. */
export const PASSWORD_ARCHIVE_HEADER_BYTES = 52;

/** A decipher for a password archive from its header, for reading the rest in parts. */
export function passwordArchiveDecipher(header: Buffer, password: string) {
  const key = deriveBackupKeySync(password, header.subarray(8, 24));
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(24, 36), { authTagLength: 16 });
  decipher.setAuthTag(header.subarray(36, PASSWORD_ARCHIVE_HEADER_BYTES));
  return decipher;
}

function deriveBackupKeySync(password: string, salt: Buffer): Buffer {
  return scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
}
