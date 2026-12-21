import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { parseMinorUnits } from "../../common/money";
import { assertValidIsoDate, assertValidPeriodKey } from "../../domain/dates";
import {
  calculateExpectedMonthlyNet,
  computeSalaryPercentChangeBps,
  normalizeGrossAnnualMinor,
  resolveEffectiveSalaryVersion,
} from "../../domain/salary";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import type {
  CreateSalaryVersionDto,
  UpsertSalaryActualDto,
  UpsertSalaryProfileDto,
} from "./salaries.dto";

@Injectable()
export class SalariesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Internal trusted lookup used ONLY by the allocation engine on the backend.
   * NEVER expose raw gross salaries to unauthorized users (FR-013).
   */
  async getGrossAnnualSalariesAsOf(
    householdId: string,
    participantIds: string[],
    asOfDate: string,
  ): Promise<Record<string, bigint | undefined>> {
    const profiles = await this.prisma.salaryProfile.findMany({
      where: { householdId, participantId: { in: participantIds } },
      include: { versions: { orderBy: { validFrom: "asc" } } },
    });

    const result: Record<string, bigint | undefined> = {};
    for (const profile of profiles) {
      const effective = resolveEffectiveSalaryVersion(profile.versions, asOfDate);
      result[profile.participantId] = effective?.grossAnnualMinor;
    }
    return result;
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

    const refDate = asOfDate ?? new Date().toISOString().slice(0, 10);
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

    return {
      participantId,
      profile,
      effectiveVersion: effective,
      expectedNetBreakdown: breakdown,
    };
  }

  async upsertProfile(
    auth: AuthContext,
    participantId: string,
    dto: UpsertSalaryProfileDto,
  ) {
    await this.authz.assertParticipantPrivateAccess(auth, participantId, "salaries", "write");
    if (dto.activeFrom) assertValidIsoDate(dto.activeFrom, "activeFrom");
    if (dto.activeTo) assertValidIsoDate(dto.activeTo, "activeTo");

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
        ...(dto.activeTo !== undefined ? { activeTo: dto.activeTo } : {}),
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

  async addSalaryVersion(
    auth: AuthContext,
    participantId: string,
    dto: CreateSalaryVersionDto,
  ) {
    await this.authz.assertParticipantPrivateAccess(auth, participantId, "salaries", "write");
    assertValidIsoDate(dto.validFrom, "validFrom");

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

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "salaries",
      entityType: "salary_version",
      entityId: created.id,
      action: "CREATE",
      subject: `Salary change effective ${dto.validFrom}`,
      reason: dto.reason ?? null,
      metadata: {
        participantId,
        percentChangeBps,
        validFrom: dto.validFrom,
      },
    });

    return {
      version: created,
      expectedNetBreakdown: expectedNet,
    };
  }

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
