import type { Prisma } from "@prisma/client";
import { sha256Hex, generateSecureToken } from "./crypto.util";

/**
 * What a recovery replaces, and what the person proves with something the administrator does not have:
 * - PASSWORD: a new password. A two-factor or recovery code is needed if the account has one.
 * - TWO_FACTOR: removes two-factor sign-in. The current password is needed.
 * - ALL: a new password, and two-factor sign-in is removed. Nothing is left to prove it with.
 * Where nothing can prove it, the code comes first after a waiting period in which the person is told
 * and can stop it (PD-IPA-08).
 */
export const RECOVERY_KINDS = ["PASSWORD", "TWO_FACTOR", "ALL"] as const;
export type RecoveryKind = (typeof RECOVERY_KINDS)[number];
export type RecoveryOutcome = "COMPLETED" | "CANCELLED" | "SUPERSEDED" | "EXPIRED";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How long the person has to notice and stop a recovery that nothing else protects. */
export const RECOVERY_WAIT_MS = 24 * HOUR;
/** How long after the wait a code can be made. */
export const RECOVERY_OPEN_MS = 72 * HOUR;
export const RECOVERY_CODE_MS = 30 * MINUTE;

const kinds = { in: [...RECOVERY_KINDS] as string[] };
export const openRecovery = (userId?: string) => ({ ...(userId ? { userId } : {}), purpose: kinds, usedAt: null, expiresAt: { gt: new Date() } });

/** Ends what is open for one account. Returns the recoveries that ended, activation links not included. */
export async function endRecoveries(tx: Prisma.TransactionClient, userId: string, outcome: RecoveryOutcome, options: { except?: string; activation?: boolean } = {}): Promise<number> {
  const now = new Date();
  const mine = { userId, usedAt: null, ...(options.except ? { id: { not: options.except } } : {}) };
  if (options.activation) await tx.passwordResetToken.updateMany({ where: { ...mine, purpose: "ACTIVATION" }, data: { usedAt: now, outcome } });
  return (await tx.passwordResetToken.updateMany({ where: { ...mine, purpose: kinds, expiresAt: { gt: now } }, data: { usedAt: now, outcome } })).count;
}

export interface NewRecovery { userId: string; kind: RecoveryKind; createdByUserId: string | null; waited: Date | null }

/** Stores a recovery with a code. Only the hash of the code is kept; the code is returned once. */
export async function createRecoveryWithCode(tx: Prisma.TransactionClient, { userId, kind, createdByUserId, waited }: NewRecovery) {
  const code = generateSecureToken(32);
  const codeExpiresAt = new Date(Date.now() + RECOVERY_CODE_MS);
  await endRecoveries(tx, userId, "SUPERSEDED", { activation: true });
  await tx.passwordResetToken.create({ data: { userId, purpose: kind, tokenHash: sha256Hex(code), opensAt: waited, codeExpiresAt, expiresAt: codeExpiresAt, createdByUserId } });
  return { code, codeExpiresAt };
}

export const recoveryPath = (code: string) => `/#/reset-password?token=${encodeURIComponent(code)}`;
