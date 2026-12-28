import Decimal from "decimal.js";
import { HttpStatus } from "@nestjs/common";
import { DomainException } from "../common/errors";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export interface SalaryComponentInput {
  name: string;
  amountMinor: bigint; // non-negative magnitude
  kind: "ADDITION" | "DEDUCTION";
  taxTreatment: "PRE_TAX" | "POST_TAX";
}

export interface ExpectedNetBreakdown {
  grossAnnualMinor: bigint;
  grossMonthlyMinor: bigint;
  preTaxAdjustmentsMinor: bigint;
  taxableMonthlyMinor: bigint;
  estimatedTaxMinor: bigint;
  postTaxAdjustmentsMinor: bigint;
  expectedNetMonthlyMinor: bigint;
}

export function normalizeGrossAnnualMinor(
  inputBasis: "ANNUAL" | "MONTHLY",
  inputAmountMinor: bigint,
): bigint {
  if (inputAmountMinor < 0n) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_SALARY_AMOUNT",
      "Salary amount cannot be negative.",
    );
  }
  return inputBasis === "MONTHLY" ? inputAmountMinor * 12n : inputAmountMinor;
}

export function computeSalaryPercentChangeBps(
  previousGrossAnnualMinor: bigint | null,
  nextGrossAnnualMinor: bigint,
): number | null {
  if (previousGrossAnnualMinor === null || previousGrossAnnualMinor === 0n) {
    return null;
  }
  const diff = new Decimal(nextGrossAnnualMinor.toString()).minus(
    previousGrossAnnualMinor.toString(),
  );
  const pctBps = diff
    .div(previousGrossAnnualMinor.toString())
    .times(10000)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  // A change from almost nothing says nothing as a percentage, and does not fit the column.
  return pctBps.abs().gt(100_000_00) ? null : pctBps.toNumber();
}

/**
 * Computes expected monthly net pay from gross annual salary, flat tax rate (bps),
 * and named recurring pre-tax / post-tax additions and deductions (FR-010, BR-OPEN-04).
 */
export function calculateExpectedMonthlyNet(input: {
  grossAnnualMinor: bigint;
  taxPercentBps: number;
  components: SalaryComponentInput[];
}): ExpectedNetBreakdown {
  if (input.grossAnnualMinor < 0n) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_SALARY_AMOUNT",
      "Gross annual salary cannot be negative.",
    );
  }
  if (
    !Number.isInteger(input.taxPercentBps) ||
    input.taxPercentBps < 0 ||
    input.taxPercentBps > 10000
  ) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "INVALID_TAX_PERCENT",
      "Tax percentage must be between 0% (0 bps) and 100% (10000 bps).",
    );
  }

  const grossMonthlyDec = new Decimal(input.grossAnnualMinor.toString()).div(12);
  const grossMonthlyMinor = BigInt(
    grossMonthlyDec.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0),
  );

  let preTaxAdjustmentsMinor = 0n;
  let postTaxAdjustmentsMinor = 0n;

  for (const comp of input.components) {
    const signed = comp.kind === "DEDUCTION" ? -comp.amountMinor : comp.amountMinor;
    if (comp.taxTreatment === "PRE_TAX") {
      preTaxAdjustmentsMinor += signed;
    } else {
      postTaxAdjustmentsMinor += signed;
    }
  }

  const taxableDec = Decimal.max(
    0,
    grossMonthlyDec.plus(preTaxAdjustmentsMinor.toString()),
  );
  const taxableMonthlyMinor = BigInt(
    taxableDec.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0),
  );

  const taxDec = taxableDec.times(input.taxPercentBps).div(10000);
  const estimatedTaxMinor = BigInt(
    taxDec.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0),
  );

  const netDec = grossMonthlyDec
    .plus(preTaxAdjustmentsMinor.toString())
    .minus(taxDec)
    .plus(postTaxAdjustmentsMinor.toString());
  const expectedNetMonthlyMinor = BigInt(
    netDec.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0),
  );

  return {
    grossAnnualMinor: input.grossAnnualMinor,
    grossMonthlyMinor,
    preTaxAdjustmentsMinor,
    taxableMonthlyMinor,
    estimatedTaxMinor,
    postTaxAdjustmentsMinor,
    expectedNetMonthlyMinor,
  };
}

/**
 * Resolves the effective salary version on a given calendar date (YYYY-MM-DD).
 * Per FR-011, the first recorded salary applies backward before its effective date.
 * When multiple versions share the same validFrom date, the most recently created version wins.
 */
export function resolveEffectiveSalaryVersion<
  T extends { validFrom: string; createdAt?: Date | string },
>(versions: T[], asOfDate: string): T | null {
  if (!versions.length) return null;
  const sorted = [...versions].sort((a, b) => {
    const byDate = a.validFrom.localeCompare(b.validFrom);
    if (byDate !== 0) return byDate;
    const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return aTime - bTime;
  });
  let matched: T | null = null;
  for (const v of sorted) {
    if (v.validFrom <= asOfDate) {
      matched = v;
    } else {
      break;
    }
  }
  if (matched) return matched;
  // FR-011 backward rule: if asOfDate precedes the earliest version, return the latest entry for that earliest validFrom
  const earliestDate = sorted[0]!.validFrom;
  let earliest = sorted[0]!;
  for (const v of sorted) {
    if (v.validFrom === earliestDate) {
      earliest = v;
    } else {
      break;
    }
  }
  return earliest;
}
