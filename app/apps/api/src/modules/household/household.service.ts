import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { HttpStatus, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AuthContext } from "../../common/decorators";
import { DomainException, throwVersionConflict } from "../../common/errors";
import {
  AVATAR_IMAGE_LIMITS,
  contentTypeForExt,
  detectImageExtFromBuffer,
  validateImageBase64,
} from "../../common/image-validation";
import { buildPaginatedResult, normalizePagination } from "../../common/pagination";
import {
  deliverPendingParticipantNotifications,
  normalizeParticipantNames,
  primaryRoleKeyFromKeys,
} from "../../common/names";
import {
  assertValidUsername,
  deriveAccountStatus,
  validateUsernameValue,
} from "../../common/username";
import { getEnv } from "../../config/env";
import { todayInTimeZone } from "../../domain/dates";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import {
  generateSecureToken,
  hashPassword,
  sha256Hex,
  validatePasswordStrength,
} from "../auth/crypto.util";
import { AuthorizationService, GROUP_MODULES, HOUSEHOLD_MODULES, PRIVATE_MODULES } from "../authorization/authorization.service";
import { SecurityEventsService } from "../security/security-events.service";
import type {
  AdminCreateUserDto,
  AdminUpdateUserDto,
  AssignUserRolesDto,
  CreateAccessGrantDto,
  CreateAccessRequestDto,
  CreateGroupDto,
  CreateParticipantAccountDto,
  CreateParticipantDto,
  CreatePrivateShareDto,
  CreateRoleDto,
  GrantTemporaryAdminAccessDto,
  ReissueActivationDto,
  ReviewAccessRequestDto,
  ReviewTempAdminWriteDto,
  UpdateGroupDto,
  UpdateHouseholdDto,
  UpdateHouseholdSettingsDto,
  UpdateParticipantDto,
  UpdatePreferencesDto,
  UpdateProfileDto,
  UpdateUserStatusDto,
  UploadAvatarDto,
  UpsertGroupMemberDto,
} from "./household.dto";

@Injectable()
export class HouseholdService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async getHousehold(auth: AuthContext) {
    return this.prisma.household.findUniqueOrThrow({
      where: { id: auth.householdId },
      include: { settings: true },
    });
  }

  @Atomic
  async updateHousehold(auth: AuthContext, dto: UpdateHouseholdDto) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const existing = await this.prisma.household.findUniqueOrThrow({
      where: { id: auth.householdId },
    });
    if (existing.version !== dto.version) {
      throwVersionConflict(existing.version, "Household");
    }
    const updated = await this.prisma.household.update({
      where: { id: auth.householdId },
      data: { name: dto.name.trim(), version: { increment: 1 } },
    });
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "household",
      entityType: "household",
      entityId: updated.id,
      action: "UPDATE",
      subject: updated.name,
      before: { name: existing.name },
      after: { name: updated.name },
    });
    return updated;
  }

  async getSettings(auth: AuthContext) {
    return this.prisma.householdSettings.findUniqueOrThrow({
      where: { householdId: auth.householdId },
    });
  }

  @Atomic
  async updateSettings(auth: AuthContext, dto: UpdateHouseholdSettingsDto) {
    if (!auth.isAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Only administrators may modify household settings.",
      );
    }
    if (dto.timeZone) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: dto.timeZone });
      } catch {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "INVALID_TIME_ZONE",
          `Invalid IANA time zone: ${dto.timeZone}`,
        );
      }
    }

    const existing = await this.prisma.householdSettings.findUniqueOrThrow({
      where: { householdId: auth.householdId },
    });
    if (existing.version !== dto.version) {
      throwVersionConflict(existing.version, "HouseholdSettings");
    }

    // Note: Changing currencySymbol changes display symbol ONLY; zero monetary amounts are converted.
    const updated = await this.prisma.householdSettings.update({
      where: { householdId: auth.householdId },
      data: {
        ...(dto.currencySymbol !== undefined ? { currencySymbol: dto.currencySymbol } : {}),
        ...(dto.timeZone !== undefined ? { timeZone: dto.timeZone } : {}),
        ...(dto.defaultLanguage !== undefined ? { defaultLanguage: dto.defaultLanguage } : {}),
        ...(dto.sessionDurationMinutes !== undefined
          ? { sessionDurationMinutes: dto.sessionDurationMinutes }
          : {}),
        ...(dto.rememberMeDays !== undefined ? { rememberMeDays: dto.rememberMeDays } : {}),
        ...(dto.reauthWindowMinutes !== undefined
          ? { reauthWindowMinutes: dto.reauthWindowMinutes }
          : {}),
        ...(dto.tempAdminDefaultMinutes !== undefined
          ? { tempAdminDefaultMinutes: dto.tempAdminDefaultMinutes }
          : {}),
        ...(dto.upcomingDueLeadDays !== undefined
          ? { upcomingDueLeadDays: dto.upcomingDueLeadDays }
          : {}),
        ...(dto.subscriptionLeadDays !== undefined
          ? { subscriptionLeadDays: dto.subscriptionLeadDays }
          : {}),
        ...(dto.subscriptionCancellationLeadDays !== undefined
          ? { subscriptionCancellationLeadDays: dto.subscriptionCancellationLeadDays }
          : {}),
        ...(dto.autoPaymentEnabled !== undefined
          ? { autoPaymentEnabled: dto.autoPaymentEnabled }
          : {}),
        ...(dto.backupScheduleCron !== undefined
          ? { backupScheduleCron: dto.backupScheduleCron }
          : {}),
        ...(dto.backupRetentionDays !== undefined
          ? { backupRetentionDays: dto.backupRetentionDays }
          : {}),
        ...(dto.logLevel !== undefined ? { logLevel: dto.logLevel } : {}),
        ...(dto.securityLogRetentionDays !== undefined
          ? { securityLogRetentionDays: dto.securityLogRetentionDays }
          : {}),
        ...(dto.technicalLogRetentionDays !== undefined
          ? { technicalLogRetentionDays: dto.technicalLogRetentionDays }
          : {}),
        ...(dto.maintenanceMode !== undefined ? { maintenanceMode: dto.maintenanceMode } : {}),
        version: { increment: 1 },
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "settings",
      entityType: "household_settings",
      entityId: updated.id,
      action: "UPDATE",
      subject: "Household settings",
      before: existing,
      after: updated,
    });
    return updated;
  }

  async getPreferences(auth: AuthContext) {
    const prefs = await this.prisma.userPreferences.findUnique({
      where: { userId: auth.userId },
    });
    if (!prefs) {
      return this.prisma.userPreferences.create({ data: { userId: auth.userId } });
    }
    return {
      ...prefs,
      dashboardLayout: JSON.parse(prefs.dashboardLayoutJson) as string[],
      savedFilters: JSON.parse(prefs.savedFiltersJson) as Record<string, unknown>,
      savedTableLayouts: JSON.parse(prefs.savedTableLayoutsJson) as Record<string, unknown>,
      notificationPrefs: JSON.parse(prefs.notificationPrefsJson) as Record<string, unknown>,
    };
  }

  async updatePreferences(auth: AuthContext, dto: UpdatePreferencesDto) {
    const updated = await this.prisma.userPreferences.upsert({
      where: { userId: auth.userId },
      create: {
        userId: auth.userId,
        language: dto.language ?? "nb",
        locale: dto.locale ?? "nb-NO",
        theme: dto.theme ?? "system",
        accentColor: dto.accentColor ?? "#356953",
        ...(dto.dashboardLayout
          ? { dashboardLayoutJson: JSON.stringify(dto.dashboardLayout) }
          : {}),
        ...(dto.savedFilters ? { savedFiltersJson: JSON.stringify(dto.savedFilters) } : {}),
        ...(dto.savedTableLayouts
          ? { savedTableLayoutsJson: JSON.stringify(dto.savedTableLayouts) }
          : {}),
        ...(dto.notificationPrefs
          ? { notificationPrefsJson: JSON.stringify(dto.notificationPrefs) }
          : {}),
      },
      update: {
        ...(dto.language !== undefined ? { language: dto.language } : {}),
        ...(dto.locale !== undefined ? { locale: dto.locale } : {}),
        ...(dto.theme !== undefined ? { theme: dto.theme } : {}),
        ...(dto.accentColor !== undefined ? { accentColor: dto.accentColor } : {}),
        ...(dto.dashboardLayout !== undefined
          ? { dashboardLayoutJson: JSON.stringify(dto.dashboardLayout) }
          : {}),
        ...(dto.savedFilters !== undefined
          ? { savedFiltersJson: JSON.stringify(dto.savedFilters) }
          : {}),
        ...(dto.savedTableLayouts !== undefined
          ? { savedTableLayoutsJson: JSON.stringify(dto.savedTableLayouts) }
          : {}),
        ...(dto.notificationPrefs !== undefined
          ? { notificationPrefsJson: JSON.stringify(dto.notificationPrefs) }
          : {}),
        version: { increment: 1 },
      },
    });
    return {
      ...updated,
      dashboardLayout: JSON.parse(updated.dashboardLayoutJson) as string[],
      savedFilters: JSON.parse(updated.savedFiltersJson) as Record<string, unknown>,
      savedTableLayouts: JSON.parse(updated.savedTableLayoutsJson) as Record<string, unknown>,
      notificationPrefs: JSON.parse(updated.notificationPrefsJson) as Record<string, unknown>,
    };
  }

  private async assertRecentReauth(auth: AuthContext): Promise<void> {
    const settings = await this.prisma.householdSettings.findUnique({
      where: { householdId: auth.householdId },
      select: { reauthWindowMinutes: true },
    });
    const windowMinutes = settings?.reauthWindowMinutes ?? 10;
    const cutoff = new Date(Date.now() - windowMinutes * 60 * 1000);
    if (!auth.reauthenticatedAt || auth.reauthenticatedAt < cutoff) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "REAUTH_REQUIRED",
        "Recent re-authentication is required for this sensitive operation.",
      );
    }
  }

  private normalizeOptionalEmail(raw: string | null | undefined): {
    provided: boolean;
    email: string | null;
    emailNorm: string | null;
  } {
    if (raw === undefined) {
      return { provided: false, email: null, emailNorm: null };
    }
    if (raw === null) {
      return { provided: true, email: null, emailNorm: null };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return { provided: true, email: null, emailNorm: null };
    }
    if (trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_EMAIL",
        "Email address format is invalid.",
      );
    }
    return { provided: true, email: trimmed, emailNorm: trimmed.toLowerCase() };
  }

  private mapUniqueIdentityError(err: unknown): never {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
      throw new DomainException(HttpStatus.CONFLICT, "VERSION_CONFLICT", "Account changed. Refresh and retry.");
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const target = String((err.meta as { target?: unknown } | undefined)?.target ?? "").toLowerCase();
      if (target.includes("participant")) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "PARTICIPANT_ALREADY_HAS_USER",
          "Participant already has an associated user account.",
        );
      }
      if (target.includes("email")) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "EMAIL_IN_USE",
          "Email address is already in use.",
        );
      }
      if (target.includes("username")) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "USERNAME_IN_USE",
          "Username is already in use.",
        );
      }
      throw new DomainException(
        HttpStatus.CONFLICT,
        "IDENTITY_ALREADY_EXISTS",
        "Username or email is already in use.",
      );
    }
    throw err;
  }

  @Atomic
  async updateProfile(auth: AuthContext, dto: UpdateProfileDto) {
    const currentUser = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: { participant: true },
    });

    // A name is replaced only by someone who has seen the current one, as for any other record.
    const sendsName = [dto.firstName, dto.middleName, dto.lastName, dto.displayName].some((value) => value !== undefined);
    if (sendsName && dto.version !== currentUser.participant.version) {
      throwVersionConflict(currentUser.participant.version, "Participant");
    }

    const parsedEmail = this.normalizeOptionalEmail(dto.email);
    const emailChanged =
      parsedEmail.provided &&
      (parsedEmail.email !== currentUser.email || parsedEmail.emailNorm !== currentUser.emailNorm);

    let nextUsername: { username: string; usernameNorm: string } | null = null;
    if (dto.username !== undefined) {
      nextUsername = assertValidUsername(dto.username);
    }
    const usernameChanged =
      nextUsername !== null &&
      (nextUsername.username !== currentUser.username ||
        nextUsername.usernameNorm !== currentUser.usernameNorm);

    if (usernameChanged || emailChanged) {
      await this.assertRecentReauth(auth);
    }

    if (usernameChanged && nextUsername) {
      const usernameConflict = await this.prisma.user.findFirst({
        where: { usernameNorm: nextUsername.usernameNorm, id: { not: auth.userId } },
        select: { id: true },
      });
      if (usernameConflict) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "USERNAME_IN_USE",
          "Username is already in use.",
        );
      }
    }

    if (emailChanged && parsedEmail.emailNorm) {
      const emailConflict = await this.prisma.user.findFirst({
        where: { emailNorm: parsedEmail.emailNorm, id: { not: auth.userId } },
        select: { id: true },
      });
      if (emailConflict) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "EMAIL_IN_USE",
          "Email address is already in use.",
        );
      }
    }

    const hasNameChange =
      dto.firstName !== undefined ||
      dto.middleName !== undefined ||
      dto.lastName !== undefined ||
      dto.displayName !== undefined;
    const normalizedNames = hasNameChange
      ? normalizeParticipantNames({
          firstName: dto.firstName,
          middleName: dto.middleName,
          lastName: dto.lastName,
          displayName: dto.displayName,
          fallback: {
            firstName: currentUser.participant.firstName,
            middleName: currentUser.participant.middleName,
            lastName: currentUser.participant.lastName,
            displayName: currentUser.participant.displayName,
          },
        })
      : null;

    try {
      await this.store.atomic(async (tx) => {
        if (usernameChanged || emailChanged) {
          await tx.user.update({
            where: { id: auth.userId, version: currentUser.version },
            data: {
              ...(usernameChanged && nextUsername
                ? { username: nextUsername.username, usernameNorm: nextUsername.usernameNorm }
                : {}),
              ...(emailChanged
                ? { email: parsedEmail.email, emailNorm: parsedEmail.emailNorm }
                : {}),
              version: { increment: 1 },
            },
          });
        }
        if (normalizedNames) {
          await tx.participant.update({
            where: { id: auth.participantId, version: currentUser.participant.version },
            data: {
              firstName: normalizedNames.firstName,
              middleName: normalizedNames.middleName,
              lastName: normalizedNames.lastName,
              displayName: normalizedNames.displayName,
              version: { increment: 1 },
            },
          });
        }
      });
    } catch (err) {
      this.mapUniqueIdentityError(err);
    }

    if (usernameChanged || emailChanged || normalizedNames) {
      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: normalizedNames?.displayName ?? auth.displayName,
        module: "profile",
        entityType: "user",
        entityId: auth.userId,
        action: "UPDATE",
        subject: normalizedNames?.displayName ?? currentUser.participant.displayName,
        before: {
          userId: currentUser.id,
          participantId: currentUser.participantId,
          username: currentUser.username,
          email: currentUser.email,
          firstName: currentUser.participant.firstName,
          middleName: currentUser.participant.middleName,
          lastName: currentUser.participant.lastName,
        },
        after: {
          userId: currentUser.id,
          participantId: currentUser.participantId,
          username: usernameChanged && nextUsername ? nextUsername.username : currentUser.username,
          email: emailChanged ? parsedEmail.email : currentUser.email,
          firstName: normalizedNames?.firstName ?? currentUser.participant.firstName,
          middleName: normalizedNames?.middleName ?? currentUser.participant.middleName,
          lastName: normalizedNames?.lastName ?? currentUser.participant.lastName,
        },
      });
    }

    if (usernameChanged && nextUsername) {
      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: normalizedNames?.displayName ?? auth.displayName,
        targetUserId: auth.userId,
        eventType: "USERNAME_CHANGED",
        severity: "INFO",
        metadata: {
          userId: currentUser.id,
          participantId: currentUser.participantId,
          previousUsername: currentUser.username,
          newUsername: nextUsername.username,
          selfService: true,
        },
      });
    }

    if (emailChanged) {
      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: normalizedNames?.displayName ?? auth.displayName,
        targetUserId: auth.userId,
        eventType: "EMAIL_CHANGED",
        severity: "INFO",
        metadata: {
          userId: currentUser.id,
          participantId: currentUser.participantId,
          selfService: true,
        },
      });
    }

    return this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: {
        id: true,
        username: true,
        email: true,
        version: true,
        participant: {
          select: {
            id: true,
            displayName: true,
            firstName: true,
            middleName: true,
            lastName: true,
            designatedRoleKey: true,
          },
        },
      },
    });
  }

  async getAvatar(auth: AuthContext): Promise<{
    buffer: Buffer;
    contentType: "image/png" | "image/jpeg" | "image/webp";
  }> {
    const prefs = await this.prisma.userPreferences.findUnique({
      where: { userId: auth.userId },
      select: { profileAvatarPath: true },
    });
    if (!prefs?.profileAvatarPath) {
      throw new DomainException(HttpStatus.NOT_FOUND, "AVATAR_NOT_FOUND", "No profile avatar configured.");
    }
    const env = getEnv();
    const avatarDir = join(env.UPLOAD_DIR, "avatars");
    const safeFileName = basename(prefs.profileAvatarPath);
    const fullPath = join(avatarDir, safeFileName);
    if (!existsSync(fullPath)) {
      throw new DomainException(HttpStatus.NOT_FOUND, "AVATAR_NOT_FOUND", "Profile avatar file not found.");
    }
    const buffer = readFileSync(fullPath);
    const ext = detectImageExtFromBuffer(buffer);
    if (!ext) {
      throw new DomainException(HttpStatus.NOT_FOUND, "AVATAR_NOT_FOUND", "Stored profile avatar is invalid.");
    }
    return { buffer, contentType: contentTypeForExt(ext) };
  }

  async uploadAvatar(auth: AuthContext, dto: UploadAvatarDto) {
    const validated = validateImageBase64(dto.imageBase64, AVATAR_IMAGE_LIMITS);

    const env = getEnv();
    const avatarDir = join(env.UPLOAD_DIR, "avatars");
    mkdirSync(avatarDir, { recursive: true });
    const fileName = `${auth.userId}-${randomUUID()}.${validated.ext}`;
    const fullPath = join(avatarDir, fileName);

    const existing = await this.prisma.userPreferences.findUnique({
      where: { userId: auth.userId },
      select: { profileAvatarPath: true },
    });

    writeFileSync(fullPath, validated.buffer);

    let updatedVersion: number;
    try {
      updatedVersion = await this.store.atomic(async (tx) => {
        const updated = await tx.userPreferences.upsert({
          where: { userId: auth.userId },
          create: {
            userId: auth.userId,
            profileAvatarPath: fileName,
          },
          update: {
            profileAvatarPath: fileName,
            version: { increment: 1 },
          },
          select: { version: true },
        });
        await this.audit.record({
          householdId: auth.householdId,
          actorUserId: auth.userId,
          actorName: auth.displayName,
          module: "profile",
          entityType: "user_avatar",
          entityId: auth.userId,
          action: "UPDATE",
          subject: "Profile avatar updated",
          after: {
            contentType: validated.contentType,
            sizeBytes: validated.sizeBytes,
            width: validated.width,
            height: validated.height,
          },
        });
        return updated.version;
      });
    } catch (err) {
      if (existsSync(fullPath)) unlinkSync(fullPath);
      throw err;
    }

    if (existing?.profileAvatarPath) {
      const prevPath = join(avatarDir, basename(existing.profileAvatarPath));
      if (prevPath !== fullPath && existsSync(prevPath)) {
        try {
          unlinkSync(prevPath);
        } catch {
          /* best-effort cleanup */
        }
      }
    }

    return {
      avatarUrl: `/api/v1/me/avatar?v=${updatedVersion}`,
      contentType: validated.contentType,
      sizeBytes: validated.sizeBytes,
      width: validated.width,
      height: validated.height,
      version: updatedVersion,
    };
  }

  async deleteAvatar(auth: AuthContext) {
    const existing = await this.prisma.userPreferences.findUnique({
      where: { userId: auth.userId },
      select: { profileAvatarPath: true },
    });

    await this.store.atomic(async (tx) => {
      await tx.userPreferences.upsert({
        where: { userId: auth.userId },
        create: { userId: auth.userId, profileAvatarPath: null },
        update: { profileAvatarPath: null, version: { increment: 1 } },
      });

      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "profile",
        entityType: "user_avatar",
        entityId: auth.userId,
        action: "DELETE",
        subject: "Profile avatar removed",
      });
    });

    if (existing?.profileAvatarPath) {
      const env = getEnv();
      const prevPath = join(env.UPLOAD_DIR, "avatars", basename(existing.profileAvatarPath));
      if (existsSync(prevPath)) {
        try {
          unlinkSync(prevPath);
        } catch {
          /* best-effort cleanup */
        }
      }
    }

    return { removed: true };
  }

  // ---- PARTICIPANTS ----

  async listParticipants(
    auth: AuthContext,
    query: { page?: string; pageSize?: string; search?: string; includeArchived?: string },
  ) {
    const params = normalizePagination(query, 5);
    const includeArchived = query.includeArchived === "true";
    const now = new Date();

    const where = {
      householdId: auth.householdId,
      ...(includeArchived ? {} : { isArchived: false }),
      ...(params.search
        ? { displayName: { contains: params.search } }
        : {}),
    };

    const [rawItems, total] = await Promise.all([
      this.prisma.participant.findMany({
        where,
        orderBy: [{ displayName: "asc" }, { id: "asc" }],
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
        include: {
          invitations: {
            where: {
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: now },
            },
            orderBy: { expiresAt: "desc" },
            take: 1,
            select: { id: true, expiresAt: true },
          },
          user: {
            select: {
              id: true,
              username: true,
              email: true,
              isActive: true,
              deactivatedAt: true,
              version: true,
              userRoles: { include: { role: { select: { id: true, key: true, name: true } } } },
              ...(auth.isAdmin
                ? {
                    lastLoginAt: true,
                    totpSecret: { select: { isEnabled: true } },
                    sessions: {
                      where: { revokedAt: null, expiresAt: { gt: now } },
                      select: { id: true },
                    },
                    passwordResetTokens: {
                      where: { usedAt: null, expiresAt: { gt: now } },
                      orderBy: { expiresAt: "desc" },
                      take: 1,
                      select: { expiresAt: true },
                    },
                  }
                : {}),
            },
          },
        },
      }),
      this.prisma.participant.count({ where }),
    ]);

    const items = rawItems.map((p) => {
      const hasOpenInvitation = p.invitations.length > 0;
      const accountStatus = deriveAccountStatus(p.user, hasOpenInvitation);
      const { invitations, user, ...participantFields } = p;
      const adminUser = user as
        | (typeof user & {
            lastLoginAt?: Date | null;
            totpSecret?: { isEnabled: boolean } | null;
            sessions?: { id: string }[];
            passwordResetTokens?: { expiresAt: Date }[];
          })
        | null;
      const pendingTokenExpiry =
        accountStatus === "PENDING_ACTIVATION"
          ? adminUser?.passwordResetTokens?.[0]?.expiresAt ?? invitations[0]?.expiresAt ?? null
          : null;

      return {
        ...participantFields,
        accountStatus,
        user: adminUser
          ? {
              id: adminUser.id,
              username: adminUser.username,
              ...(auth.isAdmin || adminUser.id === auth.userId ? { email: adminUser.email } : {}),
              isActive: adminUser.isActive,
              deactivatedAt: adminUser.deactivatedAt,
              version: adminUser.version,
              accountStatus,
              userRoles: adminUser.userRoles,
              ...(auth.isAdmin
                ? {
                    lastLoginAt: adminUser.lastLoginAt ?? null,
                    totpEnabled: Boolean(adminUser.totpSecret?.isEnabled),
                    activeSessionCount: adminUser.sessions?.length ?? 0,
                    pendingActivationExpiresAt: pendingTokenExpiry
                      ? pendingTokenExpiry.toISOString()
                      : null,
                  }
                : {}),
            }
          : null,
      };
    });

    return buildPaginatedResult(items, total, params);
  }

  @Atomic
  async createParticipant(auth: AuthContext, dto: CreateParticipantDto) {
    await this.authz.assertPermission(auth, { module: "participants", action: "write" });
    const normalized = normalizeParticipantNames({
      firstName: dto.firstName,
      middleName: dto.middleName,
      lastName: dto.lastName,
      displayName: dto.displayName,
    });
    const requestedRole = dto.designatedRoleKey ?? "participant";
    if (requestedRole !== "participant" && !auth.isAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Only administrators may assign non-participant roles.",
      );
    }
    const participant = await this.prisma.participant.create({
      data: {
        householdId: auth.householdId,
        displayName: normalized.displayName,
        firstName: normalized.firstName,
        middleName: normalized.middleName,
        lastName: normalized.lastName,
        designatedRoleKey: requestedRole,
      },
    });
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "participants",
      entityType: "participant",
      entityId: participant.id,
      action: "CREATE",
      subject: participant.displayName,
      after: {
        displayName: participant.displayName,
        firstName: participant.firstName,
        middleName: participant.middleName,
        lastName: participant.lastName,
        designatedRoleKey: participant.designatedRoleKey,
      },
    });
    return participant;
  }

  @Atomic
  async updateParticipant(auth: AuthContext, id: string, dto: UpdateParticipantDto) {
    await this.authz.assertPermission(auth, { module: "participants", action: "write" });
    const existing = await this.prisma.participant.findUnique({
      where: { id },
      include: { user: { include: { userRoles: { include: { role: true } } } } },
    });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PARTICIPANT_NOT_FOUND", "Participant not found.");
    }
    if (existing.version !== dto.version) {
      throwVersionConflict(existing.version, "Participant");
    }
    const normalized = normalizeParticipantNames({
      firstName: dto.firstName,
      middleName: dto.middleName,
      lastName: dto.lastName,
      displayName: dto.displayName,
      fallback: {
        firstName: existing.firstName,
        middleName: existing.middleName,
        lastName: existing.lastName,
        displayName: existing.displayName,
      },
    });

    const nextRoleKey = dto.designatedRoleKey ?? existing.designatedRoleKey;
    const roleChanged = dto.designatedRoleKey !== undefined && nextRoleKey !== existing.designatedRoleKey;
    if (roleChanged && !auth.isAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Only administrators may change participant roles.",
      );
    }

    let targetRoleRecord: { id: string; key: string } | null = null;
    if (roleChanged && existing.user) {
      if (nextRoleKey === "participant") {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "USER_ACCOUNT_REQUIRES_ROLE",
          "Participants with an active user account must hold a user role.",
        );
      }
      targetRoleRecord = await this.prisma.role.findFirst({
        where: { householdId: auth.householdId, key: nextRoleKey },
        select: { id: true, key: true },
      });
      if (!targetRoleRecord) {
        throw new DomainException(HttpStatus.BAD_REQUEST, "ROLE_NOT_FOUND", "Role not found.");
      }
      await this.assertRecentReauth(auth);
    }

    const updated = await this.store.atomic(async (tx) => {
      if (roleChanged && existing.user && nextRoleKey !== "admin") {
        await this.assertNotLastAdmin(tx, auth.householdId, existing.user.id);
      }
      const p = await tx.participant.update({
        where: { id, version: existing.version },
        data: {
          displayName: normalized.displayName,
          firstName: normalized.firstName,
          middleName: normalized.middleName,
          lastName: normalized.lastName,
          designatedRoleKey: nextRoleKey,
          version: { increment: 1 },
        },
      });
      if (roleChanged && existing.user && targetRoleRecord) {
        await tx.userRole.deleteMany({ where: { userId: existing.user.id } });
        await tx.userRole.create({
          data: {
            userId: existing.user.id,
            roleId: targetRoleRecord.id,
            assignedByUserId: auth.userId,
          },
        });
      }
      return p;
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "participants",
      entityType: "participant",
      entityId: updated.id,
      action: "UPDATE",
      subject: updated.displayName,
      before: {
        displayName: existing.displayName,
        firstName: existing.firstName,
        middleName: existing.middleName,
        lastName: existing.lastName,
        designatedRoleKey: existing.designatedRoleKey,
      },
      after: {
        displayName: updated.displayName,
        firstName: updated.firstName,
        middleName: updated.middleName,
        lastName: updated.lastName,
        designatedRoleKey: updated.designatedRoleKey,
      },
    });
    return updated;
  }

  @Atomic
  async archiveParticipant(auth: AuthContext, id: string) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const existing = await this.prisma.participant.findUnique({
      where: { id },
      include: { user: { include: { userRoles: { include: { role: true } } } } },
    });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PARTICIPANT_NOT_FOUND", "Participant not found.");
    }
    if (existing.user) await this.assertRecentReauth(auth);

    const updated = await this.store.atomic(async (tx) => {
      const linked = await tx.user.findUnique({ where: { participantId: id }, select: { id: true } });
      if (linked?.id !== existing.user?.id) {
        throw new DomainException(HttpStatus.CONFLICT, "VERSION_CONFLICT", "Participant account changed.");
      }
      if (existing.user) {
        await this.assertNotLastAdmin(tx, auth.householdId, existing.user.id);
        await tx.user.update({
          where: { id: existing.user.id },
          data: { isActive: false, deactivatedAt: new Date(), version: { increment: 1 } },
        });
        await tx.passwordResetToken.updateMany({
          where: { userId: existing.user.id, usedAt: null },
          data: { usedAt: new Date() },
        });
        await tx.session.updateMany({
          where: { userId: existing.user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return tx.participant.update({
        where: { id },
        data: { isArchived: true, archivedAt: new Date(), version: { increment: 1 } },
      });
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "participants",
      entityType: "participant",
      entityId: id,
      action: "ARCHIVE",
      subject: existing.displayName,
    });
    return updated;
  }

  async deleteUnusedParticipant(auth: AuthContext, id: string) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const existing = await this.prisma.participant.findUnique({
      where: { id },
      include: {
        user: true,
        _count: {
          select: {
            expenseAllocations: true,
            expensePayments: true,
            contributions: true,
            settlementsFrom: true,
            settlementsTo: true,
            loanBorrowers: true,
          },
        },
      },
    });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PARTICIPANT_NOT_FOUND", "Participant not found.");
    }


    const hasHistory =
      existing._count.expenseAllocations > 0 ||
      existing._count.expensePayments > 0 ||
      existing._count.contributions > 0 ||
      existing._count.settlementsFrom > 0 ||
      existing._count.settlementsTo > 0 ||
      existing._count.loanBorrowers > 0;

    if (hasHistory) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PARTICIPANT_HAS_HISTORY",
        "Participant has financial history and cannot be permanently deleted. Archive instead.",
      );
    }

    await this.store.atomic(async (tx) => {
      const linked = await tx.user.findUnique({ where: { participantId: id }, select: { id: true } });
      if (linked?.id !== existing.user?.id) {
        throw new DomainException(HttpStatus.CONFLICT, "VERSION_CONFLICT", "Participant account changed.");
      }
      if (existing.user) {
        await this.assertNotLastAdmin(tx, auth.householdId, existing.user.id);
        await tx.user.delete({ where: { id: existing.user.id } });
      }
      await tx.groupMembership.deleteMany({ where: { participantId: id } });
      await tx.participant.delete({ where: { id } });
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "PARTICIPANT_PERMANENTLY_DELETED",
      severity: "HIGH",
      metadata: { deletedParticipantId: id, displayName: existing.displayName },
    });

    return { deleted: true, id };
  }

  // ---- USERS ----

  private async assertNotLastAdmin(tx: Prisma.TransactionClient, householdId: string, userIdToAffect: string): Promise<void> {
    const activeAdmins = await tx.userRole.findMany({
      where: {
        role: { householdId, key: "admin" },
        user: { isActive: true, participant: { isArchived: false } },
      },
      select: { userId: true },
    });
    const uniqueAdminIds = new Set(activeAdmins.map((a) => a.userId));
    if (uniqueAdminIds.has(userIdToAffect) && uniqueAdminIds.size <= 1) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "LAST_ADMIN_PROTECTED",
        "Cannot deactivate, remove, or demote the last active administrator.",
      );
    }
  }

  async checkUsernameAvailability(
    auth: AuthContext,
    rawUsername: string,
    excludeUserId?: string,
  ) {
    const validation = validateUsernameValue(rawUsername);
    if (!validation.valid) {
      return {
        valid: false,
        available: false,
        normalized: validation.normalized,
        reason: validation.reason,
      };
    }

    const effectiveExcludeId =
      auth.isAdmin && excludeUserId && excludeUserId.trim()
        ? excludeUserId.trim()
        : auth.isAdmin && excludeUserId === ""
          ? undefined
          : auth.userId;

    const conflict = await this.prisma.user.findFirst({
      where: {
        usernameNorm: validation.usernameNorm,
        ...(effectiveExcludeId ? { id: { not: effectiveExcludeId } } : {}),
      },
      select: { id: true },
    });

    return {
      valid: true,
      available: !conflict,
      normalized: validation.usernameNorm,
      ...(conflict ? { reason: "TAKEN" as const } : {}),
    };
  }

  @Atomic
  async createParticipantAccount(
    auth: AuthContext,
    participantId: string,
    dto: CreateParticipantAccountDto,
  ) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }

    const { username, usernameNorm } = assertValidUsername(dto.username);
    const parsedEmail = this.normalizeOptionalEmail(dto.email);

    const participant = await this.prisma.participant.findUnique({
      where: { id: participantId },
      include: {
        user: { select: { id: true } },
        household: { include: { settings: true } },
      },
    });
    if (!participant || participant.householdId !== auth.householdId) {
      throw new DomainException(
        HttpStatus.NOT_FOUND,
        "PARTICIPANT_NOT_FOUND",
        "Participant not found.",
      );
    }
    if (participant.isArchived) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PARTICIPANT_ARCHIVED",
        "Cannot create a login account for an archived participant.",
      );
    }
    if (participant.user) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PARTICIPANT_ALREADY_HAS_USER",
        "Participant already has an associated user account.",
      );
    }

    const defaultRoleKey =
      participant.designatedRoleKey && participant.designatedRoleKey !== "participant"
        ? participant.designatedRoleKey
        : "member";
    const requestedRole = dto.roleKeyOrId?.trim() || defaultRoleKey;
    if (requestedRole === "participant") {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "USER_ACCOUNT_REQUIRES_ROLE",
        "Login accounts require an application user role (such as member, viewer, group_manager, or admin).",
      );
    }

    const role = await this.prisma.role.findFirst({
      where: {
        householdId: auth.householdId,
        OR: [{ id: requestedRole }, { key: requestedRole }],
      },
    });
    if (!role) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "ROLE_NOT_FOUND", "Role not found.");
    }

    const existingUsername = await this.prisma.user.findFirst({
      where: { usernameNorm },
      select: { id: true },
    });
    if (existingUsername) {
      throw new DomainException(HttpStatus.CONFLICT, "USERNAME_IN_USE", "Username is already in use.");
    }
    if (parsedEmail.emailNorm) {
      const existingEmail = await this.prisma.user.findFirst({
        where: { emailNorm: parsedEmail.emailNorm },
        select: { id: true },
      });
      if (existingEmail) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "EMAIL_IN_USE",
          "Email address is already in use.",
        );
      }
    }

    // Generate an unguessable placeholder password hash so the account cannot log in until the user
    // completes activation and chooses their own password.
    const placeholderPasswordHash = await hashPassword(generateSecureToken(32));
    const rawActivationToken = generateSecureToken(32);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (dto.expiresInHours ?? 72) * 3600 * 1000);
    const todayIso = await this.store.householdToday(auth.householdId);
    const language = participant.household.settings?.defaultLanguage ?? "nb";

    let createdUser: {
      id: string;
      participantId: string;
      username: string;
      email: string | null;
      isActive: boolean;
      deactivatedAt: Date | null;
      version: number;
    };

    try {
      createdUser = await this.store.atomic(async (tx) => {
        const alreadyLinked = await tx.user.findUnique({
          where: { participantId },
          select: { id: true },
        });
        if (alreadyLinked) {
          throw new DomainException(
            HttpStatus.CONFLICT,
            "PARTICIPANT_ALREADY_HAS_USER",
            "Participant already has an associated user account.",
          );
        }

        await tx.participant.update({
          where: { id: participantId, isArchived: false, version: participant.version },
          data: { designatedRoleKey: role.key, version: { increment: 1 } },
        });

        const user = await tx.user.create({
          data: {
            participantId,
            username,
            usernameNorm,
            email: parsedEmail.email,
            emailNorm: parsedEmail.emailNorm,
            passwordHash: placeholderPasswordHash,
            passwordMeetsPasswordOnlyPolicy: false,
            isActive: false,
            deactivatedAt: null,
          },
          select: {
            id: true,
            participantId: true,
            username: true,
            email: true,
            isActive: true,
            deactivatedAt: true,
            version: true,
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
            roleId: role.id,
            assignedByUserId: auth.userId,
          },
        });

        const existingPrivateGroup = await tx.financialGroup.findFirst({
          where: {
            householdId: auth.householdId,
            type: "PRIVATE",
            ownerParticipantId: participantId,
          },
          select: { id: true },
        });
        if (!existingPrivateGroup) {
          await tx.financialGroup.create({
            data: {
              householdId: auth.householdId,
              name: `${participant.displayName} – ${language === "nb" ? "privat" : "private"}`,
              type: "PRIVATE",
              ownerParticipantId: participantId,
              memberships: {
                create: {
                  participantId,
                  role: "MANAGER",
                  status: "ACTIVE",
                  displayNameSnapshot: participant.displayName,
                  validFrom: todayIso,
                },
              },
            },
          });
        }

        // Revoke any legacy open invitations for this participant so only one activation path is live.
        await tx.invitation.updateMany({
          where: { participantId, acceptedAt: null, revokedAt: null },
          data: { revokedAt: now },
        });

        await tx.passwordResetToken.create({
          data: {
            userId: user.id,
            tokenHash: sha256Hex(rawActivationToken),
            expiresAt,
            createdByUserId: auth.userId,
          },
        });

        return user;
      });
    } catch (err) {
      this.mapUniqueIdentityError(err);
    }

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "users",
      entityType: "user",
      entityId: createdUser.id,
      action: "CREATE_ACCOUNT",
      subject: participant.displayName,
      after: {
        userId: createdUser.id,
        participantId,
        username: createdUser.username,
        email: createdUser.email,
        roleKey: role.key,
        accountStatus: "PENDING_ACTIVATION",
      },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: createdUser.id,
      eventType: "ACCOUNT_CREATED_PENDING_ACTIVATION",
      severity: "INFO",
      metadata: {
        userId: createdUser.id,
        participantId,
        roleKey: role.key,
        expiresAt: expiresAt.toISOString(),
      },
    });

    return {
      id: createdUser.id,
      version: createdUser.version,
      participantId: createdUser.participantId,
      username: createdUser.username,
      email: createdUser.email,
      displayName: participant.displayName,
      role: { id: role.id, key: role.key, name: role.name },
      accountStatus: "PENDING_ACTIVATION" as const,
      activationToken: rawActivationToken,
      activationExpiresAt: expiresAt.toISOString(),
      activationPath: `/#/activate-account?token=${encodeURIComponent(rawActivationToken)}`,
    };
  }

  @Atomic
  async reissueAccountActivation(
    auth: AuthContext,
    userId: string,
    dto: ReissueActivationDto,
  ) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { participant: true },
    });
    if (!target || target.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    if (target.participant.isArchived) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PARTICIPANT_ARCHIVED",
        "Cannot reissue activation for an archived participant.",
      );
    }
    if (deriveAccountStatus(target) !== "PENDING_ACTIVATION") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "ACCOUNT_NOT_PENDING_ACTIVATION",
        "Activation credentials can only be reissued for accounts pending activation.",
      );
    }

    const now = new Date();
    const rawActivationToken = generateSecureToken(32);
    const expiresAt = new Date(now.getTime() + (dto.expiresInHours ?? 72) * 3600 * 1000);

    await this.store.atomic(async (tx) => {
      const pending = await tx.user.findFirst({
        where: { id: userId, isActive: false, deactivatedAt: null, participant: { isArchived: false } },
        select: { id: true },
      });
      if (!pending) {
        throw new DomainException(HttpStatus.CONFLICT, "ACCOUNT_NOT_PENDING_ACTIVATION", "Account changed.");
      }
      await tx.passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      });
      await tx.passwordResetToken.create({
        data: {
          userId,
          tokenHash: sha256Hex(rawActivationToken),
          expiresAt,
          createdByUserId: auth.userId,
        },
      });
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "users",
      entityType: "user",
      entityId: target.id,
      action: "REISSUE_ACTIVATION",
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
      eventType: "ACTIVATION_TOKEN_REISSUED",
      severity: "WARN",
      metadata: {
        userId: target.id,
        participantId: target.participantId,
        expiresAt: expiresAt.toISOString(),
      },
    });

    return {
      userId: target.id,
      username: target.username,
      activationToken: rawActivationToken,
      activationExpiresAt: expiresAt.toISOString(),
      activationPath: `/#/activate-account?token=${encodeURIComponent(rawActivationToken)}`,
    };
  }

  @Atomic
  async revokeAccountActivation(auth: AuthContext, userId: string) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { participant: true },
    });
    if (!target || target.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    if (deriveAccountStatus(target) !== "PENDING_ACTIVATION") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "ACCOUNT_NOT_PENDING_ACTIVATION",
        "Activation credentials can only be revoked for accounts pending activation.",
      );
    }

    const now = new Date();
    const result = await this.prisma.passwordResetToken.updateMany({
      where: { userId, usedAt: null, user: { isActive: false, deactivatedAt: null } },
      data: { usedAt: now },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "users",
      entityType: "user",
      entityId: target.id,
      action: "REVOKE_ACTIVATION",
      subject: target.participant.displayName,
      after: {
        userId: target.id,
        participantId: target.participantId,
        revokedCount: result.count,
      },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: target.id,
      eventType: "ACTIVATION_TOKEN_REVOKED",
      severity: "WARN",
      metadata: {
        userId: target.id,
        participantId: target.participantId,
        revokedCount: result.count,
      },
    });

    return { revoked: true, userId: target.id, revokedCount: result.count };
  }

  @Atomic
  async adminUpdateUser(auth: AuthContext, userId: string, dto: AdminUpdateUserDto) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { participant: true },
    });
    if (!target || target.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    if (dto.version !== undefined && target.version !== dto.version) {
      throwVersionConflict(target.version, "User");
    }

    let nextUsername: { username: string; usernameNorm: string } | null = null;
    if (dto.username !== undefined) {
      nextUsername = assertValidUsername(dto.username);
    }
    const usernameChanged =
      nextUsername !== null &&
      (nextUsername.username !== target.username ||
        nextUsername.usernameNorm !== target.usernameNorm);

    const parsedEmail = this.normalizeOptionalEmail(dto.email);
    const emailChanged =
      parsedEmail.provided &&
      (parsedEmail.email !== target.email || parsedEmail.emailNorm !== target.emailNorm);

    if (usernameChanged && nextUsername) {
      const conflict = await this.prisma.user.findFirst({
        where: { usernameNorm: nextUsername.usernameNorm, id: { not: userId } },
        select: { id: true },
      });
      if (conflict) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "USERNAME_IN_USE",
          "Username is already in use.",
        );
      }
    }

    if (emailChanged && parsedEmail.emailNorm) {
      const conflict = await this.prisma.user.findFirst({
        where: { emailNorm: parsedEmail.emailNorm, id: { not: userId } },
        select: { id: true },
      });
      if (conflict) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "EMAIL_IN_USE",
          "Email address is already in use.",
        );
      }
    }

    if (!usernameChanged && !emailChanged) {
      return {
        id: target.id,
        participantId: target.participantId,
        username: target.username,
        email: target.email,
        isActive: target.isActive,
        accountStatus: deriveAccountStatus(target),
        version: target.version,
      };
    }

    let updated: {
      id: string;
      participantId: string;
      username: string;
      email: string | null;
      isActive: boolean;
      deactivatedAt: Date | null;
      version: number;
    };

    try {
      updated = await this.prisma.user.update({
        where: { id: userId, version: target.version },
        data: {
          ...(usernameChanged && nextUsername
            ? { username: nextUsername.username, usernameNorm: nextUsername.usernameNorm }
            : {}),
          ...(emailChanged ? { email: parsedEmail.email, emailNorm: parsedEmail.emailNorm } : {}),
          version: { increment: 1 },
        },
        select: {
          id: true,
          participantId: true,
          username: true,
          email: true,
          isActive: true,
          deactivatedAt: true,
          version: true,
        },
      });
    } catch (err) {
      this.mapUniqueIdentityError(err);
    }

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "users",
      entityType: "user",
      entityId: target.id,
      action: "UPDATE",
      subject: target.participant.displayName,
      before: {
        userId: target.id,
        participantId: target.participantId,
        username: target.username,
        email: target.email,
      },
      after: {
        userId: updated.id,
        participantId: updated.participantId,
        username: updated.username,
        email: updated.email,
      },
    });

    if (usernameChanged && nextUsername) {
      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        targetUserId: target.id,
        eventType: "USERNAME_CHANGED",
        severity: "WARN",
        metadata: {
          userId: target.id,
          participantId: target.participantId,
          previousUsername: target.username,
          newUsername: nextUsername.username,
          selfService: false,
        },
      });
    }

    if (emailChanged) {
      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        targetUserId: target.id,
        eventType: "EMAIL_CHANGED",
        severity: "INFO",
        metadata: {
          userId: target.id,
          participantId: target.participantId,
          selfService: false,
        },
      });
    }

    return {
      ...updated,
      accountStatus: deriveAccountStatus(updated),
    };
  }

  async listUsers(auth: AuthContext, query: { page?: string; pageSize?: string; search?: string }) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const params = normalizePagination(query, 5);
    const now = new Date();
    const where = {
      participant: { householdId: auth.householdId },
      ...(params.search
        ? {
            OR: [
              { username: { contains: params.search } },
              { participant: { displayName: { contains: params.search } } },
            ],
          }
        : {}),
    };
    const [rawItems, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
        orderBy: { username: "asc" },
        select: {
          id: true,
          participantId: true,
          username: true,
          email: true,
          isActive: true,
          deactivatedAt: true,
          lastLoginAt: true,
          version: true,
          createdAt: true,
          participant: { select: { id: true, displayName: true, isArchived: true } },
          totpSecret: { select: { isEnabled: true } },
          sessions: {
            where: { revokedAt: null, expiresAt: { gt: now } },
            select: { id: true },
          },
          passwordResetTokens: {
            where: { usedAt: null, expiresAt: { gt: now } },
            orderBy: { expiresAt: "desc" },
            take: 1,
            select: { expiresAt: true },
          },
          userRoles: { include: { role: { select: { id: true, key: true, name: true } } } },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    const items = rawItems.map(({ sessions, passwordResetTokens, ...u }) => {
      const accountStatus = deriveAccountStatus(u);
      return {
        ...u,
        accountStatus,
        totpEnabled: Boolean(u.totpSecret?.isEnabled),
        activeSessionCount: sessions.length,
        pendingActivationExpiresAt:
          accountStatus === "PENDING_ACTIVATION" && passwordResetTokens[0]?.expiresAt
            ? passwordResetTokens[0].expiresAt.toISOString()
            : null,
      };
    });

    return buildPaginatedResult(items, total, params);
  }

  @Atomic
  async adminCreateUser(auth: AuthContext, dto: AdminCreateUserDto) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const policy = await this.prisma.authSecurityPolicy.findUnique({ where: { id: "default" } });
    validatePasswordStrength(dto.password, {
      totpEnabled: false,
      minPasswordOnlyLength: policy?.minPasswordOnlyLength ?? 15,
      minPasswordWithTotpLength: policy?.minPasswordWithTotpLength ?? 8,
    });

    const { username, usernameNorm } = assertValidUsername(dto.username);
    const parsedEmail = this.normalizeOptionalEmail(dto.email);

    const role = await this.prisma.role.findFirst({
      where: {
        householdId: auth.householdId,
        OR: [{ id: dto.roleKeyOrId }, { key: dto.roleKeyOrId }],
      },
    });
    if (!role) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "ROLE_NOT_FOUND", "Role not found.");
    }

    if (dto.participantId) {
      const existingParticipant = await this.prisma.participant.findUnique({
        where: { id: dto.participantId },
        include: { user: { select: { id: true } } },
      });
      if (!existingParticipant || existingParticipant.householdId !== auth.householdId) {
        throw new DomainException(
          HttpStatus.NOT_FOUND,
          "PARTICIPANT_NOT_FOUND",
          "Participant not found.",
        );
      }
      if (existingParticipant.isArchived) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "PARTICIPANT_ARCHIVED",
          "Cannot attach a user account to an archived participant.",
        );
      }
      if (existingParticipant.user) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "PARTICIPANT_ALREADY_HAS_USER",
          "Participant already has an associated user account.",
        );
      }
    }

    const conflict = await this.prisma.user.findFirst({
      where: { OR: [{ usernameNorm }, ...(parsedEmail.emailNorm ? [{ emailNorm: parsedEmail.emailNorm }] : [])] },
    });
    if (conflict) {
      throw new DomainException(HttpStatus.CONFLICT, "IDENTITY_ALREADY_EXISTS", "Username or email already exists.");
    }

    const passwordHash = await hashPassword(dto.password);
    const todayIso = await this.store.householdToday(auth.householdId);

    let created: { user: { id: string; username: string; email: string | null }; participant: { id: string; displayName: string } };
    try {
      created = await this.store.atomic(async (tx) => {
        const normalized = normalizeParticipantNames({
          firstName: dto.firstName,
          middleName: dto.middleName,
          lastName: dto.lastName,
          displayName: dto.displayName,
        });
        const participant = dto.participantId
          ? await tx.participant.update({
              where: { id: dto.participantId, householdId: auth.householdId, isArchived: false, user: null },
              data: { designatedRoleKey: role.key, version: { increment: 1 } },
            })
          : await tx.participant.create({
              data: {
                householdId: auth.householdId,
                displayName: normalized.displayName,
                firstName: normalized.firstName,
                middleName: normalized.middleName,
                lastName: normalized.lastName,
                designatedRoleKey: role.key,
              },
            });

        const user = await tx.user.create({
          data: {
            participantId: participant.id,
            username,
            usernameNorm,
            email: parsedEmail.email,
            emailNorm: parsedEmail.emailNorm,
            passwordHash,
            isActive: true,
          },
        });
        await tx.userPreferences.create({ data: { userId: user.id } });
        await tx.userRole.create({
          data: { userId: user.id, roleId: role.id, assignedByUserId: auth.userId },
        });
        await deliverPendingParticipantNotifications(tx, participant.id, user.id);

        const existingPrivateGroup = await tx.financialGroup.findFirst({
          where: {
            householdId: auth.householdId,
            type: "PRIVATE",
            ownerParticipantId: participant.id,
          },
          select: { id: true },
        });
        if (!existingPrivateGroup) {
          await tx.financialGroup.create({
            data: {
              householdId: auth.householdId,
              name: `${participant.displayName} – privat`,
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
    } catch (err) {
      this.mapUniqueIdentityError(err);
    }

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "users",
      entityType: "user",
      entityId: created.user.id,
      action: "CREATE",
      subject: created.participant.displayName,
      after: {
        userId: created.user.id,
        participantId: created.participant.id,
        username: created.user.username,
        roleKey: role.key,
      },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: created.user.id,
      eventType: "USER_CREATED",
      metadata: { roleKey: role.key, participantId: created.participant.id },
    });

    return {
      id: created.user.id,
      participantId: created.participant.id,
      username: created.user.username,
      email: created.user.email,
      displayName: created.participant.displayName,
      role: { id: role.id, key: role.key, name: role.name },
    };
  }

  @Atomic
  async updateUserStatus(auth: AuthContext, userId: string, dto: UpdateUserStatusDto) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { participant: true },
    });
    if (!target || target.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    if (target.participant.isArchived) {
      throw new DomainException(HttpStatus.CONFLICT, "PARTICIPANT_ARCHIVED", "Participant is archived.");
    }
    const now = new Date();
    const updated = await this.store.atomic(async (tx) => {
      if (!dto.isActive) {
        await this.assertNotLastAdmin(tx, auth.householdId, userId);
        if (userId === auth.userId) {
          throw new DomainException(
            HttpStatus.CONFLICT,
            "CANNOT_DEACTIVATE_SELF",
            "Administrators cannot deactivate their own active account.",
          );
        }
      }
      if (!target.isActive && !target.deactivatedAt) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "ACCOUNT_PENDING_ACTIVATION",
          "Account is pending initial activation and must be activated via a one-time activation link.",
        );
      }
      const current = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (current.version !== target.version) throwVersionConflict(current.version, "User");
      const u = await tx.user.update({
        where: { id: userId },
        data: {
          isActive: dto.isActive,
          deactivatedAt: dto.isActive ? null : now,
          version: { increment: 1 },
        },
      });
      if (!dto.isActive) {
        await tx.session.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.passwordResetToken.updateMany({
          where: { userId, usedAt: null },
          data: { usedAt: now },
        });
      }
      return u;
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "users",
      entityType: "user",
      entityId: target.id,
      action: dto.isActive ? "REACTIVATE" : "DEACTIVATE",
      subject: target.participant.displayName,
      before: {
        userId: target.id,
        participantId: target.participantId,
        isActive: target.isActive,
      },
      after: {
        userId: updated.id,
        participantId: target.participantId,
        isActive: updated.isActive,
      },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: userId,
      eventType: dto.isActive ? "USER_REACTIVATED" : "USER_DEACTIVATED",
      severity: "WARN",
      metadata: { userId, participantId: target.participantId },
    });

    return {
      id: updated.id,
      isActive: updated.isActive,
      version: updated.version,
      deactivatedAt: updated.deactivatedAt,
      accountStatus: deriveAccountStatus(updated),
    };
  }

  async assignUserRoles(auth: AuthContext, userId: string, dto: AssignUserRolesDto) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { participant: true },
    });
    if (!target || target.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "User not found.");
    }
    if (!dto.roleIdsOrKeys.length) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "ROLES_REQUIRED", "At least one role is required.");
    }

    const roles = await this.prisma.role.findMany({
      where: {
        householdId: auth.householdId,
        OR: [{ id: { in: dto.roleIdsOrKeys } }, { key: { in: dto.roleIdsOrKeys } }],
      },
    });
    if (!roles.length) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "ROLE_NOT_FOUND", "No valid roles found.");
    }

    const willStillBeAdmin = roles.some((r) => r.key === "admin");
    await this.store.atomic(async (tx) => {
      if (!willStillBeAdmin) {
        await this.assertNotLastAdmin(tx, auth.householdId, userId);
      }
      await tx.userRole.deleteMany({ where: { userId } });
      await tx.userRole.createMany({
        data: roles.map((r) => ({
          userId,
          roleId: r.id,
          assignedByUserId: auth.userId,
        })),
      });
      await tx.participant.update({
        where: { id: target.participantId },
        data: {
          designatedRoleKey: primaryRoleKeyFromKeys(roles.map((r) => r.key)),
        },
      });
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: userId,
      eventType: "USER_ROLES_CHANGED",
      severity: "WARN",
      metadata: { roles: roles.map((r) => r.key) },
    });

    return { userId, roles: roles.map((r) => ({ id: r.id, key: r.key, name: r.name })) };
  }

  // ---- FINANCIAL GROUPS ----

  async listGroups(auth: AuthContext) {
    const accessibleIds = await this.authz.getAccessibleGroupIds(auth, "groups", "read");
    const items = await this.prisma.financialGroup.findMany({
      where: { householdId: auth.householdId, id: { in: accessibleIds } },
      orderBy: [{ type: "asc" }, { name: "asc" }],
      include: {
        memberships: {
          include: { participant: { select: { id: true, displayName: true, isArchived: true } } },
        },
        defaultAllocationRule: { select: { id: true, name: true } },
      },
    });
    return { items };
  }

  async getGroup(auth: AuthContext, groupId: string) {
    await this.authz.assertGroupAccess(auth, groupId, "groups", "read");
    return this.prisma.financialGroup.findUniqueOrThrow({
      where: { id: groupId },
      include: {
        memberships: {
          include: { participant: { select: { id: true, displayName: true, isArchived: true } } },
        },
        defaultAllocationRule: { select: { id: true, name: true } },
      },
    });
  }

  @Atomic
  async createGroup(auth: AuthContext, dto: CreateGroupDto) {
    if (dto.type === "SHARED") {
      await this.authz.assertPermission(auth, { module: "groups", action: "write" });
    } else {
      // Read-only roles (e.g. viewer) cannot create private groups either
      await this.authz.assertPermission(auth, { module: "expenses", action: "write" });
    }
    const todayIso = await this.store.householdToday(auth.householdId);
    const memberIds =
      dto.type === "PRIVATE"
        ? [auth.participantId]
        : [...new Set([auth.participantId, ...(dto.memberParticipantIds ?? [])])];

    const participants = await this.prisma.participant.findMany({
      where: { householdId: auth.householdId, id: { in: memberIds }, isArchived: false },
    });
    if (participants.length !== memberIds.length) {
      throw new DomainException(400, "INVALID_GROUP_MEMBER", "Participant unavailable.");
    }
    if (dto.defaultAllocationRuleId && !(await this.prisma.allocationRule.findFirst({
      where: { id: dto.defaultAllocationRuleId, householdId: auth.householdId, isArchived: false, groupId: null },
    }))) {
      throw new DomainException(400, "INVALID_ALLOCATION_RULE", "Allocation rule unavailable for this group.");
    }

    if (dto.type === "SHARED" && dto.defaultAllocationRuleId) {
      await this.authz.assertPermission(auth, { module: "allocation_rules", action: "write" });
    }

    const group = await this.prisma.financialGroup.create({
      data: {
        householdId: auth.householdId,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? "",
        type: dto.type,
        ownerParticipantId: dto.type === "PRIVATE" ? auth.participantId : null,
        defaultAllocationRuleId: dto.defaultAllocationRuleId ?? null,
        requireActionApproval: dto.requireActionApproval ?? false,
        memberships: {
          create: participants.map((p) => ({
            participantId: p.id,
            role: p.id === auth.participantId ? "MANAGER" : "MEMBER",
            status: "ACTIVE",
            displayNameSnapshot: p.displayName,
            validFrom: todayIso,
          })),
        },
      },
      include: { memberships: true },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "groups",
      entityType: "financial_group",
      entityId: group.id,
      action: "CREATE",
      subject: group.name,
      metadata: { groupId: group.id },
    });
    return group;
  }

  async updateGroup(auth: AuthContext, groupId: string, dto: UpdateGroupDto) {
    await this.authz.assertGroupAccess(auth, groupId, "groups", "write");
    return this.store.atomic(async (tx) => {
      const existing = await tx.financialGroup.findUniqueOrThrow({
        where: { id: groupId },
      });
      if (existing.version !== dto.version) {
        throwVersionConflict(existing.version, "FinancialGroup");
      }

      // Choosing another default rule changes how the group shares costs, like changing the rule itself.
      if (dto.defaultAllocationRuleId !== undefined && dto.defaultAllocationRuleId !== existing.defaultAllocationRuleId) {
        await this.authz.assertMayChangeAllocation(auth, groupId);
      }
      if (dto.defaultAllocationRuleId) {
        const rule = await tx.allocationRule.findFirst({
          where: {
            id: dto.defaultAllocationRuleId, householdId: auth.householdId, isArchived: false,
            OR: [{ groupId: null }, { groupId }],
          },
        });
        if (!rule) throw new DomainException(400, "INVALID_ALLOCATION_RULE", "Allocation rule unavailable for this group.");
      }

      if (dto.memberParticipantIds) {
        const ids = [...new Set(dto.memberParticipantIds)];
        if (existing.type === "PRIVATE") {
          throw new DomainException(400, "PRIVATE_GROUP_SINGLE_OWNER", "Private group membership is fixed.");
        }
        const selected = await tx.participant.findMany({
          where: { id: { in: ids }, householdId: auth.householdId, isArchived: false },
        });
        if (selected.length !== ids.length) throw new DomainException(400, "INVALID_GROUP_MEMBER", "Participant unavailable.");
        const settings = await tx.householdSettings.findUnique({ where: { householdId: auth.householdId } });
        const now = todayInTimeZone(settings?.timeZone ?? "Europe/Oslo");
        const members = await tx.groupMembership.findMany({ where: { groupId } });
        for (const member of members) {
          if (member.status === "ACTIVE" && !ids.includes(member.participantId)) {
            await tx.groupMembership.update({ where: { id: member.id }, data: { status: "INACTIVE", validTo: now } });
          }
        }
        for (const participant of selected) {
          const member = members.find(row => row.participantId === participant.id);
          if (!member) {
            await tx.groupMembership.create({ data: { groupId, participantId: participant.id, role: "MEMBER",
              status: "ACTIVE", displayNameSnapshot: participant.displayName, validFrom: now } });
          } else if (member.status !== "ACTIVE") {
            await tx.groupMembership.update({ where: { id: member.id }, data: { status: "ACTIVE", validTo: null } });
          }
        }
      }
      const updated = await tx.financialGroup.update({
        where: { id: groupId, version: dto.version },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
          ...(dto.defaultAllocationRuleId !== undefined
            ? { defaultAllocationRuleId: dto.defaultAllocationRuleId }
            : {}),
          ...(dto.requireActionApproval !== undefined
            ? { requireActionApproval: dto.requireActionApproval }
            : {}),
          ...(dto.isArchived !== undefined ? { isArchived: dto.isArchived } : {}),
          version: { increment: 1 },
        },
        include: { memberships: true },
      });

      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "groups",
        entityType: "financial_group",
        entityId: updated.id,
        action: "UPDATE",
        subject: updated.name,
        before: existing,
        after: updated,
        metadata: { groupId: updated.id },
      }, tx);
      return updated;
    });
  }

  async upsertGroupMember(auth: AuthContext, groupId: string, dto: UpsertGroupMemberDto) {
    return this.store.atomic(async (tx) => {
      const group = await this.authz.assertGroupAccess(auth, groupId, "groups", "write");
      if (group.type === "PRIVATE") {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "PRIVATE_GROUP_SINGLE_OWNER",
          "Private groups cannot add additional members. Use explicit access grants to share.",
        );
      }

      const participant = await tx.participant.findUnique({
        where: { id: dto.participantId },
      });
      if (!participant || participant.householdId !== auth.householdId) {
        throw new DomainException(HttpStatus.NOT_FOUND, "PARTICIPANT_NOT_FOUND", "Participant not found.");
      }
      // An archived participant can still be removed from a group, but not added.
      if (participant.isArchived && dto.status !== "INACTIVE") {
        throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_GROUP_MEMBER", "Participant unavailable.");
      }

      const settings = await tx.householdSettings.findUnique({ where: { householdId: auth.householdId } });
      const todayIso = todayInTimeZone(settings?.timeZone ?? "Europe/Oslo");
      const membership = await tx.groupMembership.upsert({
        where: { groupId_participantId: { groupId, participantId: dto.participantId } },
        create: {
          groupId,
          participantId: dto.participantId,
          role: dto.role ?? "MEMBER",
          status: dto.status ?? "ACTIVE",
          displayNameSnapshot: participant.displayName,
          validFrom: todayIso,
        },
        update: {
          ...(dto.role !== undefined ? { role: dto.role } : {}),
          ...(dto.status !== undefined
            ? { status: dto.status, validTo: dto.status === "INACTIVE" ? todayIso : null }
            : {}),
        },
      });

      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "groups",
        entityType: "group_membership",
        entityId: membership.id,
        action: "UPSERT",
        subject: `${participant.displayName} in group`,
        after: membership,
        metadata: { groupId },
      }, tx);
      await tx.financialGroup.update({ where: { id: groupId }, data: { version: { increment: 1 } } });
      return membership;
    });
  }

  async listRoles(auth: AuthContext) {
    const items = await this.prisma.role.findMany({
      where: { householdId: auth.householdId },
      include: { grants: true },
      orderBy: [{ isSystem: "desc" }, { name: "asc" }],
    });
    return { items };
  }

  async createRole(auth: AuthContext, dto: CreateRoleDto) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const role = await this.prisma.role.create({
      data: {
        householdId: auth.householdId,
        key: dto.key,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? "",
        isSystem: false,
        grants: {
          create: dto.grants.map((g) => ({
            module: g.module,
            action: g.action,
            scopeType: g.scopeType ?? "ASSIGNED",
            fieldName: g.fieldName ?? null,
            effect: g.effect ?? "ALLOW",
          })),
        },
      },
      include: { grants: true },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "CUSTOM_ROLE_CREATED",
      metadata: { roleKey: role.key },
    });
    return role;
  }

  /**
   * The rules every grant must meet, whether made directly or by approving a request:
   * - one known area, never "all areas", and never one person's private finances;
   * - a group's areas inside that shared group; household areas only from an administrator;
   * - another active member as recipient, and no denial against an administrator.
   * Private groups are opened only by their owner's read-only share (PD-07) or, for an
   * administrator, by reasoned temporary access.
   */
  private async assertGrantAllowed(
    auth: AuthContext,
    grant: { userId: string; groupId: string | null; module: string; action: string; effect: "ALLOW" | "DENY"; expiresAt: Date | null },
  ): Promise<void> {
    const refuse = (code: string, message: string, status = HttpStatus.FORBIDDEN): never => {
      throw new DomainException(status, code, message);
    };
    const recipient = await this.prisma.user.findUnique({
      where: { id: grant.userId },
      include: { participant: { select: { householdId: true } }, userRoles: { include: { role: { select: { key: true } } } } },
    });
    if (!recipient || !recipient.isActive || recipient.participant.householdId !== auth.householdId) {
      refuse("USER_NOT_FOUND", "User not found.", HttpStatus.NOT_FOUND);
    }
    if (grant.userId === auth.userId) {
      refuse("SELF_GRANT_FORBIDDEN", "Access must be granted by someone else than the person receiving it.");
    }
    if (grant.effect === "DENY" && recipient!.userRoles.some((entry) => entry.role.key === "admin")) {
      refuse("ADMIN_DENY_FORBIDDEN", "An administrator cannot be denied access by a grant.");
    }
    if (PRIVATE_MODULES.has(grant.module)) {
      refuse("PRIVATE_ACCESS_REQUIRES_OWNER", "Private finances can only be shared by their owner.");
    }
    if (!GROUP_MODULES.has(grant.module) && !HOUSEHOLD_MODULES.has(grant.module)) {
      refuse("GRANT_MODULE_INVALID", "Name one area that access can be granted to.", HttpStatus.BAD_REQUEST);
    }
    if (!["read", "write", "export"].includes(grant.action)) {
      refuse("GRANT_ACTION_INVALID", "Grant read, write or export.", HttpStatus.BAD_REQUEST);
    }
    if (grant.expiresAt && !(grant.expiresAt.getTime() > Date.now())) {
      refuse("GRANT_EXPIRY_INVALID", "The expiry must be a valid time in the future.", HttpStatus.BAD_REQUEST);
    }

    if (!grant.groupId) {
      if (!auth.isAdmin) refuse("FORBIDDEN", "Administrator role required.");
      return;
    }
    const group = await this.prisma.financialGroup.findUnique({ where: { id: grant.groupId } });
    if (!group || group.householdId !== auth.householdId) {
      refuse("GROUP_NOT_FOUND", "Financial group not found.", HttpStatus.NOT_FOUND);
    }
    if (!GROUP_MODULES.has(grant.module)) {
      refuse("GRANT_MODULE_INVALID", "This area does not belong to a group.", HttpStatus.BAD_REQUEST);
    }
    if (group!.type === "PRIVATE" && grant.effect === "ALLOW") {
      // Only the owner, and only for reading.
      if (group!.ownerParticipantId !== auth.participantId || grant.action !== "read") {
        refuse("PRIVATE_ACCESS_REQUIRES_OWNER", "A private group can only be shared by its owner, for reading.");
      }
      return;
    }
    if (auth.isAdmin) return;
    const manager = group!.type === "SHARED" && await this.prisma.groupMembership.findUnique({
      where: { groupId_participantId: { groupId: group!.id, participantId: auth.participantId } },
    });
    if (!manager || manager.role !== "MANAGER" || manager.status !== "ACTIVE") {
      refuse("FORBIDDEN", "Group Manager role required for this group.");
    }
    // Nobody hands out more than they hold: otherwise two people could raise each other.
    if (grant.effect === "ALLOW" && !(await this.authz.hasPermission(auth, { module: grant.module, action: grant.action, groupId: group!.id }))) {
      refuse("GRANT_EXCEEDS_OWN_ACCESS", "You can only grant access that you have yourself.");
    }
  }

  @Atomic
  async createAccessGrant(auth: AuthContext, dto: CreateAccessGrantDto) {
    // Shares of a single record come from its owner; limits to a field are not enforced anywhere.
    if (dto.objectId || dto.objectType || dto.fieldName) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "GRANT_SCOPE_UNSUPPORTED", "Limit a grant to a group. Owners share single records themselves.");
    }
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    await this.assertGrantAllowed(auth, { userId: dto.userId, groupId: dto.groupId ?? null, module: dto.module, action: dto.action, effect: dto.effect, expiresAt });

    const grant = await this.prisma.accessGrant.create({
      data: {
        householdId: auth.householdId,
        userId: dto.userId,
        groupId: dto.groupId ?? null,
        module: dto.module,
        action: dto.action,
        effect: dto.effect,
        reason: dto.reason ?? "",
        expiresAt,
        grantedByUserId: auth.userId,
      },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: dto.userId,
      eventType: "ACCESS_GRANT_CREATED",
      severity: dto.effect === "DENY" ? "WARN" : "INFO",
      metadata: { grantId: grant.id, module: dto.module, action: dto.action, effect: dto.effect },
    });
    return grant;
  }

  async listAccessGrants(auth: AuthContext, userId?: string, groupId?: string) {
    // Whoever may give access in a group sees what is in force there.
    if (groupId) {
      const manages = auth.isAdmin || Boolean(await this.prisma.groupMembership.findFirst({
        where: { groupId, participantId: auth.participantId, role: "MANAGER", status: "ACTIVE", group: { type: "SHARED" } },
      }));
      if (!manages) throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Group Manager role required for this group.");
      return {
        items: await this.prisma.accessGrant.findMany({
          where: {
            householdId: auth.householdId, groupId, group: { type: "SHARED" }, objectId: null, revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          orderBy: { createdAt: "desc" },
        }),
      };
    }
    const targetUserId = auth.isAdmin && userId ? userId : auth.userId;
    const items = await this.prisma.accessGrant.findMany({
      where: { householdId: auth.householdId, userId: targetUserId },
      orderBy: { createdAt: "desc" },
    });
    return { items };
  }

  async revokeAccessGrant(auth: AuthContext, grantId: string) {
    const grant = await this.prisma.accessGrant.findUnique({ where: { id: grantId } });
    // Whoever made a grant may take it back, except a denial: that is for an administrator.
    const own = grant?.grantedByUserId === auth.userId && grant.effect === "ALLOW";
    if (!auth.isAdmin && !own) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    if (!grant || grant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "GRANT_NOT_FOUND", "Access grant not found.");
    }
    await this.prisma.accessGrant.update({
      where: { id: grantId },
      data: { revokedAt: new Date() },
    });
    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: grant.userId,
      eventType: "ACCESS_GRANT_REVOKED",
      metadata: { grantId },
    });
    return { revoked: true };
  }

  async createAccessRequest(auth: AuthContext, dto: CreateAccessRequestDto) {
    const known = GROUP_MODULES.has(dto.module) || (HOUSEHOLD_MODULES.has(dto.module) && !dto.groupId);
    if (!known || !["read", "write", "export"].includes(dto.action)) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "GRANT_MODULE_INVALID", "Name one area and read, write or export.");
    }
    if (dto.requestedExpiry && !(Date.parse(dto.requestedExpiry) > Date.now())) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "GRANT_EXPIRY_INVALID", "The expiry must be a valid time in the future.");
    }
    if (dto.groupId && !(await this.prisma.financialGroup.findFirst({ where: { id: dto.groupId, householdId: auth.householdId } }))) {
      throw new DomainException(HttpStatus.NOT_FOUND, "GROUP_NOT_FOUND", "Financial group not found.");
    }
    return this.prisma.accessRequest.create({
      data: {
        householdId: auth.householdId,
        requesterUserId: auth.userId,
        groupId: dto.groupId ?? null,
        module: dto.module,
        action: dto.action,
        reason: dto.reason.trim(),
        requestedExpiry: dto.requestedExpiry ? new Date(dto.requestedExpiry) : null,
      },
    });
  }

  async listAccessRequests(auth: AuthContext) {
    const items = await this.prisma.accessRequest.findMany({
      where: auth.isAdmin
        ? { householdId: auth.householdId }
        : { householdId: auth.householdId, requesterUserId: auth.userId },
      orderBy: { createdAt: "desc" },
    });
    return { items };
  }

  async reviewAccessRequest(auth: AuthContext, requestId: string, dto: ReviewAccessRequestDto) {
    const { updated, reqRecord } = await this.store.atomic(async (tx) => {
      const reqRecord = await tx.accessRequest.findUnique({ where: { id: requestId } });
      if (!reqRecord || reqRecord.householdId !== auth.householdId) {
        throw new DomainException(HttpStatus.NOT_FOUND, "REQUEST_NOT_FOUND", "Access request not found.");
      }
      if (reqRecord.status !== "PENDING") {
        throw new DomainException(HttpStatus.CONFLICT, "REQUEST_ALREADY_REVIEWED", "Access request already reviewed.");
      }
      if (reqRecord.requesterUserId === auth.userId) {
        throw new DomainException(HttpStatus.FORBIDDEN, "SELF_APPROVAL_FORBIDDEN", "Someone else must review your access request.");
      }
      // The same rules as for a direct grant decide who may review, and what may be approved.
      const wanted = {
        userId: reqRecord.requesterUserId, groupId: reqRecord.groupId, module: reqRecord.module,
        action: reqRecord.action, effect: "ALLOW" as const, expiresAt: dto.decision === "APPROVED" ? reqRecord.requestedExpiry : null,
      };
      if (dto.decision === "APPROVED" || !auth.isAdmin) await this.assertGrantAllowed(auth, wanted);

      const reviewed = await tx.accessRequest.update({
        where: { id: requestId },
        data: {
          status: dto.decision,
          reviewedByUserId: auth.userId,
          reviewedAt: new Date(),
          reviewNote: dto.reviewNote ?? null,
        },
      });

      if (dto.decision === "APPROVED") {
        await tx.accessGrant.create({
          data: {
            householdId: auth.householdId,
            userId: reqRecord.requesterUserId,
            groupId: reqRecord.groupId,
            module: reqRecord.module,
            action: reqRecord.action,
            effect: "ALLOW",
            reason: `Approved access request: ${reqRecord.reason}`,
            expiresAt: reqRecord.requestedExpiry,
            grantedByUserId: auth.userId,
          },
        });
      }
      return { updated: reviewed, reqRecord };
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: reqRecord.requesterUserId,
      eventType: `ACCESS_REQUEST_${dto.decision}`,
      metadata: { requestId },
    });
    return updated;
  }

  @Atomic
  async grantTemporaryAdminAccess(
    auth: AuthContext,
    dto: GrantTemporaryAdminAccessDto,
  ) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const target = await this.prisma.participant.findUnique({
      where: { id: dto.targetParticipantId },
      include: { user: true },
    });
    if (!target || target.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PARTICIPANT_NOT_FOUND", "Target participant not found.");
    }

    const settings = await this.prisma.householdSettings.findUnique({
      where: { householdId: auth.householdId },
    });
    const minutes = dto.durationMinutes ?? settings?.tempAdminDefaultMinutes ?? 30;
    const expiresAt = new Date(Date.now() + minutes * 60 * 1000);
    const accessLevel = dto.accessLevel ?? "READ";
    const scopeModules = dto.scopeModules?.length
      ? dto.scopeModules
      : ["salaries", "expenses", "loans", "credit_cards", "private_loans", "audit", "groups"];
    // PD-07: READ is active immediately; WRITE requires separate non-self approval before authorizing mutations.
    const writeApprovalStatus = accessLevel === "WRITE" ? "PENDING" : "NONE";

    const record = await this.prisma.temporaryAdminAccess.create({
      data: {
        householdId: auth.householdId,
        adminUserId: auth.userId,
        targetParticipantId: target.id,
        accessLevel,
        scopeModulesJson: JSON.stringify(scopeModules),
        writeApprovalStatus,
        reason: dto.reason.trim(),
        expiresAt,
      },
    });

    // FR-006: Only access history informs the affected user (no separate push notification)
    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: target.user?.id ?? null,
      eventType: "TEMPORARY_ADMIN_ACCESS_GRANTED",
      severity: "HIGH",
      metadata: {
        accessId: record.id,
        targetParticipantId: target.id,
        targetDisplayName: target.displayName,
        accessLevel,
        writeApprovalStatus,
        scopeModules,
        reason: record.reason,
        expiresAt: expiresAt.toISOString(),
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "access",
      entityType: "temporary_admin_access",
      entityId: record.id,
      action: "GRANT",
      subject: `Temporary private ${accessLevel} access to ${target.displayName}`,
      reason: record.reason,
      metadata: {
        expiresAt: expiresAt.toISOString(),
        targetParticipantId: target.id,
        accessLevel,
        writeApprovalStatus,
        scopeModules,
      },
    });

    return {
      ...record,
      scopeModules,
    };
  }

  @Atomic
  async reviewTemporaryAdminWriteAccess(
    auth: AuthContext,
    id: string,
    dto: ReviewTempAdminWriteDto,
  ) {
    const existing = await this.prisma.temporaryAdminAccess.findUnique({
      where: { id },
      include: { targetParticipant: { include: { user: true } } },
    });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Temporary access record not found.");
    }
    if (existing.accessLevel !== "WRITE" || existing.writeApprovalStatus !== "PENDING") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "WRITE_APPROVAL_NOT_PENDING",
        "This temporary admin access record does not have a pending write-access request.",
      );
    }
    // PD-07: Prevent self-approval of temporary write access.
    if (existing.adminUserId === auth.userId) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "SELF_APPROVAL_FORBIDDEN",
        "Administrators cannot self-approve their own temporary write access request (PD-07).",
      );
    }
    const isTargetOwner = existing.targetParticipantId === auth.participantId;
    const isDistinctAdmin = auth.isAdmin && existing.adminUserId !== auth.userId;
    if (!isTargetOwner && !isDistinctAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Only the target resource owner or a second administrator may review temporary write access.",
      );
    }

    const updated = await this.prisma.temporaryAdminAccess.update({
      where: { id },
      data: {
        writeApprovalStatus: dto.decision,
        writeApprovedByUserId: auth.userId,
        writeApprovedAt: new Date(),
        writeApprovalReason: dto.reason.trim(),
      },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: existing.adminUserId,
      eventType:
        dto.decision === "APPROVED"
          ? "TEMPORARY_ADMIN_WRITE_APPROVED"
          : "TEMPORARY_ADMIN_WRITE_REJECTED",
      severity: "HIGH",
      metadata: { accessId: id, reason: dto.reason.trim() },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "access",
      entityType: "temporary_admin_access",
      entityId: id,
      action: dto.decision === "APPROVED" ? "APPROVE_WRITE" : "REJECT_WRITE",
      subject: `Temporary admin write access review`,
      reason: dto.reason.trim(),
      metadata: { targetParticipantId: existing.targetParticipantId },
    });

    return updated;
  }

  // ---- OWNER-CONTROLLED PRIVATE RESOURCE SHARING (PD-07) ----

  @Atomic
  async createPrivateShare(auth: AuthContext, dto: CreatePrivateShareDto) {
    const recipient = await this.prisma.user.findUnique({
      where: { id: dto.targetUserId },
      include: { participant: true },
    });
    if (!recipient || recipient.participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "USER_NOT_FOUND", "Target user not found in household.");
    }
    if (recipient.id === auth.userId) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "SELF_SHARE_INVALID", "Cannot share with yourself.");
    }

    let moduleName = "";
    let groupId: string | null = null;
    let objectType: string = dto.resourceType;
    let objectId: string | null = null;

    if (dto.resourceType === "PRIVATE_GROUP") {
      if (!dto.resourceId) {
        throw new DomainException(HttpStatus.BAD_REQUEST, "RESOURCE_ID_REQUIRED", "resourceId (private group ID) is required.");
      }
      const grp = await this.prisma.financialGroup.findUnique({ where: { id: dto.resourceId } });
      if (
        !grp ||
        grp.householdId !== auth.householdId ||
        grp.type !== "PRIVATE" ||
        grp.ownerParticipantId !== auth.participantId
      ) {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          "NOT_RESOURCE_OWNER",
          "You may only share your own private financial group.",
        );
      }
      moduleName = "*";
      groupId = grp.id;
      objectId = grp.id;
    } else if (dto.resourceType === "SALARY") {
      moduleName = "salaries";
      objectType = "PARTICIPANT_SALARY";
      objectId = auth.participantId;
    } else if (dto.resourceType === "PRIVATE_AUDIT") {
      moduleName = "audit";
      objectType = "PARTICIPANT_AUDIT";
      objectId = auth.participantId;
    } else if (dto.resourceType === "CREDIT_CARD") {
      if (!dto.resourceId) {
        throw new DomainException(HttpStatus.BAD_REQUEST, "RESOURCE_ID_REQUIRED", "resourceId (credit card ID) is required.");
      }
      const card = await this.prisma.creditCard.findUnique({ where: { id: dto.resourceId } });
      if (!card || card.householdId !== auth.householdId || card.ownerParticipantId !== auth.participantId) {
        throw new DomainException(HttpStatus.FORBIDDEN, "NOT_RESOURCE_OWNER", "You may only share your own credit card.");
      }
      moduleName = "credit_cards";
      objectId = card.id;
    } else if (dto.resourceType === "PRIVATE_LOAN") {
      if (!dto.resourceId) {
        throw new DomainException(HttpStatus.BAD_REQUEST, "RESOURCE_ID_REQUIRED", "resourceId (private loan ID) is required.");
      }
      const pl = await this.prisma.privateLoan.findUnique({ where: { id: dto.resourceId } });
      if (!pl || pl.householdId !== auth.householdId || pl.ownerParticipantId !== auth.participantId) {
        throw new DomainException(HttpStatus.FORBIDDEN, "NOT_RESOURCE_OWNER", "You may only share your own private loan.");
      }
      moduleName = "private_loans";
      objectId = pl.id;
    }

    // PD-07: Owner-controlled private sharing is strictly READ-only.
    const grant = await this.prisma.accessGrant.create({
      data: {
        householdId: auth.householdId,
        userId: recipient.id,
        groupId,
        objectType,
        objectId,
        module: moduleName,
        action: "read",
        effect: "ALLOW",
        reason: dto.reason?.trim() || `Owner-controlled read-only share (${dto.resourceType})`,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        grantedByUserId: auth.userId,
      },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: recipient.id,
      eventType: "PRIVATE_RESOURCE_SHARED",
      metadata: { grantId: grant.id, resourceType: dto.resourceType, resourceId: objectId },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "access",
      entityType: "private_share",
      entityId: grant.id,
      action: "SHARE",
      subject: `Shared ${dto.resourceType} (read-only) with ${recipient.participant.displayName}`,
      metadata: { ownerParticipantId: auth.participantId, targetUserId: recipient.id },
    });

    return grant;
  }

  async listPrivateShares(auth: AuthContext) {
    const items = await this.prisma.accessGrant.findMany({
      where: {
        householdId: auth.householdId,
        grantedByUserId: auth.userId,
        action: "read",
        effect: "ALLOW",
        objectType: {
          in: ["PRIVATE_GROUP", "PARTICIPANT_SALARY", "CREDIT_CARD", "PRIVATE_LOAN", "PARTICIPANT_AUDIT"],
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return { items };
  }

  @Atomic
  async revokePrivateShare(auth: AuthContext, grantId: string) {
    const grant = await this.prisma.accessGrant.findUnique({ where: { id: grantId } });
    if (!grant || grant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "GRANT_NOT_FOUND", "Private share not found.");
    }
    if (grant.grantedByUserId !== auth.userId) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "NOT_RESOURCE_OWNER",
        "Only the resource owner who created this share may revoke it.",
      );
    }
    await this.prisma.accessGrant.update({
      where: { id: grantId },
      data: { revokedAt: new Date() },
    });
    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: grant.userId,
      eventType: "PRIVATE_RESOURCE_SHARE_REVOKED",
      metadata: { grantId },
    });
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "access",
      entityType: "private_share",
      entityId: grantId,
      action: "REVOKE",
      subject: `Revoked private share ${grant.objectType ?? grant.module}`,
      metadata: { ownerParticipantId: auth.participantId, targetUserId: grant.userId },
    });
    return { revoked: true };
  }

  async listTemporaryAdminAccess(auth: AuthContext) {
    const items = await this.prisma.temporaryAdminAccess.findMany({
      where: auth.isAdmin
        ? { householdId: auth.householdId }
        : { householdId: auth.householdId, targetParticipantId: auth.participantId },
      orderBy: { createdAt: "desc" },
      include: {
        adminUser: {
          select: { id: true, username: true, participant: { select: { displayName: true } } },
        },
        targetParticipant: { select: { id: true, displayName: true } },
      },
    });
    return { items };
  }

  async revokeTemporaryAdminAccess(auth: AuthContext, id: string) {
    const existing = await this.prisma.temporaryAdminAccess.findUnique({ where: { id } });
    // The person whose data it opens may end it too.
    if (!auth.isAdmin && existing?.targetParticipantId !== auth.participantId) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Temporary access record not found.");
    }
    const updated = await this.prisma.temporaryAdminAccess.update({
      where: { id },
      data: { revokedAt: new Date(), revokedByUserId: auth.userId },
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "TEMPORARY_ADMIN_ACCESS_REVOKED",
      severity: "INFO",
      metadata: { accessId: id },
    });
    return updated;
  }
}
