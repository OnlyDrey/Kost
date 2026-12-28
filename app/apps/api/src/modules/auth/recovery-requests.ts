import type { Prisma } from "@prisma/client";
import { sha256Hex, generateSecureToken, STRONG_RECOVERY_CODE } from "./crypto.util";

/**
 * What a recovery replaces:
 * - PASSWORD: the password. This is the only kind the application starts.
 * - ALL: the password, two-factor sign-in and the recovery codes. Only the server command makes it.
 */
export const RECOVERY_KINDS = ["PASSWORD", "ALL"] as const;
export type RecoveryKind = (typeof RECOVERY_KINDS)[number];
export type RecoveryOutcome = "COMPLETED" | "CANCELLED" | "SUPERSEDED" | "EXPIRED";

export const RECOVERY_CODE_MS = 30 * 60_000;

/** Everything that is not an activation link. */
const recovery = { not: "ACTIVATION" };
export const openRecovery = (userId?: string) => ({ ...(userId ? { userId } : {}), purpose: recovery, usedAt: null, expiresAt: { gt: new Date() } });
/** Codes that count as an independent factor. See STRONG_RECOVERY_CODE. */
export const usableRecoveryCodes = (userId: string) => ({ userId, usedAt: null, codeHash: { startsWith: STRONG_RECOVERY_CODE } });

/** Ends what is open for one account. Returns the recoveries that ended, activation links not included. */
export async function endRecoveries(tx: Prisma.TransactionClient, userId: string, outcome: RecoveryOutcome, options: { activation?: boolean } = {}): Promise<number> {
  const now = new Date();
  const mine = { userId, usedAt: null };
  if (options.activation) await tx.passwordResetToken.updateMany({ where: { ...mine, purpose: "ACTIVATION" }, data: { usedAt: now, outcome } });
  return (await tx.passwordResetToken.updateMany({ where: { ...mine, purpose: recovery, expiresAt: { gt: now } }, data: { usedAt: now, outcome } })).count;
}

export interface NewRecovery {
  userId: string;
  kind: RecoveryKind;
  createdByUserId: string | null;
  /**
   * Made by the server command for an administrator without another factor. Only such a recovery is
   * completed without one, and nothing in the application may set this.
   */
  fromServer: boolean;
}

/** Stores a recovery with a code. Only the hash of the code is kept; the code is returned once. */
export async function createRecoveryWithCode(tx: Prisma.TransactionClient, { userId, kind, createdByUserId, fromServer }: NewRecovery) {
  const code = generateSecureToken(32);
  const expiresAt = new Date(Date.now() + RECOVERY_CODE_MS);
  await endRecoveries(tx, userId, "SUPERSEDED", { activation: true });
  await tx.passwordResetToken.create({ data: { userId, purpose: kind, tokenHash: sha256Hex(code), expiresAt, createdByUserId, fromServer } });
  return { code, expiresAt };
}

export const recoveryPath = (code: string) => `/#/reset-password?token=${encodeURIComponent(code)}`;
