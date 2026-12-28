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
import { hashPassword, meetsPasswordOnlyPolicy, sha256Hex, validatePasswordStrength } from "./crypto.util";
import { createRecoveryWithCode, endRecoveries, openRecovery, RECOVERY_KINDS, recoveryPath, usableRecoveryCodes, type RecoveryKind } from "./recovery-requests";
import { accountThrottleKeys, SignInThrottle } from "./sign-in-throttle";

type Target = Prisma.UserGetPayload<{ include: { participant: true; totpSecret: true } }>;

const conflict = (code: string, message: string) => new DomainException(HttpStatus.CONFLICT, code, message);
const invalidCode = () => new DomainException(HttpStatus.BAD_REQUEST, "INVALID_RESET_TOKEN", "The recovery code is invalid, expired, or already used.");

/**
 * Recovery of an account by its owner, started by an administrator (PD-IPA-08, PD-IPA-15). The
 * administrator hands over a one-time code, which alone opens nothing: the owner also proves who they
 * are with their authenticator app or a personal recovery code. Without such a factor there is no
 * recovery here. See docs/backend/security-and-threat-model.md#account-recovery.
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

  /** Starts a recovery, or replaces the code of the one before. */
  async issue(auth: AuthContext, dto: IssuePasswordResetDto, meta: RequestMeta) {
    const target = await this.target(auth, dto.userId);
    if (target.id === auth.userId) throw conflict("OWN_ACCOUNT_RECOVERY", "Change your own password and two-factor sign-in on your profile.");
    if (deriveAccountStatus(target) !== "ACTIVE" || target.participant.isArchived) throw conflict("ACCOUNT_NOT_ACTIVE", "Only an active account can be recovered.");
    if (!(await this.hasFactor(target))) {
      await this.record(auth, target, "RECOVERY_REFUSED", { reason: "NO_RECOVERY_FACTOR" }, meta);
      throw conflict("NO_RECOVERY_FACTOR", "The account has no recovery factor of its own, so nobody can prove that they are its owner.");
    }

    return this.prisma.atomic(async (tx) => {
      const current = await tx.user.findFirst({ where: { id: target.id, version: target.version, isActive: true, participant: { isArchived: false } }, select: { id: true } });
      if (!current) throw conflict("ACCOUNT_NOT_ACTIVE", "Account changed.");
      await this.expire(tx, target.id);
      const { code, expiresAt } = await createRecoveryWithCode(tx, { userId: target.id, kind: "PASSWORD", createdByUserId: auth.userId, fromServer: false });
      await this.record(auth, target, "PASSWORD_RESET_ISSUED", { expiresAt: expiresAt.toISOString() }, meta);
      await this.tell(tx, target, "notifications.recoveryCodeMade", { adminName: auth.displayName });
      return { userId: target.id, resetToken: code, expiresAt: expiresAt.toISOString(), resetPath: recoveryPath(code) };
    });
  }

  /** What an administrator sees: that something is open, never the code. */
  async status(auth: AuthContext, userId: string) {
    const target = await this.target(auth, userId);
    const open = await this.prisma.passwordResetToken.findFirst({ where: openRecovery(target.id), orderBy: { createdAt: "desc" } });
    return {
      userId: target.id, hasFactor: await this.hasFactor(target),
      recovery: open ? { requestedAt: open.createdAt.toISOString(), expiresAt: open.expiresAt.toISOString() } : null,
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
    if (!record || !(RECOVERY_KINDS as readonly string[]).includes(record.purpose) || record.usedAt || record.expiresAt <= now ||
      deriveAccountStatus(record.user) !== "ACTIVE" || record.user.participant.isArchived) throw invalidCode();

    const kind = record.purpose as RecoveryKind;
    const user = record.user;
    const totpEnabled = Boolean(user.totpSecret?.isEnabled);
    // Only the server command gets by without a factor, and only for an administrator who has none or gives them all up.
    const needsProof = !record.fromServer || (kind === "PASSWORD" && await this.hasFactor(user));
    if ((needsProof && !dto.totpCode && !dto.recoveryCode) || !dto.newPassword) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "RECOVERY_PROOF_REQUIRED", "More is needed to complete the recovery.", { details: { needsProof, totpEnabled } });
    }
    // Whoever has a two-factor code has not lost the app, and turns it off on the profile.
    if (dto.removeTotp && (dto.totpCode || !dto.recoveryCode)) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "RECOVERY_CODE_REQUIRED", "Turning off two-factor sign-in here takes a recovery code.");
    }
    const removesTotp = kind === "ALL" || Boolean(dto.removeTotp);
    validatePasswordStrength(dto.newPassword, {
      totpEnabled: totpEnabled && !removesTotp, minPasswordOnlyLength: policy.minPasswordOnlyLength, minPasswordWithTotpLength: policy.minPasswordWithTotpLength,
    });

    if (needsProof) {
      const attempt = await this.throttle.recovery(policy, user.id);
      const person = { userId: user.id, householdId: user.participant.householdId, displayName: user.participant.displayName };
      const proven = !attempt.blocked && (dto.totpCode
        ? totpEnabled && await this.auth.consumeTotpCode(user.id, user.totpSecret!.encryptedSecret, dto.totpCode)
        : await this.auth.consumeRecoveryCode(person, dto.recoveryCode!, meta, { alone: true }));
      if (!proven) {
        await this.securityEvents.record({
          householdId: user.participant.householdId, targetUserId: user.id, actorName: "anonymous", eventType: "RECOVERY_PROOF_FAILED", severity: attempt.tripped ? "HIGH" : "WARN",
          ipAddress: meta.ipAddress, userAgent: meta.userAgent,
        });
        throw new DomainException(HttpStatus.UNAUTHORIZED, "RECOVERY_PROOF_WRONG", "The code is wrong. After several failed attempts it is blocked for a while.");
      }
    }

    const passwordHash = await hashPassword(dto.newPassword);
    await this.prisma.atomic(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, tokenHash: record.tokenHash, usedAt: null, expiresAt: { gt: new Date() }, user: { version: user.version, isActive: true, participant: { isArchived: false } } },
        data: { usedAt: now, outcome: "COMPLETED" },
      });
      if (consumed.count !== 1) throw invalidCode();
      await endRecoveries(tx, user.id, "SUPERSEDED");
      await tx.user.update({
        where: { id: user.id },
        data: { version: { increment: 1 }, passwordHash, passwordMeetsPasswordOnlyPolicy: meetsPasswordOnlyPolicy(dto.newPassword!, policy.minPasswordOnlyLength) },
      });
      if (removesTotp) await tx.totpSecret.deleteMany({ where: { userId: user.id } });
      if (kind === "ALL") await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.authThrottle.deleteMany({ where: { key: { in: accountThrottleKeys(user.id) } } });
      const ended = await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
      const actor = { householdId: user.participant.householdId, userId: user.id, displayName: user.participant.displayName };
      const what = { proof: needsProof ? (dto.totpCode ? "TOTP" : "RECOVERY_CODE") : "SERVER", sessionsRevoked: ended.count };
      await this.record(actor, user, "PASSWORD_RESET_COMPLETED", what, meta);
      if (removesTotp && totpEnabled) await this.record(actor, user, "TOTP_RESET_COMPLETED", what, meta);
      await this.tell(tx, user, "notifications.recoveryCompleted", {});
    });
    return { reset: true, totpRemoved: removesTotp && totpEnabled, codesLeft: await this.prisma.recoveryCode.count({ where: usableRecoveryCodes(user.id) }) };
  }

  /** Closes what nobody used, so that the log says how each recovery ended. */
  async expireAll(): Promise<number> {
    return this.prisma.atomic((tx) => this.expire(tx));
  }

  private async expire(tx: Prisma.TransactionClient, userId?: string): Promise<number> {
    const now = new Date();
    const spent = await tx.passwordResetToken.findMany({
      where: { ...(userId ? { userId } : {}), purpose: { not: "ACTIVATION" }, usedAt: null, expiresAt: { lte: now } }, include: { user: { include: { participant: true } } }, take: 200,
    });
    for (const request of spent) {
      const ended = await tx.passwordResetToken.updateMany({ where: { id: request.id, usedAt: null }, data: { usedAt: now, outcome: "EXPIRED" } });
      if (ended.count) await this.record({ householdId: request.user.participant.householdId, userId: null, displayName: "system" }, request.user, "RECOVERY_EXPIRED", {});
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

  /** Something only the person has, that no administrator can make, read or replace. */
  private async hasFactor(user: { id: string; totpSecret: { isEnabled: boolean } | null }): Promise<boolean> {
    return Boolean(user.totpSecret?.isEnabled) || (await this.prisma.recoveryCode.count({ where: usableRecoveryCodes(user.id) })) > 0;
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
      severity: action.endsWith("_COMPLETED") ? "HIGH" : "WARN", ipAddress: meta?.ipAddress, userAgent: meta?.userAgent, metadata,
    });
  }
}
