import { Controller, Get, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentAuth, type AuthContext } from "../../common/decorators";
import { buildPaginatedResult, normalizePagination } from "../../common/pagination";
import { PrismaService } from "../../prisma/prisma.service";
import { AuthorizationService } from "../authorization/authorization.service";

@ApiTags("audit-and-security-history")
@Controller()
export class AuditController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
  ) {}

  @Get("audit")
  @ApiOperation({ summary: "Central immutable audit history with text, module, entityType, and actor filters" })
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

    // Non-admins only see their own events or shared module events (never other users' private salary/private_loan audit)
    const privateModules = ["salaries", "private_loans", "credit_cards"];
    const where = {
      householdId: auth.householdId,
      ...(query.module ? { module: query.module } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
      ...(!auth.isAdmin
        ? {
            OR: [
              { actorUserId: auth.userId },
              { module: { notIn: privateModules } },
            ],
          }
        : {}),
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

    const [items, total] = await Promise.all([
      this.prisma.auditEvent.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
      }),
      this.prisma.auditEvent.count({ where }),
    ]);

    return buildPaginatedResult(items, total, params);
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
