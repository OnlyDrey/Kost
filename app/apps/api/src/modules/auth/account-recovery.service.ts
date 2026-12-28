import { HttpStatus, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { deriveAccountStatus } from "../../common/username";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { SecurityEventsService } from "../security/security-events.service";
import type { ConfirmPasswordResetDto, IssuePasswordResetDto } from "./auth.dto";
import { AuthService, type RequestMeta } from "./auth.service";
import { generateSecureToken, hashPassword, meetsPasswordOnlyPolicy, sha256Hex, validatePasswordStrength, verifyPassword } from "./crypto.util";
import {
  createRecoveryWithCode, endRecoveries, openRecovery, RECOVERY_CODE_MS, RECOVERY_KINDS, RECOVERY_OPEN_MS, RECOVERY_WAIT_MS, recoveryPath,
  type RecoveryKind,
} from "./recovery-requests";
import { accountThrottleKeys, SignInThrottle } from "./sign-in-throttle";

type OpenRequest = { id: string; userId: string; purpose: string; opensAt: Date | null; codeExpiresAt: Date | null; expiresAt: Date; createdByUserId: string | null; createdAt: Date };
type Target = Prisma.UserGetPayload<{ include: { participant: true; totpSecret: true } }>;

const conflict = (code: string, message: string) => new DomainException(HttpStatus.CONFLICT, code, message);
const invalidCode = () => new DomainException(HttpStatus.BAD_REQUEST, "INVALID_RESET_TOKEN", "The recovery code is invalid, expired, or already used.");

/**
 * Recovery of an account by its owner, started by an administrator (PD-IPA-08). The administrator
 * hands over a one-time code but never chooses or learns a password, and the code alone does not open
 * an account that has another factor. See docs/backend/security-and-threat-model.md#account-recovery.
 */
@Injectable()
export class AccountRecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly throttle: SignInThrottle,
    private readonly audit: AuditService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** Starts a recovery, or makes the code of one whose waiting period is over. */
  async issue(auth: AuthContext, dto: IssuePasswordResetDto, meta: RequestMeta) {
    const target = await this.target(auth, dto.userId);
    if (target.id === auth.userId) throw conflict("OWN_ACCOUNT_RECOVERY", "Change your own password and two-factor sign-in on your profile.");
    if (deriveAccountStatus(target) !== "ACTIVE" || target.participant.isArchived) throw conflict("ACCOUNT_NOT_ACTIVE", "Only an active account can be recovered.");
    const kind = dto.kind ?? "PASSWORD";
    const factor = await this.hasFactor(target);
    if (kind === "TWO_FACTOR" && !target.totpSecret?.isEnabled) throw new DomainException(HttpStatus.BAD_REQUEST, "TOTP_NOT_ENABLED", "Two-factor sign-in is not on for this account.");
    if (kind === "ALL" && !factor) throw new DomainException(HttpStatus.BAD_REQUEST, "TOTP_NOT_ENABLED", "The account has no code to do without. Recover the password.");
    const unproven = kind === "ALL" || (kind === "PASSWORD" && !factor);

    return this.prisma.atomic(async (tx) => {
      const current = await tx.user.findFirst({ where: { id: target.id, version: target.version, isActive: true, participant: { isArchived: false } }, select: { id: true } });
      if (!current) throw conflict("ACCOUNT_NOT_ACTIVE", "Account changed.");
      await this.expire(tx, target.id);
      const open = await tx.passwordResetToken.findFirst({ where: { ...openRecovery(target.id), purpose: kind, opensAt: { not: null } } });
      const now = Date.now();
      if (unproven && open?.opensAt && open.opensAt.getTime() > now) return this.describe(open);

      if (unproven && !open) {
        const superseded = await endRecoveries(tx, target.id, "SUPERSEDED");
        const opensAt = new Date(now + RECOVERY_WAIT_MS);
        // No code exists yet. The stored value is the hash of something nobody has seen.
        const request = await tx.passwordResetToken.create({
          data: { userId: target.id, purpose: kind, tokenHash: sha256Hex(generateSecureToken(32)), opensAt, expiresAt: new Date(opensAt.getTime() + RECOVERY_OPEN_MS), createdByUserId: auth.userId },
        });
        await this.record(auth, target, "RECOVERY_REQUESTED", { kind, opensAt: opensAt.toISOString(), superseded }, meta);
        await this.tell(tx, target, "notifications.recoveryRequested", { kind, opensAt: opensAt.toISOString(), adminName: auth.displayName });
        return this.describe(request);
      }

      let code: string;
      let codeExpiresAt: Date;
      if (unproven && open) {
        code = generateSecureToken(32);
        codeExpiresAt = new Date(Math.min(now + RECOVERY_CODE_MS, open.expiresAt.getTime()));
        // Replacing the hash ends the code before this one.
        await tx.passwordResetToken.update({ where: { id: open.id, usedAt: null }, data: { tokenHash: sha256Hex(code), codeExpiresAt } });
      } else {
        ({ code, codeExpiresAt } = await createRecoveryWithCode(tx, { userId: target.id, kind, createdByUserId: auth.userId, waited: null }));
      }
      await this.record(auth, target, "PASSWORD_RESET_ISSUED", { kind, codeExpiresAt: codeExpiresAt.toISOString() }, meta);
      await this.tell(tx, target, "notifications.recoveryCodeMade", { kind, adminName: auth.displayName });
      return { state: "READY" as const, userId: target.id, kind, resetToken: code, expiresAt: codeExpiresAt.toISOString(), resetPath: recoveryPath(code), needs: unproven ? null : kind === "TWO_FACTOR" ? "PASSWORD" as const : "CODE" as const };
    });
  }

  /** What an administrator sees: that something is open, never the code. */
  async status(auth: AuthContext, userId: string) {
    const target = await this.target(auth, userId);
    const open = await this.prisma.passwordResetToken.findFirst({ where: openRecovery(target.id), orderBy: { createdAt: "desc" } });
    return {
      userId: target.id, totpEnabled: Boolean(target.totpSecret?.isEnabled), hasFactor: await this.hasFactor(target),
      recovery: open ? this.describe(open) : null,
    };
  }

  async cancel(auth: AuthContext, userId: string, meta: RequestMeta) {
    const target = await this.target(auth, userId);
    return this.stop(auth, target, meta);
  }

  /** The account's own person says no. A signed-in session is enough, so that it is quick. */
  async cancelOwn(auth: AuthContext, meta: RequestMeta) {
    const target = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, include: { participant: true, totpSecret: true } });
    return this.stop(auth, target, meta);
  }

  /** The person redeems the code. Everything happens once, or not at all. */
  async confirm(dto: ConfirmPasswordResetDto, meta: RequestMeta) {
    const [record, policy] = await Promise.all([
      this.prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256Hex(dto.token.trim()) }, include: { user: { include: { participant: true, totpSecret: true } } } }),
      this.auth.getAuthSecurityPolicy(),
    ]);
    const now = new Date();
    if (!record || !(RECOVERY_KINDS as readonly string[]).includes(record.purpose) || record.usedAt || !record.codeExpiresAt || record.codeExpiresAt <= now ||
      (record.opensAt && record.opensAt > now) || deriveAccountStatus(record.user) !== "ACTIVE" || record.user.participant.isArchived) throw invalidCode();

    const kind = record.purpose as RecoveryKind;
    const user = record.user;
    const totpEnabled = Boolean(user.totpSecret?.isEnabled);
    const needs = kind === "TWO_FACTOR" ? "PASSWORD" : kind === "PASSWORD" && (await this.hasFactor(user)) ? "CODE" : null;
    // A code made because the account had another factor does not work without one.
    if (!needs && !record.opensAt) throw invalidCode();
    const keepsPassword = kind === "TWO_FACTOR" && user.passwordMeetsPasswordOnlyPolicy;
    const required = { kind, needs, newPassword: !keepsPassword };
    if ((needs === "PASSWORD" && !dto.currentPassword) || (needs === "CODE" && !dto.totpCode && !dto.recoveryCode) || (!keepsPassword && !dto.newPassword)) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "RECOVERY_PROOF_REQUIRED", "More is needed to complete the recovery.", { details: required });
    }
    if (dto.newPassword) {
      validatePasswordStrength(dto.newPassword, {
        totpEnabled: totpEnabled && kind === "PASSWORD", minPasswordOnlyLength: policy.minPasswordOnlyLength, minPasswordWithTotpLength: policy.minPasswordWithTotpLength,
      });
    }

    if (needs) {
      const attempt = await this.throttle.recovery(policy, user.id);
      const proven = !attempt.blocked && (needs === "PASSWORD"
        ? await verifyPassword(dto.currentPassword!, user.passwordHash)
        : dto.totpCode
          ? totpEnabled && await this.auth.consumeTotpCode(user.id, user.totpSecret!.encryptedSecret, dto.totpCode)
          : await this.auth.consumeRecoveryCode({ userId: user.id, householdId: user.participant.householdId, displayName: user.participant.displayName }, dto.recoveryCode!, meta));
      if (!proven) {
        await this.securityEvents.record({
          householdId: user.participant.householdId, targetUserId: user.id, actorName: "anonymous", eventType: "RECOVERY_PROOF_FAILED", severity: attempt.tripped ? "HIGH" : "WARN",
          ipAddress: meta.ipAddress, userAgent: meta.userAgent, metadata: { kind },
        });
        throw new DomainException(HttpStatus.UNAUTHORIZED, "RECOVERY_PROOF_WRONG", "The code or password is wrong. After several failed attempts it is blocked for a while.");
      }
    }

    const passwordHash = dto.newPassword ? await hashPassword(dto.newPassword) : undefined;
    const removesTotp = kind !== "PASSWORD";
    await this.prisma.atomic(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, tokenHash: record.tokenHash, usedAt: null, codeExpiresAt: { gt: new Date() }, user: { version: user.version, isActive: true, participant: { isArchived: false } } },
        data: { usedAt: now, outcome: "COMPLETED" },
      });
      if (consumed.count !== 1) throw invalidCode();
      await endRecoveries(tx, user.id, "SUPERSEDED");
      await tx.user.update({
        where: { id: user.id },
        data: { version: { increment: 1 }, ...(passwordHash ? { passwordHash, passwordMeetsPasswordOnlyPolicy: meetsPasswordOnlyPolicy(dto.newPassword!, policy.minPasswordOnlyLength) } : {}) },
      });
      if (removesTotp) {
        await tx.totpSecret.deleteMany({ where: { userId: user.id } });
        await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
      }
      await tx.authThrottle.deleteMany({ where: { key: { in: accountThrottleKeys(user.id) } } });
      const ended = await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
      const actor = { householdId: user.participant.householdId, userId: user.id, displayName: user.participant.displayName };
      const what = { kind, sessionsRevoked: ended.count };
      if (passwordHash) await this.record(actor, user, "PASSWORD_RESET_COMPLETED", what, meta);
      if (removesTotp) await this.record(actor, user, "TOTP_RESET_COMPLETED", what, meta);
      await this.tell(tx, user, "notifications.recoveryCompleted", { kind });
    });
    return { reset: true, kind, passwordChanged: Boolean(passwordHash), totpRemoved: removesTotp && totpEnabled };
  }

  /** Closes what nobody used, so that the log says how each recovery ended. */
  async expireAll(): Promise<number> {
    return this.prisma.atomic((tx) => this.expire(tx));
  }

  private async expire(tx: Prisma.TransactionClient, userId?: string): Promise<number> {
    const now = new Date();
    const spent = await tx.passwordResetToken.findMany({
      where: { ...(userId ? { userId } : {}), purpose: { in: [...RECOVERY_KINDS] }, usedAt: null, expiresAt: { lte: now } }, include: { user: { include: { participant: true } } }, take: 200,
    });
    for (const request of spent) {
      const ended = await tx.passwordResetToken.updateMany({ where: { id: request.id, usedAt: null }, data: { usedAt: now, outcome: "EXPIRED" } });
      if (ended.count) await this.record({ householdId: request.user.participant.householdId, userId: null, displayName: "system" }, request.user, "RECOVERY_EXPIRED", { kind: request.purpose });
    }
    return spent.length;
  }

  private async stop(auth: AuthContext, target: Target, meta: RequestMeta) {
    return this.prisma.atomic(async (tx) => {
      const cancelled = await endRecoveries(tx, target.id, "CANCELLED");
      if (cancelled) {
        await this.record(auth, target, "RECOVERY_CANCELLED", { byOwner: auth.userId === target.id }, meta);
        if (auth.userId !== target.id) await this.tell(tx, target, "notifications.recoveryCancelled", { adminName: auth.displayName });
      }
      return { cancelled: cancelled > 0 };
    });
  }

  private describe(request: OpenRequest) {
    const kind = request.purpose as RecoveryKind;
    const now = Date.now();
    const state = request.opensAt && request.opensAt.getTime() > now ? "WAITING" as const : request.codeExpiresAt && request.codeExpiresAt.getTime() > now ? "CODE_MADE" as const : "OPEN" as const;
    return { state, userId: request.userId, kind, requestedAt: request.createdAt.toISOString(), opensAt: request.opensAt?.toISOString() ?? null, closesAt: request.expiresAt.toISOString() };
  }

  /** Something besides the password that only the person has. */
  private async hasFactor(user: { id: string; totpSecret: { isEnabled: boolean } | null }): Promise<boolean> {
    return Boolean(user.totpSecret?.isEnabled) || (await this.prisma.recoveryCode.count({ where: { userId: user.id, usedAt: null } })) > 0;
  }

  private async target(auth: AuthContext, userId: string): Promise<Target> {
    if (!auth.isAdmin) throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Only an administrator can help recover an account.");
    const target = await this.prisma.user.findUnique({ where: { id: userId }, include: { participant: true, totpSecret: true } });
    if (!target || target.participant.householdId !== auth.householdId) throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    return target;
  }

  private async tell(tx: Prisma.TransactionClient, target: { id: string; participant: { householdId: string } }, titleKey: string, params: Record<string, string>): Promise<void> {
    await tx.notification.create({ data: { householdId: target.participant.householdId, userId: target.id, type: "ACCOUNT_SECURITY", titleKey, paramsJson: JSON.stringify(params), deepLink: "/profile" } });
  }

  private async record(
    actor: { householdId: string; userId: string | null; displayName: string }, target: { id: string; participantId: string; participant: { displayName: string } },
    action: string, detail: Record<string, unknown>, meta?: RequestMeta,
  ): Promise<void> {
    const metadata = { userId: target.id, participantId: target.participantId, ...detail };
    await this.audit.record({
      householdId: actor.householdId, actorUserId: actor.userId ?? undefined, actorName: actor.displayName, module: "users", entityType: "user", entityId: target.id,
      action, subject: target.participant.displayName, after: metadata,
    });
    await this.securityEvents.record({
      householdId: actor.householdId, actorUserId: actor.userId ?? undefined, actorName: actor.displayName, targetUserId: target.id, eventType: action,
      severity: action === "RECOVERY_REQUESTED" || action.endsWith("_COMPLETED") ? "HIGH" : "WARN", ipAddress: meta?.ipAddress, userAgent: meta?.userAgent, metadata,
    });
  }
}
