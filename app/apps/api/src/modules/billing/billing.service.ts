import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { DomainException } from "../../common/errors";
import { anchoredDateForPeriod, generateOccurrencesForPeriod, periodKeyFromDate, type RecurrenceUnit } from "../../domain/dates";
import { PrismaService } from "../../prisma/prisma.service";
import { AllocationRulesService } from "../allocation/allocation.service";
import type { DecidedShares } from "../allocation/historical-allocation.service";

export type GeneratedBills = {
  createdFromTemplates: number;
  createdFromLoans: number;
  skippedDuplicates: number;
};

/** Limits generation to one template or loan, for example one that was just created. */
export interface BillingSource {
  templateId?: string;
  loanId?: string;
}

const TEMPLATE_PARTS = {
  lines: { orderBy: { sortOrder: "asc" } },
  subscription: { include: { priceVersions: { orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }] } } },
} satisfies Prisma.ExpenseTemplateInclude;
type BilledTemplate = Prisma.ExpenseTemplateGetPayload<{ include: typeof TEMPLATE_PARTS }>;

/** A bill for a missed month: when it falls due now, and how its own month's shares were decided. */
export interface LateBill {
  dueDate: string;
  /** Absent when it is recorded in its own month, which is still open. */
  decide?: (totalMinor: bigint) => Promise<DecidedShares>;
}

/** What an installment bill is called, and what it consists of. */
export const installmentText = (
  loan: { name: string },
  inst: { installmentNumber: number; principalMinor: bigint; interestMinor: bigint; feeMinor: bigint },
) => ({
  name: `${loan.name} – term ${inst.installmentNumber}`,
  description: `Principal ${inst.principalMinor}, interest ${inst.interestMinor}, fee ${inst.feeMinor}`,
});

/**
 * The only place that turns recurring templates and loan installments into bills (FR-021, FR-044).
 * Runs when a month opens, and again whenever something new could be billed in a month that is
 * already open. Repeating it never makes a second bill.
 */
@Injectable()
export class BillingService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly allocation: AllocationRulesService,
  ) {}

  /** Bills one source in every month that is not closed; never in a closed one (PD-IPA-04). */
  async billOpenMonths(householdId: string, source: BillingSource): Promise<GeneratedBills> {
    const total: GeneratedBills = { createdFromTemplates: 0, createdFromLoans: 0, skippedDuplicates: 0 };
    const periods = await this.prisma.period.findMany({
      where: { householdId, status: { in: ["OPEN", "FROZEN"] } }, orderBy: { periodKey: "asc" },
    });
    for (const period of periods) {
      const made = await this.generateForPeriod(householdId, period, source);
      total.createdFromTemplates += made.createdFromTemplates;
      total.createdFromLoans += made.createdFromLoans;
      total.skippedDuplicates += made.skippedDuplicates;
    }
    return total;
  }

  async generateForPeriod(
    householdId: string,
    period: { id: string; periodKey: string },
    source: BillingSource = {},
  ): Promise<GeneratedBills> {
    const result: GeneratedBills = { createdFromTemplates: 0, createdFromLoans: 0, skippedDuplicates: 0 };
    if (!source.loanId) await this.fromTemplates(householdId, period, source.templateId, result);
    if (!source.templateId) await this.fromLoans(householdId, period, source.loanId, result);
    return result;
  }

  /** Whether this occurrence was billed before, also if that bill was cancelled or its due day changed. */
  private async isBilled(householdId: string, key: Prisma.ExpenseWhereInput["occurrenceKey"]): Promise<boolean> {
    return Boolean(await this.prisma.expense.findFirst({ where: { householdId, occurrenceKey: key }, select: { id: true } }));
  }

  private async fromTemplates(householdId: string, period: { id: string; periodKey: string }, templateId: string | undefined, result: GeneratedBills) {
    const { periodKey } = period;
    const templates = await this.prisma.expenseTemplate.findMany({
      where: { householdId, status: "ACTIVE", ...(templateId ? { id: templateId } : {}) },
      include: TEMPLATE_PARTS,
    });

    for (const tpl of templates) {
      const occurrences = generateOccurrencesForPeriod({
        templateId: tpl.id, unit: tpl.recurrenceUnit as RecurrenceUnit, interval: tpl.recurrenceInterval, anchorDay: tpl.anchorDay,
        startDate: tpl.startDate, endDate: tpl.endDate, maxOccurrences: tpl.maxOccurrences,
      }, periodKey);
      // At most one bill a month, so a changed due day is the same occurrence.
      const monthly = tpl.recurrenceUnit === "MONTH" || tpl.recurrenceUnit === "YEAR";

      for (const occ of occurrences) {
        if (await this.isBilled(householdId, monthly ? { startsWith: `${tpl.id}:${periodKey}-` } : occ.occurrenceKey)) {
          result.skippedDuplicates++;
          continue;
        }

        const { price, amountMinor, expectedMinor } = this.costOn(tpl, occ.dueDate);
        await this.billOccurrence(householdId, period, tpl, occ);
        await this.prisma.expenseTemplate.update({
          where: { id: tpl.id },
          // A price that has come into force is what the subscription costs from now on.
          data: { generatedCount: { increment: 1 }, ...(price !== undefined ? { amountMinor, expectedMinor } : {}) },
        });
        result.createdFromTemplates++;
      }
    }
  }

  /**
   * A subscription costs what its price history says on the due date. An amount from before the
   * history was kept in step only gives way to a price that begins that month.
   */
  private costOn(tpl: BilledTemplate, dueDate: string) {
    const prices = tpl.subscription?.priceVersions ?? [];
    const inStep = prices.some((version) => version.amountMinor === tpl.amountMinor);
    const price = prices.filter((version) => version.effectiveFrom <= dueDate && (inStep || version.effectiveFrom >= periodKeyFromDate(dueDate))).pop()?.amountMinor;
    return { price, amountMinor: price ?? tpl.amountMinor, expectedMinor: price ?? tpl.expectedMinor ?? tpl.amountMinor };
  }

  /** Makes the bill for one occurrence; a missed one is booked in the month and on the day given. */
  private async billOccurrence(
    householdId: string, period: { id: string; periodKey: string }, tpl: BilledTemplate, occ: { occurrenceKey: string; dueDate: string }, late?: LateBill,
  ) {
    const { amountMinor, expectedMinor } = this.costOn(tpl, occ.dueDate);
    const finalMinor = tpl.amountState === "CONFIRMED" ? amountMinor : null;
    return this.createBill(householdId, period, {
      ruleId: tpl.allocationRuleId, totalMinor: finalMinor ?? expectedMinor ?? 0n, decide: late?.decide,
      data: {
        templateId: tpl.id, occurrenceKey: occ.occurrenceKey, description: tpl.description,
        name: late ? `${tpl.name} (${periodKeyFromDate(occ.dueDate)})` : tpl.name,
        ownerParticipantId: tpl.ownerParticipantId, categoryId: tpl.categoryId, vendorId: tpl.vendorId,
        paymentMethodId: tpl.paymentMethodId, responsiblePayerId: tpl.responsiblePayerId, dueDate: late?.dueDate ?? occ.dueDate,
        amountState: tpl.amountState, finalAmountMinor: finalMinor, expectedAmountMinor: expectedMinor,
        // Nobody has said that a missed bill was paid.
        autoMarkPaid: late ? false : tpl.autoMarkPaid,
        groupId: tpl.groupId,
        lines: { create: tpl.lines.map((l) => ({ name: l.name, amountMinor: l.amountMinor, sortOrder: l.sortOrder })) },
      },
    });
  }

  /** Makes the bill for an occurrence that was missed. The caller has checked that it is missing. */
  async billMissedOccurrence(householdId: string, period: { id: string; periodKey: string }, templateId: string, occ: { occurrenceKey: string; dueDate: string }, decide: LateBill["decide"]) {
    const tpl = await this.prisma.expenseTemplate.findUniqueOrThrow({ where: { id: templateId }, include: TEMPLATE_PARTS });
    const bill = await this.billOccurrence(householdId, period, tpl, occ, { dueDate: this.dayIn(period.periodKey, occ.dueDate), decide });
    await this.prisma.expenseTemplate.update({ where: { id: templateId }, data: { generatedCount: { increment: 1 } } });
    return bill;
  }

  /** The same day of the month in another month. */
  dayIn(periodKey: string, date: string): string {
    return anchoredDateForPeriod(periodKey, Number(date.slice(8)));
  }

  private async fromLoans(householdId: string, period: { id: string; periodKey: string }, loanId: string | undefined, result: GeneratedBills) {
    const { periodKey } = period;
    const loans = await this.prisma.loan.findMany({
      where: { householdId, status: "ACTIVE", currentActualBalanceMinor: { gt: 0n }, ...(loanId ? { id: loanId } : {}) },
      include: {
        termHistory: { orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }] },
        scheduleVersions: {
          orderBy: { versionNumber: "desc" }, take: 1,
          include: { installments: { where: { periodKey, status: { in: ["SCHEDULED", "DEFERRED"] } } } },
        },
      },
    });

    for (const loan of loans) {
      const terms = loan.termHistory.filter((entry) => entry.effectiveFrom.slice(0, 7) <= periodKey).pop();
      if (terms && (terms.nominalRateBps !== loan.nominalRateBps || terms.termFeeMinor !== loan.termFeeMinor)) {
        await this.prisma.loan.update({
          where: { id: loan.id }, data: { nominalRateBps: terms.nominalRateBps, effectiveRateBps: terms.effectiveRateBps, termFeeMinor: terms.termFeeMinor },
        });
      }

      const inst = loan.scheduleVersions[0]?.installments[0];
      if (!inst) continue;
      await this.addDeferredInterest(loan.id, inst);
      if (inst.totalMinor === 0n) continue;
      const occurrenceKey = `loan:${loan.id}:${periodKey}`;
      if (await this.isBilled(householdId, occurrenceKey)) {
        result.skippedDuplicates++;
        continue;
      }
      await this.billInstallment(householdId, period, loan, inst);
      result.createdFromLoans++;
    }
  }

  /** Makes the bill for one installment, in its own month or, for a missed one, in the month given. */
  async billInstallment(
    householdId: string,
    period: { id: string; periodKey: string },
    loan: { id: string; name: string; groupId: string; ownerParticipantId: string | null; lenderVendorId: string | null; termAllocationRuleId: string | null },
    inst: { id: string; installmentNumber: number; periodKey: string; dueDate: string; principalMinor: bigint; interestMinor: bigint; feeMinor: bigint; totalMinor: bigint },
    late: LateBill = { dueDate: inst.dueDate },
  ) {
    return this.createBill(householdId, period, {
      ruleId: loan.termAllocationRuleId, totalMinor: inst.totalMinor, decide: late.decide,
      data: {
        loanInstallmentId: inst.id, occurrenceKey: `loan:${loan.id}:${inst.periodKey}`,
        ...installmentText(loan, inst),
        groupId: loan.groupId, ownerParticipantId: loan.ownerParticipantId, vendorId: loan.lenderVendorId, dueDate: late.dueDate,
        amountState: "CONFIRMED", finalAmountMinor: inst.totalMinor, expectedAmountMinor: inst.totalMinor,
      },
    });
  }

  /** Puts an unpaid bill in line with a changed installment for the same month. */
  async replaceBill(
    bill: { id: string; version: number; householdId: string; allocationRuleId: string | null; categoryId: string | null },
    loan: { id: string; name: string; groupId: string },
    inst: { id: string; installmentNumber: number; dueDate: string; principalMinor: bigint; interestMinor: bigint; feeMinor: bigint; totalMinor: bigint },
  ) {
    const { shares, ruleVersionId } = await this.shares({
      householdId: bill.householdId, groupId: loan.groupId, explicitRuleId: bill.allocationRuleId, categoryId: bill.categoryId,
      totalMinor: inst.totalMinor, asOfDate: inst.dueDate,
    });
    await this.prisma.expense.update({
      where: { id: bill.id, version: bill.version },
      data: {
        loanInstallmentId: inst.id, ...installmentText(loan, inst),
        finalAmountMinor: inst.totalMinor, expectedAmountMinor: inst.totalMinor, allocationRuleVersionId: ruleVersionId,
        // Nothing is due in a month where the interest is added to the debt.
        ...(inst.totalMinor === 0n ? { isCancelled: true, cancelledAt: new Date(), cancelReason: "Payment deferred" } : {}),
        allocations: { deleteMany: {}, create: shares },
        version: { increment: 1 },
      },
    });
  }

  /** Interest that a deferral adds to the debt is a balance event of its own, once per month. */
  async addDeferredInterest(loanId: string, inst: { periodKey: string; dueDate: string; openingBalanceMinor: bigint; principalMinor: bigint; closingBalanceMinor: bigint }) {
    const added = inst.closingBalanceMinor + inst.principalMinor - inst.openingBalanceMinor;
    if (added <= 0n) return;
    if (await this.prisma.loanPrincipalEvent.findFirst({
      where: { loanId, eventType: "CAPITALIZED_INTEREST", effectiveDate: { startsWith: inst.periodKey } }, select: { id: true },
    })) return;
    const loan = await this.prisma.loan.update({
      where: { id: loanId }, data: { currentActualBalanceMinor: { increment: added }, version: { increment: 1 } },
    });
    await this.prisma.loanPrincipalEvent.create({
      data: {
        loanId, eventType: "CAPITALIZED_INTEREST", amountMinor: -added, balanceAfterMinor: loan.currentActualBalanceMinor,
        effectiveDate: inst.dueDate, reason: "Deferred interest added to the balance", createdByName: "Kost",
      },
    });
  }

  /** The caller has checked that the period is not closed. */
  async createBill(
    householdId: string,
    period: { id: string; periodKey: string },
    bill: { ruleId: string | null; totalMinor: bigint; decide?: LateBill["decide"]; data: Omit<Prisma.ExpenseUncheckedCreateInput, "householdId" | "periodId" | "periodKey" | "allocationRuleId" | "allocations"> },
  ) {
    if (bill.decide) {
      const { basis, originalPeriodKey, ruleId, ruleVersionId, shares } = await bill.decide(bill.totalMinor);
      return this.prisma.expense.create({
        data: {
          ...bill.data, householdId, periodId: period.id, periodKey: period.periodKey, originalPeriodKey, allocationBasis: basis,
          allocationRuleId: ruleId, allocationRuleVersionId: ruleVersionId,
          allocations: { create: shares.map((share) => ({ ...share, allocationRuleVersionId: ruleVersionId, isFrozen: false })) },
        },
      });
    }
    const { shares, ruleVersionId } = await this.shares({
      householdId, groupId: bill.data.groupId, explicitRuleId: bill.ruleId,
      categoryId: bill.data.categoryId ?? null, totalMinor: bill.totalMinor, asOfDate: bill.data.dueDate,
    });
    return this.prisma.expense.create({
      data: {
        ...bill.data, householdId, periodId: period.id, periodKey: period.periodKey,
        allocationRuleId: bill.ruleId, allocationRuleVersionId: ruleVersionId,
        allocations: { create: shares },
      },
    });
  }

  private async shares(input: Parameters<AllocationRulesService["computeForResource"]>[0]) {
    try {
      const resolved = await this.allocation.computeForResource(input);
      const ruleVersionId = resolved.ruleVersionId || null;
      return {
        ruleVersionId,
        shares: resolved.shares.map((s) => ({
          participantId: s.participantId, participantNameSnapshot: s.participantNameSnapshot, shareMinor: s.shareMinor,
          sharePercentBps: s.sharePercentBps, allocationRuleVersionId: ruleVersionId, isFrozen: false,
        })),
      };
    } catch (err: unknown) {
      // Only a rejected basis leaves allocations empty, for the close checklist to surface.
      if (!(err instanceof DomainException)) throw err;
      return { ruleVersionId: null, shares: [] };
    }
  }
}
