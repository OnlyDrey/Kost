import type { Prisma } from "@prisma/client";

/**
 * Who opens a person's private finances to an administrator. One rule, read by everything that asks for,
 * decides, lists or uses temporary access. See docs/backend/access-rules.md#temporary-access.
 *
 * OWNER_APPROVAL  the person has an active account and decides alone
 * DEACTIVATED     the account is deactivated: nobody opens anything
 * NOT_ACTIVATED   the account has never been used, so its owner cannot answer yet
 * NO_ACCOUNT      known never to have had an account: an administrator, with a reason and an end
 * UNKNOWN         no account now, and it is not known that there never was one: nobody
 */
export type AccessPolicy = "OWNER_APPROVAL" | "DEACTIVATED" | "NOT_ACTIVATED" | "NO_ACCOUNT" | "UNKNOWN";

export const OWNER = { select: { id: true, householdId: true, displayName: true, isArchived: true, neverHadAccount: true, user: { select: { id: true, isActive: true, deactivatedAt: true } } } } as const;
export type Owner = Prisma.ParticipantGetPayload<typeof OWNER>;

export function accessPolicy(owner: Pick<Owner, "neverHadAccount" | "isArchived" | "user">): AccessPolicy {
  if (!owner.user) return owner.neverHadAccount ? "NO_ACCOUNT" : "UNKNOWN";
  if (owner.user.isActive && !owner.isArchived) return "OWNER_APPROVAL";
  return owner.user.deactivatedAt || owner.isArchived ? "DEACTIVATED" : "NOT_ACTIVATED";
}

export interface AccessRow {
  accessLevel: string; approvalStatus: string; approvedByUserId: string | null; scopeModulesJson: string;
  expiresAt: Date; revokedAt: Date | null; endedReason: string | null;
  targetParticipant: Pick<Owner, "neverHadAccount" | "isArchived" | "user">;
}

/** Whether the access counts now. Judged each time it is used, from how the owner's account is now. */
export function isInForce(row: AccessRow, now = new Date()): boolean {
  if (row.revokedAt || row.endedReason || row.expiresAt <= now) return false;
  const policy = accessPolicy(row.targetParticipant);
  if (policy === "OWNER_APPROVAL") return row.approvalStatus === "APPROVED" && row.approvedByUserId === row.targetParticipant.user!.id;
  return policy === "NO_ACCOUNT" && row.approvalStatus === "EXCEPTION";
}

/** The areas it covers. One that cannot be read covers nothing. */
export function accessScope(row: Pick<AccessRow, "scopeModulesJson">): string[] {
  try {
    const scope: unknown = JSON.parse(row.scopeModulesJson);
    return Array.isArray(scope) ? scope.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

export type AccessState = "PENDING" | "ACTIVE" | "REJECTED" | "ENDED" | "EXPIRED";
export function accessState(row: AccessRow, now = new Date()): AccessState {
  if (row.approvalStatus === "REJECTED") return "REJECTED";
  if (row.endedReason === "EXPIRED" || (!row.revokedAt && row.expiresAt <= now)) return "EXPIRED";
  if (isInForce(row, now)) return "ACTIVE";
  return !row.revokedAt && !row.endedReason && row.approvalStatus === "PENDING" ? "PENDING" : "ENDED";
}
