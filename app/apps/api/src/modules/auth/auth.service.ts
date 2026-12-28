import { HttpStatus, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import * as OTPAuth from "otpauth";
import type { AuthContext } from "../../common/decorators";
import { DomainException, throwVersionConflict } from "../../common/errors";
import {
  deliverPendingParticipantNotifications,
  normalizeParticipantNames,
} from "../../common/names";
import { assertValidUsername, deriveAccountStatus } from "../../common/username";
import { applicationKeys } from "../../config/app-keys";
import { getEnv } from "../../config/env";
import { todayInTimeZone } from "../../domain/dates";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { BUILT_IN_ROLES } from "../authorization/authorization.service";
import { SecurityEventsService } from "../security/security-events.service";
import {
  invalidateAllSetupArtifacts,
  isInstallationInitialized,
} from "./activation.service";
import type {
  AcceptInvitationDto,
  ActivateAccountDto,
  AdminResetTotpDto,
  ChangePasswordDto,
  ConfirmPasswordResetDto,
  CreateInvitationDto,
  DisableTotpDto,
  IssuePasswordResetDto,
  LoginDto,
  ReauthenticateDto,
  SetupInitializeDto,
  UpdateAuthSecurityPolicyDto,
  VerifyTotpDto,
} from "./auth.dto";
import {
  encryptSecret,
  openSecret,
  generateRecoveryCodes,
  generateSecureToken,
  hashPassword,
  meetsPasswordOnlyPolicy,
  legacyRecoveryCodeHash,
  needsRehash,
  recoveryCodeHash,
  sha256Hex,
  validatePasswordStrength,
  verifyAgainstDummyPassword,
  verifyPassword,
} from "./crypto.util";
import { SignInBackoff } from "./sign-in-backoff";
import { APP_VERSION, API_CONTRACT, MIN_WEB_CONTRACT } from "../../common/version";

export const AUTH_POLICY_BOUNDS = {
  minPasswordOnlyLength: { min: 15, max: 64 },
  minPasswordWithTotpLength: { min: 8, max: 64 },
  maxFailedLoginAttempts: { min: 3, max: 20 },
  lockoutDurationMinutes: { min: 5, max: 1440 },
} as const;

export interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface SessionTokensResult {
  rawSessionToken: string;
  rawCsrfToken: string;
  sessionId: string;
  expiresAt: Date;
  rememberMe: boolean;
}

@Injectable()
export class AuthService {
  private readonly backoff = new SignInBackoff();

  constructor(
    private readonly prisma: PrismaService,
    private readonly securityEvents: SecurityEventsService,
    private readonly audit: AuditService,
  ) {}

  private validateIanaTimeZone(tz: string): string {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return tz;
    } catch {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_TIME_ZONE",
        `Invalid IANA time zone: ${tz}`,
      );
    }
  }

  private currentPeriodKey(timeZone: string): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(new Date());
    const year = parts.find((p) => p.type === "year")?.value ?? "2026";
    const month = parts.find((p) => p.type === "month")?.value ?? "01";
    return `${year}-${month}`;
  }

  async getSetupStatus() {
    const household = await this.prisma.household.findFirst({
      include: { settings: true },
    });
    return {
      initialized: Boolean(household?.settings?.setupCompletedAt),
      version: APP_VERSION,
      apiContract: API_CONTRACT,
      minimumWebContract: MIN_WEB_CONTRACT,
    };
  }

  /**
   * PD-14: Application/identity-scoped authentication security policy (never per-household).
   */
  async getAuthSecurityPolicy() {
    const existing = await this.prisma.authSecurityPolicy.findUnique({
      where: { id: "default" },
    });
    if (existing) return existing;
    return this.prisma.authSecurityPolicy.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        minPasswordOnlyLength: 15,
        minPasswordWithTotpLength: 8,
        maxFailedLoginAttempts: 5,
        lockoutDurationMinutes: 15,
      },
      update: {},
    });
  }

  async getAuthSecurityPolicyForClient() {
    const policy = await this.getAuthSecurityPolicy();
    return {
      ...policy,
      bounds: AUTH_POLICY_BOUNDS,
    };
  }

  async updateAuthSecurityPolicy(
    auth: AuthContext,
    dto: UpdateAuthSecurityPolicyDto,
    meta: RequestMeta,
  ) {
    if (!auth.isAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Only administrators may modify the authentication security policy.",
      );
    }
    const existing = await this.getAuthSecurityPolicy();
    if (existing.version !== dto.version) {
      throwVersionConflict(existing.version, "AuthSecurityPolicy");
    }

    const nextMinPasswordOnly = dto.minPasswordOnlyLength ?? existing.minPasswordOnlyLength;
    const nextMinWithTotp = dto.minPasswordWithTotpLength ?? existing.minPasswordWithTotpLength;
    const nextMaxAttempts = dto.maxFailedLoginAttempts ?? existing.maxFailedLoginAttempts;
    const nextLockoutMins = dto.lockoutDurationMinutes ?? existing.lockoutDurationMinutes;

    if (nextMinWithTotp > nextMinPasswordOnly) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_POLICY_BOUNDS",
        "minPasswordWithTotpLength cannot exceed minPasswordOnlyLength.",
      );
    }

    const updated = await this.prisma.atomic(async (tx) => {
      const updated = await tx.authSecurityPolicy.update({
        where: { id: "default" },
        data: {
          minPasswordOnlyLength: nextMinPasswordOnly,
          minPasswordWithTotpLength: nextMinWithTotp,
          maxFailedLoginAttempts: nextMaxAttempts,
          lockoutDurationMinutes: nextLockoutMins,
          updatedByUserId: auth.userId,
          version: { increment: 1 },
        },
      });

      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        eventType: "AUTH_SECURITY_POLICY_UPDATED",
        severity: "HIGH",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: {
          before: {
            minPasswordOnlyLength: existing.minPasswordOnlyLength,
            minPasswordWithTotpLength: existing.minPasswordWithTotpLength,
            maxFailedLoginAttempts: existing.maxFailedLoginAttempts,
            lockoutDurationMinutes: existing.lockoutDurationMinutes,
          },
          after: {
            minPasswordOnlyLength: updated.minPasswordOnlyLength,
            minPasswordWithTotpLength: updated.minPasswordWithTotpLength,
            maxFailedLoginAttempts: updated.maxFailedLoginAttempts,
            lockoutDurationMinutes: updated.lockoutDurationMinutes,
          },
        },
      });

      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "settings",
        entityType: "auth_security_policy",
        entityId: updated.id,
        action: "UPDATE",
        subject: "Authentication security policy",
        before: existing,
        after: updated,
      });
      return updated;
    });

    return {
      ...updated,
      bounds: AUTH_POLICY_BOUNDS,
    };
  }

  /**
   * PD-14: Atomically increments failedLoginCount inside a DB transaction so concurrent
   * authentication requests or stage switches cannot bypass the lockout threshold.
   */
  private async recordFailedAuthAttempt(
    userId: string,
    householdId: string,
    displayName: string,
    stageEventType: "LOGIN_FAILED" | "TOTP_VERIFICATION_FAILED" | "RECOVERY_CODE_FAILED" | "REAUTH_FAILED",
    meta: RequestMeta,
  ): Promise<{ failedAttempts: number; isLocked: boolean }> {
    const policy = await this.getAuthSecurityPolicy();
    const now = new Date();

    const { failedAttempts, isLocked } = await this.prisma.$transaction(async (tx) => {
      // A lock that has ended gives all attempts back; otherwise one mistake would lock again.
      await tx.user.updateMany({ where: { id: userId, lockedUntil: { lte: now } }, data: { failedLoginCount: 0, lockedUntil: null } });
      const incremented = await tx.user.update({
        where: { id: userId },
        data: { failedLoginCount: { increment: 1 } },
        select: { failedLoginCount: true },
      });
      const shouldLock = incremented.failedLoginCount >= policy.maxFailedLoginAttempts;
      if (shouldLock) {
        await tx.user.update({
          where: { id: userId },
          data: {
            lockedUntil: new Date(now.getTime() + policy.lockoutDurationMinutes * 60 * 1000),
          },
        });
      }
      return { failedAttempts: incremented.failedLoginCount, isLocked: shouldLock };
    });

    await this.securityEvents.record({
      householdId,
      targetUserId: userId,
      actorName: displayName,
      eventType: isLocked ? "ACCOUNT_LOCKED" : stageEventType,
      severity: isLocked ? "HIGH" : "WARN",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        failedAttempts,
        threshold: policy.maxFailedLoginAttempts,
        lockoutDurationMinutes: policy.lockoutDurationMinutes,
      },
    });

    return { failedAttempts, isLocked };
  }

  async initializeSetup(dto: SetupInitializeDto, meta: RequestMeta) {
    const validatedAdminUsername = assertValidUsername(dto.adminUsername);
    const policy = await this.getAuthSecurityPolicy();
    validatePasswordStrength(dto.adminPassword, {
      totpEnabled: false,
      minPasswordOnlyLength: policy.minPasswordOnlyLength,
      minPasswordWithTotpLength: policy.minPasswordWithTotpLength,
    });
    const timeZone = this.validateIanaTimeZone(dto.timeZone ?? "Europe/Oslo");
    const currencySymbol = dto.currencySymbol ?? "kr";
    const language = dto.language ?? "nb";
    const initialPeriodKey = dto.initialPeriodKey ?? this.currentPeriodKey(timeZone);

    if (await isInstallationInitialized(this.prisma)) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "ALREADY_INITIALIZED",
        "Application has already been initialized.",
      );
    }

    const passwordHash = await hashPassword(dto.adminPassword);
    const todayIso = todayInTimeZone(timeZone);

    let created;
    try {
      created = await this.prisma.atomic(async (tx) => {
        if (await isInstallationInitialized(tx)) {
          throw new DomainException(
            HttpStatus.CONFLICT,
            "ALREADY_INITIALIZED",
            "Application has already been initialized.",
          );
        }

        const household = await tx.household.create({
          data: { name: dto.householdName.trim() },
        });

        // Singleton DB lock guarantees at most one concurrent initialization can ever succeed
        await tx.installationState.create({
          data: {
            id: "singleton",
            householdId: household.id,
          },
        });

      const settings = await tx.householdSettings.create({
        data: {
          // PD-16: new installations seal their backups; a missing key fails loudly.
          backupEncryptionEnabled: true,
          householdId: household.id,
          currencySymbol,
          timeZone,
          defaultLanguage: language,
          setupCompletedAt: new Date(),
        },
      });

      // Seed built-in roles & grants
      const roleMap = new Map<string, string>();
      for (const roleSeed of BUILT_IN_ROLES) {
        const role = await tx.role.create({
          data: {
            householdId: household.id,
            key: roleSeed.key,
            name: roleSeed.name,
            description: roleSeed.description,
            isSystem: true,
            grants: {
              create: roleSeed.grants.map((g) => ({
                module: g.module,
                action: g.action,
                scopeType: g.scopeType,
                effect: g.effect ?? "ALLOW",
              })),
            },
          },
        });
        roleMap.set(roleSeed.key, role.id);
      }

      const adminNames = normalizeParticipantNames({
        firstName: dto.adminFirstName,
        middleName: dto.adminMiddleName,
        lastName: dto.adminLastName,
        displayName: dto.adminDisplayName,
      });

      const participant = await tx.participant.create({
        data: {
          householdId: household.id,
          displayName: adminNames.displayName,
          firstName: adminNames.firstName,
          middleName: adminNames.middleName,
          lastName: adminNames.lastName,
          designatedRoleKey: "admin",
        },
      });

      const user = await tx.user.create({
        data: {
          participantId: participant.id,
          username: validatedAdminUsername.username,
          usernameNorm: validatedAdminUsername.usernameNorm,
          email: dto.adminEmail?.trim() ?? null,
          emailNorm: dto.adminEmail ? dto.adminEmail.trim().toLowerCase() : null,
          passwordHash,
          isActive: true,
        },
      });

      await tx.userPreferences.create({
        data: {
          userId: user.id,
          language,
          locale: language === "nb" ? "nb-NO" : "en-GB",
        },
      });

      await tx.userRole.create({
        data: {
          userId: user.id,
          roleId: roleMap.get("admin")!,
          assignedByUserId: user.id,
        },
      });

      // Default allocation rules
      const equalRule = await tx.allocationRule.create({
        data: {
          householdId: household.id,
          name: language === "nb" ? "Lik fordeling" : "Equal split",
          scopeType: "GENERAL",
          versions: {
            create: {
              versionNumber: 1,
              effectiveFrom: todayIso,
              method: "EQUAL",
              createdByUserId: user.id,
              createdByName: participant.displayName,
            },
          },
        },
      });

      await tx.allocationRule.create({
        data: {
          householdId: household.id,
          name: language === "nb" ? "Inntektsbasert" : "Income ratio",
          scopeType: "GENERAL",
          versions: {
            create: {
              versionNumber: 1,
              effectiveFrom: todayIso,
              method: "INCOME",
              createdByUserId: user.id,
              createdByName: participant.displayName,
            },
          },
        },
      });

      // Default private group for admin + shared household group
      const privateGroup = await tx.financialGroup.create({
        data: {
          householdId: household.id,
          name: `${participant.displayName} – ${language === "nb" ? "privat" : "private"}`,
          type: "PRIVATE",
          ownerParticipantId: participant.id,
          defaultAllocationRuleId: equalRule.id,
          memberships: {
            create: {
              participantId: participant.id,
              role: "MANAGER",
              status: "ACTIVE",
              displayNameSnapshot: participant.displayName,
              validFrom: todayIso,
            },
          },
        },
      });

      const sharedGroup = await tx.financialGroup.create({
        data: {
          householdId: household.id,
          name: dto.householdName.trim(),
          type: "SHARED",
          defaultAllocationRuleId: equalRule.id,
          memberships: {
            create: {
              participantId: participant.id,
              role: "MANAGER",
              status: "ACTIVE",
              displayNameSnapshot: participant.displayName,
              validFrom: todayIso,
            },
          },
        },
      });

      // Seed baseline presentation payment methods (FR-031)
      const defaultMethods = [
        { name: "eFaktura", icon: "receipt", color: "#487b69" },
        { name: "AvtaleGiro", icon: "repeat", color: "#4b7196" },
        { name: "Vipps", icon: "smartphone", color: "#a65d46" },
        { name: "Bankkort", icon: "credit-card", color: "#6c6299" },
        { name: "Bankbetaling", icon: "landmark", color: "#596c78" },
      ];
      for (const m of defaultMethods) {
        await tx.paymentMethod.create({
          data: {
            householdId: household.id,
            name: m.name,
            artworkKind: "icon",
            artworkValue: m.icon,
            artworkColor: m.color,
          },
        });
      }

      // Open initial active period
      const period = await tx.period.create({
        data: {
          householdId: household.id,
          periodKey: initialPeriodKey,
          status: "OPEN",
          openedByUserId: user.id,
        },
      });

      // Atomically invalidate all setup activation codes and restricted setup sessions
      await invalidateAllSetupArtifacts(tx);

      const created = { household, settings, participant, user, privateGroup, sharedGroup, period };

      await this.securityEvents.record({
        householdId: created.household.id,
        actorUserId: created.user.id,
        actorName: created.participant.displayName,
        eventType: "SETUP_INITIALIZED",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { householdId: created.household.id },
      });

      await this.audit.record({
        householdId: created.household.id,
        actorUserId: created.user.id,
        actorName: created.participant.displayName,
        module: "setup",
        entityType: "household",
        entityId: created.household.id,
        action: "CREATE",
        subject: created.household.name,
      });
      return created;
    });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "ALREADY_INITIALIZED",
          "Application has already been initialized.",
        );
      }
      throw err;
    }

    const tokens = await this.createSession(
      created.user,
      created.settings.sessionDurationMinutes,
      created.settings.rememberMeDays,
      false,
      meta,
      "Initial setup",
    );


    return {
      household: created.household,
      settings: created.settings,
      user: {
        id: created.user.id,
        participantId: created.participant.id,
        username: created.user.username,
        email: created.user.email,
        displayName: created.participant.displayName,
        roles: ["admin"],
      },
      sharedGroupId: created.sharedGroup.id,
      privateGroupId: created.privateGroup.id,
      activePeriodKey: created.period.periodKey,
      tokens,
    };
  }

  private async createSession(
    user: { id: string; version: number },
    sessionDurationMinutes: number,
    rememberMeDays: number,
    rememberMe: boolean,
    meta: RequestMeta,
    deviceLabel?: string,
  ): Promise<SessionTokensResult> {
    const rawSessionToken = generateSecureToken(32);
    const rawCsrfToken = generateSecureToken(24);
    const now = new Date();
    const durationMs = rememberMe
      ? rememberMeDays * 24 * 60 * 60 * 1000
      : sessionDurationMinutes * 60 * 1000;
    const expiresAt = new Date(now.getTime() + durationMs);

    const userId = user.id;
    // Password verification runs outside SQLite's write lock. Do not mint a
    // session if credentials or account state changed during verification.
    const session = await this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findFirst({
        where: { id: userId, version: user.version, isActive: true, participant: { isArchived: false } },
        select: { id: true },
      });
      if (!current) {
        throw new DomainException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "Account changed. Sign in again.");
      }
      return tx.session.create({
        data: {
          userId,
          tokenHash: sha256Hex(rawSessionToken),
          csrfTokenHash: sha256Hex(rawCsrfToken),
          rememberMe,
          deviceLabel: deviceLabel ?? null,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent?.slice(0, 256) ?? null,
          expiresAt,
          reauthenticatedAt: now,
        },
      });
    });

    return {
      rawSessionToken,
      rawCsrfToken,
      sessionId: session.id,
      expiresAt,
      rememberMe,
    };
  }

  /** Accepts a code once: the same or an earlier 30-second step is refused afterwards. */
  private async consumeTotpCode(userId: string, encryptedSecret: string, code: string): Promise<boolean> {
    const env = getEnv();
    const { plaintext: base32 } = openSecret(encryptedSecret, applicationKeys(env));
    const totp = new OTPAuth.TOTP({
      issuer: "Kost",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(base32),
    });
    const now = Date.now();
    const delta = totp.validate({ token: code.trim(), window: 1, timestamp: now });
    if (delta === null) return false;
    const step = Math.floor(now / 30_000) + delta;
    // One conditional write, so two requests carrying the same code cannot both pass.
    const claimed = await this.prisma.totpSecret.updateMany({
      where: { userId, OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }] },
      data: { lastUsedStep: step },
    });
    return claimed.count === 1;
  }

  /** The one answer to every refused sign-in, so that it does not say whether an account exists or is locked. */
  private signInRefused() {
    return new DomainException(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS",
      "Invalid username, email, or password. After several failed attempts, sign-in is blocked for a while.");
  }

  async login(dto: LoginDto, meta: RequestMeta) {
    const normalized = dto.identifier.trim().toLowerCase();
    // A password reset, also from the command line, changes the version and so ends the wait.
    const account = await this.prisma.user.findFirst({ where: { OR: [{ usernameNorm: normalized }, { emailNorm: normalized }] }, select: { version: true } });
    const origin = `${meta.ipAddress ?? ""}|${normalized}|${account?.version ?? ""}`;
    if (this.backoff.isWaiting(origin)) {
      await verifyAgainstDummyPassword(dto.password);
      throw this.signInRefused();
    }
    try {
      const result = await this.signIn(dto, normalized, meta);
      this.backoff.succeeded(origin);
      return result;
    } catch (error) {
      if (error instanceof DomainException && ["INVALID_CREDENTIALS", "INVALID_TOTP_CODE", "ACCOUNT_LOCKED"].includes(error.code)) {
        const { maxFailedLoginAttempts, lockoutDurationMinutes } = await this.getAuthSecurityPolicy();
        this.backoff.failed(origin, maxFailedLoginAttempts, lockoutDurationMinutes * 60_000);
      }
      throw error;
    }
  }

  private async signIn(dto: LoginDto, normalized: string, meta: RequestMeta) {
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ usernameNorm: normalized }, { emailNorm: normalized }],
      },
      include: {
        participant: {
          include: { household: { include: { settings: true } } },
        },
        userRoles: { include: { role: true } },
        totpSecret: true,
      },
    });

    if (!user) {
      await verifyAgainstDummyPassword(dto.password);
      await this.securityEvents.record({
        actorName: "anonymous",
        eventType: "LOGIN_FAILED",
        severity: "WARN",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { reason: "INVALID_CREDENTIALS" },
      });
      throw this.signInRefused();
    }

    const householdId = user.participant.householdId;
    const now = new Date();

    if (!user.isActive || user.participant.isArchived) {
      await verifyAgainstDummyPassword(dto.password);
      await this.securityEvents.record({
        householdId,
        targetUserId: user.id,
        actorName: user.participant.displayName,
        eventType: "LOGIN_FAILED_INACTIVE",
        severity: "WARN",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw this.signInRefused();
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      await verifyAgainstDummyPassword(dto.password);
      await this.securityEvents.record({
        householdId,
        targetUserId: user.id,
        actorName: user.participant.displayName,
        eventType: "LOGIN_BLOCKED_LOCKED",
        severity: "WARN",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw this.signInRefused();
    }

    const validPassword = await verifyPassword(dto.password, user.passwordHash);
    if (!validPassword) {
      await this.recordFailedAuthAttempt(
        user.id,
        householdId,
        user.participant.displayName,
        "LOGIN_FAILED",
        meta,
      );
      throw this.signInRefused();
    }

    // Two-factor authentication check
    if (user.totpSecret?.isEnabled) {
      let secondFactorVerified = false;
      let attemptedRecoveryCode = false;
      if (dto.totpCode) {
        secondFactorVerified = await this.consumeTotpCode(
          user.id,
          user.totpSecret.encryptedSecret,
          dto.totpCode,
        );
      } else if (dto.recoveryCode) {
        attemptedRecoveryCode = true;
        const consumed = await this.prisma.recoveryCode.updateMany({
          where: { userId: user.id, usedAt: null, codeHash: { in: [await recoveryCodeHash(user.id, dto.recoveryCode), legacyRecoveryCodeHash(user.id, dto.recoveryCode)] } },
          data: { usedAt: now },
        });
        if (consumed.count === 1) {
          secondFactorVerified = true;
          await this.securityEvents.record({
            householdId,
            actorUserId: user.id,
            actorName: user.participant.displayName,
            eventType: "RECOVERY_CODE_USED",
            severity: "WARN",
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          });
        }
      } else {
        throw new DomainException(
          HttpStatus.UNAUTHORIZED,
          "TOTP_REQUIRED",
          "Two-factor authentication code is required.",
        );
      }

      if (!secondFactorVerified) {
        const { isLocked } = await this.recordFailedAuthAttempt(
          user.id,
          householdId,
          user.participant.displayName,
          attemptedRecoveryCode ? "RECOVERY_CODE_FAILED" : "TOTP_VERIFICATION_FAILED",
          meta,
        );
        if (isLocked) {
          throw new DomainException(
            HttpStatus.TOO_MANY_REQUESTS,
            "ACCOUNT_LOCKED",
            "Account is temporarily locked due to repeated failed verification attempts.",
          );
        }
        throw new DomainException(
          HttpStatus.UNAUTHORIZED,
          "INVALID_TOTP_CODE",
          "Invalid two-factor authentication or recovery code.",
        );
      }
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: now,
      },
    });
    if (needsRehash(user.passwordHash)) {
      const passwordHash = await hashPassword(dto.password);
      await this.prisma.user.updateMany({ where: { id: user.id, passwordHash: user.passwordHash }, data: { passwordHash } });
    }

    const settings = user.participant.household.settings;
    const tokens = await this.createSession(
      user,
      settings?.sessionDurationMinutes ?? 480,
      settings?.rememberMeDays ?? 30,
      Boolean(dto.rememberMe),
      meta,
      dto.deviceLabel,
    );

    await this.securityEvents.record({
      householdId,
      actorUserId: user.id,
      actorName: user.participant.displayName,
      eventType: "LOGIN_SUCCESS",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { sessionId: tokens.sessionId, rememberMe: Boolean(dto.rememberMe) },
    });

    return {
      user: {
        id: user.id,
        participantId: user.participantId,
        username: user.username,
        email: user.email,
        displayName: user.participant.displayName,
        roles: user.userRoles.map((ur) => ur.role.key),
        totpEnabled: Boolean(user.totpSecret?.isEnabled),
      },
      tokens,
    };
  }

  async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    await this.prisma.session.update({
      where: { id: auth.sessionId },
      data: { revokedAt: new Date() },
    });
    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "LOGOUT",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { sessionId: auth.sessionId },
    });
  }

  async logoutAll(auth: AuthContext, meta: RequestMeta): Promise<{ revokedCount: number }> {
    const result = await this.prisma.session.updateMany({
      where: { userId: auth.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "LOGOUT_ALL",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { revokedCount: result.count },
    });
    return { revokedCount: result.count };
  }

  async getMe(auth: AuthContext) {
    const user = await this.prisma.user.findUnique({
      where: { id: auth.userId },
      include: {
        participant: {
          include: { household: { include: { settings: true } } },
        },
        preferences: true,
        totpSecret: { select: { isEnabled: true, verifiedAt: true } },
        userRoles: { include: { role: { select: { id: true, key: true, name: true } } } },
      },
    });
    if (!user) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    return {
      id: user.id,
      participantId: user.participantId,
      username: user.username,
      email: user.email,
      displayName: user.participant.displayName,
      firstName: user.participant.firstName,
      middleName: user.participant.middleName,
      lastName: user.participant.lastName,
      roles: user.userRoles.map((ur) => ur.role),
      totpEnabled: Boolean(user.totpSecret?.isEnabled),
      preferences: user.preferences,
      household: {
        id: user.participant.household.id,
        name: user.participant.household.name,
        currencySymbol: user.participant.household.settings?.currencySymbol ?? "kr",
        timeZone: user.participant.household.settings?.timeZone ?? "Europe/Oslo",
      },
      sessionId: auth.sessionId,
      reauthenticatedAt: auth.reauthenticatedAt,
    };
  }

  /** Asks a signed-in person for the password again. Guesses count as they do when signing in. */
  private async confirmPassword(auth: AuthContext, user: { passwordHash: string; lockedUntil: Date | null }, password: string, meta: RequestMeta): Promise<boolean> {
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await verifyAgainstDummyPassword(password);
      return false;
    }
    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) await this.failedConfirmation(auth, meta);
    return ok;
  }

  /** The session that used up the attempts ends, in case somebody else has it. */
  private async failedConfirmation(auth: AuthContext, meta: RequestMeta) {
    const { isLocked } = await this.recordFailedAuthAttempt(auth.userId, auth.householdId, auth.displayName, "REAUTH_FAILED", meta);
    if (isLocked) await this.prisma.session.updateMany({ where: { id: auth.sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async reauthenticate(
    auth: AuthContext,
    dto: ReauthenticateDto,
    meta: RequestMeta,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: auth.userId },
      include: { totpSecret: true },
    });
    if (!user) {
      throw new DomainException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "User not found.");
    }

    const ok = await this.confirmPassword(auth, user, dto.password, meta);
    if (!ok) {
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        "INVALID_CREDENTIALS",
        "Password verification failed.",
      );
    }

    if (user.totpSecret?.isEnabled) {
      if (
        !dto.totpCode ||
        !(await this.consumeTotpCode(user.id, user.totpSecret.encryptedSecret, dto.totpCode))
      ) {
        if (dto.totpCode) await this.failedConfirmation(auth, meta);
        throw new DomainException(
          HttpStatus.UNAUTHORIZED,
          "INVALID_TOTP_CODE",
          "Valid TOTP code is required for re-authentication.",
        );
      }
    }

    const now = new Date();
    await this.prisma.session.update({
      where: { id: auth.sessionId },
      data: { reauthenticatedAt: now },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "REAUTH_SUCCESS",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { reauthenticatedAt: now.toISOString() };
  }

  async changePassword(
    auth: AuthContext,
    dto: ChangePasswordDto,
    meta: RequestMeta,
  ) {
    const [user, policy] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: auth.userId },
        include: { totpSecret: true },
      }),
      this.getAuthSecurityPolicy(),
    ]);
    if (!user) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    const totpEnabled = Boolean(user.totpSecret?.isEnabled);
    validatePasswordStrength(dto.newPassword, {
      totpEnabled,
      minPasswordOnlyLength: policy.minPasswordOnlyLength,
      minPasswordWithTotpLength: policy.minPasswordWithTotpLength,
    });
    const ok = await this.confirmPassword(auth, user, dto.currentPassword, meta);
    if (!ok) {
      throw new DomainException(
        HttpStatus.UNAUTHORIZED,
        "INVALID_CREDENTIALS",
        "Current password is incorrect.",
      );
    }

    const newHash = await hashPassword(dto.newPassword);
    const meetsPwOnly = meetsPasswordOnlyPolicy(dto.newPassword, policy.minPasswordOnlyLength);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: auth.userId, version: user.version, isActive: true },
        data: {
          passwordHash: newHash,
          passwordMeetsPasswordOnlyPolicy: meetsPwOnly,
          version: { increment: 1 },
        },
      }),
      this.prisma.passwordResetToken.updateMany({
        where: { userId: auth.userId, usedAt: null },
        data: { usedAt: new Date() },
      }),
      // Revoke all other sessions on password change
      this.prisma.session.updateMany({
        where: { userId: auth.userId, id: { not: auth.sessionId }, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "PASSWORD_CHANGED",
      severity: "INFO",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { changed: true };
  }

  async issuePasswordReset(
    auth: AuthContext,
    dto: IssuePasswordResetDto,
    meta: RequestMeta,
  ) {
    if (!auth.isAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Only administrators can issue password reset tokens.",
      );
    }
    const target = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      include: { participant: true },
    });
    if (!target || target.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    if (deriveAccountStatus(target) !== "ACTIVE") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "ACCOUNT_NOT_ACTIVE",
        "Password reset tokens can only be issued for active user accounts.",
      );
    }

    const now = new Date();
    const rawToken = generateSecureToken(32);
    const expiresAt = new Date(now.getTime() + (dto.expiresInMinutes ?? 30) * 60 * 1000);

    await this.prisma.atomic(async (tx) => {
      const active = await tx.user.findFirst({
        where: { id: target.id, version: target.version, isActive: true, participant: { isArchived: false } },
        select: { id: true },
      });
      if (!active) throw new DomainException(HttpStatus.CONFLICT, "ACCOUNT_NOT_ACTIVE", "Account changed.");
      await tx.passwordResetToken.updateMany({
        where: { userId: target.id, usedAt: null },
        data: { usedAt: now },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: target.id,
          tokenHash: sha256Hex(rawToken),
          expiresAt,
          createdByUserId: auth.userId,
        },
      });

      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "users",
        entityType: "user",
        entityId: target.id,
        action: "ISSUE_PASSWORD_RESET",
        subject: target.participant.displayName,
        after: {
          userId: target.id,
          participantId: target.participantId,
          expiresAt: expiresAt.toISOString(),
        },
      });

      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        targetUserId: target.id,
        eventType: "PASSWORD_RESET_ISSUED",
        severity: "WARN",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: {
          userId: target.id,
          participantId: target.participantId,
          expiresAt: expiresAt.toISOString(),
        },
      });
    });

    return {
      userId: target.id,
      resetToken: rawToken,
      expiresAt: expiresAt.toISOString(),
      resetPath: `/#/reset-password?token=${encodeURIComponent(rawToken)}`,
    };
  }

  async confirmPasswordReset(dto: ConfirmPasswordResetDto, meta: RequestMeta) {
    const tokenHash = sha256Hex(dto.token.trim());
    const [record, policy] = await Promise.all([
      this.prisma.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: { include: { participant: true, totpSecret: true } } },
      }),
      this.getAuthSecurityPolicy(),
    ]);

    const now = new Date();
    if (
      !record ||
      record.usedAt !== null ||
      record.expiresAt <= now ||
      deriveAccountStatus(record.user) !== "ACTIVE" ||
      record.user.participant.isArchived
    ) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_RESET_TOKEN",
        "Password reset token is invalid or expired.",
      );
    }

    const totpEnabled = Boolean(record.user.totpSecret?.isEnabled);
    validatePasswordStrength(dto.newPassword, {
      totpEnabled,
      minPasswordOnlyLength: policy.minPasswordOnlyLength,
      minPasswordWithTotpLength: policy.minPasswordWithTotpLength,
    });

    const newHash = await hashPassword(dto.newPassword);
    const meetsPwOnly = meetsPasswordOnlyPolicy(dto.newPassword, policy.minPasswordOnlyLength);
    await this.prisma.atomic(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: {
          id: record.id,
          usedAt: null,
          expiresAt: { gt: new Date() },
          user: {
            version: record.user.version,
            isActive: true,
            participant: { isArchived: false },
          },
        },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "INVALID_RESET_TOKEN",
          "Password reset token is invalid or expired.",
        );
      }
      await tx.user.update({
        where: { id: record.userId },
        data: {
          passwordHash: newHash,
          passwordMeetsPasswordOnlyPolicy: meetsPwOnly,
          failedLoginCount: 0,
          lockedUntil: null,
          version: { increment: 1 },
        },
      });
      await tx.session.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: now },
      });

      await this.audit.record({
        householdId: record.user.participant.householdId,
        actorUserId: record.userId,
        actorName: record.user.participant.displayName,
        module: "users",
        entityType: "user",
        entityId: record.userId,
        action: "PASSWORD_RESET_COMPLETED",
        subject: record.user.participant.displayName,
        after: { userId: record.userId, participantId: record.user.participantId },
      });

      await this.securityEvents.record({
        householdId: record.user.participant.householdId,
        targetUserId: record.userId,
        actorName: record.user.participant.displayName,
        eventType: "PASSWORD_RESET_COMPLETED",
        severity: "WARN",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });

    return { reset: true };
  }

  async activateAccount(dto: ActivateAccountDto, meta: RequestMeta) {
    const tokenHash = sha256Hex(dto.token.trim());
    const [record, policy] = await Promise.all([
      this.prisma.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: { include: { participant: true } } },
      }),
      this.getAuthSecurityPolicy(),
    ]);

    const now = new Date();
    if (
      !record ||
      record.usedAt !== null ||
      record.expiresAt <= now ||
      deriveAccountStatus(record.user) !== "PENDING_ACTIVATION" ||
      record.user.participant.isArchived
    ) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_ACTIVATION_TOKEN",
        "Activation link or token is invalid, expired, or has already been used.",
      );
    }

    validatePasswordStrength(dto.newPassword, {
      totpEnabled: false,
      minPasswordOnlyLength: policy.minPasswordOnlyLength,
      minPasswordWithTotpLength: policy.minPasswordWithTotpLength,
    });

    const newHash = await hashPassword(dto.newPassword);
    const meetsPwOnly = meetsPasswordOnlyPolicy(dto.newPassword, policy.minPasswordOnlyLength);

    await this.prisma.atomic(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: {
          id: record.id,
          usedAt: null,
          expiresAt: { gt: new Date() },
          user: {
            version: record.user.version,
            isActive: false,
            deactivatedAt: null,
            participant: { isArchived: false },
          },
        },
        data: { usedAt: now },
      });
      if (consumed.count !== 1) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "INVALID_ACTIVATION_TOKEN",
          "Activation link or token is invalid, expired, or has already been used.",
        );
      }

      // Mark any other pending tokens for this account as used as well.
      await tx.passwordResetToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now },
      });

      await tx.user.update({
        where: { id: record.userId },
        data: {
          passwordHash: newHash,
          passwordMeetsPasswordOnlyPolicy: meetsPwOnly,
          isActive: true,
          deactivatedAt: null,
          failedLoginCount: 0,
          lockedUntil: null,
          version: { increment: 1 },
        },
      });

      await deliverPendingParticipantNotifications(
        tx,
        record.user.participantId,
        record.userId,
      );

      await this.audit.record({
        householdId: record.user.participant.householdId,
        actorUserId: record.userId,
        actorName: record.user.participant.displayName,
        module: "users",
        entityType: "user",
        entityId: record.userId,
        action: "ACTIVATE_ACCOUNT",
        subject: record.user.participant.displayName,
        after: {
          userId: record.userId,
          participantId: record.user.participantId,
          username: record.user.username,
          accountStatus: "ACTIVE",
        },
      });

      await this.securityEvents.record({
        householdId: record.user.participant.householdId,
        actorUserId: record.userId,
        targetUserId: record.userId,
        actorName: record.user.participant.displayName,
        eventType: "ACCOUNT_ACTIVATED",
        severity: "INFO",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: {
          userId: record.userId,
          participantId: record.user.participantId,
        },
      });
    });

    return {
      activated: true,
      userId: record.userId,
      username: record.user.username,
    };
  }

  async adminResetTotp(
    auth: AuthContext,
    userId: string,
    dto: AdminResetTotpDto,
    meta: RequestMeta,
  ) {
    if (!auth.isAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Only administrators can reset another user's two-factor authentication.",
      );
    }
    if (!dto.confirmReset) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "CONFIRMATION_REQUIRED",
        "Explicit confirmation is required before resetting two-factor authentication.",
      );
    }

    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { participant: true, totpSecret: true },
    });
    if (!target || target.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    if (!target.isActive || target.participant.isArchived) {
      throw new DomainException(HttpStatus.CONFLICT, "ACCOUNT_NOT_ACTIVE", "Account is not active.");
    }
    if (!target.totpSecret?.isEnabled) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "TOTP_NOT_ENABLED",
        "Two-factor authentication is not enabled for this user.",
      );
    }

    const now = new Date();
    // PD-14 safeguard: If the account's password was shorter than the password-only policy
    // (only allowed because TOTP was enabled), rotate to an unguessable hash and issue a
    // one-time password reset token so removing TOTP never weakens password policy.
    const passwordResetRequired = !target.passwordMeetsPasswordOnlyPolicy;
    const rawResetToken = passwordResetRequired ? generateSecureToken(32) : null;
    const resetExpiresAt = passwordResetRequired
      ? new Date(now.getTime() + 24 * 3600 * 1000)
      : null;
    const replacementHash = passwordResetRequired
      ? await hashPassword(generateSecureToken(32))
      : null;

    const sessionsRevokedCount = await this.prisma.atomic(async (tx) => {
      await tx.user.update({
        where: { id: userId, version: target.version, isActive: true },
        data: { version: { increment: 1 }, ...(replacementHash ? { passwordHash: replacementHash } : {}) },
      });
      await tx.passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.totpSecret.deleteMany({ where: { userId } });
      await tx.recoveryCode.deleteMany({ where: { userId } });
      const revoked = await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      if (passwordResetRequired && replacementHash && rawResetToken && resetExpiresAt) {
        await tx.passwordResetToken.create({
          data: {
            userId,
            tokenHash: sha256Hex(rawResetToken),
            expiresAt: resetExpiresAt,
            createdByUserId: auth.userId,
          },
        });
      }
      const sessionsRevokedCount = revoked.count;

      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "users",
        entityType: "user",
        entityId: target.id,
        action: "RESET_TOTP",
        subject: target.participant.displayName,
        reason: dto.reason?.trim() || undefined,
        after: {
          userId: target.id,
          participantId: target.participantId,
          totpEnabled: false,
          sessionsRevokedCount,
          passwordResetRequired,
        },
      });

      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        targetUserId: target.id,
        eventType: "ADMIN_TOTP_RESET",
        severity: "HIGH",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: {
          userId: target.id,
          participantId: target.participantId,
          sessionsRevokedCount,
          passwordResetRequired,
        },
      });
      return sessionsRevokedCount;
    });

    return {
      reset: true,
      userId: target.id,
      version: target.version + 1,
      sessionsRevokedCount,
      passwordResetRequired,
      ...(rawResetToken && resetExpiresAt
        ? {
            resetToken: rawResetToken,
            resetExpiresAt: resetExpiresAt.toISOString(),
            resetPath: `/#/reset-password?token=${encodeURIComponent(rawResetToken)}`,
          }
        : {}),
    };
  }

  async listUserSessions(auth: AuthContext, userId: string) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { participant: { select: { householdId: true } } },
    });
    if (!target || target.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    const now = new Date();
    const sessions = await this.prisma.session.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        rememberMe: true,
        deviceLabel: true,
        ipAddress: true,
        userAgent: true,
        expiresAt: true,
        lastActiveAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
    return {
      items: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === auth.sessionId,
        isActive: s.revokedAt === null && s.expiresAt > now,
      })),
    };
  }

  async setupTotp(auth: AuthContext, meta: RequestMeta) {
    const env = getEnv();
    const secret = new OTPAuth.Secret({ size: 20 });
    const totp = new OTPAuth.TOTP({
      issuer: "Kost",
      label: auth.username,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret,
    });

    const encryptedSecret = encryptSecret(secret.base32, env.APP_ENCRYPTION_KEY);
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.totpSecret.findUnique({ where: { userId: auth.userId } });
      if (existing?.isEnabled) {
        throw new DomainException(HttpStatus.CONFLICT, "TOTP_ALREADY_ENABLED", "Disable TOTP before replacing it.");
      }
      await tx.totpSecret.upsert({
        where: { userId: auth.userId },
        update: { encryptedSecret, isEnabled: false, verifiedAt: null, lastUsedStep: null },
        create: { userId: auth.userId, encryptedSecret, isEnabled: false },
      });
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "TOTP_SETUP_STARTED",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      secret: secret.base32,
      otpauthUri: totp.toString(),
    };
  }

  async enableTotp(auth: AuthContext, dto: VerifyTotpDto, meta: RequestMeta) {
    const record = await this.prisma.totpSecret.findUnique({
      where: { userId: auth.userId },
    });
    if (!record) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "TOTP_NOT_INITIALIZED",
        "Start TOTP setup before enabling two-factor authentication.",
      );
    }

    if (!(await this.consumeTotpCode(auth.userId, record.encryptedSecret, dto.code))) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_TOTP_CODE",
        "The provided TOTP code is invalid.",
      );
    }

    const recoveryCodes = generateRecoveryCodes(10);
    const codeHashes: string[] = [];
    // One at a time: each takes 32 MB.
    for (const code of recoveryCodes) codeHashes.push(await recoveryCodeHash(auth.userId, code));
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: auth.userId, isActive: true },
        data: { version: { increment: 1 } },
      });
      await tx.totpSecret.update({
        where: { userId: auth.userId, encryptedSecret: record.encryptedSecret, isEnabled: false },
        data: { isEnabled: true, verifiedAt: new Date() },
      });
      await tx.recoveryCode.deleteMany({ where: { userId: auth.userId } });
      await tx.recoveryCode.createMany({
        data: codeHashes.map((codeHash) => ({ userId: auth.userId, codeHash })),
      });
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "TOTP_ENABLED",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { enabled: true, recoveryCodes };
  }

  async disableTotp(auth: AuthContext, dto: DisableTotpDto, meta: RequestMeta) {
    const [user, policy] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } }),
      this.getAuthSecurityPolicy(),
    ]);

    // PD-14: Never allow disabling TOTP if doing so leaves a password below the password-only policy!
    let upgradedHash: string | null = null;
    if (!user.passwordMeetsPasswordOnlyPolicy) {
      if (!dto.newPassword) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "PASSWORD_UPGRADE_REQUIRED",
          `Disabling TOTP requires updating your password to at least ${policy.minPasswordOnlyLength} characters (PD-14).`,
        );
      }
      validatePasswordStrength(dto.newPassword, {
        totpEnabled: false,
        minPasswordOnlyLength: policy.minPasswordOnlyLength,
        minPasswordWithTotpLength: policy.minPasswordWithTotpLength,
      });
      upgradedHash = await hashPassword(dto.newPassword);
    } else if (dto.newPassword) {
      validatePasswordStrength(dto.newPassword, {
        totpEnabled: false,
        minPasswordOnlyLength: policy.minPasswordOnlyLength,
        minPasswordWithTotpLength: policy.minPasswordWithTotpLength,
      });
      upgradedHash = await hashPassword(dto.newPassword);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: auth.userId, version: user.version, isActive: true },
        data: { version: { increment: 1 } },
      });
      await tx.totpSecret.deleteMany({ where: { userId: auth.userId } });
      await tx.recoveryCode.deleteMany({ where: { userId: auth.userId } });
      if (upgradedHash) {
        await tx.user.update({
          where: { id: auth.userId },
          data: {
            passwordHash: upgradedHash,
            passwordMeetsPasswordOnlyPolicy: true,
          },
        });
        await tx.session.updateMany({
          where: { userId: auth.userId, id: { not: auth.sessionId }, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "TOTP_DISABLED",
      severity: "WARN",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { passwordUpgraded: Boolean(upgradedHash) },
    });

    return { enabled: false, passwordUpgraded: Boolean(upgradedHash) };
  }

  async regenerateRecoveryCodes(auth: AuthContext, meta: RequestMeta) {
    const record = await this.prisma.totpSecret.findUnique({
      where: { userId: auth.userId },
    });
    if (!record?.isEnabled) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "TOTP_NOT_ENABLED",
        "Two-factor authentication must be enabled to regenerate recovery codes.",
      );
    }
    const recoveryCodes = generateRecoveryCodes(10);
    const codeHashes: string[] = [];
    // One at a time: each takes 32 MB.
    for (const code of recoveryCodes) codeHashes.push(await recoveryCodeHash(auth.userId, code));
    await this.prisma.$transaction(async (tx) => {
      await tx.recoveryCode.deleteMany({ where: { userId: auth.userId } });
      await tx.recoveryCode.createMany({
        data: codeHashes.map((codeHash) => ({ userId: auth.userId, codeHash })),
      });
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "RECOVERY_CODES_REGENERATED",
      severity: "WARN",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { recoveryCodes };
  }

  async listSessions(auth: AuthContext) {
    const sessions = await this.prisma.session.findMany({
      where: { userId: auth.userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        rememberMe: true,
        deviceLabel: true,
        ipAddress: true,
        userAgent: true,
        expiresAt: true,
        lastActiveAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
    return {
      items: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === auth.sessionId,
        isActive: s.revokedAt === null && s.expiresAt > new Date(),
      })),
    };
  }

  async revokeSession(auth: AuthContext, sessionId: string, meta: RequestMeta) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: { user: { include: { participant: true } } },
    });
    if (!session || session.user.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "SESSION_NOT_FOUND", "Session not found.");
    }
    if (session.userId !== auth.userId && !auth.isAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Cannot revoke another user's session.",
      );
    }

    await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: session.userId,
      eventType: "SESSION_REVOKED",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { sessionId },
    });

    return { revoked: true, sessionId };
  }

  async createInvitation(
    auth: AuthContext,
    dto: CreateInvitationDto,
    meta: RequestMeta,
  ) {
    if (!auth.isAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Only administrators can create user invitations.",
      );
    }

    const role = await this.prisma.role.findFirst({
      where: {
        householdId: auth.householdId,
        OR: [{ id: dto.roleKeyOrId }, { key: dto.roleKeyOrId }],
      },
    });
    if (!role) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "ROLE_NOT_FOUND", "Assigned role does not exist.");
    }

    if (dto.participantId) {
      const p = await this.prisma.participant.findUnique({
        where: { id: dto.participantId },
        include: { user: true },
      });
      if (!p || p.householdId !== auth.householdId) {
        throw new DomainException(HttpStatus.NOT_FOUND, "PARTICIPANT_NOT_FOUND", "Participant not found.");
      }
      if (p.user) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "PARTICIPANT_ALREADY_HAS_USER",
          "Participant already has a user account.",
        );
      }
    }

    const rawToken = generateSecureToken(32);
    const expiresAt = new Date(Date.now() + (dto.expiresInHours ?? 72) * 3600 * 1000);

    const invitation = await this.prisma.invitation.create({
      data: {
        householdId: auth.householdId,
        participantId: dto.participantId ?? null,
        displayName: dto.displayName.trim(),
        email: dto.email?.trim() ?? null,
        roleId: role.id,
        tokenHash: sha256Hex(rawToken),
        expiresAt,
        createdByUserId: auth.userId,
      },
      include: { role: { select: { id: true, key: true, name: true } } },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "INVITATION_CREATED",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { invitationId: invitation.id, roleKey: role.key },
    });

    return {
      id: invitation.id,
      displayName: invitation.displayName,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
      inviteToken: rawToken,
    };
  }

  async listInvitations(auth: AuthContext) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const items = await this.prisma.invitation.findMany({
      where: { householdId: auth.householdId },
      orderBy: { createdAt: "desc" },
      include: { role: { select: { id: true, key: true, name: true } } },
    });
    return {
      items: items.map((i) => ({
        id: i.id,
        displayName: i.displayName,
        email: i.email,
        participantId: i.participantId,
        role: i.role,
        expiresAt: i.expiresAt,
        acceptedAt: i.acceptedAt,
        revokedAt: i.revokedAt,
        createdAt: i.createdAt,
      })),
    };
  }

  async revokeInvitation(auth: AuthContext, invitationId: string, meta: RequestMeta) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const invitation = await this.prisma.invitation.findUnique({ where: { id: invitationId } });
    if (!invitation || invitation.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "INVITATION_NOT_FOUND", "Invitation not found.");
    }
    await this.prisma.invitation.update({
      where: { id: invitationId },
      data: { revokedAt: new Date() },
    });
    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "INVITATION_REVOKED",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { invitationId },
    });
    return { revoked: true };
  }

  async acceptInvitation(dto: AcceptInvitationDto, meta: RequestMeta) {
    const policy = await this.getAuthSecurityPolicy();
    validatePasswordStrength(dto.password, {
      totpEnabled: false,
      minPasswordOnlyLength: policy.minPasswordOnlyLength,
      minPasswordWithTotpLength: policy.minPasswordWithTotpLength,
    });
    const tokenHash = sha256Hex(dto.token);
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash },
      include: {
        role: true,
        household: { include: { settings: true } },
      },
    });

    const now = new Date();
    if (
      !invitation ||
      invitation.acceptedAt !== null ||
      invitation.revokedAt !== null ||
      invitation.expiresAt <= now
    ) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_INVITATION",
        "Invitation token is invalid, already used, revoked, or expired.",
      );
    }

    const validatedUsername = assertValidUsername(dto.username);
    const usernameNorm = validatedUsername.usernameNorm;
    const email = dto.email?.trim() ?? invitation.email ?? null;
    const emailNorm = email ? email.toLowerCase() : null;

    const conflict = await this.prisma.user.findFirst({
      where: {
        OR: [
          { usernameNorm },
          ...(emailNorm ? [{ emailNorm }] : []),
        ],
      },
    });
    if (conflict) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "IDENTITY_ALREADY_EXISTS",
        "Username or email is already in use.",
      );
    }

    const passwordHash = await hashPassword(dto.password);
    const todayIso = await this.prisma.householdToday(invitation.householdId);
    const language = invitation.household.settings?.defaultLanguage ?? "nb";

    const created = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.invitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { acceptedAt: new Date() },
      });
      if (!claimed.count) {
        throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_INVITATION", "Invitation is no longer valid.");
      }
      const invitedNames = normalizeParticipantNames({
        displayName: invitation.displayName,
      });
      const participant = invitation.participantId
        ? await tx.participant.update({
            where: { id: invitation.participantId, householdId: invitation.householdId, isArchived: false, user: null },
            data: { designatedRoleKey: invitation.role.key },
          })
        : await tx.participant.create({
            data: {
              householdId: invitation.householdId,
              displayName: invitedNames.displayName,
              firstName: invitedNames.firstName,
              middleName: invitedNames.middleName,
              lastName: invitedNames.lastName,
              designatedRoleKey: invitation.role.key,
            },
          });

      const user = await tx.user.create({
        data: {
          participantId: participant.id,
          username: validatedUsername.username,
          usernameNorm,
          email,
          emailNorm,
          passwordHash,
          isActive: true,
        },
      });

      await tx.userPreferences.create({
        data: {
          userId: user.id,
          language,
          locale: language === "nb" ? "nb-NO" : "en-GB",
        },
      });

      await tx.userRole.create({
        data: {
          userId: user.id,
          roleId: invitation.roleId,
          assignedByUserId: invitation.createdByUserId,
        },
      });

      await deliverPendingParticipantNotifications(tx, participant.id, user.id);

      // Provision the user's private financial group only if one does not already exist
      const existingPrivateGroup = await tx.financialGroup.findFirst({
        where: {
          householdId: invitation.householdId,
          type: "PRIVATE",
          ownerParticipantId: participant.id,
        },
        select: { id: true },
      });
      if (!existingPrivateGroup) {
        await tx.financialGroup.create({
          data: {
            householdId: invitation.householdId,
            name: `${participant.displayName} – ${language === "nb" ? "privat" : "private"}`,
            type: "PRIVATE",
            ownerParticipantId: participant.id,
            memberships: {
              create: {
                participantId: participant.id,
                role: "MANAGER",
                status: "ACTIVE",
                displayNameSnapshot: participant.displayName,
                validFrom: todayIso,
              },
            },
          },
        });
      }

      return { user, participant };
    });

    const settings = invitation.household.settings;
    const tokens = await this.createSession(
      created.user,
      settings?.sessionDurationMinutes ?? 480,
      settings?.rememberMeDays ?? 30,
      false,
      meta,
      "Invitation sign-up",
    );

    await this.securityEvents.record({
      householdId: invitation.householdId,
      actorUserId: created.user.id,
      actorName: created.participant.displayName,
      eventType: "INVITATION_ACCEPTED",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { invitationId: invitation.id, roleKey: invitation.role.key },
    });

    return {
      user: {
        id: created.user.id,
        participantId: created.participant.id,
        username: created.user.username,
        email: created.user.email,
        displayName: created.participant.displayName,
        roles: [invitation.role.key],
      },
      tokens,
    };
  }
}
