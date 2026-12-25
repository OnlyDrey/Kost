import { Controller, Get, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import { buildPaginatedResult, normalizePagination } from "../../common/pagination";
import { PrismaService } from "../../prisma/prisma.service";
import { AuthorizationService } from "../authorization/authorization.service";

const PRIVATE_MODULES = new Set(["salaries", "private_loans", "credit_cards"]);
const GROUP_SCOPED_MODULES = new Set([
  "expenses",
  "payments",
  "templates",
  "subscriptions",
  "contributions",
  "settlements",
  "loans",
  "groups",
]);

@ApiTags("audit-and-security-history")
@Controller()
export class AuditController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
  ) {}

  @Get("audit")
  @ApiOperation({ summary: "Central immutable audit history with text, module, entityType, and actor filters (strictly privacy-scoped)" })
  async listAudit(
    @CurrentAuth() auth: AuthContext,
    @Query()
    query: {
      page?: string;
      pageSize?: string;
      search?: string;
      module?: string;
      entityType?: string;
      actorUserId?: string;
    },
  ) {
    await this.authz.assertPermission(auth, { module: "audit", action: "read" });
    const params = normalizePagination(query, 25, 200);

    const now = new Date();
    const [accessibleGroups, activeTempAdminTargets, sharedAuditGrants] = await Promise.all([
      this.authz.getAccessibleGroupIds(auth, "audit", "read"),
      auth.isAdmin
        ? this.authz.getActiveTempAdminTargetIds(auth.userId, "audit", "read")
        : Promise.resolve([] as string[]),
      this.prisma.accessGrant.findMany({
        where: {
          householdId: auth.householdId,
          userId: auth.userId,
          effect: "ALLOW",
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          objectType: "PARTICIPANT_AUDIT",
          action: { in: ["read", "*"] },
          module: { in: ["audit", "*"] },
        },
        select: { objectId: true },
      }),
    ]);
    const accessibleGroupSet = new Set(accessibleGroups);
    const allowedPrivateParticipants = new Set([
      auth.participantId,
      ...activeTempAdminTargets,
      ...sharedAuditGrants.map((g) => g.objectId).filter((id): id is string => Boolean(id)),
    ]);

    const where = {
      householdId: auth.householdId,
      ...(query.module ? { module: query.module } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(params.search
        ? {
            OR: [
              { subject: { contains: params.search } },
              { action: { contains: params.search } },
              { actorName: { contains: params.search } },
              { reason: { contains: params.search } },
            ],
          }
        : {}),
    };

    const candidates = await this.prisma.auditEvent.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    });

    // Enforce strict privacy & group boundaries on audit history (FR-006, FR-007, FR-063)
    const filtered = candidates.filter((evt) => {
      let meta: Record<string, unknown> = {};
      try {
        meta = JSON.parse(evt.metadataJson) as Record<string, unknown>;
      } catch {
        meta = {};
      }

      if (PRIVATE_MODULES.has(evt.module)) {
        if (evt.actorUserId === auth.userId) return true;
        const ownerPid =
          typeof meta["participantId"] === "string"
            ? meta["participantId"]
            : typeof meta["ownerParticipantId"] === "string"
              ? meta["ownerParticipantId"]
              : null;
        return Boolean(ownerPid && allowedPrivateParticipants.has(ownerPid));
      }

      if (GROUP_SCOPED_MODULES.has(evt.module)) {
        const gid =
          typeof meta["groupId"] === "string"
            ? meta["groupId"]
            : evt.entityType === "financial_group"
              ? evt.entityId
              : null;
        if (gid) {
          return accessibleGroupSet.has(gid);
        }
        return auth.isAdmin || evt.actorUserId === auth.userId;
      }

      return true;
    });

    const total = filtered.length;
    const start = (params.page - 1) * params.pageSize;
    const paged = filtered.slice(start, start + params.pageSize);
    return buildPaginatedResult(paged, total, params);
  }

  @Get("security-events")
  @ApiOperation({ summary: "Security event history (admin sees household; users see own login and temp-admin access events)" })
  async listSecurityEvents(
    @CurrentAuth() auth: AuthContext,
    @Query() query: { page?: string; pageSize?: string; eventType?: string },
  ) {
    const params = normalizePagination(query, 25, 200);
    const where = auth.isAdmin
      ? {
          householdId: auth.householdId,
          ...(query.eventType ? { eventType: query.eventType } : {}),
        }
      : {
          householdId: auth.householdId,
          ...(query.eventType ? { eventType: query.eventType } : {}),
          OR: [{ actorUserId: auth.userId }, { targetUserId: auth.userId }],
        };

    const [items, total] = await Promise.all([
      this.prisma.securityEvent.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      this.prisma.securityEvent.count({ where }),
    ]);

    return buildPaginatedResult(items, total, params);
  }
}
