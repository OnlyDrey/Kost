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

interface Receipt {
  fingerprint?: string;
  /** Absent on receipts written before PD-21. */
  operation?: string;
  /** The key was looked up before any request with it arrived: it may never post. */
  abandoned?: true;
}

// Scoped to the account and household, so one account can neither see nor block another's key.
const scopeOf = (auth: AuthContext, key: string) => "financial:" + digest([auth.householdId, auth.userId, key]);

// Financial deduplication outlives the transient HTTP/session cleanup window.
const NEVER = new Date("9999-12-31T00:00:00Z");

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
  const scopeKey = scopeOf(auth, key);
  const fingerprint = digest([operation, payload]);
  const receipt = await tx.idempotencyRecord.findUnique({ where: { scopeKey } });
  if (receipt) {
    const stored = JSON.parse(receipt.responseBodyJson) as Receipt;
    if (stored.abandoned) {
      throw new DomainException(HttpStatus.CONFLICT, "OPERATION_ABANDONED", "This operation was set aside and cannot be sent again.");
    }
    if (stored.fingerprint !== fingerprint) {
      throw new DomainException(HttpStatus.CONFLICT, "IDEMPOTENCY_KEY_REUSED", "Operation does not match.");
    }
    return { id: receipt.id, replay: true };
  }
  await tx.idempotencyRecord.create({
    data: {
      id, scopeKey, responseStatus: 201, responseBodyJson: JSON.stringify({ fingerprint, operation }),
      expiresAt: NEVER,
    },
  });
  return { id, replay: false };
}

export interface OperationStatus {
  key: string;
  status: "RECORDED" | "NOT_RECORDED";
  operation?: string;
  recordedAt?: string;
}

/**
 * Says whether each of the caller's operations was recorded. A key with no receipt
 * gets one that refuses it, so "not recorded" stays true even if the original
 * request is still on its way. Nothing is ever posted here.
 */
export async function resolveFinancialIntents(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  keys: string[],
): Promise<OperationStatus[]> {
  const results: OperationStatus[] = [];
  for (const key of new Set(keys)) {
    const scopeKey = scopeOf(auth, key);
    const receipt = await tx.idempotencyRecord.findUnique({ where: { scopeKey } });
    const stored = receipt ? (JSON.parse(receipt.responseBodyJson) as Receipt) : undefined;
    if (receipt && !stored!.abandoned) {
      results.push({ key, status: "RECORDED", operation: stored!.operation, recordedAt: receipt.createdAt.toISOString() });
      continue;
    }
    if (!receipt) {
      await tx.idempotencyRecord.create({
        data: { id: randomUUID(), scopeKey, responseStatus: 409, responseBodyJson: JSON.stringify({ abandoned: true }), expiresAt: NEVER },
      });
    }
    results.push({ key, status: "NOT_RECORDED" });
  }
  return results;
}
