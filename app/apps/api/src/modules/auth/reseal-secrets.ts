import type { PrismaClient } from "@prisma/client";
import { applicationKeys } from "../../config/app-keys";
import type { AppEnv } from "../../config/env";
import { encryptSecret, openSecret } from "./crypto.util";

export interface ResealResult { resealed: number; alreadyCurrent: number; endedSessions: number; endedLinks: number }

/**
 * The database part of a change of the application key: seals every two-factor secret with the active
 * key, and ends all sessions and unused invitation and password links. All or nothing: a secret that
 * no configured key opens stops it. Safe to run again.
 *
 * It does not make a secret that was already read safe again; its owner has to set up two-factor
 * sign-in anew.
 */
export async function resealSecrets(prisma: PrismaClient, env: AppEnv): Promise<ResealResult> {
  const keys = applicationKeys(env);
  return prisma.$transaction(async (tx) => {
    const secrets = await tx.totpSecret.findMany({ select: { id: true, encryptedSecret: true } });
    let resealed = 0;
    let unreadable = 0;
    for (const secret of secrets) {
      try {
        const { plaintext, keyIndex } = openSecret(secret.encryptedSecret, keys);
        if (keyIndex === 0) continue;
        await tx.totpSecret.update({ where: { id: secret.id }, data: { encryptedSecret: encryptSecret(plaintext, keys[0]!) } });
        resealed++;
      } catch {
        unreadable++;
      }
    }
    if (unreadable) {
      throw new Error(`${unreadable} two-factor secret(s) cannot be opened with the configured keys. Nothing was changed. Add the key they were made with to APP_ENCRYPTION_PREVIOUS_KEYS.`);
    }
    const sessions = await tx.session.updateMany({ where: { revokedAt: null }, data: { revokedAt: new Date() } });
    const links = await tx.passwordResetToken.updateMany({ where: { usedAt: null }, data: { usedAt: new Date(), outcome: "CANCELLED" } });
    const result = { resealed, alreadyCurrent: secrets.length - resealed, endedSessions: sessions.count, endedLinks: links.count };
    for (const household of await tx.household.findMany({ select: { id: true } })) {
      await tx.securityEvent.create({
        data: { householdId: household.id, actorName: "operator-cli", eventType: "APP_KEY_ROTATED", severity: "HIGH", metadataJson: JSON.stringify(result) },
      });
    }
    return result;
  }, { timeout: 60_000 });
}
