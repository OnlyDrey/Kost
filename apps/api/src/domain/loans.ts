import Decimal from "decimal.js";
import { HttpStatus } from "@nestjs/common";
import { DomainException } from "../common/errors";
import { addMonthsToPeriod, anchoredDateForPeriod, periodKeyFromDate } from "./dates";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export type RepaymentModel =
  | "ANNUITY"
  | "SERIAL"
  | "INTEREST_FREE"
  | "INTEREST_ONLY"
  | "STANDALONE";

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
    mode: "INTEREST_ONLY" | "CAPITALIZED_INTEREST";
  }>;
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

  const deferralByMonth = new Map<number, "INTEREST_ONLY" | "CAPITALIZED_INTEREST">();
  for (const def of input.deferrals ?? []) {
    for (let m = def.startMonthIndex; m < def.startMonthIndex + def.months; m++) {
      deferralByMonth.set(m, def.mode);
    }
  }

  const monthlyRate =
    input.repaymentModel === "INTEREST_FREE"
      ? new Decimal(0)
      : new Decimal(input.nominalRateBps).div(10000).div(12);

  let balance = input.principalMinor;
  const rows: ScheduleRow[] = [];
  const totalMonths = input.remainingMonths;

  // Count non-deferred amortizing months to compute base payment
  const deferredCount = Array.from(deferralByMonth.keys()).filter(
    (m) => m >= 1 && m <= totalMonths,
  ).length;
  const amortizingMonths = Math.max(1, totalMonths - deferredCount);

  const computedAnnuityPI =
    input.repaymentModel === "ANNUITY"
      ? input.explicitTermMinor !== undefined && input.explicitTermMinor !== null
        ? (() => {
            const firstMonthInterest = BigInt(
              new Decimal(balance.toString())
                .times(monthlyRate)
                .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
                .toFixed(0),
            );
            const pi = input.explicitTermMinor - input.termFeeMinor;
            if (pi <= firstMonthInterest && balance > 0n && input.nominalRateBps > 0) {
              throw new DomainException(
                HttpStatus.BAD_REQUEST,
                "TERM_PAYMENT_BELOW_INTEREST",
                "Scheduled annuity term payment must exceed monthly interest plus fee to amortize principal.",
              );
            }
            return pi;
          })()
        : calculateAnnuityPaymentMinor(balance, input.nominalRateBps, amortizingMonths)
      : 0n;

  const serialBasePrincipal =
    input.repaymentModel === "SERIAL" || input.repaymentModel === "INTEREST_FREE"
      ? BigInt(
          new Decimal(balance.toString())
            .div(amortizingMonths)
            .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
            .toFixed(0),
        )
      : 0n;

  for (let i = 1; i <= totalMonths && balance > 0n; i++) {
    const periodKey = addMonthsToPeriod(input.firstPeriodKey, i - 1);
    const dueDate = anchoredDateForPeriod(periodKey, input.dueDay);
    const openingBalanceMinor = balance;
    const isLastMonth = i === totalMonths;

    const interestMinor =
      input.repaymentModel === "INTEREST_FREE"
        ? 0n
        : BigInt(
            new Decimal(balance.toString())
              .times(monthlyRate)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
              .toFixed(0),
          );

    const deferralMode = deferralByMonth.get(i);
    let principalMinor = 0n;
    let chargedInterestMinor = interestMinor;
    const feeMinor = input.termFeeMinor;

    if (deferralMode === "INTEREST_ONLY") {
      principalMinor = 0n;
    } else if (deferralMode === "CAPITALIZED_INTEREST") {
      principalMinor = 0n;
      chargedInterestMinor = 0n;
      balance += interestMinor;
    } else if (
      input.repaymentModel === "INTEREST_ONLY" ||
      input.repaymentModel === "STANDALONE"
    ) {
      principalMinor = 0n;
    } else if (isLastMonth) {
      // Exact final installment principal reconciliation so balance reaches exactly 0
      principalMinor = balance;
    } else if (
      input.repaymentModel === "SERIAL" ||
      input.repaymentModel === "INTEREST_FREE"
    ) {
      principalMinor = serialBasePrincipal > balance ? balance : serialBasePrincipal;
    } else {
      // ANNUITY
      const rawPrincipal =
        computedAnnuityPI > interestMinor ? computedAnnuityPI - interestMinor : 0n;
      principalMinor = rawPrincipal > balance ? balance : rawPrincipal;
    }

    if (deferralMode !== "CAPITALIZED_INTEREST") {
      balance -= principalMinor;
    }

    rows.push({
      installmentNumber: i,
      periodKey,
      dueDate,
      openingBalanceMinor,
      principalMinor,
      interestMinor: chargedInterestMinor,
      feeMinor,
      totalMinor: principalMinor + chargedInterestMinor + feeMinor,
      closingBalanceMinor: balance,
      isDeferred: Boolean(deferralMode),
    });
  }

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
