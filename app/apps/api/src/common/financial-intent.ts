import { createHash, randomUUID } from "node:crypto";
import { HttpStatus } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthContext } from "./decorators";
import { DomainException } from "./errors";

function digest(value: unknown): string {
  const canonical = JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === "bigint") return item.toString();
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * Call only after current write authorization, inside the posting transaction.
 * Persist a fingerprint and reference, never a serialized financial response.
 * A failed operation rolls back its receipt. Replays must read authorized state.
 */
export async function claimFinancialIntent(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  operation: string,
  key: string | undefined | null,
  payload: unknown,
) {
  const id = randomUUID();
  if (key == null) return { id, replay: false };
  if (!key.trim() || key.length > 200) {
    throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_INTENT", "Invalid operation identifier.");
  }
  const scopeKey = "financial:" + digest([auth.householdId, auth.userId, key]);
  const fingerprint = digest([operation, payload]);
  const receipt = await tx.idempotencyRecord.findUnique({ where: { scopeKey } });
  if (receipt) {
    if (receipt.responseBodyJson !== JSON.stringify({ fingerprint })) {
      throw new DomainException(HttpStatus.CONFLICT, "IDEMPOTENCY_KEY_REUSED", "Operation does not match.");
    }
    return { id: receipt.id, replay: true };
  }
  await tx.idempotencyRecord.create({
    data: {
      id, scopeKey, responseStatus: 201, responseBodyJson: JSON.stringify({ fingerprint }),
      // Financial deduplication outlives the transient HTTP/session cleanup window.
      expiresAt: new Date("9999-12-31T00:00:00Z"),
    },
  });
  return { id, replay: false };
}
