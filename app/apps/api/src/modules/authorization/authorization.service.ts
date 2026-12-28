import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { SecurityEventsService } from "../security/security-events.service";
import { accessScope, isInForce, OWNER } from "./temporary-access";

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

/** Modules whose records belong to one financial group; a grant may be limited to a group here. */
export const GROUP_MODULES: ReadonlySet<string> = new Set([
  "groups", "allocation_rules", "expenses", "templates", "subscriptions", "payments", "contributions",
  "settlements", "loans", "dashboard", "reports", "audit", "data",
]);
/** Modules shared by the whole household; only an administrator may grant these. */
export const HOUSEHOLD_MODULES: ReadonlySet<string> = new Set(["participants", "registers", "periods"]);
/** One person's own finances: opened by that person's read-only share or by temporary access, never by a grant. */
export const PRIVATE_MODULES: ReadonlySet<string> = new Set(["salaries", "credit_cards", "private_loans"]);

const ACCOUNT = { select: { id: true, isActive: true } } as const;

interface GrantLike {
  module: string;
  action: string;
  effect: string;
  groupId: string | null;
  objectId: string | null;
  fieldName?: string | null;
  grantedByUserId?: string;
}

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

  /** Grants that are neither revoked nor expired. */
  private activeGrants(auth: Pick<AuthContext, "userId" | "householdId">) {
    return this.prisma.accessGrant.findMany({
      where: {
        userId: auth.userId,
        householdId: auth.householdId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    });
  }

  /** Whether a grant's module, action, group, object and field cover this check. */
  private grantCovers(g: GrantLike, ctx: PermissionCheckContext): boolean {
    if (!this.matchesPattern(g.module, ctx.module) || !this.matchesPattern(g.action, ctx.action)) return false;
    const deny = g.effect === "DENY";
    // Unknown field: a denial still counts, an allowance never does.
    if (g.fieldName && g.fieldName !== ctx.fieldName && !(deny && !ctx.fieldName)) return false;
    if (g.groupId && g.groupId !== ctx.groupId) {
      // "May this user list such records at all?" The list itself is then limited to the group.
      return !deny && !ctx.groupId && (!g.objectId || g.objectId === g.groupId) && ctx.action !== "write" && GROUP_MODULES.has(ctx.module);
    }
    if (g.groupId && !GROUP_MODULES.has(ctx.module) && !PRIVATE_MODULES.has(ctx.module)) return false;
    if (g.objectId && !g.groupId && g.objectId !== ctx.objectId) {
      return !deny && !ctx.objectId && !ctx.ownerParticipantId && ctx.action !== "write" &&
        (PRIVATE_MODULES.has(ctx.module) || ctx.module === "audit");
    }
    return true;
  }

  /** Somebody else as they would act now, or null without a usable account. For checking rights only. */
  async contextOf(participantId: string): Promise<AuthContext | null> {
    const user = await this.prisma.user.findUnique({ where: { participantId }, include: { participant: true, userRoles: { include: { role: true } } } });
    if (!user?.isActive || user.participant.isArchived) return null;
    const roleKeys = user.userRoles.map((entry) => entry.role.key);
    return {
      userId: user.id, participantId, householdId: user.participant.householdId, username: user.username, displayName: user.participant.displayName,
      sessionId: "", isAdmin: roleKeys.includes("admin"), roleKeys, reauthenticatedAt: null, isActiveUser: true,
    };
  }

  /**
   * The account in use of a participant, whose own shares are the only ones that open their private
   * records. A deactivated account shares nothing (B6).
   */
  private async accountOf(participantId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({ where: { participantId, isActive: true }, select: { id: true } });
    return user?.id ?? null;
  }

  /**
   * Records of these kinds that their owner shares with this user (PD-07). A grant made by anyone
   * else, an administrator included, never counts.
   */
  async getSharedObjectIds(auth: AuthContext, module: string, objectType: string): Promise<string[]> {
    const shares = (await this.activeGrants(auth)).filter((g) =>
      g.effect === "ALLOW" && g.objectType === objectType && g.objectId && g.grantedByUserId !== auth.userId &&
      this.matchesPattern(g.module, module) && this.matchesPattern(g.action, "read"));
    if (!shares.length) return [];
    const ids = shares.map((g) => g.objectId!);
    const owners = objectType === "CREDIT_CARD"
      ? await this.prisma.creditCard.findMany({ where: { id: { in: ids } }, select: { id: true, ownerParticipant: { select: { user: ACCOUNT } } } })
      : objectType === "PRIVATE_LOAN"
        ? await this.prisma.privateLoan.findMany({ where: { id: { in: ids } }, select: { id: true, ownerParticipant: { select: { user: ACCOUNT } } } })
        : (await this.prisma.participant.findMany({ where: { id: { in: ids } }, select: { id: true, user: ACCOUNT } }))
          .map((row) => ({ id: row.id, ownerParticipant: { user: row.user } }));
    const ownerOf = new Map(owners.map((row) => [row.id, row.ownerParticipant.user?.isActive ? row.ownerParticipant.user.id : null]));
    return ids.filter((id, index) => ownerOf.get(id) === shares[index]!.grantedByUserId);
  }

  /** An administrator's temporary access that counts now, for reading or, only when it says so, for writing. */
  private async temporaryAccess(adminUserId: string, module: string | undefined, action: string, targetParticipantId?: string) {
    const rows = await this.prisma.temporaryAdminAccess.findMany({
      where: { adminUserId, ...(targetParticipantId ? { targetParticipantId } : {}), revokedAt: null, expiresAt: { gt: new Date() } },
      include: { targetParticipant: OWNER },
    });
    return rows.filter((row) => isInForce(row) && (action === "read" || row.accessLevel === "WRITE") && (!module || accessScope(row).includes(module)));
  }

  async hasActiveTempAdminAccess(adminUserId: string, targetParticipantId: string, module?: string, action = "read"): Promise<boolean> {
    return (await this.temporaryAccess(adminUserId, module, action, targetParticipantId)).length > 0;
  }

  async getActiveTempAdminTargetIds(adminUserId: string, module?: string, action = "read"): Promise<string[]> {
    return [...new Set((await this.temporaryAccess(adminUserId, module, action)).map((row) => row.targetParticipantId))];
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
    const [userRoles, accessGrants] = await Promise.all([
      this.prisma.userRole.findMany({
        where: { userId: auth.userId },
        include: { role: { include: { grants: true } } },
      }),
      this.activeGrants(auth),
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

    // A grant can never lock an administrator out; changing their role can (and needs renewed sign-in).
    if (!auth.isAdmin && accessGrants.some((g) => g.effect === "DENY" && this.grantCovers(g, ctx))) return false;

    // 2. Private financial data boundary: nobody but the owner gets automatic access, and only the
    // owner's own read-only share or approved temporary access opens it (PD-07, PD-12).
    if (
      ctx.isPrivateResource &&
      ctx.ownerParticipantId &&
      ctx.ownerParticipantId !== auth.participantId
    ) {
      const shares = ctx.action !== "read" ? [] : accessGrants.filter((g) =>
        g.effect === "ALLOW" &&
        this.matchesPattern(g.module, ctx.module) &&
        this.matchesPattern(g.action, "read") &&
        !g.fieldName &&
        (g.groupId ? g.groupId === ctx.groupId
          : Boolean(g.objectId) && (g.objectId === ctx.objectId || g.objectId === ctx.ownerParticipantId)));
      if (shares.length) {
        const owner = await this.accountOf(ctx.ownerParticipantId);
        if (owner && shares.some((g) => g.grantedByUserId === owner)) return true;
      }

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
    if (accessGrants.some((g) => g.effect === "ALLOW" && this.grantCovers(g, ctx))) return true;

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
    const [groups, memberships, grants, tempAdminTargets] = await Promise.all([
      this.prisma.financialGroup.findMany({
        where: { householdId: auth.householdId },
        select: { id: true, type: true, ownerParticipantId: true, ownerParticipant: { select: { user: ACCOUNT } } },
      }),
      this.prisma.groupMembership.findMany({
        where: { participantId: auth.participantId, status: "ACTIVE" },
        select: { groupId: true, role: true },
      }),
      this.activeGrants(auth),
      auth.isAdmin
        ? this.getActiveTempAdminTargetIds(auth.userId, module, action)
        : Promise.resolve([] as string[]),
    ]);

    const memberGroupIds = new Set(memberships.map((m) => m.groupId));
    // Records are never handed out with a field missing, so a refused field refuses the group's records.
    const limited = grants.filter((g) => g.groupId && (!g.fieldName || g.effect === "DENY") && this.matchesPattern(g.module, module) && this.matchesPattern(g.action, action));
    const deniedGroupIds = new Set(auth.isAdmin ? [] : limited.filter((g) => g.effect === "DENY").map((g) => g.groupId!));
    const allowing = limited.filter((g) => g.effect === "ALLOW");
    const explicitlyAllowedGroupIds = new Set(allowing.map((g) => g.groupId!));
    const tempTargetSet = new Set(tempAdminTargets);

    const accessible: string[] = [];
    for (const group of groups) {
      if (deniedGroupIds.has(group.id)) continue;

      if (group.type === "PRIVATE") {
        const isOwner = group.ownerParticipantId === auth.participantId;
        // Only the owner can share a private group, and only for reading (PD-07).
        const owner = group.ownerParticipant?.user;
        const ownerUserId = owner?.isActive ? owner.id : null;
        const isExplicitlyShared = action !== "write" && Boolean(ownerUserId) &&
          allowing.some((g) => g.groupId === group.id && g.grantedByUserId === ownerUserId);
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

  /**
   * The groups whose records of this kind may be in something that gathers several kinds, such as an export
   * or a search: none without the right to read them at all, and none where `way` out is refused (B4).
   */
  async getReadableGroupIds(auth: AuthContext, module: string, way?: { module: string; action: string }): Promise<string[]> {
    if (!(await this.hasPermission(auth, { module, action: "read" }))) return [];
    const readable = await this.getAccessibleGroupIds(auth, module, "read");
    if (!way || auth.isAdmin) return readable;
    const refused = new Set((await this.activeGrants(auth))
      .filter((g) => g.effect === "DENY" && this.matchesPattern(g.module, way.module) && this.matchesPattern(g.action, way.action))
      .map((g) => g.groupId));
    return readable.filter((id) => !refused.has(id));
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

  /**
   * Whether this user may do something for the whole household rather than inside one group: an
   * administrator, a role with household scope, or a grant that an administrator gave without a group.
   */
  async hasHouseholdPermission(auth: AuthContext, module: string, action: string): Promise<boolean> {
    if (!(await this.hasPermission(auth, { module, action }))) return false;
    if (auth.isAdmin) return true;
    const [userRoles, grants] = await Promise.all([
      this.prisma.userRole.findMany({ where: { userId: auth.userId }, include: { role: { include: { grants: true } } } }),
      this.activeGrants(auth),
    ]);
    const covers = (g: { module: string; action: string; effect: string }) =>
      g.effect === "ALLOW" && this.matchesPattern(g.module, module) && this.matchesPattern(g.action, action);
    return userRoles.some((entry) => entry.role.grants.some((g) => g.scopeType === "HOUSEHOLD" && covers(g))) ||
      grants.some((g) => !g.groupId && !g.objectId && !g.fieldName && covers(g));
  }

  /**
   * Whether this user may decide how costs are shared: in one group, or for the whole household when
   * no group is given. Membership alone never gives it; a role or a grant must. The owner of a
   * private group decides there, unless their role only reads.
   */
  async mayChangeAllocation(auth: AuthContext, groupId: string | null): Promise<boolean> {
    if (!groupId) return this.hasHouseholdPermission(auth, "allocation_rules", "write");
    const group = await this.prisma.financialGroup.findUnique({ where: { id: groupId } });
    if (!group || group.householdId !== auth.householdId) return false;
    if (group.type === "PRIVATE" && group.ownerParticipantId === auth.participantId) {
      return this.hasPermission(auth, { module: "expenses", action: "write", groupId, ownerParticipantId: auth.participantId, isPrivateResource: true });
    }
    return (await this.hasPermission(auth, {
      module: "allocation_rules", action: "write", groupId,
      ownerParticipantId: group.ownerParticipantId, isPrivateResource: group.type === "PRIVATE",
    })) && (await this.getAccessibleGroupIds(auth, "allocation_rules", "write")).includes(groupId);
  }

  async assertMayChangeAllocation(auth: AuthContext, groupId: string | null): Promise<void> {
    if (await this.mayChangeAllocation(auth, groupId)) return;
    if (groupId && !(await this.prisma.financialGroup.findFirst({ where: { id: groupId, householdId: auth.householdId }, select: { id: true } }))) {
      throw new DomainException(HttpStatus.NOT_FOUND, "GROUP_NOT_FOUND", "Financial group not found.");
    }
    await this.securityEvents.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName,
      eventType: "ACCESS_DENIED", severity: "WARN",
      metadata: { module: "allocation_rules", action: "write", groupId },
    });
    throw new DomainException(
      HttpStatus.FORBIDDEN,
      "ALLOCATION_CHANGE_FORBIDDEN",
      groupId
        ? "Changing how this group shares costs needs a permission that an administrator or the group's manager gives."
        : "Changing how the whole household shares costs needs a permission that an administrator gives.",
    );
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
      },
    });
    if (!participant || participant.householdId !== auth.householdId) {
      throw new DomainException(
        HttpStatus.NOT_FOUND,
        "PARTICIPANT_NOT_FOUND",
        "Participant not found.",
      );
    }

    // Nobody's finances are open by default, also not those of somebody without an account. An
    // administrator who records their salary opens temporary access first, with a reason (PD-IPA-19).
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
        include: { targetParticipant: OWNER },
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
      activeTemporaryAdminAccess: tempAdmin.filter((row) => isInForce(row)).map(({ targetParticipant, ...row }) => ({
        ...row, targetParticipant: { id: targetParticipant.id, displayName: targetParticipant.displayName },
      })),
    };
  }
}
