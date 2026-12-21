import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { HttpStatus, Injectable } from "@nestjs/common";
import type { Prisma, PrismaClient } from "@prisma/client";
import { DomainException } from "../../common/errors";
import { getEnv, type AppEnv } from "../../config/env";
import { PrismaService } from "../../prisma/prisma.service";
import { generateSecureToken, sha256Hex, timingSafeEqualHex } from "./crypto.util";

export const ACTIVATION_CODE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const ACTIVATION_MAX_ATTEMPTS = 5; // Global per code across all clients
export const SETUP_SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const SETUP_SESSION_COOKIE_NAME = "kost_setup_session";
export const SETUP_CSRF_COOKIE_NAME = "kost_setup_csrf";

export type SetupLifecycleState =
  | "INITIALIZED"
  | "ACTIVATION_REQUIRED"
  | "ACTIVATION_VERIFIED"
  | "BOOTSTRAP_REQUIRED";

export interface GeneratedActivationCode {
  rawCode: string;
  formattedCode: string;
  expiresAt: Date;
  ttlMinutes: number;
}

export interface IssuedSetupSession {
  sessionId: string;
  rawSetupToken: string;
  rawSetupCsrfToken: string;
  expiresAt: Date;
}

export interface SetupSessionInspection {
  valid: boolean;
  reason?: "MISSING" | "INVALID" | "EXPIRED" | "REVOKED" | "CONSUMED";
  sessionId?: string;
  expiresAt?: Date;
}

export function generateSixDigitCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function formatActivationCode(code6: string): string {
  return `${code6.slice(0, 3)} ${code6.slice(3)}`;
}

export function normalizeActivationCodeInput(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\s-]+/g, "").trim();
  if (!/^\d{6}$/.test(cleaned)) return null;
  return cleaned;
}

function deriveActivationHmacKey(encryptionKeyHex: string): Buffer {
  return createHash("sha256")
    .update(`kost-setup-activation-hmac-v1:${encryptionKeyHex}`, "utf8")
    .digest();
}

export function computeActivationCodeHmac(
  code6: string,
  saltHex: string,
  encryptionKeyHex: string,
): string {
  const key = deriveActivationHmacKey(encryptionKeyHex);
  return createHmac("sha256", key).update(`${saltHex}:${code6}`, "utf8").digest("hex");
}

function timingSafeHexMatch(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, "hex");
  const b = Buffer.from(bHex, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function isInstallationInitialized(
  prisma: PrismaClient | Prisma.TransactionClient,
): Promise<boolean> {
  const [stateRow, household] = await Promise.all([
    prisma.installationState.findUnique({ where: { id: "singleton" } }),
    prisma.household.findFirst({
      select: { settings: { select: { setupCompletedAt: true } } },
    }),
  ]);
  return Boolean(stateRow || household?.settings?.setupCompletedAt);
}

export async function invalidateAllSetupArtifacts(
  tx: PrismaClient | Prisma.TransactionClient,
  now: Date = new Date(),
): Promise<void> {
  await tx.setupActivationCode.updateMany({
    where: { consumedAt: null, invalidatedAt: null },
    data: { invalidatedAt: now },
  });
  await tx.setupSession.updateMany({
    where: { revokedAt: null },
    data: { revokedAt: now },
  });
}

/**
 * Shared activation-code generator used by the `kost setup-code` CLI (Docker, Portainer, Windows).
 * Never stores or logs the plaintext code. Invalidates prior active codes and setup sessions atomically.
 */
export async function generateActivationCode(
  prisma: PrismaClient,
  env: AppEnv,
  now: Date = new Date(),
): Promise<GeneratedActivationCode> {
  if (await isInstallationInitialized(prisma)) {
    throw new DomainException(
      HttpStatus.CONFLICT,
      "ALREADY_INITIALIZED",
      "Kost is already initialized. Activation codes cannot be generated for an initialized installation.",
    );
  }

  if (env.KOST_SETUP_MODE !== "interactive") {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "SETUP_MODE_NOT_INTERACTIVE",
      "Installation is configured for bootstrap mode (KOST_SETUP_MODE=bootstrap). Use interactive mode to generate activation codes.",
    );
  }

  const rawCode = generateSixDigitCode();
  const saltHex = randomBytes(16).toString("hex");
  const codeHmac = computeActivationCodeHmac(rawCode, saltHex, env.APP_ENCRYPTION_KEY);
  const expiresAt = new Date(now.getTime() + ACTIVATION_CODE_TTL_MS);
  const cleanupCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  await prisma.$transaction(async (tx) => {
    if (await isInstallationInitialized(tx)) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "ALREADY_INITIALIZED",
        "Kost is already initialized. Activation codes cannot be generated for an initialized installation.",
      );
    }

    // Invalidate all previous active codes and active setup sessions
    await invalidateAllSetupArtifacts(tx, now);

    // Safely clean up stale expired records older than 24h
    await tx.setupActivationCode.deleteMany({
      where: { expiresAt: { lt: cleanupCutoff } },
    });
    await tx.setupSession.deleteMany({
      where: { expiresAt: { lt: cleanupCutoff } },
    });

    await tx.setupActivationCode.create({
      data: {
        codeHmac,
        saltHex,
        failedAttempts: 0,
        maxAttempts: ACTIVATION_MAX_ATTEMPTS,
        expiresAt,
      },
    });
  });

  return {
    rawCode,
    formattedCode: formatActivationCode(rawCode),
    expiresAt,
    ttlMinutes: Math.round(ACTIVATION_CODE_TTL_MS / 60000),
  };
}

/**
 * Atomically verifies a six-digit activation code, enforces expiration, global 5-attempt lockout,
 * single-use consumption, and issues a restricted 30-minute SetupSession.
 */
export async function verifyActivationCode(
  prisma: PrismaClient,
  env: AppEnv,
  rawInput: string,
  meta: { ipAddress?: string | null; userAgent?: string | null },
  now: Date = new Date(),
): Promise<IssuedSetupSession> {
  if (await isInstallationInitialized(prisma)) {
    throw new DomainException(
      HttpStatus.CONFLICT,
      "ALREADY_INITIALIZED",
      "Application has already been initialized.",
    );
  }

  if (env.KOST_SETUP_MODE !== "interactive") {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "ACTIVATION_NOT_APPLICABLE",
      "Interactive activation is not enabled for this installation.",
    );
  }

  const normalized = normalizeActivationCodeInput(rawInput);
  if (!normalized) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "ACTIVATION_CODE_INVALID",
      "Enter a valid 6-digit activation code.",
    );
  }

  const latest = await prisma.setupActivationCode.findFirst({
    orderBy: { createdAt: "desc" },
  });

  if (!latest || latest.invalidatedAt !== null) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "ACTIVATION_CODE_INVALID",
      "No active activation code was found. Generate a new code and try again.",
    );
  }

  if (latest.consumedAt !== null) {
    throw new DomainException(
      HttpStatus.CONFLICT,
      "ACTIVATION_CODE_CONSUMED",
      "This activation code has already been used. Generate a new code if needed.",
    );
  }

  if (latest.expiresAt <= now) {
    throw new DomainException(
      HttpStatus.GONE,
      "ACTIVATION_CODE_EXPIRED",
      "This activation code has expired. Generate a new code and try again.",
    );
  }

  if (latest.failedAttempts >= latest.maxAttempts) {
    throw new DomainException(
      HttpStatus.LOCKED,
      "ACTIVATION_CODE_LOCKED",
      "Too many failed attempts for this activation code. Generate a new code to continue.",
    );
  }

  const candidateHmac = computeActivationCodeHmac(
    normalized,
    latest.saltHex,
    env.APP_ENCRYPTION_KEY,
  );
  const matched = timingSafeHexMatch(latest.codeHmac, candidateHmac);

  if (!matched) {
    // Atomic single-statement increment commits immediately (never rolled back by throwing)
    const updated = await prisma.setupActivationCode.updateMany({
      where: {
        id: latest.id,
        consumedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
        failedAttempts: { lt: latest.maxAttempts },
      },
      data: { failedAttempts: { increment: 1 } },
    });

    if (updated.count === 0) {
      const current = await prisma.setupActivationCode.findUnique({
        where: { id: latest.id },
      });
      if (current?.consumedAt !== null) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "ACTIVATION_CODE_CONSUMED",
          "This activation code has already been used.",
        );
      }
      if (current && current.expiresAt <= now) {
        throw new DomainException(
          HttpStatus.GONE,
          "ACTIVATION_CODE_EXPIRED",
          "This activation code has expired. Generate a new code and try again.",
        );
      }
      throw new DomainException(
        HttpStatus.LOCKED,
        "ACTIVATION_CODE_LOCKED",
        "This activation code is no longer valid. Generate a new code to continue.",
      );
    }

    const refreshed = await prisma.setupActivationCode.findUnique({
      where: { id: latest.id },
      select: { failedAttempts: true, maxAttempts: true },
    });
    const attempts = refreshed?.failedAttempts ?? latest.failedAttempts + 1;
    const max = refreshed?.maxAttempts ?? latest.maxAttempts;
    if (attempts >= max) {
      throw new DomainException(
        HttpStatus.LOCKED,
        "ACTIVATION_CODE_LOCKED",
        "Too many failed attempts for this activation code. Generate a new code to continue.",
      );
    }
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "ACTIVATION_CODE_INVALID",
      "Invalid activation code. Check the 6-digit code and try again.",
      { details: { remainingAttempts: Math.max(0, max - attempts) } },
    );
  }

  // Atomic single-statement conditional consume avoids SQLite deferred-transaction
  // read->write upgrade deadlocks under concurrent redemption attempts while guaranteeing
  // strictly one winner.
  const consumed = await prisma.setupActivationCode.updateMany({
    where: {
      id: latest.id,
      consumedAt: null,
      invalidatedAt: null,
      expiresAt: { gt: now },
      failedAttempts: { lt: latest.maxAttempts },
    },
    data: { consumedAt: now },
  });

  if (consumed.count !== 1) {
    const current = await prisma.setupActivationCode.findUnique({
      where: { id: latest.id },
    });
    if (current && current.failedAttempts >= current.maxAttempts) {
      throw new DomainException(
        HttpStatus.LOCKED,
        "ACTIVATION_CODE_LOCKED",
        "Too many failed attempts for this activation code. Generate a new code to continue.",
      );
    }
    if (current && current.expiresAt <= now) {
      throw new DomainException(
        HttpStatus.GONE,
        "ACTIVATION_CODE_EXPIRED",
        "This activation code has expired. Generate a new code and try again.",
      );
    }
    throw new DomainException(
      HttpStatus.CONFLICT,
      "ACTIVATION_CODE_CONSUMED",
      "This activation code has already been used or invalidated.",
    );
  }

  // Only the single winning redemption revokes prior setup sessions and mints a SetupSession
  return prisma.$transaction(async (tx) => {
    if (await isInstallationInitialized(tx)) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "ALREADY_INITIALIZED",
        "Application has already been initialized.",
      );
    }

    await tx.setupSession.updateMany({
      where: { revokedAt: null },
      data: { revokedAt: now },
    });

    const rawSetupToken = generateSecureToken(32);
    const rawSetupCsrfToken = generateSecureToken(32);
    const expiresAt = new Date(now.getTime() + SETUP_SESSION_TTL_MS);

    const session = await tx.setupSession.create({
      data: {
        tokenHash: sha256Hex(rawSetupToken),
        csrfTokenHash: sha256Hex(rawSetupCsrfToken),
        activationCodeId: latest.id,
        expiresAt,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });

    return {
      sessionId: session.id,
      rawSetupToken,
      rawSetupCsrfToken,
      expiresAt,
    };
  });
}

export async function inspectSetupSession(
  prisma: PrismaClient,
  rawToken: string | undefined,
  now: Date = new Date(),
): Promise<SetupSessionInspection> {
  if (!rawToken) return { valid: false, reason: "MISSING" };
  const session = await prisma.setupSession.findUnique({
    where: { tokenHash: sha256Hex(rawToken) },
  });
  if (!session) return { valid: false, reason: "INVALID" };
  if (session.consumedAt !== null) return { valid: false, reason: "CONSUMED" };
  if (session.revokedAt !== null) return { valid: false, reason: "REVOKED" };
  if (session.expiresAt <= now) return { valid: false, reason: "EXPIRED" };
  return { valid: true, sessionId: session.id, expiresAt: session.expiresAt };
}

export async function assertValidSetupSession(
  prisma: PrismaClient,
  opts: {
    rawToken?: string;
    csrfHeader?: string;
    requireCsrf: boolean;
  },
  now: Date = new Date(),
): Promise<{ sessionId: string; expiresAt: Date }> {
  if (!opts.rawToken) {
    throw new DomainException(
      HttpStatus.FORBIDDEN,
      "SETUP_ACTIVATION_REQUIRED",
      "Installation activation is required before completing setup.",
    );
  }

  const session = await prisma.setupSession.findUnique({
    where: { tokenHash: sha256Hex(opts.rawToken) },
  });

  if (!session) {
    throw new DomainException(
      HttpStatus.UNAUTHORIZED,
      "SETUP_SESSION_EXPIRED",
      "Your setup session is invalid or has expired. Please enter a new activation code.",
    );
  }
  if (session.consumedAt !== null || session.revokedAt !== null || session.expiresAt <= now) {
    throw new DomainException(
      HttpStatus.UNAUTHORIZED,
      "SETUP_SESSION_EXPIRED",
      "Your setup session has expired or was invalidated. Please generate a new activation code.",
    );
  }

  if (opts.requireCsrf) {
    if (
      !opts.csrfHeader ||
      !timingSafeEqualHex(sha256Hex(opts.csrfHeader), session.csrfTokenHash)
    ) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "CSRF_TOKEN_INVALID",
        "Missing or invalid CSRF token.",
      );
    }
  }

  return { sessionId: session.id, expiresAt: session.expiresAt };
}

@Injectable()
export class ActivationService {
  constructor(private readonly prisma: PrismaService) {}

  isInitialized(): Promise<boolean> {
    return isInstallationInitialized(this.prisma);
  }

  generateCode(now?: Date): Promise<GeneratedActivationCode> {
    return generateActivationCode(this.prisma, getEnv(), now);
  }

  verifyCode(
    rawInput: string,
    meta: { ipAddress?: string | null; userAgent?: string | null },
    now?: Date,
  ): Promise<IssuedSetupSession> {
    return verifyActivationCode(this.prisma, getEnv(), rawInput, meta, now);
  }

  inspectSession(rawToken: string | undefined, now?: Date): Promise<SetupSessionInspection> {
    return inspectSetupSession(this.prisma, rawToken, now);
  }

  assertValidSession(
    opts: { rawToken?: string; csrfHeader?: string; requireCsrf: boolean },
    now?: Date,
  ): Promise<{ sessionId: string; expiresAt: Date }> {
    return assertValidSetupSession(this.prisma, opts, now);
  }
}
