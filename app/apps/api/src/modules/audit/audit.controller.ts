import { Controller, Get, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AuditEvent } from "@prisma/client";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import { buildPaginatedResult, normalizePagination } from "../../common/pagination";
import { PrismaService } from "../../prisma/prisma.service";
import { AuthorizationService, PRIVATE_MODULES } from "../authorization/authorization.service";

/** Shared settings and registers: nothing in these events belongs to one group or one person's finances. */
const HOUSEHOLD_WIDE = new Set(["household", "settings", "setup", "participants", "registers"]);
/** Accounts, profiles and access: administrators, and the people an event is about. */
const PERSONAL = new Set(["users", "profile", "access"]);

export interface AuditScope {
  userId: string;
  isAdmin: boolean;
  groups: ReadonlySet<string>;
  /** Participants whose private history this user may read: their own, shared, or temporarily opened. */
  participants: ReadonlySet<string>;
}

interface AuditEventLike {
  module: string;
  entityType: string;
  entityId: string;
  actorUserId: string | null;
  afterJson: string | null;
  beforeJson: string | null;
  metadataJson: string;
}

/** Events read at a time. The visibility rule needs their contents, so they cannot be counted in the database. */
export const SCAN_BATCH = 500;

const parse = (json: string | null): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(json ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const text = (value: unknown) => (typeof value === "string" && value ? value : null);

/**
 * Whether a user may see an audit event (FR-006, FR-007, FR-063, PD-12). An event that names a
 * private owner or a group follows that owner's or group's access, whatever module wrote it. An
 * event of a module not listed here is hidden from everyone but its author and administrators,
 * so a new kind of event cannot leak by being forgotten.
 */
export function mayReadAuditEvent(event: AuditEventLike, scope: AuditScope, ruleGroups: ReadonlyMap<string, string | null>): boolean {
  if (event.actorUserId === scope.userId) return true;
  const meta = parse(event.metadataJson);
  const state = { ...parse(event.beforeJson), ...parse(event.afterJson) };

  if (PRIVATE_MODULES.has(event.module)) {
    const owner = text(meta["participantId"]) ?? text(meta["ownerParticipantId"]);
    return owner !== null && scope.participants.has(owner);
  }
  if (event.module === "allocation_rules") {
    // Rules name their group in the record itself; versions only name their rule.
    const ruleId = event.entityType === "allocation_rule" ? event.entityId : text(state["allocationRuleId"]);
    const group = text(meta["groupId"]) ?? (ruleId && ruleGroups.has(ruleId) ? ruleGroups.get(ruleId)! : ruleId ? undefined : null);
    return group === undefined ? false : group === null ? true : scope.groups.has(group);
  }
  const group = text(meta["groupId"]) ?? text(state["groupId"]) ??
    (event.entityType === "financial_group" ? event.entityId : null);
  if (group) return scope.groups.has(group);
  // A correction, or any other financial event, without a group could be anyone's.
  if (event.module === "periods") return event.entityType === "period";
  if (HOUSEHOLD_WIDE.has(event.module)) return true;
  if (PERSONAL.has(event.module)) {
    const person = text(meta["targetParticipantId"]) ?? text(meta["ownerParticipantId"]) ?? text(state["participantId"]);
    return scope.isAdmin || (person !== null && scope.participants.has(person)) ||
      text(meta["targetUserId"]) === scope.userId || event.entityId === scope.userId;
  }
  return scope.isAdmin;
}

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

    const [accessibleGroups, activeTempAdminTargets, sharedAudits, rules] = await Promise.all([
      this.authz.getAccessibleGroupIds(auth, "audit", "read"),
      auth.isAdmin
        ? this.authz.getActiveTempAdminTargetIds(auth.userId, "audit", "read")
        : Promise.resolve([] as string[]),
      this.authz.getSharedObjectIds(auth, "audit", "PARTICIPANT_AUDIT"),
      this.prisma.allocationRule.findMany({ where: { householdId: auth.householdId }, select: { id: true, groupId: true } }),
    ]);
    const scope: AuditScope = {
      userId: auth.userId,
      isAdmin: auth.isAdmin,
      groups: new Set(accessibleGroups),
      participants: new Set([auth.participantId, ...activeTempAdminTargets, ...sharedAudits]),
    };
    const ruleGroups = new Map(rules.map((rule) => [rule.id, rule.groupId]));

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

    // Only one batch and one page are held in memory, however long the history is.
    const start = (params.page - 1) * params.pageSize;
    const page: AuditEvent[] = [];
    let total = 0;
    let last: string | undefined;
    for (;;) {
      const batch: AuditEvent[] = await this.prisma.auditEvent.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: SCAN_BATCH,
        ...(last ? { cursor: { id: last }, skip: 1 } : {}),
      });
      for (const event of batch) {
        if (!mayReadAuditEvent(event, scope, ruleGroups)) continue;
        if (total >= start && page.length < params.pageSize) page.push(event);
        total += 1;
      }
      last = batch.at(-1)?.id;
      if (batch.length < SCAN_BATCH) break;
    }
    return buildPaginatedResult(page, total, params);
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
