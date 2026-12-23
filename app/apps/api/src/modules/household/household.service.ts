import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { HttpStatus, Injectable } from "@nestjs/common";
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
import { getEnv } from "../../config/env";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { hashPassword, validatePasswordStrength } from "../auth/crypto.util";
import { AuthorizationService } from "../authorization/authorization.service";
import { SecurityEventsService } from "../security/security-events.service";
import type {
  AdminCreateUserDto,
  AssignUserRolesDto,
  CreateAccessGrantDto,
  CreateAccessRequestDto,
  CreateGroupDto,
  CreateParticipantDto,
  CreatePrivateShareDto,
  CreateRoleDto,
  GrantTemporaryAdminAccessDto,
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
  constructor(
    private readonly prisma: PrismaService,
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

  async updateProfile(auth: AuthContext, dto: UpdateProfileDto) {
    if (dto.email) {
      const emailNorm = dto.email.trim().toLowerCase();
      const conflict = await this.prisma.user.findFirst({
        where: { emailNorm, id: { not: auth.userId } },
      });
      if (conflict) {
        throw new DomainException(HttpStatus.CONFLICT, "EMAIL_IN_USE", "Email address is already in use.");
      }
      await this.prisma.user.update({
        where: { id: auth.userId },
        data: { email: dto.email.trim(), emailNorm, version: { increment: 1 } },
      });
    }
    const hasNameChange =
      dto.firstName !== undefined ||
      dto.middleName !== undefined ||
      dto.lastName !== undefined ||
      dto.displayName !== undefined;
    if (hasNameChange) {
      const currentParticipant = await this.prisma.participant.findUniqueOrThrow({
        where: { id: auth.participantId },
      });
      const normalized = normalizeParticipantNames({
        firstName: dto.firstName,
        middleName: dto.middleName,
        lastName: dto.lastName,
        displayName: dto.displayName,
        fallback: {
          firstName: currentParticipant.firstName,
          middleName: currentParticipant.middleName,
          lastName: currentParticipant.lastName,
          displayName: currentParticipant.displayName,
        },
      });
      await this.prisma.participant.update({
        where: { id: auth.participantId },
        data: {
          firstName: normalized.firstName,
          middleName: normalized.middleName,
          lastName: normalized.lastName,
          displayName: normalized.displayName,
          version: { increment: 1 },
        },
      });
    }
    return this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: {
        id: true,
        username: true,
        email: true,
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

    let updatedVersion = 1;
    try {
      const updated = await this.prisma.userPreferences.upsert({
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
      updatedVersion = updated.version;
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

    await this.prisma.userPreferences.upsert({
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

    return { removed: true };
  }

  // ---- PARTICIPANTS ----

  async listParticipants(
    auth: AuthContext,
    query: { page?: string; pageSize?: string; search?: string; includeArchived?: string },
  ) {
    const params = normalizePagination(query, 5);
    const includeArchived = query.includeArchived === "true";

    const where = {
      householdId: auth.householdId,
      ...(includeArchived ? {} : { isArchived: false }),
      ...(params.search
        ? { displayName: { contains: params.search } }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.participant.findMany({
        where,
        orderBy: { displayName: "asc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
        include: {
          user: {
            select: {
              id: true,
              username: true,
              email: true,
              isActive: true,
              userRoles: { include: { role: { select: { id: true, key: true, name: true } } } },
            },
          },
        },
      }),
      this.prisma.participant.count({ where }),
    ]);

    return buildPaginatedResult(items, total, params);
  }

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
      if (nextRoleKey !== "admin") {
        await this.assertNotLastAdmin(auth.householdId, existing.user.id);
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const p = await tx.participant.update({
        where: { id },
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
    if (existing.user) {
      await this.assertNotLastAdmin(auth.householdId, existing.user.id);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (existing.user) {
        await tx.user.update({
          where: { id: existing.user.id },
          data: { isActive: false, deactivatedAt: new Date(), version: { increment: 1 } },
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
    if (existing.user) {
      await this.assertNotLastAdmin(auth.householdId, existing.user.id);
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

    await this.prisma.$transaction(async (tx) => {
      if (existing.user) {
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

  private async assertNotLastAdmin(householdId: string, userIdToAffect: string): Promise<void> {
    const activeAdmins = await this.prisma.userRole.findMany({
      where: {
        role: { householdId, key: "admin" },
        user: { isActive: true },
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

  async listUsers(auth: AuthContext, query: { page?: string; pageSize?: string; search?: string }) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const params = normalizePagination(query, 5);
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
    const [items, total] = await Promise.all([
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
          createdAt: true,
          participant: { select: { id: true, displayName: true, isArchived: true } },
          totpSecret: { select: { isEnabled: true } },
          userRoles: { include: { role: { select: { id: true, key: true, name: true } } } },
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    return buildPaginatedResult(items, total, params);
  }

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

    const role = await this.prisma.role.findFirst({
      where: {
        householdId: auth.householdId,
        OR: [{ id: dto.roleKeyOrId }, { key: dto.roleKeyOrId }],
      },
    });
    if (!role) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "ROLE_NOT_FOUND", "Role not found.");
    }

    const usernameNorm = dto.username.trim().toLowerCase();
    const emailNorm = dto.email ? dto.email.trim().toLowerCase() : null;
    const conflict = await this.prisma.user.findFirst({
      where: { OR: [{ usernameNorm }, ...(emailNorm ? [{ emailNorm }] : [])] },
    });
    if (conflict) {
      throw new DomainException(HttpStatus.CONFLICT, "IDENTITY_ALREADY_EXISTS", "Username or email already exists.");
    }

    const passwordHash = await hashPassword(dto.password);
    const todayIso = new Date().toISOString().slice(0, 10);

    const created = await this.prisma.$transaction(async (tx) => {
      const normalized = normalizeParticipantNames({
        firstName: dto.firstName,
        middleName: dto.middleName,
        lastName: dto.lastName,
        displayName: dto.displayName,
      });
      const participant = dto.participantId
        ? await tx.participant.update({
            where: { id: dto.participantId },
            data: { designatedRoleKey: role.key },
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
          username: dto.username.trim(),
          usernameNorm,
          email: dto.email?.trim() ?? null,
          emailNorm,
          passwordHash,
          isActive: true,
        },
      });
      await tx.userPreferences.create({ data: { userId: user.id } });
      await tx.userRole.create({
        data: { userId: user.id, roleId: role.id, assignedByUserId: auth.userId },
      });
      await deliverPendingParticipantNotifications(tx, participant.id, user.id);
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
      return { user, participant };
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: created.user.id,
      eventType: "USER_CREATED",
      metadata: { roleKey: role.key },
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
    if (!dto.isActive) {
      await this.assertNotLastAdmin(auth.householdId, userId);
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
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
      }
      return u;
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      targetUserId: userId,
      eventType: dto.isActive ? "USER_REACTIVATED" : "USER_DEACTIVATED",
      severity: "WARN",
    });

    return { id: updated.id, isActive: updated.isActive, deactivatedAt: updated.deactivatedAt };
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
    if (!willStillBeAdmin) {
      await this.assertNotLastAdmin(auth.householdId, userId);
    }

    await this.prisma.$transaction(async (tx) => {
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

  async createGroup(auth: AuthContext, dto: CreateGroupDto) {
    if (dto.type === "SHARED") {
      await this.authz.assertPermission(auth, { module: "groups", action: "write" });
    } else {
      // Read-only roles (e.g. viewer) cannot create private groups either
      await this.authz.assertPermission(auth, { module: "expenses", action: "write" });
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const memberIds =
      dto.type === "PRIVATE"
        ? [auth.participantId]
        : [...new Set([auth.participantId, ...(dto.memberParticipantIds ?? [])])];

    const participants = await this.prisma.participant.findMany({
      where: { householdId: auth.householdId, id: { in: memberIds } },
    });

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
    const existing = await this.prisma.financialGroup.findUniqueOrThrow({
      where: { id: groupId },
    });
    if (existing.version !== dto.version) {
      throwVersionConflict(existing.version, "FinancialGroup");
    }

    const updated = await this.prisma.financialGroup.update({
      where: { id: groupId },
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
    });
    return updated;
  }

  async upsertGroupMember(auth: AuthContext, groupId: string, dto: UpsertGroupMemberDto) {
    const group = await this.authz.assertGroupAccess(auth, groupId, "groups", "write");
    if (group.type === "PRIVATE") {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "PRIVATE_GROUP_SINGLE_OWNER",
        "Private groups cannot add additional members. Use explicit access grants to share.",
      );
    }

    const participant = await this.prisma.participant.findUnique({
      where: { id: dto.participantId },
    });
    if (!participant || participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PARTICIPANT_NOT_FOUND", "Participant not found.");
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const membership = await this.prisma.groupMembership.upsert({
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
    });
    return membership;
  }

  // ---- ROLES, ACCESS GRANTS, REQUESTS & TEMPORARY ADMIN ACCESS ----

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

  async createAccessGrant(auth: AuthContext, dto: CreateAccessGrantDto) {
    if (!auth.isAdmin) {
      // Group managers may only grant access for groups they manage
      if (!dto.groupId) {
        throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
      }
      const mgr = await this.prisma.groupMembership.findUnique({
        where: { groupId_participantId: { groupId: dto.groupId, participantId: auth.participantId } },
      });
      if (!mgr || mgr.role !== "MANAGER" || mgr.status !== "ACTIVE") {
        throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Group Manager role required for this group.");
      }
    }

    const grant = await this.prisma.accessGrant.create({
      data: {
        householdId: auth.householdId,
        userId: dto.userId,
        groupId: dto.groupId ?? null,
        objectType: dto.objectType ?? null,
        objectId: dto.objectId ?? null,
        module: dto.module,
        action: dto.action,
        fieldName: dto.fieldName ?? null,
        effect: dto.effect,
        reason: dto.reason ?? "",
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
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

  async listAccessGrants(auth: AuthContext, userId?: string) {
    const targetUserId = auth.isAdmin && userId ? userId : auth.userId;
    const items = await this.prisma.accessGrant.findMany({
      where: { householdId: auth.householdId, userId: targetUserId },
      orderBy: { createdAt: "desc" },
    });
    return { items };
  }

  async revokeAccessGrant(auth: AuthContext, grantId: string) {
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const grant = await this.prisma.accessGrant.findUnique({ where: { id: grantId } });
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
    const reqRecord = await this.prisma.accessRequest.findUnique({ where: { id: requestId } });
    if (!reqRecord || reqRecord.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "REQUEST_NOT_FOUND", "Access request not found.");
    }
    if (reqRecord.status !== "PENDING") {
      throw new DomainException(HttpStatus.CONFLICT, "REQUEST_ALREADY_REVIEWED", "Access request already reviewed.");
    }
    if (!auth.isAdmin) {
      if (!reqRecord.groupId) {
        throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
      }
      const mgr = await this.prisma.groupMembership.findUnique({
        where: {
          groupId_participantId: {
            groupId: reqRecord.groupId,
            participantId: auth.participantId,
          },
        },
      });
      if (!mgr || mgr.role !== "MANAGER" || mgr.status !== "ACTIVE") {
        throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Group Manager role required.");
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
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
      return reviewed;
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
    if (!auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Administrator role required.");
    }
    const existing = await this.prisma.temporaryAdminAccess.findUnique({ where: { id } });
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
