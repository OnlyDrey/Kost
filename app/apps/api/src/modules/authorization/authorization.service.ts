import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { SecurityEventsService } from "../security/security-events.service";

export interface PermissionCheckContext {
  module: string;
  action: string;
  groupId?: string | null;
  ownerParticipantId?: string | null;
  objectType?: string | null;
  objectId?: string | null;
  fieldName?: string | null;
  isPrivateResource?: boolean;
}

export interface BuiltInRoleSeed {
  key: string;
  name: string;
  description: string;
  grants: Array<{ module: string; action: string; scopeType: string; effect?: string }>;
}

export const BUILT_IN_ROLES: BuiltInRoleSeed[] = [
  {
    key: "admin",
    name: "Administrator",
    description: "Full household and system administration (no automatic private financial access).",
    grants: [
      { module: "*", action: "*", scopeType: "HOUSEHOLD" },
    ],
  },
  {
    key: "group_manager",
    name: "Group Manager",
    description: "Manages assigned financial groups, registers, and household finances.",
    grants: [
      { module: "participants", action: "read", scopeType: "HOUSEHOLD" },
      { module: "groups", action: "read", scopeType: "ASSIGNED" },
      { module: "groups", action: "write", scopeType: "ASSIGNED" },
      { module: "registers", action: "read", scopeType: "HOUSEHOLD" },
      { module: "registers", action: "write", scopeType: "HOUSEHOLD" },
      { module: "access", action: "read", scopeType: "ASSIGNED" },
      { module: "access", action: "approve", scopeType: "ASSIGNED" },
      { module: "salaries", action: "read", scopeType: "OWN" },
      { module: "salaries", action: "write", scopeType: "OWN" },
      { module: "allocation_rules", action: "read", scopeType: "ASSIGNED" },
      { module: "allocation_rules", action: "write", scopeType: "ASSIGNED" },
      { module: "expenses", action: "read", scopeType: "ASSIGNED" },
      { module: "expenses", action: "write", scopeType: "ASSIGNED" },
      { module: "templates", action: "read", scopeType: "ASSIGNED" },
      { module: "templates", action: "write", scopeType: "ASSIGNED" },
      { module: "subscriptions", action: "read", scopeType: "ASSIGNED" },
      { module: "subscriptions", action: "write", scopeType: "ASSIGNED" },
      { module: "payments", action: "read", scopeType: "ASSIGNED" },
      { module: "payments", action: "write", scopeType: "ASSIGNED" },
      { module: "contributions", action: "read", scopeType: "ASSIGNED" },
      { module: "contributions", action: "write", scopeType: "ASSIGNED" },
      { module: "settlements", action: "read", scopeType: "ASSIGNED" },
      { module: "settlements", action: "write", scopeType: "ASSIGNED" },
      { module: "periods", action: "read", scopeType: "HOUSEHOLD" },
      { module: "periods", action: "write", scopeType: "HOUSEHOLD" },
      { module: "loans", action: "read", scopeType: "ASSIGNED" },
      { module: "loans", action: "write", scopeType: "ASSIGNED" },
      { module: "credit_cards", action: "read", scopeType: "OWN" },
      { module: "credit_cards", action: "write", scopeType: "OWN" },
      { module: "private_loans", action: "read", scopeType: "OWN" },
      { module: "private_loans", action: "write", scopeType: "OWN" },
      { module: "dashboard", action: "read", scopeType: "ASSIGNED" },
      { module: "reports", action: "read", scopeType: "ASSIGNED" },
      { module: "reports", action: "export", scopeType: "ASSIGNED" },
      { module: "audit", action: "read", scopeType: "ASSIGNED" },
      { module: "notifications", action: "read", scopeType: "OWN" },
      { module: "notifications", action: "write", scopeType: "OWN" },
      { module: "data", action: "export", scopeType: "ASSIGNED" },
    ],
  },
  {
    key: "member",
    name: "Member",
    description: "Standard household member with access to own private data and assigned shared groups.",
    grants: [
      { module: "participants", action: "read", scopeType: "HOUSEHOLD" },
      { module: "groups", action: "read", scopeType: "ASSIGNED" },
      { module: "registers", action: "read", scopeType: "HOUSEHOLD" },
      { module: "salaries", action: "read", scopeType: "OWN" },
      { module: "salaries", action: "write", scopeType: "OWN" },
      { module: "allocation_rules", action: "read", scopeType: "ASSIGNED" },
      { module: "allocation_rules", action: "write", scopeType: "ASSIGNED" },
      { module: "expenses", action: "read", scopeType: "ASSIGNED" },
      { module: "expenses", action: "write", scopeType: "ASSIGNED" },
      { module: "templates", action: "read", scopeType: "ASSIGNED" },
      { module: "templates", action: "write", scopeType: "ASSIGNED" },
      { module: "subscriptions", action: "read", scopeType: "ASSIGNED" },
      { module: "subscriptions", action: "write", scopeType: "ASSIGNED" },
      { module: "payments", action: "read", scopeType: "ASSIGNED" },
      { module: "payments", action: "write", scopeType: "ASSIGNED" },
      { module: "contributions", action: "read", scopeType: "ASSIGNED" },
      { module: "contributions", action: "write", scopeType: "ASSIGNED" },
      { module: "settlements", action: "read", scopeType: "ASSIGNED" },
      { module: "settlements", action: "write", scopeType: "ASSIGNED" },
      { module: "periods", action: "read", scopeType: "HOUSEHOLD" },
      { module: "periods", action: "write", scopeType: "HOUSEHOLD" },
      { module: "loans", action: "read", scopeType: "ASSIGNED" },
      { module: "loans", action: "write", scopeType: "ASSIGNED" },
      { module: "credit_cards", action: "read", scopeType: "OWN" },
      { module: "credit_cards", action: "write", scopeType: "OWN" },
      { module: "private_loans", action: "read", scopeType: "OWN" },
      { module: "private_loans", action: "write", scopeType: "OWN" },
      { module: "dashboard", action: "read", scopeType: "ASSIGNED" },
      { module: "reports", action: "read", scopeType: "ASSIGNED" },
      { module: "reports", action: "export", scopeType: "ASSIGNED" },
      { module: "audit", action: "read", scopeType: "ASSIGNED" },
      { module: "notifications", action: "read", scopeType: "OWN" },
      { module: "notifications", action: "write", scopeType: "OWN" },
      { module: "access", action: "request", scopeType: "OWN" },
      { module: "data", action: "export", scopeType: "ASSIGNED" },
    ],
  },
  {
    key: "viewer",
    name: "Viewer",
    description: "Read-only access to own and assigned shared groups.",
    grants: [
      { module: "participants", action: "read", scopeType: "HOUSEHOLD" },
      { module: "groups", action: "read", scopeType: "ASSIGNED" },
      { module: "registers", action: "read", scopeType: "HOUSEHOLD" },
      { module: "salaries", action: "read", scopeType: "OWN" },
      { module: "allocation_rules", action: "read", scopeType: "ASSIGNED" },
      { module: "expenses", action: "read", scopeType: "ASSIGNED" },
      { module: "templates", action: "read", scopeType: "ASSIGNED" },
      { module: "subscriptions", action: "read", scopeType: "ASSIGNED" },
      { module: "payments", action: "read", scopeType: "ASSIGNED" },
      { module: "contributions", action: "read", scopeType: "ASSIGNED" },
      { module: "settlements", action: "read", scopeType: "ASSIGNED" },
      { module: "periods", action: "read", scopeType: "HOUSEHOLD" },
      { module: "loans", action: "read", scopeType: "ASSIGNED" },
      { module: "credit_cards", action: "read", scopeType: "OWN" },
      { module: "private_loans", action: "read", scopeType: "OWN" },
      { module: "dashboard", action: "read", scopeType: "ASSIGNED" },
      { module: "reports", action: "read", scopeType: "ASSIGNED" },
      { module: "audit", action: "read", scopeType: "ASSIGNED" },
      { module: "notifications", action: "read", scopeType: "OWN" },
    ],
  },
];

@Injectable()
export class AuthorizationService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  private matchesPattern(grantVal: string, targetVal: string): boolean {
    return grantVal === "*" || grantVal === targetVal;
  }

  async hasActiveTempAdminAccess(
    adminUserId: string,
    targetParticipantId: string,
    module?: string,
    action: string = "read",
  ): Promise<boolean> {
    const now = new Date();
    const records = await this.prisma.temporaryAdminAccess.findMany({
      where: {
        adminUserId,
        targetParticipantId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
    });
    for (const rec of records) {
      if (action !== "read") {
        // PD-07: Temporary admin access defaults to READ-only; WRITE requires explicit non-self approval.
        if (rec.accessLevel !== "WRITE" || rec.writeApprovalStatus !== "APPROVED") {
          continue;
        }
      }
      if (module) {
        let scopes: string[] = [];
        try {
          scopes = JSON.parse(rec.scopeModulesJson) as string[];
        } catch {
          scopes = [];
        }
        if (scopes.length > 0 && !scopes.includes("*") && !scopes.includes(module)) {
          continue;
        }
      }
      return true;
    }
    return false;
  }

  async getActiveTempAdminTargetIds(
    adminUserId: string,
    module?: string,
    action: string = "read",
  ): Promise<string[]> {
    const now = new Date();
    const rows = await this.prisma.temporaryAdminAccess.findMany({
      where: {
        adminUserId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
    });
    const matched: string[] = [];
    for (const rec of rows) {
      if (action !== "read") {
        if (rec.accessLevel !== "WRITE" || rec.writeApprovalStatus !== "APPROVED") {
          continue;
        }
      }
      if (module) {
        let scopes: string[] = [];
        try {
          scopes = JSON.parse(rec.scopeModulesJson) as string[];
        } catch {
          scopes = [];
        }
        if (scopes.length > 0 && !scopes.includes("*") && !scopes.includes(module)) {
          continue;
        }
      }
      matched.push(rec.targetParticipantId);
    }
    return [...new Set(matched)];
  }

  /**
   * PD-07: Returns former (INACTIVE) group memberships with their departure dates so former
   * members retain read-only access to their own historical financial records up to validTo.
   */
  async getFormerGroupMemberships(
    participantId: string,
  ): Promise<Map<string, { validFrom: string; validTo: string }>> {
    const inactive = await this.prisma.groupMembership.findMany({
      where: {
        participantId,
        status: "INACTIVE",
        validTo: { not: null },
      },
      select: { groupId: true, validFrom: true, validTo: true },
    });
    const map = new Map<string, { validFrom: string; validTo: string }>();
    for (const m of inactive) {
      if (m.validTo) {
        map.set(m.groupId, { validFrom: m.validFrom, validTo: m.validTo });
      }
    }
    return map;
  }

  /**
   * Evaluates module/action permission with explicit DENY precedence.
   */
  async hasPermission(
    auth: AuthContext,
    ctx: PermissionCheckContext,
  ): Promise<boolean> {
    const now = new Date();

    const [userRoles, accessGrants] = await Promise.all([
      this.prisma.userRole.findMany({
        where: { userId: auth.userId },
        include: { role: { include: { grants: true } } },
      }),
      this.prisma.accessGrant.findMany({
        where: {
          userId: auth.userId,
          householdId: auth.householdId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      }),
    ]);

    const roleGrants = userRoles.flatMap((ur) => ur.role.grants);

    // 1. Check explicit DENY across role grants and individual access grants
    const deniedByRole = roleGrants.some(
      (g) =>
        g.effect === "DENY" &&
        this.matchesPattern(g.module, ctx.module) &&
        this.matchesPattern(g.action, ctx.action) &&
        (!g.fieldName || !ctx.fieldName || g.fieldName === ctx.fieldName),
    );
    if (deniedByRole) return false;

    const deniedByGrant = accessGrants.some(
      (g) =>
        g.effect === "DENY" &&
        this.matchesPattern(g.module, ctx.module) &&
        this.matchesPattern(g.action, ctx.action) &&
        (!g.groupId || !ctx.groupId || g.groupId === ctx.groupId) &&
        (!g.objectId || !ctx.objectId || g.objectId === ctx.objectId) &&
        (!g.fieldName || !ctx.fieldName || g.fieldName === ctx.fieldName),
    );
    if (deniedByGrant) return false;

    // 2. Private financial data boundary: Admin NEVER gets automatic private access
    if (
      ctx.isPrivateResource &&
      ctx.ownerParticipantId &&
      ctx.ownerParticipantId !== auth.participantId
    ) {
      const hasExplicitShare = accessGrants.some(
        (g) =>
          g.effect === "ALLOW" &&
          this.matchesPattern(g.module, ctx.module) &&
          this.matchesPattern(g.action, ctx.action) &&
          ((g.groupId && g.groupId === ctx.groupId) ||
            (g.objectId && (g.objectId === ctx.objectId || g.objectId === ctx.ownerParticipantId)) ||
            (!g.groupId && !g.objectId)),
      );
      if (hasExplicitShare) return true;

      if (auth.isAdmin) {
        return this.hasActiveTempAdminAccess(
          auth.userId,
          ctx.ownerParticipantId,
          ctx.module,
          ctx.action,
        );
      }
      return false;
    }

    // 3. Check explicit ALLOW in individual access grants
    const allowedByGrant = accessGrants.some(
      (g) =>
        g.effect === "ALLOW" &&
        this.matchesPattern(g.module, ctx.module) &&
        this.matchesPattern(g.action, ctx.action) &&
        (!g.groupId || !ctx.groupId || g.groupId === ctx.groupId) &&
        (!g.objectId || !ctx.objectId || g.objectId === ctx.objectId),
    );
    if (allowedByGrant) return true;

    // 4. Check ALLOW in role grants
    return roleGrants.some(
      (g) =>
        g.effect === "ALLOW" &&
        this.matchesPattern(g.module, ctx.module) &&
        this.matchesPattern(g.action, ctx.action),
    );
  }

  async assertPermission(
    auth: AuthContext,
    ctx: PermissionCheckContext,
  ): Promise<void> {
    const allowed = await this.hasPermission(auth, ctx);
    if (!allowed) {
      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        eventType: "ACCESS_DENIED",
        severity: "WARN",
        metadata: {
          module: ctx.module,
          action: ctx.action,
          groupId: ctx.groupId ?? null,
          objectType: ctx.objectType ?? null,
        },
      });
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "You do not have permission to perform this operation.",
      );
    }
  }

  /**
   * Returns all FinancialGroup IDs accessible to the current user for the given action.
   * Private groups of other participants are strictly excluded unless explicitly shared
   * or covered by an active, non-expired TemporaryAdminAccess grant.
   */
  async getAccessibleGroupIds(
    auth: AuthContext,
    module = "expenses",
    action = "read",
  ): Promise<string[]> {
    const now = new Date();
    const [groups, memberships, grants, tempAdminTargets] = await Promise.all([
      this.prisma.financialGroup.findMany({
        where: { householdId: auth.householdId },
        select: { id: true, type: true, ownerParticipantId: true },
      }),
      this.prisma.groupMembership.findMany({
        where: { participantId: auth.participantId, status: "ACTIVE" },
        select: { groupId: true, role: true },
      }),
      this.prisma.accessGrant.findMany({
        where: {
          userId: auth.userId,
          householdId: auth.householdId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      }),
      auth.isAdmin
        ? this.getActiveTempAdminTargetIds(auth.userId, module, action)
        : Promise.resolve([] as string[]),
    ]);

    const memberGroupIds = new Set(memberships.map((m) => m.groupId));
    const deniedGroupIds = new Set(
      grants
        .filter(
          (g) =>
            g.effect === "DENY" &&
            g.groupId &&
            this.matchesPattern(g.module, module) &&
            this.matchesPattern(g.action, action),
        )
        .map((g) => g.groupId!),
    );
    const explicitlyAllowedGroupIds = new Set(
      grants
        .filter(
          (g) =>
            g.effect === "ALLOW" &&
            g.groupId &&
            this.matchesPattern(g.module, module) &&
            this.matchesPattern(g.action, action),
        )
        .map((g) => g.groupId!),
    );
    const tempTargetSet = new Set(tempAdminTargets);

    const accessible: string[] = [];
    for (const group of groups) {
      if (deniedGroupIds.has(group.id)) continue;

      if (group.type === "PRIVATE") {
        const isOwner = group.ownerParticipantId === auth.participantId;
        const isExplicitlyShared = explicitlyAllowedGroupIds.has(group.id);
        const isTempAdminAllowed =
          auth.isAdmin &&
          Boolean(group.ownerParticipantId && tempTargetSet.has(group.ownerParticipantId));
        if (isOwner || isExplicitlyShared || isTempAdminAllowed) {
          accessible.push(group.id);
        }
      } else {
        // SHARED group
        if (
          memberGroupIds.has(group.id) ||
          explicitlyAllowedGroupIds.has(group.id) ||
          auth.isAdmin
        ) {
          accessible.push(group.id);
        }
      }
    }
    return accessible;
  }

  async assertGroupAccess(
    auth: AuthContext,
    groupId: string,
    module: string,
    action: "read" | "write",
  ): Promise<{ id: string; type: string; ownerParticipantId: string | null; householdId: string }> {
    const group = await this.prisma.financialGroup.findUnique({
      where: { id: groupId },
      select: { id: true, type: true, ownerParticipantId: true, householdId: true },
    });
    if (!group || group.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "GROUP_NOT_FOUND", "Financial group not found.");
    }

    await this.assertPermission(auth, {
      module,
      action,
      groupId: group.id,
      ownerParticipantId: group.ownerParticipantId,
      isPrivateResource: group.type === "PRIVATE",
    });

    const accessible = await this.getAccessibleGroupIds(auth, module, action);
    if (!accessible.includes(group.id)) {
      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        eventType: "ACCESS_DENIED",
        severity: "WARN",
        metadata: { module, action, groupId: group.id, reason: "NOT_IN_GROUP_SCOPE" },
      });
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "GROUP_ACCESS_DENIED",
        "You do not have access to this financial group.",
      );
    }

    return group;
  }

  async assertParticipantPrivateAccess(
    auth: AuthContext,
    targetParticipantId: string,
    module: string,
    action: "read" | "write",
  ): Promise<void> {
    const participant = await this.prisma.participant.findUnique({
      where: { id: targetParticipantId },
      select: {
        id: true,
        householdId: true,
        user: { select: { id: true } },
      },
    });
    if (!participant || participant.householdId !== auth.householdId) {
      throw new DomainException(
        HttpStatus.NOT_FOUND,
        "PARTICIPANT_NOT_FOUND",
        "Participant not found.",
      );
    }

    // Administrators may manage salary records for non-login participants and pre-account members
    // so income-based allocation rules work accurately before an account exists.
    // Once a participant holds an active login account, strict PD-07 private-data rules apply.
    if (module === "salaries" && auth.isAdmin && !participant.user) {
      return;
    }

    await this.assertPermission(auth, {
      module,
      action,
      ownerParticipantId: targetParticipantId,
      isPrivateResource: true,
    });
  }

  async getEffectivePermissions(userId: string, householdId: string) {
    const now = new Date();
    const [userRoles, grants, memberships, tempAdmin] = await Promise.all([
      this.prisma.userRole.findMany({
        where: { userId },
        include: { role: { include: { grants: true } } },
      }),
      this.prisma.accessGrant.findMany({
        where: {
          userId,
          householdId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      }),
      this.prisma.user
        .findUnique({ where: { id: userId }, select: { participantId: true } })
        .then((u) =>
          u
            ? this.prisma.groupMembership.findMany({
                where: { participantId: u.participantId },
                include: { group: { select: { id: true, name: true, type: true } } },
              })
            : [],
        ),
      this.prisma.temporaryAdminAccess.findMany({
        where: { adminUserId: userId, revokedAt: null, expiresAt: { gt: now } },
        include: { targetParticipant: { select: { id: true, displayName: true } } },
      }),
    ]);

    return {
      roles: userRoles.map((ur) => ({
        id: ur.role.id,
        key: ur.role.key,
        name: ur.role.name,
        grants: ur.role.grants,
      })),
      directGrants: grants,
      groupMemberships: memberships,
      activeTemporaryAdminAccess: tempAdmin,
    };
  }
}
