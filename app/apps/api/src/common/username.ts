import { HttpStatus } from "@nestjs/common";
import { DomainException } from "./errors";

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 40;
export const USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

export const RESERVED_USERNAMES = new Set([
  "system",
  "root",
  "support",
  "kost",
  "anonymous",
  "null",
  "undefined",
  "api",
  "auth",
  "setup",
  "login",
  "logout",
  "invite",
  "invitations",
  "reset",
  "health",
  "ready",
  "everyone",
  "all",
]);

export type UsernameValidationReason =
  | "EMPTY"
  | "TOO_SHORT"
  | "TOO_LONG"
  | "INVALID_CHARS"
  | "RESERVED";

export type UsernameValidationResult =
  | { valid: true; username: string; usernameNorm: string }
  | { valid: false; reason: UsernameValidationReason; message: string; normalized: string };

/**
 * Centralized username normalization & validation.
 * - Trims leading/trailing whitespace.
 * - Rejects `@` prefix (presentation-only), empty strings, disallowed chars, out-of-range lengths, and reserved names.
 * - Produces `usernameNorm` (lowercase) for case-insensitive uniqueness checks.
 */
export function validateUsernameValue(raw: string | null | undefined): UsernameValidationResult {
  const trimmed = (raw ?? "").trim();
  const normalized = trimmed.toLowerCase();

  if (!trimmed) {
    return {
      valid: false,
      reason: "EMPTY",
      message: "Username is required.",
      normalized,
    };
  }
  if (trimmed.length < USERNAME_MIN_LENGTH) {
    return {
      valid: false,
      reason: "TOO_SHORT",
      message: `Username must be at least ${USERNAME_MIN_LENGTH} characters long.`,
      normalized,
    };
  }
  if (trimmed.length > USERNAME_MAX_LENGTH) {
    return {
      valid: false,
      reason: "TOO_LONG",
      message: `Username cannot exceed ${USERNAME_MAX_LENGTH} characters.`,
      normalized,
    };
  }
  if (!USERNAME_PATTERN.test(trimmed)) {
    return {
      valid: false,
      reason: "INVALID_CHARS",
      message: "Username may only contain letters (A-Z), digits (0-9), dots (.), underscores (_), and hyphens (-).",
      normalized,
    };
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    return {
      valid: false,
      reason: "RESERVED",
      message: "This username is reserved and cannot be used.",
      normalized,
    };
  }
  return {
    valid: true,
    username: trimmed,
    usernameNorm: normalized,
  };
}

export function assertValidUsername(raw: string | null | undefined): {
  username: string;
  usernameNorm: string;
} {
  const result = validateUsernameValue(raw);
  if (!result.valid) {
    throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_USERNAME", result.message, {
      details: { reason: result.reason },
    });
  }
  return { username: result.username, usernameNorm: result.usernameNorm };
}

export type LogicalAccountStatus =
  | "PARTICIPANT_ONLY"
  | "PENDING_ACTIVATION"
  | "ACTIVE"
  | "DISABLED";

/**
 * Derives the logical presentation state from existing persisted User & Invitation fields
 * without duplicating state columns in the database:
 * - No user and no open invitation => PARTICIPANT_ONLY
 * - User with isActive=false and deactivatedAt=null (or open invitation) => PENDING_ACTIVATION
 * - User with isActive=true => ACTIVE
 * - User with isActive=false and deactivatedAt!=null => DISABLED
 */
export function deriveAccountStatus(
  user: { isActive: boolean; deactivatedAt?: Date | string | null } | null | undefined,
  hasOpenInvitation = false,
): LogicalAccountStatus {
  if (!user) {
    return hasOpenInvitation ? "PENDING_ACTIVATION" : "PARTICIPANT_ONLY";
  }
  if (user.isActive) {
    return "ACTIVE";
  }
  return user.deactivatedAt ? "DISABLED" : "PENDING_ACTIVATION";
}
