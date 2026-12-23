import { HttpStatus } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { DomainException } from "./errors";

export const DESIGNATED_ROLE_KEYS = [
  "participant",
  "member",
  "viewer",
  "group_manager",
  "admin",
] as const;

export type DesignatedRoleKey = (typeof DESIGNATED_ROLE_KEYS)[number];

export interface NormalizedParticipantNames {
  firstName: string;
  middleName: string;
  lastName: string;
  displayName: string;
}

/**
 * Normalizes structured participant name fields.
 * - Only `firstName` is required; `middleName` and `lastName` are optional.
 * - `displayName` is used throughout the application outside the user's profile;
 *   when omitted, it defaults to `firstName`.
 * - For backward compatibility with legacy callers passing only `displayName`,
 *   `firstName` / `lastName` are derived from `displayName`.
 */
export function normalizeParticipantNames(input: {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  displayName?: string | null;
  fallback?: {
    firstName: string;
    middleName: string;
    lastName: string;
    displayName: string;
  };
}): NormalizedParticipantNames {
  const hasExplicitFirst = input.firstName !== undefined;
  const hasExplicitMiddle = input.middleName !== undefined;
  const hasExplicitLast = input.lastName !== undefined;
  const hasExplicitDisplay = input.displayName !== undefined;

  let firstName = hasExplicitFirst
    ? (input.firstName ?? "").trim()
    : (input.fallback?.firstName ?? "");
  let middleName = hasExplicitMiddle
    ? (input.middleName ?? "").trim()
    : (input.fallback?.middleName ?? "");
  let lastName = hasExplicitLast
    ? (input.lastName ?? "").trim()
    : (input.fallback?.lastName ?? "");
  let displayName = hasExplicitDisplay
    ? (input.displayName ?? "").trim()
    : hasExplicitFirst
      ? firstName
      : (input.fallback?.displayName ?? "");

  if (hasExplicitFirst && !firstName) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "FIRST_NAME_REQUIRED",
      "First name is required.",
    );
  }

  // Legacy caller sent only displayName (no explicit firstName, no fallback firstName)
  if (!firstName && displayName) {
    const parts = displayName.split(/\s+/).filter(Boolean);
    firstName = parts[0] ?? displayName;
    if (!hasExplicitMiddle && !hasExplicitLast && parts.length > 1) {
      if (parts.length === 2) {
        lastName = parts[1] ?? "";
      } else {
        middleName = parts.slice(1, -1).join(" ");
        lastName = parts[parts.length - 1] ?? "";
      }
    }
  }

  if (!firstName) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "FIRST_NAME_REQUIRED",
      "First name is required.",
    );
  }

  if (!displayName) {
    displayName = firstName;
  }

  return {
    firstName,
    middleName,
    lastName,
    displayName,
  };
}

export function primaryRoleKeyFromKeys(keys: string[]): DesignatedRoleKey {
  if (keys.includes("admin")) return "admin";
  if (keys.includes("group_manager")) return "group_manager";
  if (keys.includes("member")) return "member";
  if (keys.includes("viewer")) return "viewer";
  return "participant";
}

/**
 * Materializes any queued pre-account notifications for `participantId` into real `Notification`
 * records as soon as that participant receives a `User` account (invitation acceptance or admin user creation).
 */
export async function deliverPendingParticipantNotifications(
  tx: Prisma.TransactionClient,
  participantId: string,
  userId: string,
): Promise<number> {
  const pending = await tx.pendingParticipantNotification.findMany({
    where: { participantId, deliveredAt: null },
    orderBy: { createdAt: "asc" },
  });
  if (!pending.length) return 0;

  const now = new Date();
  for (const item of pending) {
    await tx.notification.create({
      data: {
        householdId: item.householdId,
        userId,
        type: item.type,
        titleKey: item.titleKey,
        paramsJson: item.paramsJson,
        deepLink: item.deepLink,
        createdAt: item.createdAt,
      },
    });
  }
  await tx.pendingParticipantNotification.updateMany({
    where: { id: { in: pending.map((p) => p.id) } },
    data: { deliveredAt: now },
  });
  return pending.length;
}
