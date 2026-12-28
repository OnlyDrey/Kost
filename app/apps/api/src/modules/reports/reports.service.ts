import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import {
  addMonthsToPeriod,
  assertValidPeriodKey,
  generateOccurrencesForPeriod,
  todayInTimeZone,
  type RecurrenceUnit,
} from "../../domain/dates";
import { deriveExpenseStatus } from "../../domain/expenses-and-settlements";
import { calculateExpectedMonthlyNet, resolveEffectiveSalaryVersion } from "../../domain/salary";
import { PrismaService } from "../../prisma/prisma.service";
import { AuthorizationService } from "../authorization/authorization.service";
import { LoansService } from "../loans/loans.service";
import { expensesWithCorrections, paidTotal } from "../payments/paid-totals";
import { PaymentsService } from "../payments/payments.service";

function escapeCsvCell(value: string): string {
  // Neutralize CSV formula injection (=, +, -, @)
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly payments: PaymentsService,
    private readonly loans: LoansService,
  ) {}

  private async resolveScopedGroupIds(
    auth: AuthContext,
    scope: string | undefined,
    groupId: string | undefined,
  ): Promise<{ groupIds: string[]; scopeLabel: string }> {
    const accessible = await this.authz.getAccessibleGroupIds(auth, "dashboard", "read");
    if (groupId) {
      if (!accessible.includes(groupId)) {
        throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group is not accessible.");
      }
      return { groupIds: [groupId], scopeLabel: "group" };
    }
    if (scope === "personal") {
      const ownPrivate = await this.prisma.financialGroup.findMany({
        where: {
          householdId: auth.householdId,
          type: "PRIVATE",
          ownerParticipantId: auth.participantId,
          id: { in: accessible },
        },
        select: { id: true },
      });
      return { groupIds: ownPrivate.map((g) => g.id), scopeLabel: "personal" };
    }
    return { groupIds: accessible, scopeLabel: scope === "household" ? "household" : "authorized" };
  }

  async getDashboard(
    auth: AuthContext,
    query: { periodKey?: string; scope?: string; groupId?: string },
  ) {
    await this.authz.assertPermission(auth, { module: "dashboard", action: "read" });

    const settings = await this.prisma.householdSettings.findUnique({
      where: { householdId: auth.householdId },
    });
    const todayDate = todayInTimeZone(settings?.timeZone ?? "Europe/Oslo");

    let periodKey = query.periodKey;
    if (!periodKey) {
      const active = await this.prisma.period.findFirst({
        where: { householdId: auth.householdId, status: "OPEN" },
      });
      periodKey = active?.periodKey ?? todayDate.slice(0, 7);
    } else {
      assertValidPeriodKey(periodKey, "periodKey");
    }

    const { groupIds, scopeLabel } = await this.resolveScopedGroupIds(
      auth,
      query.scope,
      query.groupId,
    );

    const [recorded, loans, salaryProfile] = await Promise.all([
      this.prisma.expense.findMany({
        where: {
          householdId: auth.householdId,
          periodKey,
          groupId: { in: groupIds },
          isCancelled: false,
        },
        include: {
          category: { select: { id: true, name: true } },
          vendor: { select: { id: true, name: true } },
          allocations: true,
          payments: true,
        },
        orderBy: { dueDate: "asc" },
      }),
      this.prisma.loan.findMany({
        where: {
          householdId: auth.householdId,
          groupId: { in: groupIds },
          status: "ACTIVE",
        },
      }),
      this.prisma.salaryProfile.findUnique({
        where: { participantId: auth.participantId },
        include: {
          versions: { include: { components: true } },
          periodActuals: { where: { periodKey } },
        },
      }),
    ]);
    const expenses = await expensesWithCorrections(this.prisma, recorded);

    // Own income only (never aggregates another user's private salary)
    let expectedNetIncomeMinor = 0n;
    let actualNetIncomeMinor: bigint | null = null;
    if (salaryProfile) {
      const eff = resolveEffectiveSalaryVersion(salaryProfile.versions, `${periodKey}-01`);
      if (eff) {
        expectedNetIncomeMinor = calculateExpectedMonthlyNet({
          grossAnnualMinor: eff.grossAnnualMinor,
          taxPercentBps: eff.taxPercentBps,
          components: eff.components.map((c) => ({
            name: c.name,
            amountMinor: c.amountMinor,
            kind: c.kind as "ADDITION" | "DEDUCTION",
            taxTreatment: c.taxTreatment as "PRE_TAX" | "POST_TAX",
          })),
        }).expectedNetMonthlyMinor;
      }
      actualNetIncomeMinor = salaryProfile.periodActuals[0]?.actualNetMinor ?? null;
    }

    let totalExpensesMinor = 0n;
    let personalShareMinor = 0n;
    let personalDebtPaymentShareMinor = 0n;
    let paidAmountMinor = 0n;
    let outstandingAmountMinor = 0n;
    let estimatedCount = 0;

    const categoryTotals = new Map<string, { categoryId: string | null; name: string; totalMinor: bigint; count: number }>();
    const statusCounts: Record<string, number> = {};
    const allocationByParticipant = new Map<string, { participantId: string; name: string; totalMinor: bigint }>();
    const upcomingPayments: Array<{
      id: string;
      name: string;
      dueDate: string;
      status: string;
      remainingMinor: bigint | null;
      effectiveAmountMinor: bigint | null;
      vendorName: string | null;
    }> = [];

    for (const exp of expenses) {
      const validPaid = paidTotal(exp.payments);
      const derived = deriveExpenseStatus({
        finalAmountMinor: exp.finalAmountMinor,
        expectedAmountMinor: exp.expectedAmountMinor,
        amountState: exp.amountState,
        isCancelled: exp.isCancelled,
        dueDate: exp.dueDate,
        todayDate,
        validPaidMinor: validPaid,
      });

      const amt = derived.effectiveAmountMinor ?? 0n;
      totalExpensesMinor += amt;
      paidAmountMinor += derived.paidMinor;
      if (derived.remainingMinor !== null) {
        outstandingAmountMinor += derived.remainingMinor;
      }
      if (exp.finalAmountMinor === null) estimatedCount++;

      statusCounts[derived.status] = (statusCounts[derived.status] ?? 0) + 1;

      const catKey = exp.categoryId ?? "__uncategorized__";
      const existingCat = categoryTotals.get(catKey) ?? {
        categoryId: exp.categoryId,
        name: exp.category?.name ?? "Uncategorized",
        totalMinor: 0n,
        count: 0,
      };
      existingCat.totalMinor += amt;
      existingCat.count += 1;
      categoryTotals.set(catKey, existingCat);

      for (const a of exp.allocations) {
        if (a.participantId === auth.participantId) {
          personalShareMinor += a.shareMinor;
          if (exp.loanInstallmentId) {
            personalDebtPaymentShareMinor += a.shareMinor;
          }
        }
        const entry = allocationByParticipant.get(a.participantId) ?? {
          participantId: a.participantId,
          name: a.participantNameSnapshot,
          totalMinor: 0n,
        };
        entry.totalMinor += a.shareMinor;
        allocationByParticipant.set(a.participantId, entry);
      }

      if (
        derived.status === "UNPAID" ||
        derived.status === "PARTIAL" ||
        derived.status === "OVERDUE" ||
        derived.status === "EXPECTED"
      ) {
        upcomingPayments.push({
          id: exp.id,
          name: exp.name,
          dueDate: exp.dueDate,
          status: derived.status,
          remainingMinor: derived.remainingMinor,
          effectiveAmountMinor: derived.effectiveAmountMinor,
          vendorName: exp.vendor?.name ?? null,
        });
      }
    }

    // Contributions, carry-forward opening/closing balances, and peer debts across scoped groups
    let ownContributionsMinor = 0n;
    let ownOpeningBalanceMinor = 0n;
    let ownClosingBalanceMinor = 0n;
    let ownRemainingContributionMinor = 0n;
    let totalGroupContributionsMinor = 0n;

    for (const gid of groupIds) {
      const recon = await this.payments.computeGroupReconciliationInternal(
        auth.householdId,
        gid,
        periodKey,
      );
      totalGroupContributionsMinor += recon.totalContributionsMinor;
      const myBal = recon.participantBalances.find(
        (b) => b.participantId === auth.participantId,
      );
      if (myBal) {
        ownContributionsMinor += myBal.contributionsMinor;
        ownOpeningBalanceMinor += myBal.openingBalanceMinor;
        ownClosingBalanceMinor += myBal.closingBalanceMinor;
        ownRemainingContributionMinor += myBal.recommendedContributionMinor;
      }
    }

    const totalDebtMinor = loans.reduce((s, l) => s + l.currentActualBalanceMinor, 0n);
    const refinancingOverlap = await this.loans.detectRefinancingOverlaps(auth.householdId, loans);
    const effectiveNet = actualNetIncomeMinor ?? expectedNetIncomeMinor;
    const remainingDisposableIncomeMinor = effectiveNet - personalShareMinor;

    return {
      periodKey,
      visibilityScope: {
        scope: scopeLabel,
        groupCount: groupIds.length,
        note: "Metrics are strictly scoped to groups and records authorized for the current user.",
      },
      currencySymbol: settings?.currencySymbol ?? "kr",
      metrics: {
        expectedNetIncomeMinor,
        actualNetIncomeMinor,
        totalExpensesMinor,
        personalShareMinor,
        personalDebtPaymentShareMinor,
        ownContributionsMinor,
        totalGroupContributionsMinor,
        paidAmountMinor,
        outstandingAmountMinor,
        openingBalanceMinor: ownOpeningBalanceMinor,
        closingBalanceMinor: ownClosingBalanceMinor,
        remainingContributionMinor: ownRemainingContributionMinor,
        remainingDisposableIncomeMinor,
        totalDebtMinor,
        overlappingRefinancedDebtMinor: refinancingOverlap.overlappingDebtMinor,
        estimatedExpenseCount: estimatedCount,
      },
      refinancingOverlapWarnings: refinancingOverlap.warnings,
      upcomingPayments: upcomingPayments.slice(0, 10),
      categoryBreakdown: [...categoryTotals.values()].sort((a, b) =>
        a.totalMinor > b.totalMinor ? -1 : 1,
      ),
      statusBreakdown: statusCounts,
      allocationBreakdown: [...allocationByParticipant.values()],
      incomeVsExpenses: {
        incomeMinor: effectiveNet,
        personalExpenseShareMinor: personalShareMinor,
        surplusMinor: remainingDisposableIncomeMinor,
      },
    };
  }

  async getPeriodReport(
    auth: AuthContext,
    query: {
      fromPeriod?: string;
      toPeriod?: string;
      groupId?: string;
      categoryId?: string;
      compareFromPeriod?: string;
      compareToPeriod?: string;
    },
  ) {
    await this.authz.assertPermission(auth, { module: "reports", action: "read" });
    const accessible = await this.authz.getAccessibleGroupIds(auth, "reports", "read");
    if (query.groupId && !accessible.includes(query.groupId)) {
      throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group not accessible.");
    }

    const active = await this.prisma.period.findFirst({
      where: { householdId: auth.householdId, status: "OPEN" },
    });
    const fromPeriod = query.fromPeriod ?? active?.periodKey ?? "2026-01";
    const toPeriod = query.toPeriod ?? fromPeriod;
    assertValidPeriodKey(fromPeriod, "fromPeriod");
    assertValidPeriodKey(toPeriod, "toPeriod");

    const summarizeRange = async (from: string, to: string) => {
      const recorded = await this.prisma.expense.findMany({
        where: {
          householdId: auth.householdId,
          groupId: query.groupId ? query.groupId : { in: accessible },
          periodKey: { gte: from, lte: to },
          isCancelled: false,
          ...(query.categoryId === "uncategorized"
            ? { categoryId: null }
            : query.categoryId
              ? { categoryId: query.categoryId }
              : {}),
        },
        include: {
          category: { select: { id: true, name: true } },
          allocations: true,
          payments: true,
        },
      });
      const expenses = await expensesWithCorrections(this.prisma, recorded);

      let totalMinor = 0n;
      let paidMinor = 0n;
      let hasEstimated = false;
      const byPeriod: Record<string, bigint> = {};
      const byCategory: Record<string, { categoryId: string | null; name: string; totalMinor: bigint }> = {};
      const byParticipant: Record<string, { participantId: string; name: string; totalMinor: bigint }> = {};

      for (const e of expenses) {
        const amt = e.finalAmountMinor ?? e.expectedAmountMinor ?? 0n;
        if (e.finalAmountMinor === null) hasEstimated = true;
        totalMinor += amt;
        const pSum = paidTotal(e.payments);
        paidMinor += pSum;
        byPeriod[e.periodKey] = (byPeriod[e.periodKey] ?? 0n) + amt;

        const cKey = e.categoryId ?? "__uncategorized__";
        byCategory[cKey] = byCategory[cKey] ?? {
          categoryId: e.categoryId,
          name: e.category?.name ?? "Uncategorized",
          totalMinor: 0n,
        };
        byCategory[cKey]!.totalMinor += amt;

        for (const a of e.allocations) {
          byParticipant[a.participantId] = byParticipant[a.participantId] ?? {
            participantId: a.participantId,
            name: a.participantNameSnapshot,
            totalMinor: 0n,
          };
          byParticipant[a.participantId]!.totalMinor += a.shareMinor;
        }
      }

      return {
        fromPeriod: from,
        toPeriod: to,
        expenseCount: expenses.length,
        totalMinor,
        paidMinor,
        hasEstimatedData: hasEstimated,
        byPeriod,
        byCategory: Object.values(byCategory),
        byParticipant: Object.values(byParticipant),
      };
    };

    const primary = await summarizeRange(fromPeriod, toPeriod);
    let comparison = null;
    if (query.compareFromPeriod) {
      assertValidPeriodKey(query.compareFromPeriod, "compareFromPeriod");
      const cmpTo = query.compareToPeriod ?? query.compareFromPeriod;
      assertValidPeriodKey(cmpTo, "compareToPeriod");
      const cmp = await summarizeRange(query.compareFromPeriod, cmpTo);
      comparison = {
        ...cmp,
        deltaTotalMinor: primary.totalMinor - cmp.totalMinor,
      };
    }

    return {
      visibilityScoped: true,
      primary,
      comparison,
    };
  }

  async exportReportCsv(
    auth: AuthContext,
    query: { fromPeriod?: string; toPeriod?: string; groupId?: string },
  ): Promise<string> {
    await this.authz.assertPermission(auth, { module: "reports", action: "export" });
    // The file lists bills, so it takes the right to read those too (B4).
    const bills = new Set(await this.authz.getReadableGroupIds(auth, "expenses"));
    const accessible = (await this.authz.getAccessibleGroupIds(auth, "reports", "export")).filter((id) => bills.has(id));
    if (query.groupId && !accessible.includes(query.groupId)) {
      throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group not accessible.");
    }

    const recorded = await this.prisma.expense.findMany({
      where: {
        householdId: auth.householdId,
        groupId: query.groupId ? query.groupId : { in: accessible },
        ...(query.fromPeriod || query.toPeriod
          ? {
              periodKey: {
                ...(query.fromPeriod ? { gte: query.fromPeriod } : {}),
                ...(query.toPeriod ? { lte: query.toPeriod } : {}),
              },
            }
          : {}),
      },
      include: {
        category: { select: { name: true } },
        vendor: { select: { name: true } },
        group: { select: { name: true } },
        payments: true,
      },
      orderBy: [{ periodKey: "asc" }, { dueDate: "asc" }],
    });
    const expenses = await expensesWithCorrections(this.prisma, recorded);

    const header = [
      "period",
      "due_date",
      "group",
      "name",
      "category",
      "vendor",
      "amount_state",
      "final_amount_minor",
      "expected_amount_minor",
      "paid_minor",
      "cancelled",
    ].join(",");

    const lines = expenses.map((e) => {
      const paid = paidTotal(e.payments);
      return [
        escapeCsvCell(e.periodKey),
        escapeCsvCell(e.dueDate),
        escapeCsvCell(e.group.name),
        escapeCsvCell(e.name),
        escapeCsvCell(e.category?.name ?? "Uncategorized"),
        escapeCsvCell(e.vendor?.name ?? ""),
        escapeCsvCell(e.amountState),
        e.finalAmountMinor !== null ? e.finalAmountMinor.toString() : "",
        e.expectedAmountMinor !== null ? e.expectedAmountMinor.toString() : "",
        paid.toString(),
        String(e.isCancelled),
      ].join(",");
    });

    return [header, ...lines].join("\n");
  }

  // ---- SAVED REPORT CONFIGS (FR-061: share config without granting data access) ----

  async listSavedReports(auth: AuthContext) {
    const items = await this.prisma.savedReport.findMany({
      where: {
        householdId: auth.householdId,
        OR: [{ ownerUserId: auth.userId }, { isShared: true }],
      },
      orderBy: { updatedAt: "desc" },
    });
    return {
      items: items.map((r) => ({
        ...r,
        config: JSON.parse(r.configJson) as Record<string, unknown>,
      })),
    };
  }

  async createSavedReport(
    auth: AuthContext,
    dto: { name: string; reportType: string; config: Record<string, unknown>; isShared?: boolean },
  ) {
    return this.prisma.savedReport.create({
      data: {
        householdId: auth.householdId,
        ownerUserId: auth.userId,
        name: dto.name.trim(),
        reportType: dto.reportType,
        configJson: JSON.stringify(dto.config),
        isShared: Boolean(dto.isShared),
      },
    });
  }

  async deleteSavedReport(auth: AuthContext, id: string) {
    const rec = await this.prisma.savedReport.findUnique({ where: { id } });
    if (!rec || rec.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "NOT_FOUND", "Saved report not found.");
    }
    if (rec.ownerUserId !== auth.userId && !auth.isAdmin) {
      throw new DomainException(HttpStatus.FORBIDDEN, "FORBIDDEN", "Cannot delete another user's saved report.");
    }
    await this.prisma.savedReport.delete({ where: { id } });
    return { deleted: true };
  }

  // ---- FORECASTS (FR-056, FR-062) ----

  async getExpenseForecast(auth: AuthContext, monthsRaw?: string, startPeriodRaw?: string) {
    await this.authz.assertPermission(auth, { module: "reports", action: "read" });
    const months = Math.min(60, Math.max(1, Number(monthsRaw ?? 12) || 12));
    const accessible = await this.authz.getReadableGroupIds(auth, "templates");

    const active = await this.prisma.period.findFirst({
      where: { householdId: auth.householdId, status: "OPEN" },
    });
    const startPeriod = startPeriodRaw ?? active?.periodKey ?? (await this.prisma.householdToday(auth.householdId)).slice(0, 7);
    assertValidPeriodKey(startPeriod, "startPeriod");

    const templates = await this.prisma.expenseTemplate.findMany({
      where: {
        householdId: auth.householdId,
        groupId: { in: accessible },
        status: "ACTIVE",
      },
    });

    const timeline: Array<{
      periodKey: string;
      totalMinor: bigint;
      confirmedMinor: bigint;
      estimatedMinor: bigint;
      hasEstimatedValues: boolean;
      items: Array<{ templateId: string; name: string; dueDate: string; amountMinor: bigint; isEstimated: boolean }>;
    }> = [];

    for (let i = 0; i < months; i++) {
      const pKey = addMonthsToPeriod(startPeriod, i);
      let confirmedMinor = 0n;
      let estimatedMinor = 0n;
      const items: Array<{ templateId: string; name: string; dueDate: string; amountMinor: bigint; isEstimated: boolean }> = [];

      for (const tpl of templates) {
        const occs = generateOccurrencesForPeriod(
          {
            templateId: tpl.id,
            unit: tpl.recurrenceUnit as RecurrenceUnit,
            interval: tpl.recurrenceInterval,
            anchorDay: tpl.anchorDay,
            startDate: tpl.startDate,
            endDate: tpl.endDate,
            maxOccurrences: tpl.maxOccurrences,
          },
          pKey,
        );
        for (const occ of occs) {
          const isEst = tpl.amountState !== "CONFIRMED" || tpl.amountMinor === null;
          const amt = tpl.amountMinor ?? tpl.expectedMinor ?? 0n;
          if (isEst) estimatedMinor += amt;
          else confirmedMinor += amt;
          items.push({
            templateId: tpl.id,
            name: tpl.name,
            dueDate: occ.dueDate,
            amountMinor: amt,
            isEstimated: isEst,
          });
        }
      }

      timeline.push({
        periodKey: pKey,
        totalMinor: confirmedMinor + estimatedMinor,
        confirmedMinor,
        estimatedMinor,
        hasEstimatedValues: estimatedMinor > 0n,
        items,
      });
    }

    return {
      horizonMonths: months,
      maxHorizonMonths: 60,
      startPeriod,
      timeline,
    };
  }

  async getDebtForecast(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "loans", action: "read" });
    const accessible = await this.authz.getAccessibleGroupIds(auth, "loans", "read");

    const loans = await this.prisma.loan.findMany({
      where: {
        householdId: auth.householdId,
        groupId: { in: accessible },
        status: "ACTIVE",
      },
      include: {
        scheduleVersions: {
          orderBy: { versionNumber: "desc" },
          take: 1,
          include: { installments: { orderBy: { installmentNumber: "asc" } } },
        },
      },
    });

    const monthlyMap = new Map<
      string,
      { periodKey: string; principalMinor: bigint; interestMinor: bigint; feeMinor: bigint; totalPaymentMinor: bigint; closingBalanceMinor: bigint }
    >();
    let projectedDebtFreeDate: string | null = null;

    for (const loan of loans) {
      const installments = loan.scheduleVersions[0]?.installments ?? [];
      for (const inst of installments) {
        if (!projectedDebtFreeDate || inst.dueDate > projectedDebtFreeDate) {
          projectedDebtFreeDate = inst.dueDate;
        }
        const entry = monthlyMap.get(inst.periodKey) ?? {
          periodKey: inst.periodKey,
          principalMinor: 0n,
          interestMinor: 0n,
          feeMinor: 0n,
          totalPaymentMinor: 0n,
          closingBalanceMinor: 0n,
        };
        entry.principalMinor += inst.principalMinor;
        entry.interestMinor += inst.interestMinor;
        entry.feeMinor += inst.feeMinor;
        entry.totalPaymentMinor += inst.totalMinor;
        entry.closingBalanceMinor += inst.closingBalanceMinor;
        monthlyMap.set(inst.periodKey, entry);
      }
    }

    const monthly = [...monthlyMap.values()].sort((a, b) =>
      a.periodKey.localeCompare(b.periodKey),
    );

    const refinancingOverlap = await this.loans.detectRefinancingOverlaps(auth.householdId, loans);

    return {
      loanCount: loans.length,
      currentTotalDebtMinor: loans.reduce((s, l) => s + l.currentActualBalanceMinor, 0n),
      overlappingRefinancedDebtMinor: refinancingOverlap.overlappingDebtMinor,
      refinancingOverlapWarnings: refinancingOverlap.warnings,
      projectedDebtFreeDate,
      monthly,
    };
  }

  // ---- AUTHORIZATION-SCOPED GLOBAL SEARCH (FR-007, FR-062) ----

  async globalSearch(auth: AuthContext, q: string) {
    const query = q.trim();
    if (query.length < 1) {
      return { query, expenses: [], templates: [], loans: [], categories: [], vendors: [] };
    }
    const accessibleGroups = await this.authz.getReadableGroupIds(auth, "expenses");
    const accessibleTemplateGroups = await this.authz.getReadableGroupIds(auth, "templates");
    const accessibleLoanGroups = await this.authz.getReadableGroupIds(auth, "loans");
    const registers = (await this.authz.hasPermission(auth, { module: "registers", action: "read" })) ? {} : { id: { in: [] } };

    const [expenses, templates, loans, categories, vendors] = await Promise.all([
      this.prisma.expense.findMany({
        where: {
          householdId: auth.householdId,
          groupId: { in: accessibleGroups },
          OR: [{ name: { contains: query } }, { description: { contains: query } }],
        },
        take: 15,
        orderBy: { dueDate: "desc" },
        select: { id: true, name: true, periodKey: true, dueDate: true, groupId: true, finalAmountMinor: true },
      }),
      this.prisma.expenseTemplate.findMany({
        where: {
          householdId: auth.householdId,
          groupId: { in: accessibleTemplateGroups },
          name: { contains: query },
        },
        take: 10,
        select: { id: true, name: true, groupId: true, status: true },
      }),
      this.prisma.loan.findMany({
        where: {
          householdId: auth.householdId,
          groupId: { in: accessibleLoanGroups },
          name: { contains: query },
        },
        take: 10,
        select: { id: true, name: true, groupId: true, currentActualBalanceMinor: true, status: true },
      }),
      this.prisma.category.findMany({
        where: { householdId: auth.householdId, name: { contains: query }, ...registers },
        take: 10,
        select: { id: true, name: true },
      }),
      this.prisma.vendor.findMany({
        where: { householdId: auth.householdId, name: { contains: query }, ...registers },
        take: 10,
        select: { id: true, name: true },
      }),
    ]);

    return {
      query,
      visibilityScoped: true,
      expenses,
      templates,
      loans,
      categories,
      vendors,
    };
  }
}
