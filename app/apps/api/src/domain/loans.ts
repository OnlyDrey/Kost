import Decimal from "decimal.js";
import { HttpStatus } from "@nestjs/common";
import { DomainException } from "../common/errors";
import { addMonthsToPeriod, anchoredDateForPeriod, periodKeyFromDate } from "./dates";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

/** A hundred years; a payment that has not cleared the loan by then never will. */
const MAX_SCHEDULE_MONTHS = 1200;

export type RepaymentModel =
  | "ANNUITY"
  | "SERIAL"
  | "INTEREST_FREE"
  | "INTEREST_ONLY"
  | "STANDALONE";

export type DeferralMode = "INTEREST_ONLY" | "CAPITALIZED_INTEREST";

export interface ScheduleInput {
  principalMinor: bigint;
  nominalRateBps: number; // e.g. 510 = 5.10% annual nominal
  termFeeMinor: bigint;
  remainingMonths: number;
  repaymentModel: RepaymentModel;
  dueDay: number;
  firstPeriodKey: string; // YYYY-MM
  explicitTermMinor?: bigint | null; // optional contractual monthly installment (excl. or incl. fee)
  deferrals?: Array<{
    startMonthIndex: number; // 1-based installment number
    months: number;
    mode: DeferralMode;
  }>;
  /** Deferred months by period, for a schedule that continues an earlier one. */
  deferredPeriods?: ReadonlyMap<string, DeferralMode>;
  /** Number of the first row; a continued schedule does not start over at 1. */
  firstInstallmentNumber?: number;
  /**
   * What each month already pays: principal and interest for an annuity, principal for a serial
   * loan. Kept until the rate changes or interest is added to the balance.
   */
  keptPaymentMinor?: bigint | null;
  /** Keep the payment until nothing is owed, instead of ending after `remainingMonths`. */
  untilPaid?: boolean;
  /** Terms that begin in a later month. */
  laterTerms?: ReadonlyArray<{ periodKey: string; nominalRateBps: number; termFeeMinor: bigint; keepPayment: boolean }>;
}

export interface ScheduleRow {
  installmentNumber: number;
  periodKey: string;
  dueDate: string;
  openingBalanceMinor: bigint;
  principalMinor: bigint;
  interestMinor: bigint;
  feeMinor: bigint;
  totalMinor: bigint;
  closingBalanceMinor: bigint;
  isDeferred: boolean;
}

/**
 * Calculates the exact monthly annuity payment (principal + interest, excluding fee)
 * using standard financial annuity formula in high-precision Decimal math.
 */
export function calculateAnnuityPaymentMinor(
  principalMinor: bigint,
  nominalRateBps: number,
  months: number,
): bigint {
  if (principalMinor <= 0n || months <= 0) return 0n;
  if (nominalRateBps === 0) {
    return BigInt(
      new Decimal(principalMinor.toString())
        .div(months)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toFixed(0),
    );
  }
  const r = new Decimal(nominalRateBps).div(10000).div(12);
  const onePlusRPowN = r.plus(1).pow(months);
  const payment = new Decimal(principalMinor.toString())
    .times(r)
    .times(onePlusRPowN)
    .div(onePlusRPowN.minus(1));
  return BigInt(payment.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0));
}

/**
 * Deterministic loan amortization schedule generator (FR-050, FR-051, FR-052).
 * Guarantees final installment reconciles closingBalance to exactly 0n for amortizing loans.
 */
export function generateLoanSchedule(input: ScheduleInput): ScheduleRow[] {
  if (input.principalMinor < 0n || input.termFeeMinor < 0n) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_LOAN_PARAMS",
      "Loan principal and fee cannot be negative.",
    );
  }
  if (input.nominalRateBps < 0 || input.remainingMonths < 0) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_LOAN_PARAMS",
      "Interest rate and remaining months cannot be negative.",
    );
  }
  if (input.principalMinor === 0n || input.remainingMonths === 0) {
    return [];
  }

  const deferralByMonth = new Map<number, DeferralMode>();
  for (const def of input.deferrals ?? []) {
    for (let m = def.startMonthIndex; m < def.startMonthIndex + def.months; m++) {
      deferralByMonth.set(m, def.mode);
    }
  }
  let totalMonths = input.remainingMonths;
  const periodOf = (month: number) => addMonthsToPeriod(input.firstPeriodKey, month - 1);
  const deferralOf = (month: number) => deferralByMonth.get(month) ?? input.deferredPeriods?.get(periodOf(month));
  const roundMinor = (value: Decimal) => BigInt(value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0));

  const annuity = input.repaymentModel === "ANNUITY";
  const byPrincipal = input.repaymentModel === "SERIAL" || input.repaymentModel === "INTEREST_FREE";
  let untilPaid = Boolean(input.untilPaid) && (annuity || byPrincipal);
  let rateBps = input.nominalRateBps;
  let feeMinor = input.termFeeMinor;
  const interestOn = (balance: bigint) => input.repaymentModel === "INTEREST_FREE" ? 0n
    : roundMinor(new Decimal(balance.toString()).times(new Decimal(rateBps).div(10000).div(12)));
  const belowInterest = () => new DomainException(
    HttpStatus.BAD_REQUEST,
    "TERM_PAYMENT_BELOW_INTEREST",
    "Scheduled annuity term payment must exceed monthly interest plus fee to amortize principal.",
  );

  let balance = input.principalMinor;
  let payment: bigint | null = input.keptPaymentMinor ?? null;
  if (annuity && input.explicitTermMinor !== undefined && input.explicitTermMinor !== null) {
    payment = input.explicitTermMinor - feeMinor;
    if (payment <= interestOn(balance) && rateBps > 0) throw belowInterest();
  }

  /** How long the payment in force would have lasted. */
  const monthsLeft = (month: number, principalMinor: bigint, nominalRateBps: number, keptPaymentMinor: bigint | null) =>
    generateLoanSchedule({
      ...input, principalMinor, nominalRateBps, keptPaymentMinor, untilPaid: true, laterTerms: [], deferrals: [],
      explicitTermMinor: null, remainingMonths: 1, firstPeriodKey: periodOf(month),
    }).length;

  const rows: ScheduleRow[] = [];
  for (let i = 1; balance > 0n && (untilPaid ? i <= MAX_SCHEDULE_MONTHS : i <= totalMonths); i++) {
    const periodKey = periodOf(i);
    const change = input.laterTerms?.find((terms) => terms.periodKey === periodKey);
    if (change) {
      const rateBefore = rateBps;
      const rateChanged = change.nominalRateBps !== rateBps;
      rateBps = change.nominalRateBps;
      feeMinor = change.termFeeMinor;
      if (change.keepPayment && payment !== null && annuity) untilPaid = true;
      else if (rateChanged && annuity) {
        // Adjusting the payment keeps the last month, also when the payment decided it so far.
        if (untilPaid) totalMonths = i - 1 + monthsLeft(i, balance, rateBefore, payment);
        untilPaid = false;
        payment = null;
      }
    }
    const deferralMode = deferralOf(i);
    // The payment follows what is owed when paying begins, so interest added during a deferral
    // is spread over the remaining months instead of ending up in the last one.
    if (payment === null && !deferralMode && (annuity || byPrincipal)) {
      let paying = 0;
      for (let m = i; m <= totalMonths; m++) if (!deferralOf(m)) paying++;
      paying = Math.max(1, paying);
      payment = annuity ? calculateAnnuityPaymentMinor(balance, rateBps, paying) : roundMinor(new Decimal(balance.toString()).div(paying));
    }

    const openingBalanceMinor = balance;
    const interestMinor = interestOn(balance);
    let principalMinor = 0n;
    let chargedInterestMinor = interestMinor;
    if (deferralMode === "CAPITALIZED_INTEREST") {
      chargedInterestMinor = 0n;
      balance += interestMinor;
      if (!untilPaid && interestMinor > 0n) payment = null;
    } else if (deferralMode !== "INTEREST_ONLY" && (annuity || byPrincipal)) {
      const planned = byPrincipal ? payment! : payment! - interestMinor;
      if (untilPaid && planned <= 0n) throw belowInterest();
      // The last month pays exactly what is left.
      principalMinor = (!untilPaid && i === totalMonths) || planned > balance ? balance : planned > 0n ? planned : 0n;
      balance -= principalMinor;
    }

    rows.push({
      installmentNumber: (input.firstInstallmentNumber ?? 1) + i - 1,
      periodKey,
      dueDate: anchoredDateForPeriod(periodKey, input.dueDay),
      openingBalanceMinor,
      principalMinor,
      interestMinor: chargedInterestMinor,
      feeMinor,
      totalMinor: principalMinor + chargedInterestMinor + feeMinor,
      closingBalanceMinor: balance,
      isDeferred: Boolean(deferralMode),
    });
  }

  if (untilPaid && balance > 0n) throw belowInterest();
  return rows;
}

export interface RefinanceDebtInput {
  label: string;
  amountMinor: bigint;
  /** Map of participantId -> share in basis points (must sum to 10000 for this debt). */
  ownershipBps: Record<string, number>;
}

export interface RefinancingSplitResult {
  totalOldDebtMinor: bigint;
  feeMinor: bigint;
  newLoanPrincipalMinor: bigint;
  participantTotals: Array<{
    participantId: string;
    oldDebtMinor: bigint;
    feeShareMinor: bigint;
    totalNewDebtMinor: bigint;
    resultingPercentBps: number;
  }>;
}

/**
 * Calculates weighted refinancing ownership split from shared + individual old debts
 * and refinancing fees (FR-053). Prevents double counting by deriving exact participant
 * debt totals and basis-point shares summing to 10000.
 */
export function calculateRefinancingSplit(input: {
  oldDebts: RefinanceDebtInput[];
  feeMinor: bigint;
  feeAllocationMode: "RESULTING_SPLIT" | "OVERRIDE";
  feeOverrideBps?: Record<string, number>;
}): RefinancingSplitResult {
  if (input.oldDebts.length === 0) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "REFINANCE_NO_DEBTS",
      "At least one old debt must be provided for refinancing.",
    );
  }
  if (input.feeMinor < 0n) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_FEE",
      "Refinancing fee cannot be negative.",
    );
  }

  const participantIds = new Set<string>();
  const oldDebtByParticipant = new Map<string, bigint>();
  let totalOldDebtMinor = 0n;

  for (const debt of input.oldDebts) {
    if (debt.amountMinor < 0n) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_DEBT_AMOUNT",
        `Old debt '${debt.label}' cannot be negative.`,
      );
    }
    const entries = Object.entries(debt.ownershipBps).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const sumBps = entries.reduce((s, [, v]) => s + v, 0);
    if (sumBps !== 10000) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_OWNERSHIP_SPLIT",
        `Ownership split for '${debt.label}' must sum to 10000 bps (100%).`,
      );
    }
    totalOldDebtMinor += debt.amountMinor;

    // Distribute exact minor units using largest-remainder
    const absDec = new Decimal(debt.amountMinor.toString());
    const rows = entries.map(([pid, bps]) => {
      participantIds.add(pid);
      const exact = absDec.times(bps).div(10000);
      const base = BigInt(exact.floor().toFixed(0));
      return { pid, base, rest: exact.minus(exact.floor()) };
    });
    let rem = debt.amountMinor - rows.reduce((s, r) => s + r.base, 0n);
    rows.sort((a, b) => b.rest.comparedTo(a.rest) || (a.pid < b.pid ? -1 : 1));
    for (const r of rows) {
      if (rem > 0n) {
        r.base += 1n;
        rem -= 1n;
      }
      oldDebtByParticipant.set(r.pid, (oldDebtByParticipant.get(r.pid) ?? 0n) + r.base);
    }
  }

  if (totalOldDebtMinor === 0n) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "REFINANCE_ZERO_TOTAL",
      "Total refinanced debt must be greater than zero.",
    );
  }

  const sortedIds = [...participantIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  // Allocate fee either by resulting debt split or explicit override
  const feeWeights: Array<{ pid: string; weight: Decimal }> = [];
  if (input.feeAllocationMode === "OVERRIDE" && input.feeOverrideBps) {
    const sumOverride = Object.values(input.feeOverrideBps).reduce((s, v) => s + v, 0);
    if (sumOverride !== 10000) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "INVALID_FEE_OVERRIDE",
        "Fee override percentages must sum to 10000 bps (100%).",
      );
    }
    for (const pid of sortedIds) {
      feeWeights.push({ pid, weight: new Decimal(input.feeOverrideBps[pid] ?? 0) });
    }
  } else {
    for (const pid of sortedIds) {
      feeWeights.push({
        pid,
        weight: new Decimal((oldDebtByParticipant.get(pid) ?? 0n).toString()),
      });
    }
  }

  const feeTotalWeight = feeWeights.reduce((s, w) => s.plus(w.weight), new Decimal(0));
  const feeRows = feeWeights.map((w) => {
    const exact = new Decimal(input.feeMinor.toString()).times(w.weight).div(feeTotalWeight);
    const base = BigInt(exact.floor().toFixed(0));
    return { pid: w.pid, base, rest: exact.minus(exact.floor()) };
  });
  let feeRem = input.feeMinor - feeRows.reduce((s, r) => s + r.base, 0n);
  feeRows.sort((a, b) => b.rest.comparedTo(a.rest) || (a.pid < b.pid ? -1 : 1));
  for (const r of feeRows) {
    if (feeRem > 0n) {
      r.base += 1n;
      feeRem -= 1n;
    }
  }
  const feeByParticipant = new Map(feeRows.map((r) => [r.pid, r.base]));

  const newLoanPrincipalMinor = totalOldDebtMinor + input.feeMinor;

  // Compute exact resulting bps summing to 10000
  const bpsRows = sortedIds.map((pid) => {
    const oldDebt = oldDebtByParticipant.get(pid) ?? 0n;
    const feeShare = feeByParticipant.get(pid) ?? 0n;
    const totalNew = oldDebt + feeShare;
    const exactBps = new Decimal(totalNew.toString())
      .times(10000)
      .div(newLoanPrincipalMinor.toString());
    const baseBps = exactBps.floor().toNumber();
    return {
      pid,
      oldDebt,
      feeShare,
      totalNew,
      baseBps,
      rest: exactBps.minus(exactBps.floor()),
    };
  });
  let bpsRem = 10000 - bpsRows.reduce((s, r) => s + r.baseBps, 0);
  bpsRows.sort((a, b) => b.rest.comparedTo(a.rest) || (a.pid < b.pid ? -1 : 1));
  for (const r of bpsRows) {
    if (bpsRem > 0) {
      r.baseBps += 1;
      bpsRem -= 1;
    }
  }
  bpsRows.sort((a, b) => (a.pid < b.pid ? -1 : a.pid > b.pid ? 1 : 0));

  return {
    totalOldDebtMinor,
    feeMinor: input.feeMinor,
    newLoanPrincipalMinor,
    participantTotals: bpsRows.map((r) => ({
      participantId: r.pid,
      oldDebtMinor: r.oldDebt,
      feeShareMinor: r.feeShare,
      totalNewDebtMinor: r.totalNew,
      resultingPercentBps: r.baseBps,
    })),
  };
}

export function firstSchedulePeriodForLoan(startDate: string): string {
  return periodKeyFromDate(startDate);
}

/** Reason on a loan that ended because nothing was owed any more. */
export const PAID_OFF = "PAID_OFF";

/** A loan ends when nothing is owed, and only such an ending is undone when a balance returns. */
export function loanStateForBalance(loan: { status: string; closeReason: string | null }, balanceMinor: bigint, now = new Date()) {
  if (loan.status === "ACTIVE" && balanceMinor === 0n) return { status: "CLOSED", closedAt: now, closeReason: PAID_OFF };
  if (loan.status === "CLOSED" && balanceMinor > 0n && loan.closeReason === PAID_OFF) return { status: "ACTIVE", closedAt: null, closeReason: null };
  return {};
}
