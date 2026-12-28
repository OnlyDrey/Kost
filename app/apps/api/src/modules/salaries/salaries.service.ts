import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { parseMinorUnits } from "../../common/money";
import {
  computeAllocation,
  type AllocationMethod,
  type RemainderMethod,
} from "../../domain/allocation";
import { assertValidIsoDate, assertValidPeriodKey } from "../../domain/dates";
import {
  calculateExpectedMonthlyNet,
  computeSalaryPercentChangeBps,
  normalizeGrossAnnualMinor,
  resolveEffectiveSalaryVersion,
} from "../../domain/salary";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import { SecurityEventsService } from "../security/security-events.service";
import type {
  ConfirmExpiredSalaryBasisDto,
  CreateSalaryVersionDto,
  UpsertSalaryActualDto,
  UpsertSalaryProfileDto,
} from "./salaries.dto";

export interface ExpiredEmploymentParticipantWarning {
  participantId: string;
  activeTo: string;
  asOfDate: string;
  code: "EMPLOYMENT_EXPIRED_BASIS_REQUIRED";
  message: string;
}

export interface SalaryLookupWithValidationResult {
  salaries: Record<string, bigint | undefined>;
  expiredParticipants: ExpiredEmploymentParticipantWarning[];
}

@Injectable()
export class SalariesService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /**
   * Internal trusted lookup used ONLY by the allocation engine on the backend.
   * NEVER expose raw gross salaries to unauthorized users (FR-013).
   * Enforces PD-04 expired employment validation without silently reusing expired salaries
   * or replacing them with zero.
   */
  async getGrossAnnualSalariesWithValidationAsOf(
    householdId: string,
    participantIds: string[],
    asOfDate: string,
    /** Leaves out salaries entered later. */
    recordedBy?: Date,
  ): Promise<SalaryLookupWithValidationResult> {
    const profiles = await this.prisma.salaryProfile.findMany({
      where: { householdId, participantId: { in: participantIds } },
      include: { versions: { ...(recordedBy ? { where: { createdAt: { lte: recordedBy } } } : {}), orderBy: { validFrom: "asc" } } },
    });

    const salaries: Record<string, bigint | undefined> = {};
    const expiredParticipants: ExpiredEmploymentParticipantWarning[] = [];

    for (const profile of profiles) {
      const effective = resolveEffectiveSalaryVersion(profile.versions, asOfDate);
      const isEmploymentExpired = Boolean(profile.activeTo && asOfDate > profile.activeTo);
      const hasPostExpiryVersion = Boolean(
        isEmploymentExpired &&
          effective &&
          profile.activeTo &&
          effective.validFrom > profile.activeTo,
      );
      const isBasisConfirmed = Boolean(
        profile.expiredBasisConfirmedUntil && asOfDate <= profile.expiredBasisConfirmedUntil,
      );

      if (isEmploymentExpired && !hasPostExpiryVersion && !isBasisConfirmed) {
        expiredParticipants.push({
          participantId: profile.participantId,
          activeTo: profile.activeTo!,
          asOfDate,
          code: "EMPLOYMENT_EXPIRED_BASIS_REQUIRED",
          message: `Employment ended on ${profile.activeTo}. Update employment dates, register a new effective salary version, confirm the income basis, or select an alternative allocation rule.`,
        });
        continue;
      }

      salaries[profile.participantId] = effective?.grossAnnualMinor;
    }
    return { salaries, expiredParticipants };
  }

  async getGrossAnnualSalariesAsOf(
    householdId: string,
    participantIds: string[],
    asOfDate: string,
  ): Promise<Record<string, bigint | undefined>> {
    const res = await this.getGrossAnnualSalariesWithValidationAsOf(
      householdId,
      participantIds,
      asOfDate,
    );
    return res.salaries;
  }

  async getSalaryProfile(auth: AuthContext, participantId: string, asOfDate?: string) {
    await this.authz.assertParticipantPrivateAccess(auth, participantId, "salaries", "read");

    const profile = await this.prisma.salaryProfile.findUnique({
      where: { participantId },
      include: {
        participant: { select: { id: true, displayName: true } },
        versions: {
          orderBy: [{ validFrom: "desc" }, { createdAt: "desc" }],
          include: { components: true },
        },
        periodActuals: { orderBy: { periodKey: "desc" } },
      },
    });

    if (!profile) {
      return {
        participantId,
        profile: null,
        effectiveVersion: null,
        expectedNetBreakdown: null,
      };
    }

    const refDate = asOfDate ?? await this.store.householdToday(auth.householdId);
    const effective = resolveEffectiveSalaryVersion(profile.versions, refDate);
    const breakdown = effective
      ? calculateExpectedMonthlyNet({
          grossAnnualMinor: effective.grossAnnualMinor,
          taxPercentBps: effective.taxPercentBps,
          components: effective.components.map((c) => ({
            name: c.name,
            amountMinor: c.amountMinor,
            kind: c.kind as "ADDITION" | "DEDUCTION",
            taxTreatment: c.taxTreatment as "PRE_TAX" | "POST_TAX",
          })),
        })
      : null;

    const isExpired = Boolean(profile.activeTo && refDate > profile.activeTo);
    const hasPostExpiryVersion = Boolean(
      isExpired && effective && profile.activeTo && effective.validFrom > profile.activeTo,
    );
    const isBasisConfirmed = Boolean(
      profile.expiredBasisConfirmedUntil && refDate <= profile.expiredBasisConfirmedUntil,
    );
    const requiresResolution = isExpired && !hasPostExpiryVersion && !isBasisConfirmed;

    return {
      participantId,
      profile,
      effectiveVersion: effective,
      expectedNetBreakdown: breakdown,
      employmentStatus: {
        isExpired,
        activeFrom: profile.activeFrom,
        activeTo: profile.activeTo,
        expiredBasisConfirmedUntil: profile.expiredBasisConfirmedUntil,
        requiresResolution,
        warningCode: requiresResolution ? "EMPLOYMENT_EXPIRED_BASIS_REQUIRED" : null,
        warningMessage: requiresResolution
          ? `Employment ended on ${profile.activeTo}. Update employment info, add a new salary version, confirm the income basis, or switch allocation rules.`
          : null,
      },
    };
  }

  @Atomic
  async upsertProfile(
    auth: AuthContext,
    participantId: string,
    dto: UpsertSalaryProfileDto,
  ) {
    await this.authz.assertParticipantPrivateAccess(auth, participantId, "salaries", "write");
    if (dto.activeFrom) assertValidIsoDate(dto.activeFrom, "activeFrom");
    if (dto.activeTo) assertValidIsoDate(dto.activeTo, "activeTo");
    if (dto.activeFrom && dto.activeTo && dto.activeTo < dto.activeFrom) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_EMPLOYMENT_DATE_RANGE",
        "Employment activeTo date cannot be earlier than activeFrom date.",
      );
    }

    const profile = await this.prisma.salaryProfile.upsert({
      where: { participantId },
      create: {
        householdId: auth.householdId,
        participantId,
        employerName: dto.employerName?.trim() ?? "",
        jobTitle: dto.jobTitle?.trim() ?? "",
        activeFrom: dto.activeFrom ?? null,
        activeTo: dto.activeTo ?? null,
      },
      update: {
        ...(dto.employerName !== undefined ? { employerName: dto.employerName.trim() } : {}),
        ...(dto.jobTitle !== undefined ? { jobTitle: dto.jobTitle.trim() } : {}),
        ...(dto.activeFrom !== undefined ? { activeFrom: dto.activeFrom } : {}),
        ...(dto.activeTo !== undefined
          ? {
              activeTo: dto.activeTo,
              expiredBasisConfirmedUntil: null,
              expiredBasisConfirmedAt: null,
              expiredBasisConfirmedByUserId: null,
              expiredBasisConfirmReason: null,
            }
          : {}),
        version: { increment: 1 },
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "salaries",
      entityType: "salary_profile",
      entityId: profile.id,
      action: "UPSERT",
      subject: `Employment profile`,
      after: profile,
      metadata: { participantId },
    });
    return profile;
  }

  @Atomic
  async addSalaryVersion(
    auth: AuthContext,
    participantId: string,
    dto: CreateSalaryVersionDto,
  ) {
    await this.authz.assertParticipantPrivateAccess(auth, participantId, "salaries", "write");
    assertValidIsoDate(dto.validFrom, "validFrom");

    const targetParticipant = await this.prisma.participant.findUniqueOrThrow({
      where: { id: participantId },
      select: {
        id: true,
        displayName: true,
        designatedRoleKey: true,
        user: { select: { id: true } },
      },
    });
    const isActingOnOther = participantId !== auth.participantId;
    const isMemberTarget =
      targetParticipant.designatedRoleKey !== "participant" || Boolean(targetParticipant.user);

    if (isActingOnOther && auth.isAdmin && isMemberTarget && !dto.adminConfirmed) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "ADMIN_CONFIRMATION_REQUIRED",
        "Explicit administrator confirmation is required before changing a member's salary.",
      );
    }

    const inputAmountMinor = parseMinorUnits(dto.inputAmountMinor, "inputAmountMinor");
    const grossAnnualMinor = normalizeGrossAnnualMinor(dto.inputBasis, inputAmountMinor);

    const profile = await this.prisma.salaryProfile.upsert({
      where: { participantId },
      create: {
        householdId: auth.householdId,
        participantId,
      },
      update: {},
      include: { versions: { orderBy: { validFrom: "desc" } } },
    });

    const previous = profile.versions.find((v) => v.validFrom <= dto.validFrom) ?? profile.versions[0] ?? null;
    const percentChangeBps = computeSalaryPercentChangeBps(
      previous ? previous.grossAnnualMinor : null,
      grossAnnualMinor,
    );

    const components = (dto.components ?? []).map((c) => ({
      name: c.name.trim(),
      amountMinor: parseMinorUnits(c.amountMinor, "component.amountMinor"),
      kind: c.kind,
      taxTreatment: c.taxTreatment ?? "POST_TAX",
    }));

    const created = await this.prisma.salaryVersion.create({
      data: {
        salaryProfileId: profile.id,
        validFrom: dto.validFrom,
        inputBasis: dto.inputBasis,
        inputAmountMinor,
        grossAnnualMinor,
        taxPercentBps: dto.taxPercentBps,
        reason: dto.reason?.trim() ?? "",
        percentChangeBps,
        createdByUserId: auth.userId,
        createdByName: auth.displayName,
        components: {
          create: components,
        },
      },
      include: { components: true },
    });

    const expectedNet = calculateExpectedMonthlyNet({
      grossAnnualMinor,
      taxPercentBps: dto.taxPercentBps,
      components: components.map((c) => ({
        name: c.name,
        amountMinor: c.amountMinor,
        kind: c.kind,
        taxTreatment: c.taxTreatment,
      })),
    });

    // PD-09: Transactionally recalculate all eligible open-period income-dependent allocations,
    // including already-paid expenses, while preserving actual payments and closed-period snapshots.
    const recalculation = await this.recalculateOpenPeriodIncomeAllocations(
      auth,
      created.id,
      dto.validFrom,
      participantId,
    );

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "salaries",
      entityType: "salary_version",
      entityId: created.id,
      action: isActingOnOther ? "ADMIN_UPDATE" : "CREATE",
      subject: isActingOnOther
        ? `Admin updated salary for ${targetParticipant.displayName} effective ${dto.validFrom}`
        : `Salary change effective ${dto.validFrom}`,
      reason: dto.reason ?? null,
      metadata: {
        participantId,
        percentChangeBps,
        validFrom: dto.validFrom,
        recalculatedExpenseCount: recalculation.recalculatedExpenses.length,
        adminManaged: isActingOnOther,
        adminConfirmed: Boolean(dto.adminConfirmed),
        targetRoleKey: targetParticipant.designatedRoleKey,
      },
    });

    let notificationQueued = false;
    if (isActingOnOther && isMemberTarget) {
      await this.securityEvents.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        targetUserId: targetParticipant.user?.id ?? null,
        eventType: "ADMIN_MODIFIED_MEMBER_SALARY",
        severity: "WARN",
        metadata: {
          targetParticipantId: participantId,
          targetDisplayName: targetParticipant.displayName,
          targetRoleKey: targetParticipant.designatedRoleKey,
          validFrom: dto.validFrom,
          adminConfirmed: Boolean(dto.adminConfirmed),
        },
      });

      // FR-064 / NFR-06: NEVER include monetary amounts in notification payloads.
      const notificationParams = JSON.stringify({
        actorName: auth.displayName,
        validFrom: dto.validFrom,
      });

      if (targetParticipant.user) {
        await this.prisma.notification.create({
          data: {
            householdId: auth.householdId,
            userId: targetParticipant.user.id,
            type: "SALARY_CHANGED_BY_ADMIN",
            titleKey: "notifications.salaryChangedByAdmin",
            paramsJson: notificationParams,
            deepLink: "/income/salary",
          },
        });
      } else {
        await this.prisma.pendingParticipantNotification.create({
          data: {
            householdId: auth.householdId,
            participantId: targetParticipant.id,
            type: "SALARY_CHANGED_BY_ADMIN",
            titleKey: "notifications.salaryChangedByAdmin",
            paramsJson: notificationParams,
            deepLink: "/income/salary",
          },
        });
      }
      notificationQueued = true;
    }

    return {
      version: created,
      expectedNetBreakdown: expectedNet,
      recalculatedExpenses: recalculation.recalculatedExpenses,
      recalculationWarnings: recalculation.warnings,
      notificationQueued,
    };
  }

  @Atomic
  async confirmExpiredBasis(
    auth: AuthContext,
    participantId: string,
    dto: ConfirmExpiredSalaryBasisDto,
  ) {
    await this.authz.assertParticipantPrivateAccess(auth, participantId, "salaries", "write");
    assertValidIsoDate(dto.confirmUntil, "confirmUntil");
    if (!dto.reason || dto.reason.trim().length < 3) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "REASON_REQUIRED",
        "Confirming an expired salary basis requires an explicit reason.",
      );
    }

    const profile = await this.prisma.salaryProfile.findUnique({ where: { participantId } });
    if (!profile || profile.householdId !== auth.householdId) {
      throw new DomainException(
        HttpStatus.NOT_FOUND,
        "SALARY_PROFILE_NOT_FOUND",
        "Salary profile not found.",
      );
    }

    const updated = await this.prisma.salaryProfile.update({
      where: { participantId },
      data: {
        expiredBasisConfirmedUntil: dto.confirmUntil,
        expiredBasisConfirmedAt: new Date(),
        expiredBasisConfirmedByUserId: auth.userId,
        expiredBasisConfirmReason: dto.reason.trim(),
        version: { increment: 1 },
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "salaries",
      entityType: "salary_profile",
      entityId: updated.id,
      action: "CONFIRM_EXPIRED_BASIS",
      subject: `Confirmed salary basis until ${dto.confirmUntil}`,
      reason: dto.reason.trim(),
      metadata: { participantId, confirmUntil: dto.confirmUntil },
    });

    return updated;
  }

  /**
   * PD-09: Recalculates eligible open-period income-dependent expense allocations (including paid
   * expenses and income-allocated loan installments) when a salary version takes effect.
   * Never mutates actual payments, contributions, settlements, or closed-period snapshots.
   */
  private async recalculateOpenPeriodIncomeAllocations(
    auth: AuthContext,
    salaryVersionId: string,
    validFrom: string,
    affectedParticipantId: string,
  ): Promise<{
    recalculatedExpenses: Array<{
      expenseId: string;
      name: string;
      wasPaid: boolean;
      previousShares: Array<{ participantId: string; shareMinor: string; sharePercentBps: number }>;
      newShares: Array<{ participantId: string; shareMinor: string; sharePercentBps: number }>;
    }>;
    warnings: Array<{ expenseId: string; code: string; message: string }>;
  }> {
    const openExpenses = await this.prisma.expense.findMany({
      where: {
        householdId: auth.householdId,
        isCancelled: false,
        dueDate: { gte: validFrom },
        period: { status: "OPEN" },
        // A bill from an earlier month keeps the shares decided for it.
        allocationBasis: null,
      },
      include: {
        category: { select: { defaultAllocationRuleId: true } },
        group: {
          include: {
            memberships: {
              where: { status: "ACTIVE" },
              include: { participant: { select: { id: true, displayName: true } } },
            },
          },
        },
        allocations: true,
        payments: { where: { isReversed: false } },
      },
    });

    const recalculatedExpenses: Array<{
      expenseId: string;
      name: string;
      wasPaid: boolean;
      previousShares: Array<{ participantId: string; shareMinor: string; sharePercentBps: number }>;
      newShares: Array<{ participantId: string; shareMinor: string; sharePercentBps: number }>;
    }> = [];
    const warnings: Array<{ expenseId: string; code: string; message: string }> = [];

    for (const exp of openExpenses) {
      // Never touch frozen closed-period allocations
      if (exp.allocations.some((a) => a.isFrozen)) continue;

      const isMemberInGroup = exp.group.memberships.some(
        (m) => m.participantId === affectedParticipantId,
      );
      if (!isMemberInGroup) continue;

      // Respect approved rule precedence: explicit -> category -> group default
      const resolvedRuleId =
        exp.allocationRuleId ??
        exp.category?.defaultAllocationRuleId ??
        exp.group.defaultAllocationRuleId ??
        null;
      if (!resolvedRuleId) continue;

      const rule = await this.prisma.allocationRule.findUnique({
        where: { id: resolvedRuleId },
        include: {
          versions: {
            orderBy: { effectiveFrom: "asc" },
            include: { members: true },
          },
        },
      });
      if (!rule || rule.versions.length === 0) continue;

      let ruleVersion = rule.versions[0]!;
      for (const v of rule.versions) {
        if (v.effectiveFrom <= exp.dueDate) {
          ruleVersion = v;
        } else {
          break;
        }
      }

      const dependsOnIncome =
        ruleVersion.method === "INCOME" ||
        ((ruleVersion.method === "FIXED_PLUS_REMAINDER" || ruleVersion.method === "COMBINED") &&
          ruleVersion.remainderMethod === "INCOME");
      if (!dependsOnIncome) continue;

      const participantIds = exp.group.memberships.map((m) => m.participantId);
      const nameMap = new Map(
        exp.group.memberships.map((m) => [m.participantId, m.participant.displayName]),
      );

      const salaryLookup = await this.getGrossAnnualSalariesWithValidationAsOf(
        auth.householdId,
        participantIds,
        exp.dueDate,
      );
      if (salaryLookup.expiredParticipants.length > 0) {
        warnings.push({
          expenseId: exp.id,
          code: "SALARY_EMPLOYMENT_EXPIRED",
          message: `Skipped recalculation for '${exp.name}' because a participant has an expired employment basis.`,
        });
        continue;
      }

      const allocTotal = exp.finalAmountMinor ?? exp.expectedAmountMinor ?? 0n;
      let computed;
      try {
        computed = computeAllocation({
          totalMinor: allocTotal,
          participantIds,
          rule: {
            method: ruleVersion.method as AllocationMethod,
            remainderMethod: (ruleVersion.remainderMethod ?? null) as RemainderMethod | null,
            members: ruleVersion.members.map((m) => ({
              participantId: m.participantId,
              percentBps: m.percentBps,
              fixedAmountMinor: m.fixedAmountMinor,
              weight: m.weight,
              isPrimary: m.isPrimary,
            })),
          },
          salariesByParticipant: salaryLookup.salaries,
        });
      } catch (err: unknown) {
        warnings.push({
          expenseId: exp.id,
          code: "ALLOCATION_RECALCULATION_SKIPPED",
          message: err instanceof Error ? err.message : "Unable to recalculate allocation.",
        });
        continue;
      }

      const prevSorted = [...exp.allocations]
        .sort((a, b) => a.participantId.localeCompare(b.participantId))
        .map((a) => ({
          participantId: a.participantId,
          shareMinor: a.shareMinor.toString(),
          sharePercentBps: a.sharePercentBps,
        }));
      const nextSorted = [...computed]
        .sort((a, b) => a.participantId.localeCompare(b.participantId))
        .map((c) => ({
          participantId: c.participantId,
          shareMinor: c.shareMinor.toString(),
          sharePercentBps: c.sharePercentBps,
        }));

      // Idempotency: skip if allocations are unchanged
      if (JSON.stringify(prevSorted) === JSON.stringify(nextSorted)) continue;

      await this.store.atomic(async (tx) => {
        await tx.expenseAllocationRevision.create({
          data: {
            householdId: auth.householdId,
            expenseId: exp.id,
            salaryVersionId,
            effectiveFrom: validFrom,
            triggerReason: "SALARY_VERSION_CHANGE",
            previousSharesJson: JSON.stringify(prevSorted),
            newSharesJson: JSON.stringify(nextSorted),
            actorUserId: auth.userId,
            actorName: auth.displayName,
          },
        });
        await tx.expenseAllocation.deleteMany({ where: { expenseId: exp.id } });
        await tx.expenseAllocation.createMany({
          data: computed.map((c) => ({
            expenseId: exp.id,
            participantId: c.participantId,
            participantNameSnapshot: nameMap.get(c.participantId) ?? "Participant",
            shareMinor: c.shareMinor,
            sharePercentBps: c.sharePercentBps,
            allocationRuleVersionId: ruleVersion.id,
            isFrozen: false,
          })),
        });
      });

      const wasPaid = exp.payments.reduce((s, p) => s + p.amountMinor, 0n) > 0n;
      recalculatedExpenses.push({
        expenseId: exp.id,
        name: exp.name,
        wasPaid,
        previousShares: prevSorted,
        newShares: nextSorted,
      });
    }

    return { recalculatedExpenses, warnings };
  }

  @Atomic
  async upsertPeriodActual(
    auth: AuthContext,
    participantId: string,
    dto: UpsertSalaryActualDto,
  ) {
    await this.authz.assertParticipantPrivateAccess(auth, participantId, "salaries", "write");
    assertValidPeriodKey(dto.periodKey, "periodKey");

    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey: dto.periodKey } },
    });
    if (period && period.status !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_CLOSED",
        "Cannot directly mutate salary actual for a closed or frozen period.",
      );
    }

    const profile = await this.prisma.salaryProfile.findUnique({
      where: { participantId },
      include: { versions: { include: { components: true } } },
    });
    if (!profile) {
      throw new DomainException(
        HttpStatus.NOT_FOUND,
        "SALARY_PROFILE_NOT_FOUND",
        "Create a salary version before recording period actual net payout.",
      );
    }

    const effective = resolveEffectiveSalaryVersion(
      profile.versions,
      `${dto.periodKey}-01`,
    );
    const expectedNetMinor = effective
      ? calculateExpectedMonthlyNet({
          grossAnnualMinor: effective.grossAnnualMinor,
          taxPercentBps: effective.taxPercentBps,
          components: effective.components.map((c) => ({
            name: c.name,
            amountMinor: c.amountMinor,
            kind: c.kind as "ADDITION" | "DEDUCTION",
            taxTreatment: c.taxTreatment as "PRE_TAX" | "POST_TAX",
          })),
        }).expectedNetMonthlyMinor
      : 0n;

    const actualNetMinor = parseMinorUnits(dto.actualNetMinor, "actualNetMinor", {
      allowNegative: true,
    });

    const record = await this.prisma.salaryPeriodActual.upsert({
      where: {
        salaryProfileId_periodKey: {
          salaryProfileId: profile.id,
          periodKey: dto.periodKey,
        },
      },
      create: {
        salaryProfileId: profile.id,
        periodKey: dto.periodKey,
        expectedNetMinor,
        actualNetMinor,
        notes: dto.notes?.trim() ?? "",
        updatedByUserId: auth.userId,
      },
      update: {
        expectedNetMinor,
        actualNetMinor,
        notes: dto.notes?.trim() ?? "",
        updatedByUserId: auth.userId,
        version: { increment: 1 },
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "salaries",
      entityType: "salary_period_actual",
      entityId: record.id,
      action: "UPSERT",
      subject: `Actual net payout ${dto.periodKey}`,
      metadata: { periodKey: dto.periodKey, participantId },
    });

    return record;
  }
}
