import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { parseMinorUnits } from "../../common/money";
import {
  computeAllocation,
  type AllocationMethod,
  type RemainderMethod,
} from "../../domain/allocation";
import { assertValidIsoDate } from "../../domain/dates";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import { SalariesService } from "../salaries/salaries.service";
import type {
  CreateAllocationRuleDto,
  CreateAllocationRuleVersionDto,
  PreviewAllocationDto,
} from "./allocation.dto";

export interface ResolvedAllocationOutput {
  ruleId: string;
  ruleName: string;
  ruleVersionId: string;
  method: string;
  precedenceSource: "EXPLICIT" | "CATEGORY" | "GROUP_DEFAULT";
  indirectSalaryInferenceNotice: boolean;
  shares: Array<{
    participantId: string;
    participantNameSnapshot: string;
    shareMinor: bigint;
    sharePercentBps: number;
  }>;
}

export type AllocationMembers = Array<{ participantId: string; displayName: string }>;

@Injectable()
export class AllocationRulesService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly salaries: SalariesService,
    private readonly audit: AuditService,
  ) {}

  async list(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "allocation_rules", action: "read" });
    const accessibleGroupIds = await this.authz.getAccessibleGroupIds(
      auth,
      "allocation_rules",
      "read",
    );
    const items = await this.prisma.allocationRule.findMany({
      where: {
        householdId: auth.householdId,
        OR: [{ groupId: null }, { groupId: { in: accessibleGroupIds } }],
      },
      orderBy: { name: "asc" },
      include: {
        versions: {
          orderBy: { versionNumber: "desc" },
          include: {
            members: {
              include: { participant: { select: { id: true, displayName: true } } },
            },
          },
        },
      },
    });
    // One answer per group: several rules usually belong to the same one.
    const scopes = [...new Set([null, ...accessibleGroupIds, ...items.map((rule) => rule.groupId)])];
    const writable = new Set<string | null>();
    for (const scope of scopes) if (await this.authz.mayChangeAllocation(auth, scope)) writable.add(scope);
    return {
      items: items.map((rule) => ({ ...rule, canWrite: writable.has(rule.groupId) })),
      canCreateForHousehold: writable.has(null),
      writableGroupIds: [...writable].filter((id): id is string => id !== null),
    };
  }

  /**
   * A rule's members are people of this household, and for a group's own rule people of that group.
   * Otherwise a share would go to somebody who does not take part.
   */
  private async assertMembersBelong(auth: AuthContext, groupId: string | null, participantIds: string[]): Promise<void> {
    const ids = [...new Set(participantIds)];
    if (!ids.length) return;
    const known = await this.prisma.participant.count({
      where: { id: { in: ids }, householdId: auth.householdId, ...(groupId ? { groupMemberships: { some: { groupId } } } : {}) },
    });
    if (known !== ids.length) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_GROUP_MEMBER", "Participant unavailable.");
    }
  }

  /**
   * Choosing a rule for one bill, template, loan or card: it must be a rule of the same group or of
   * the whole household. Another group's rule would show its shares to people outside that group.
   */
  async assertRuleSelectable(householdId: string, groupId: string | null, ruleId: string | null | undefined): Promise<void> {
    if (!ruleId) return;
    const rule = await this.prisma.allocationRule.findFirst({
      where: { id: ruleId, householdId, isArchived: false, OR: [{ groupId: null }, ...(groupId ? [{ groupId }] : [])] },
      select: { id: true },
    });
    if (!rule) throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_ALLOCATION_RULE", "Allocation rule unavailable for this group.");
  }

  @Atomic
  async create(auth: AuthContext, dto: CreateAllocationRuleDto) {
    await this.authz.assertMayChangeAllocation(auth, dto.groupId ?? null);
    await this.assertMembersBelong(auth, dto.groupId ?? null, (dto.members ?? []).map((m) => m.participantId));
    const effectiveFrom = dto.effectiveFrom ?? await this.store.householdToday(auth.householdId);
    assertValidIsoDate(effectiveFrom, "effectiveFrom");

    const members = (dto.members ?? []).map((m) => ({
      participantId: m.participantId,
      percentBps: m.percentBps ?? null,
      fixedAmountMinor: m.fixedAmountMinor ? parseMinorUnits(m.fixedAmountMinor) : null,
      weight: m.weight ?? null,
      isPrimary: m.isPrimary ?? false,
    }));

    const rule = await this.prisma.allocationRule.create({
      data: {
        householdId: auth.householdId,
        name: dto.name.trim(),
        scopeType: dto.scopeType ?? "GENERAL",
        groupId: dto.groupId ?? null,
        versions: {
          create: {
            versionNumber: 1,
            effectiveFrom,
            method: dto.method,
            remainderMethod: dto.remainderMethod ?? null,
            createdByUserId: auth.userId,
            createdByName: auth.displayName,
            members: { create: members },
          },
        },
      },
      include: { versions: { include: { members: true } } },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "allocation_rules",
      entityType: "allocation_rule",
      entityId: rule.id,
      action: "CREATE",
      subject: rule.name,
      after: rule,
      metadata: { groupId: rule.groupId },
    });
    return rule;
  }

  @Atomic
  async addVersion(
    auth: AuthContext,
    ruleId: string,
    dto: CreateAllocationRuleVersionDto,
  ) {
    assertValidIsoDate(dto.effectiveFrom, "effectiveFrom");

    const existing = await this.prisma.allocationRule.findUnique({
      where: { id: ruleId },
      include: { versions: { orderBy: { versionNumber: "desc" }, take: 1 } },
    });
    // A rule of a group this user cannot see is answered like one that does not exist.
    if (!existing || existing.householdId !== auth.householdId || (existing.groupId &&
      !(await this.authz.getAccessibleGroupIds(auth, "allocation_rules", "read")).includes(existing.groupId))) {
      throw new DomainException(HttpStatus.NOT_FOUND, "RULE_NOT_FOUND", "Allocation rule not found.");
    }
    await this.authz.assertMayChangeAllocation(auth, existing.groupId);
    await this.assertMembersBelong(auth, existing.groupId, (dto.members ?? []).map((m) => m.participantId));
    // Closed months keep their shares. A version that reached into one would also become the
    // "historical" rule for a bill that is found missing there later.
    const lastClosed = await this.prisma.period.findFirst({
      where: { householdId: auth.householdId, status: "CLOSED" }, orderBy: { periodKey: "desc" }, select: { periodKey: true },
    });
    if (lastClosed && dto.effectiveFrom.slice(0, 7) <= lastClosed.periodKey) {
      throw new DomainException(HttpStatus.CONFLICT, "ALLOCATION_DATE_CLOSED", "A new version cannot start in a month that is closed. Choose a date in an open month.",
        { details: { lastClosedPeriod: lastClosed.periodKey } });
    }

    const nextVersionNumber = (existing.versions[0]?.versionNumber ?? 0) + 1;
    const members = (dto.members ?? []).map((m) => ({
      participantId: m.participantId,
      percentBps: m.percentBps ?? null,
      fixedAmountMinor: m.fixedAmountMinor ? parseMinorUnits(m.fixedAmountMinor) : null,
      weight: m.weight ?? null,
      isPrimary: m.isPrimary ?? false,
    }));

    const created = await this.prisma.allocationRuleVersion.create({
      data: {
        allocationRuleId: ruleId,
        versionNumber: nextVersionNumber,
        effectiveFrom: dto.effectiveFrom,
        method: dto.method,
        remainderMethod: dto.remainderMethod ?? null,
        createdByUserId: auth.userId,
        createdByName: auth.displayName,
        members: { create: members },
      },
      include: { members: true },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "allocation_rules",
      entityType: "allocation_rule_version",
      entityId: created.id,
      action: "CREATE",
      subject: `${existing.name} v${nextVersionNumber}`,
      after: created,
      metadata: { groupId: existing.groupId, allocationRuleId: ruleId },
    });
    return created;
  }

  /**
   * Resolves effective allocation rule using approved precedence:
   * 1. Explicit resource-level rule
   * 2. Category default rule (skipped when category is null)
   * 3. Financial group default rule
   */
  async computeForResource(input: {
    householdId: string;
    groupId: string;
    explicitRuleId?: string | null;
    categoryId?: string | null;
    totalMinor: bigint;
    asOfDate: string;
  }): Promise<ResolvedAllocationOutput> {
    const group = await this.prisma.financialGroup.findUnique({
      where: { id: input.groupId },
      include: {
        memberships: {
          where: { status: "ACTIVE" },
          include: { participant: { select: { id: true, displayName: true } } },
        },
      },
    });
    if (!group || group.householdId !== input.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "GROUP_NOT_FOUND", "Financial group not found.");
    }

    let resolvedRuleId: string | null = input.explicitRuleId ?? null;
    let precedenceSource: "EXPLICIT" | "CATEGORY" | "GROUP_DEFAULT" = "EXPLICIT";

    if (!resolvedRuleId && input.categoryId) {
      const cat = await this.prisma.category.findUnique({
        where: { id: input.categoryId },
        select: { defaultAllocationRuleId: true },
      });
      if (cat?.defaultAllocationRuleId) {
        resolvedRuleId = cat.defaultAllocationRuleId;
        precedenceSource = "CATEGORY";
      }
    }

    if (!resolvedRuleId && group.defaultAllocationRuleId) {
      resolvedRuleId = group.defaultAllocationRuleId;
      precedenceSource = "GROUP_DEFAULT";
    }

    // For a single-owner PRIVATE group without explicit rule, 100% belongs to the owner
    if (!resolvedRuleId && group.type === "PRIVATE" && group.ownerParticipantId) {
      const owner = group.memberships.find((m) => m.participantId === group.ownerParticipantId);
      const ownerName = owner?.participant.displayName ?? owner?.displayNameSnapshot ?? "Owner";
      return {
        ruleId: "private-owner",
        ruleName: "Private owner (100%)",
        ruleVersionId: "",
        method: "SINGLE",
        precedenceSource: "GROUP_DEFAULT",
        indirectSalaryInferenceNotice: false,
        shares: [
          {
            participantId: group.ownerParticipantId,
            participantNameSnapshot: ownerName,
            shareMinor: input.totalMinor,
            sharePercentBps: 10000,
          },
        ],
      };
    }

    if (!resolvedRuleId) {
      throw new DomainException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "ALLOCATION_RULE_REQUIRED",
        "No allocation rule configured on resource, category, or financial group. Select an explicit allocation rule.",
      );
    }

    const members = group.memberships.map((m) => ({ participantId: m.participantId, displayName: m.participant.displayName }));
    return { ...(await this.sharesUnder({ householdId: input.householdId, ruleId: resolvedRuleId, totalMinor: input.totalMinor, asOfDate: input.asOfDate, members })), precedenceSource };
  }

  /**
   * Shares an amount between these people by the version of a rule in force on a date. The two times
   * leave out rule versions and salaries recorded later, for a month that has been closed since.
   */
  async sharesUnder(input: {
    householdId: string; ruleId: string; totalMinor: bigint; asOfDate: string; members: AllocationMembers; recordedBy?: Date; salariesRecordedBy?: Date;
  }): Promise<Omit<ResolvedAllocationOutput, "precedenceSource">> {
    const rule = await this.prisma.allocationRule.findUnique({
      where: { id: input.ruleId },
      include: {
        versions: {
          ...(input.recordedBy ? { where: { createdAt: { lte: input.recordedBy } } } : {}),
          // The last one made wins when two start on the same date.
          orderBy: [{ effectiveFrom: "asc" }, { versionNumber: "asc" }],
          include: { members: true },
        },
      },
    });
    if (!rule || rule.householdId !== input.householdId || rule.versions.length === 0) {
      throw new DomainException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "ALLOCATION_RULE_NOT_FOUND",
        "Resolved allocation rule has no active version.",
      );
    }

    let version = rule.versions[0]!;
    for (const v of rule.versions) {
      if (v.effectiveFrom <= input.asOfDate) {
        version = v;
      } else {
        break;
      }
    }

    const participantIds = input.members.map((m) => m.participantId);
    const nameMap = new Map(input.members.map((m) => [m.participantId, m.displayName]));

    const needsIncome =
      version.method === "INCOME" ||
      ((version.method === "FIXED_PLUS_REMAINDER" || version.method === "COMBINED") &&
        version.remainderMethod === "INCOME");

    let salariesByParticipant: Record<string, bigint | undefined> = {};
    if (needsIncome) {
      const lookup = await this.salaries.getGrossAnnualSalariesWithValidationAsOf(
        input.householdId,
        participantIds,
        input.asOfDate,
        input.salariesRecordedBy,
      );
      if (lookup.expiredParticipants.length > 0) {
        throw new DomainException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          "SALARY_EMPLOYMENT_EXPIRED",
          "One or more participants have an expired employment record and require an updated or explicitly confirmed income allocation basis (PD-04).",
          { details: { expiredParticipants: lookup.expiredParticipants } },
        );
      }
      salariesByParticipant = lookup.salaries;
    }

    const computed = computeAllocation({
      totalMinor: input.totalMinor,
      participantIds,
      rule: {
        method: version.method as AllocationMethod,
        remainderMethod: (version.remainderMethod ?? null) as RemainderMethod | null,
        members: version.members.map((m) => ({
          participantId: m.participantId,
          percentBps: m.percentBps,
          fixedAmountMinor: m.fixedAmountMinor,
          weight: m.weight,
          isPrimary: m.isPrimary,
        })),
      },
      salariesByParticipant,
    });

    return {
      ruleId: rule.id,
      ruleName: rule.name,
      ruleVersionId: version.id,
      method: version.method,
      indirectSalaryInferenceNotice: needsIncome,
      shares: computed.map((c) => ({
        participantId: c.participantId,
        participantNameSnapshot: nameMap.get(c.participantId) ?? "Participant",
        shareMinor: c.shareMinor,
        sharePercentBps: c.sharePercentBps,
      })),
    };
  }

  async preview(auth: AuthContext, dto: PreviewAllocationDto) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "allocation_rules", "read");
    const totalMinor = parseMinorUnits(dto.totalMinor, "totalMinor");
    const asOfDate = dto.asOfDate ?? await this.store.householdToday(auth.householdId);
    assertValidIsoDate(asOfDate, "asOfDate");

    // Never returns private gross salaries — only calculated share percentages & minor amounts (FR-013)
    return this.computeForResource({
      householdId: auth.householdId,
      groupId: dto.groupId,
      explicitRuleId: dto.allocationRuleId ?? null,
      categoryId: dto.categoryId ?? null,
      totalMinor,
      asOfDate,
    });
  }
}
