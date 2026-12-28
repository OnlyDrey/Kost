import { HttpStatus, Injectable } from "@nestjs/common";
import { DomainException } from "../../common/errors";
import { addMonthsToPeriod, nextPeriodKey, periodKeyFromDate } from "../../domain/dates";
import { generateLoanSchedule, loanStateForBalance, type DeferralMode, type RepaymentModel, type ScheduleRow } from "../../domain/loans";
import { PrismaService } from "../../prisma/prisma.service";
import { expensesWithCorrections, postedPrincipal } from "../payments/paid-totals";
import { BillingService } from "./billing.service";

export interface ScheduleChange {
  /** Kept on the new schedule version. */
  reason: string;
  /** Id of the terms just recorded in the loan's history. */
  termsId?: string;
  deferral?: { startPeriod: string; months: number; mode: DeferralMode };
  /** Pay the same as before and finish earlier or later, instead of keeping the last month. */
  keepPayment?: boolean;
  /** Works the payment out again so that the loan ends in this month. */
  lastPeriodKey?: string;
  /** An extra repayment that is taken back; the loan goes on as it was planned without it. */
  undo?: { createdAt: Date };
}

export const EXTRA_REPAYMENT = "Extra principal repayment schedule update";

/** Marks a month whose bill holds the lender's own figures; later changes leave it alone. */
export const invoicedBillReason = (periodKey: string) => `Bill for ${periodKey} set to the invoiced amounts`;

/** The columns of an installment, from a calculated row. */
export const installmentData = (row: ScheduleRow) => {
  const { isDeferred, ...data } = row;
  return { ...data, status: isDeferred ? "DEFERRED" : "SCHEDULED" };
};

const monthsBetween = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5)) - Number(from.slice(5));

const later = (a: string, b: string) => (a > b ? a : b);

/**
 * The only place that changes the schedule of an existing loan. A new version always continues
 * after the months that are already billed, so no month is left out and the term does not start
 * over; what is planned always equals what is owed and not yet billed.
 */
@Injectable()
export class LoanScheduleService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly billing: BillingService,
  ) {}

  /** The first month a new schedule may use: never one that is already closed. */
  async firstOpenPeriod(householdId: string): Promise<string | null> {
    const periods = await this.periods(householdId);
    return periods.find((p) => p.status !== "CLOSED")?.periodKey
      ?? (periods.length ? nextPeriodKey(periods[periods.length - 1]!.periodKey) : null);
  }

  private periods(householdId: string) {
    return this.prisma.period.findMany({ where: { householdId }, orderBy: { periodKey: "asc" }, select: { periodKey: true, status: true } });
  }

  private async readBills(loanId: string) {
    const bills = await this.prisma.expense.findMany({
      where: { OR: [{ loanInstallment: { scheduleVersion: { loanId } } }, { occurrenceKey: { startsWith: `loan:${loanId}:` } }] },
      include: { period: { select: { status: true } }, payments: true, loanInstallment: true },
    });
    return (await expensesWithCorrections(this.prisma, bills)).map((bill) => ({
      ...bill,
      month: bill.occurrenceKey?.startsWith(`loan:${loanId}:`) ? bill.occurrenceKey.slice(-7) : bill.loanInstallment!.periodKey,
      unpaidPrincipalMinor: bill.isCancelled || !bill.loanInstallment || bill.loanInstallment.status === "PAID" ? 0n
        : max0(bill.loanInstallment.principalMinor - postedPrincipal(bill.payments)),
    }));
  }

  /** Principal on bills that are not paid yet. It is still owed, but not left to plan. */
  async billedPrincipal(loanId: string): Promise<bigint> {
    return (await this.readBills(loanId)).reduce((sum, bill) => sum + bill.unpaidPrincipalMinor, 0n);
  }

  /**
   * Plans the rest of the loan again and bills the open month if that is missing. A rate change or
   * a deferral that begins in the open month also changes that month's bill while it is unpaid.
   */
  async rebuild(loanId: string, change: ScheduleChange): Promise<void> {
    const loan = await this.prisma.loan.findUniqueOrThrow({
      where: { id: loanId },
      include: {
        termHistory: { orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }] },
        scheduleVersions: {
          orderBy: { versionNumber: "desc" },
          select: { id: true, versionNumber: true, reason: true, createdAt: true, installments: { orderBy: { installmentNumber: "desc" }, take: 1, select: { periodKey: true } } },
        },
        principalEvents: { where: { eventType: "CAPITALIZED_INTEREST" }, select: { effectiveDate: true } },
      },
    });
    const versions = loan.scheduleVersions;
    let baseIndex = versions.findIndex((version) => version.installments.length > 0);
    let monthsBack = 0;
    const undone = change.undo
      ? versions.map((version) => version.reason === EXTRA_REPAYMENT && version.createdAt >= change.undo!.createdAt).lastIndexOf(true) : -1;
    const beforeUndone = undone >= 0 ? versions[undone + 1]?.installments[0]?.periodKey : undefined;
    if (beforeUndone) {
      if (undone === 0) baseIndex = 1;
      // Something else changed since: keep that, and give back the months the repayment removed.
      else monthsBack = monthsBetween(versions[undone]!.installments[0]?.periodKey ?? beforeUndone, beforeUndone);
    }
    const base = await this.prisma.loanInstallment.findMany({
      where: { scheduleVersionId: versions[baseIndex]?.id ?? "" }, orderBy: { installmentNumber: "asc" },
    });
    const periods = await this.periods(loan.householdId);
    const newTerms = loan.termHistory.find((entry) => entry.id === change.termsId);
    const from = change.deferral?.startPeriod ?? newTerms?.effectiveFrom.slice(0, 7);

    // Bills the change may still alter; every other billed month is settled.
    const bills = await this.readBills(loanId);
    const invoiced = new Set(loan.scheduleVersions.map((version) => version.reason));
    const open = bills.filter((bill) => from !== undefined && bill.month >= from && bill.month === bill.periodKey &&
      bill.period.status === "OPEN" && !bill.isCancelled && bill.loanInstallment && !bill.payments.some((p) => !p.isReversed) &&
      !invoiced.has(invoicedBillReason(bill.month)));
    const settled = bills.filter((bill) => !open.includes(bill));
    const settledMonths = [...settled.map((bill) => bill.month), ...loan.principalEvents.map((event) => event.effectiveDate.slice(0, 7))].sort();

    const firstOpen = periods.find((p) => p.status !== "CLOSED")?.periodKey ?? (periods.length ? nextPeriodKey(periods[periods.length - 1]!.periodKey) : null);
    let first = later(firstOpen ?? base[0]?.periodKey ?? "", periodKeyFromDate(loan.startDate));
    if (settledMonths.length) first = later(first, nextPeriodKey(settledMonths[settledMonths.length - 1]!));

    const opening = max0(loan.currentActualBalanceMinor - settled.reduce((sum, bill) => sum + bill.unpaidPrincipalMinor, 0n));
    const lastPlanned = change.lastPeriodKey ?? base[base.length - 1]?.periodKey ?? addMonthsToPeriod(first, loan.remainingMonths - 1);
    if (from !== undefined && opening > 0n && (from > lastPlanned || first > lastPlanned)) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "LOAN_CHANGE_AFTER_END", "The change begins after the loan's last installment.");
    }

    // Deferred months that are still ahead stay deferred.
    const deferred = new Map<string, DeferralMode>();
    for (const row of base) {
      if (row.periodKey < first || row.status !== "DEFERRED") continue;
      deferred.set(row.periodKey, row.closingBalanceMinor > row.openingBalanceMinor ? "CAPITALIZED_INTEREST" : "INTEREST_ONLY");
    }
    if (change.deferral) {
      if (change.deferral.startPeriod < first) {
        throw new DomainException(HttpStatus.CONFLICT, "DEFERRAL_MONTH_SETTLED",
          `The deferral begins in a month that is closed or already paid. The first possible month is ${first}.`, { details: { firstPeriodKey: first } });
      }
      for (let i = 0; i < change.deferral.months; i++) {
        const month = addMonthsToPeriod(change.deferral.startPeriod, i);
        if (deferred.has(month)) {
          throw new DomainException(HttpStatus.CONFLICT, "DEFERRAL_OVERLAPS", `The loan is already deferred in ${month}.`);
        }
        deferred.set(month, change.deferral.mode);
      }
    }

    // What applied before the first planned month, and every change from then on.
    const inForce = (month: string, entries = loan.termHistory) => entries.filter((entry) => entry.effectiveFrom.slice(0, 7) <= month).pop();
    const before = inForce(addMonthsToPeriod(first, -1), loan.termHistory.filter((entry) => entry !== newTerms)) ?? loan.termHistory[0] ?? {
      nominalRateBps: loan.nominalRateBps, effectiveRateBps: loan.effectiveRateBps, termFeeMinor: loan.termFeeMinor,
    };
    const laterTerms = [...new Set([first, ...loan.termHistory.map((entry) => entry.effectiveFrom.slice(0, 7)).filter((month) => month > first)])]
      .flatMap((month) => {
        const terms = inForce(month);
        return terms && terms !== before
          ? [{ periodKey: month, nominalRateBps: terms.nominalRateBps, termFeeMinor: terms.termFeeMinor, keepPayment: terms.adjustmentMode === "SHORTEN_TERM" }]
          : [];
      });

    const byPrincipal = loan.repaymentModel === "SERIAL" || loan.repaymentModel === "INTEREST_FREE";
    const paying = base.find((row) => row.periodKey >= first && row.status !== "DEFERRED");
    const asPlanned = base.find((row) => row.periodKey === first)?.openingBalanceMinor === opening;
    const rows = opening === 0n ? [] : generateLoanSchedule({
      principalMinor: opening,
      nominalRateBps: before.nominalRateBps,
      termFeeMinor: before.termFeeMinor,
      remainingMonths: Math.max(1, monthsBetween(first, lastPlanned) + 1 + monthsBack) + (change.deferral?.months ?? 0),
      repaymentModel: loan.repaymentModel as RepaymentModel,
      dueDay: loan.dueDay,
      firstPeriodKey: first,
      firstInstallmentNumber: base.find((row) => row.periodKey === first)?.installmentNumber
        ?? Math.max(0, ...settled.map((bill) => bill.loanInstallment?.installmentNumber ?? 0)) + 1,
      deferredPeriods: deferred,
      // The payment is worked out again when the balance is not the planned one.
      keptPaymentMinor: paying && !change.lastPeriodKey && (asPlanned || change.keepPayment)
        ? (byPrincipal ? paying.principalMinor : paying.principalMinor + paying.interestMinor) : null,
      untilPaid: change.keepPayment,
      laterTerms,
    });

    const version = await this.prisma.loanScheduleVersion.create({
      data: {
        loanId, versionNumber: (loan.scheduleVersions[0]?.versionNumber ?? 0) + 1, reason: change.reason,
        installments: { create: rows.map(installmentData) },
      },
      include: { installments: true },
    });
    const current = inForce(firstOpen ?? first) ?? before;
    await this.prisma.loan.update({
      where: { id: loanId },
      data: {
        nominalRateBps: current.nominalRateBps,
        effectiveRateBps: current.effectiveRateBps,
        termFeeMinor: current.termFeeMinor,
        scheduledTermMinor: rows.find((row) => !row.isDeferred)?.totalMinor ?? loan.scheduledTermMinor,
        remainingMonths: rows.length + settled.filter((bill) => bill.unpaidPrincipalMinor > 0n).length,
        endDate: rows[rows.length - 1]?.dueDate ?? settled.map((bill) => bill.dueDate).sort().pop() ?? loan.endDate,
        version: { increment: 1 },
      },
    });

    for (const bill of open) {
      const row = version.installments.find((inst) => inst.periodKey === bill.month);
      if (row) await this.billing.replaceBill(bill, loan, row);
    }
    await this.billing.billOpenMonths(loan.householdId, { loanId });
  }

  /** Sets an installment to what the lender invoiced and plans the rest of the loan from there. */
  async setInvoiced(installmentId: string, parts: { principalMinor: bigint; interestMinor: bigint; feeMinor: bigint }): Promise<void> {
    const inst = await this.prisma.loanInstallment.findUniqueOrThrow({
      where: { id: installmentId }, include: { scheduleVersion: { select: { loan: true } } },
    });
    const { loan } = inst.scheduleVersion;
    if (parts.principalMinor > loan.currentActualBalanceMinor) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "PRINCIPAL_EXCEEDS_LOAN_BALANCE", "The principal exceeds what is owed on the loan.");
    }
    await this.prisma.loanInstallment.update({
      where: { id: installmentId },
      data: {
        ...parts, totalMinor: parts.principalMinor + parts.interestMinor + parts.feeMinor,
        closingBalanceMinor: inst.closingBalanceMinor + inst.principalMinor - parts.principalMinor,
      },
    });
    if (loan.status === "ACTIVE") await this.rebuild(loan.id, { reason: invoicedBillReason(inst.periodKey) });
  }

  /** The principal of a cancelled bill is still owed and goes back into the remaining installments. */
  async releaseBill(installmentId: string, periodKey: string): Promise<void> {
    const { scheduleVersion } = await this.prisma.loanInstallment.findUniqueOrThrow({
      where: { id: installmentId }, select: { scheduleVersion: { select: { loan: { select: { id: true, status: true } } } } },
    });
    if (scheduleVersion.loan.status === "ACTIVE") await this.rebuild(scheduleVersion.loan.id, { reason: `Bill for ${periodKey} cancelled` });
  }

  /**
   * Takes back an extra repayment whose bill is cancelled: the principal is owed again, once, and
   * the loan goes on as it would have done without it (IPA-14).
   */
  async undoExtraRepayment(expenseId: string, actor: { userId: string; displayName: string }, reason: string): Promise<void> {
    const events = await this.prisma.loanPrincipalEvent.findMany({
      where: { linkedExpenseId: expenseId, eventType: "EXTRA_REPAYMENT" }, orderBy: { createdAt: "asc" },
    });
    const amountMinor = events.reduce((sum, event) => sum + event.amountMinor, 0n);
    if (!events.length || amountMinor <= 0n) return;
    const loan = await this.prisma.loan.findUniqueOrThrow({ where: { id: events[0]!.loanId } });
    if (loan.status === "REFINANCED") {
      throw new DomainException(HttpStatus.CONFLICT, "LOAN_NOT_ACTIVE", "The loan has been refinanced with this repayment included.");
    }
    const balance = loan.currentActualBalanceMinor + amountMinor;
    await this.prisma.loanPrincipalEvent.create({
      data: {
        loanId: loan.id, eventType: "EXTRA_REPAYMENT", amountMinor: -amountMinor, balanceAfterMinor: balance,
        effectiveDate: await this.store.householdToday(loan.householdId), linkedExpenseId: expenseId, reason,
        createdByUserId: actor.userId, createdByName: actor.displayName,
      },
    });
    const updated = await this.prisma.loan.update({
      where: { id: loan.id },
      data: { currentActualBalanceMinor: balance, ...loanStateForBalance(loan, balance), version: { increment: 1 } },
    });
    if (updated.status === "ACTIVE") {
      await this.rebuild(loan.id, { reason: "Extra repayment taken back", undo: { createdAt: events[0]!.createdAt } });
    }
  }

  /**
   * How far each loan has come: installments not paid yet, and what the schedule says should be
   * owed before the next one.
   */
  async progress(loans: Array<{ id: string; householdId: string; currentActualBalanceMinor: bigint }>) {
    const result = new Map<string, { remainingMonths: number; expectedBalanceMinor: bigint }>();
    if (!loans.length) return result;
    const newest = await this.prisma.loanScheduleVersion.groupBy({
      by: ["loanId"], where: { loanId: { in: loans.map((loan) => loan.id) } }, _max: { versionNumber: true },
    });
    const lastClosed = await this.prisma.period.findFirst({
      where: { householdId: loans[0]!.householdId, status: "CLOSED" }, orderBy: { periodKey: "desc" }, select: { periodKey: true },
    });
    const rows = await this.prisma.loanInstallment.findMany({
      where: {
        status: { not: "PAID" },
        OR: [
          { linkedExpense: { isCancelled: false }, scheduleVersion: { loanId: { in: loans.map((loan) => loan.id) } } },
          {
            linkedExpense: null, periodKey: { gt: lastClosed?.periodKey ?? "" },
            scheduleVersion: { OR: newest.map((v) => ({ loanId: v.loanId, versionNumber: v._max.versionNumber! })) },
          },
        ],
      },
      orderBy: [{ periodKey: "asc" }, { scheduleVersion: { versionNumber: "asc" } }],
      select: { openingBalanceMinor: true, scheduleVersion: { select: { loanId: true } } },
    });
    for (const loan of loans) {
      const own = rows.filter((row) => row.scheduleVersion.loanId === loan.id);
      result.set(loan.id, { remainingMonths: own.length, expectedBalanceMinor: own[0]?.openingBalanceMinor ?? loan.currentActualBalanceMinor });
    }
    return result;
  }
}

const max0 = (value: bigint) => (value > 0n ? value : 0n);
