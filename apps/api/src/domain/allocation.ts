import Decimal from "decimal.js";
import { HttpStatus } from "@nestjs/common";
import { DomainException } from "../common/errors";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export type AllocationMethod =
  | "EQUAL"
  | "INCOME"
  | "PERCENT"
  | "FIXED"
  | "SINGLE"
  | "WEIGHT"
  | "FIXED_PLUS_REMAINDER"
  | "COMBINED";

export type RemainderMethod = "EQUAL" | "INCOME" | "PERCENT" | "WEIGHT";

export interface AllocationMemberInput {
  participantId: string;
  percentBps?: number | null;
  fixedAmountMinor?: bigint | null;
  weight?: string | null;
  isPrimary?: boolean;
}

export interface AllocationRuleSpec {
  method: AllocationMethod;
  remainderMethod?: RemainderMethod | null;
  members: AllocationMemberInput[];
}

export interface AllocationResultItem {
  participantId: string;
  shareMinor: bigint;
  sharePercentBps: number; // 0..10000
}

/**
 * Distributes `totalMinor` proportionally across `weightedIds` using high-precision
 * Decimal math and deterministic largest-remainder rounding with ascending
 * `participantId` tie-breaking. Guarantees `sum(shares) === totalMinor`.
 */
function distributeProportional(
  totalMinor: bigint,
  weightedIds: Array<{ participantId: string; weight: Decimal }>,
): Map<string, bigint> {
  if (weightedIds.length === 0) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "ALLOCATION_NO_PARTICIPANTS",
      "At least one participant is required for allocation.",
    );
  }
  const totalWeight = weightedIds.reduce((acc, item) => acc.plus(item.weight), new Decimal(0));
  if (totalWeight.lte(0)) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "ALLOCATION_INVALID_BASIS",
      "Total allocation weight must be greater than zero.",
    );
  }

  const sign = totalMinor < 0n ? -1n : 1n;
  const absTotal = totalMinor < 0n ? -totalMinor : totalMinor;
  const absTotalDec = new Decimal(absTotal.toString());

  const rows = weightedIds.map((item) => {
    const exact = absTotalDec.times(item.weight).div(totalWeight);
    const floored = exact.floor();
    const remainder = exact.minus(floored);
    return {
      participantId: item.participantId,
      base: BigInt(floored.toFixed(0)),
      remainder,
    };
  });

  const sumBase = rows.reduce((s, r) => s + r.base, 0n);
  let remainingMinor = absTotal - sumBase;

  // Deterministic tie-breaking: largest remainder first, then ascending participantId
  rows.sort((a, b) => {
    const cmp = b.remainder.comparedTo(a.remainder);
    if (cmp !== 0) return cmp;
    return a.participantId < b.participantId ? -1 : a.participantId > b.participantId ? 1 : 0;
  });

  for (const row of rows) {
    if (remainingMinor > 0n) {
      row.base += 1n;
      remainingMinor -= 1n;
    }
  }

  const result = new Map<string, bigint>();
  for (const row of rows) {
    result.set(row.participantId, row.base * sign);
  }
  return result;
}

function buildWeightsForMethod(
  method: "EQUAL" | "INCOME" | "PERCENT" | "WEIGHT",
  participantIds: string[],
  memberMap: Map<string, AllocationMemberInput>,
  salariesByParticipant: Record<string, bigint | undefined>,
): Array<{ participantId: string; weight: Decimal }> {
  if (method === "EQUAL") {
    return participantIds.map((id) => ({ participantId: id, weight: new Decimal(1) }));
  }

  if (method === "INCOME") {
    const weights: Array<{ participantId: string; weight: Decimal }> = [];
    for (const id of participantIds) {
      const salary = salariesByParticipant[id];
      if (salary === undefined || salary <= 0n) {
        throw new DomainException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          "ALLOCATION_MISSING_INCOME_BASIS",
          "Cannot compute income-based allocation: one or more participants lack a positive agreed gross salary. Select an explicit manual allocation rule instead.",
        );
      }
      weights.push({ participantId: id, weight: new Decimal(salary.toString()) });
    }
    return weights;
  }

  if (method === "PERCENT") {
    let sumBps = 0;
    const weights: Array<{ participantId: string; weight: Decimal }> = [];
    for (const id of participantIds) {
      const bps = memberMap.get(id)?.percentBps ?? 0;
      if (!Number.isInteger(bps) || bps < 0) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "ALLOCATION_INVALID_PERCENT",
          "Allocation percentages must be non-negative integer basis points.",
        );
      }
      sumBps += bps;
      weights.push({ participantId: id, weight: new Decimal(bps) });
    }
    if (sumBps !== 10000) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "ALLOCATION_PERCENT_SUM_INVALID",
        `Percentage allocation must total 100.00% (10000 bps), got ${sumBps} bps.`,
      );
    }
    return weights;
  }

  // WEIGHT
  const weights: Array<{ participantId: string; weight: Decimal }> = [];
  let sumWeight = new Decimal(0);
  for (const id of participantIds) {
    const raw = memberMap.get(id)?.weight ?? "0";
    let w: Decimal;
    try {
      w = new Decimal(raw);
    } catch {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "ALLOCATION_INVALID_WEIGHT",
        `Invalid allocation weight value: ${raw}`,
      );
    }
    if (w.isNegative()) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "ALLOCATION_INVALID_WEIGHT",
        "Allocation weights cannot be negative.",
      );
    }
    sumWeight = sumWeight.plus(w);
    weights.push({ participantId: id, weight: w });
  }
  if (sumWeight.lte(0)) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "ALLOCATION_ZERO_WEIGHTS",
      "At least one participant must have a positive allocation weight.",
    );
  }
  return weights;
}

/**
 * Pure deterministic financial allocation engine (FR-012, FR-013, BR-OPEN-05).
 * Supports all 8 approved methods and guarantees exact minor-unit reconciliation.
 */
export function computeAllocation(input: {
  totalMinor: bigint;
  participantIds: string[];
  rule: AllocationRuleSpec;
  salariesByParticipant: Record<string, bigint | undefined>;
}): AllocationResultItem[] {
  const uniqueIds = [...new Set(input.participantIds)].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  if (uniqueIds.length === 0) {
    throw new DomainException(
      HttpStatus.BAD_REQUEST,
      "ALLOCATION_NO_PARTICIPANTS",
      "Cannot allocate to a group with zero active participants.",
    );
  }

  const memberMap = new Map<string, AllocationMemberInput>();
  for (const m of input.rule.members) {
    memberMap.set(m.participantId, m);
  }

  let shares = new Map<string, bigint>();

  switch (input.rule.method) {
    case "EQUAL":
    case "INCOME":
    case "PERCENT":
    case "WEIGHT": {
      const weights = buildWeightsForMethod(
        input.rule.method,
        uniqueIds,
        memberMap,
        input.salariesByParticipant,
      );
      shares = distributeProportional(input.totalMinor, weights);
      break;
    }

    case "SINGLE": {
      const primaries = uniqueIds.filter((id) => memberMap.get(id)?.isPrimary);
      if (primaries.length !== 1) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "ALLOCATION_SINGLE_INVALID",
          "Single-participant allocation must select exactly one eligible participant.",
        );
      }
      const targetId = primaries[0]!;
      for (const id of uniqueIds) {
        shares.set(id, id === targetId ? input.totalMinor : 0n);
      }
      break;
    }

    case "FIXED": {
      let sumFixed = 0n;
      for (const id of uniqueIds) {
        const fixed = memberMap.get(id)?.fixedAmountMinor ?? 0n;
        if (fixed < 0n) {
          throw new DomainException(
            HttpStatus.BAD_REQUEST,
            "ALLOCATION_INVALID_FIXED",
            "Fixed allocation amounts cannot be negative.",
          );
        }
        sumFixed += fixed;
        shares.set(id, fixed);
      }
      if (sumFixed !== input.totalMinor) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "ALLOCATION_FIXED_SUM_MISMATCH",
          `Fixed allocation amounts (${sumFixed.toString()}) must exactly equal total amount (${input.totalMinor.toString()}).`,
        );
      }
      break;
    }

    case "FIXED_PLUS_REMAINDER":
    case "COMBINED": {
      let sumFixed = 0n;
      const fixedShares = new Map<string, bigint>();
      for (const id of uniqueIds) {
        const fixed = memberMap.get(id)?.fixedAmountMinor ?? 0n;
        if (fixed < 0n) {
          throw new DomainException(
            HttpStatus.BAD_REQUEST,
            "ALLOCATION_INVALID_FIXED",
            "Fixed allocation component cannot be negative.",
          );
        }
        sumFixed += fixed;
        fixedShares.set(id, fixed);
      }
      const absTotal = input.totalMinor < 0n ? -input.totalMinor : input.totalMinor;
      if (sumFixed > absTotal) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "ALLOCATION_FIXED_EXCEEDS_TOTAL",
          `Fixed allocation amounts (${sumFixed.toString()}) exceed total amount (${absTotal.toString()}).`,
        );
      }
      const remainderMinor = absTotal - sumFixed;
      const sign = input.totalMinor < 0n ? -1n : 1n;
      const remainderMethod = input.rule.remainderMethod ?? "EQUAL";
      const weights = buildWeightsForMethod(
        remainderMethod,
        uniqueIds,
        memberMap,
        input.salariesByParticipant,
      );
      const remainderShares = distributeProportional(remainderMinor, weights);
      for (const id of uniqueIds) {
        const combined = (fixedShares.get(id) ?? 0n) + (remainderShares.get(id) ?? 0n);
        shares.set(id, combined * sign);
      }
      break;
    }
  }

  // Final invariant assertion: sum(shares) MUST equal totalMinor
  let checkSum = 0n;
  for (const val of shares.values()) checkSum += val;
  if (checkSum !== input.totalMinor) {
    throw new Error(
      `Allocation invariant violated: sum=${checkSum.toString()} !== total=${input.totalMinor.toString()}`,
    );
  }

  // Compute display percentages (basis points, 0..10000) without exposing salaries
  const totalAbs = input.totalMinor < 0n ? -input.totalMinor : input.totalMinor;
  return uniqueIds.map((participantId) => {
    const shareMinor = shares.get(participantId) ?? 0n;
    const shareAbs = shareMinor < 0n ? -shareMinor : shareMinor;
    const sharePercentBps =
      totalAbs === 0n
        ? Math.round(10000 / uniqueIds.length)
        : new Decimal(shareAbs.toString())
            .times(10000)
            .div(totalAbs.toString())
            .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
            .toNumber();
    return {
      participantId,
      shareMinor,
      sharePercentBps,
    };
  });
}
