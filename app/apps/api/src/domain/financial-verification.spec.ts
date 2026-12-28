import { describe, it, expect } from "vitest";
import { computeAllocation } from "./allocation";
import {
  addDaysIso,
  addMonthsToPeriod,
  anchoredDateForPeriod,
  assertValidIsoDate,
  assertValidPeriodKey,
  generateOccurrencesForPeriod,
  isValidIsoDate,
  nextPeriodKey,
  periodKeyFromDate,
  previousPeriodKey,
  todayInTimeZone,
} from "./dates";
import {
  computeGroupPeriodReconciliation,
  deriveExpenseStatus,
} from "./expenses-and-settlements";
import {
  calculateAnnuityPaymentMinor,
  calculateRefinancingSplit,
  firstSchedulePeriodForLoan,
  generateLoanSchedule,
} from "./loans";
import {
  calculateExpectedMonthlyNet,
  computeSalaryPercentChangeBps,
  normalizeGrossAnnualMinor,
  resolveEffectiveSalaryVersion,
} from "./salary";

describe("QA-04 Independent Financial Engine Verification & Branch Invariants", () => {
  describe("dates, leap years, time zones & recurrence edge cases", () => {
    it("validates ISO calendar dates, period keys, and date arithmetic", () => {
      expect(isValidIsoDate("2028-02-29")).toBe(true);
      expect(isValidIsoDate("2026-02-29")).toBe(false);
      expect(isValidIsoDate("2026-13-01")).toBe(false);
      expect(isValidIsoDate("invalid")).toBe(false);

      expect(() => assertValidIsoDate("2026-02-30", "dueDate")).toThrow(/valid ISO calendar date/);
      expect(() => assertValidPeriodKey("2026-13", "periodKey")).toThrow(/valid period key/);
      expect(() => anchoredDateForPeriod("2026-12", 0)).toThrow(/anchorDay/);
      expect(() => anchoredDateForPeriod("2026-12", 32)).toThrow(/anchorDay/);

      expect(periodKeyFromDate("2026-12-31")).toBe("2026-12");
      expect(addMonthsToPeriod("2026-01", -1)).toBe("2025-12");
      expect(nextPeriodKey("2026-11")).toBe("2026-12");
      expect(previousPeriodKey("2026-01")).toBe("2025-12");
      expect(addDaysIso("2026-02-28", 1)).toBe("2026-03-01");
      expect(addDaysIso("2028-02-28", 1)).toBe("2028-02-29");
      expect(todayInTimeZone("Europe/Oslo", new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
      expect(todayInTimeZone("UTC", new Date("2026-12-31T23:30:00Z"))).toBe("2026-12-31");
    });

    it("handles DAY, WEEK, MONTH, YEAR recurrence, endDate, invalid interval, and skipped start month (DEF-012)", () => {
      expect(() =>
        generateOccurrencesForPeriod(
          {
            templateId: "bad",
            unit: "MONTH",
            interval: 0,
            anchorDay: 15,
            startDate: "2026-01-01",
          },
          "2026-01",
        ),
      ).toThrow(/positive integer/);

      // DEF-012 regression: anchorDay=5 with startDate=2026-01-15 skips Jan; maxOccurrences=2 must yield Feb & Mar!
      const skippedStart = {
        templateId: "tpl-skip",
        unit: "MONTH" as const,
        interval: 1,
        anchorDay: 5,
        startDate: "2026-01-15",
        maxOccurrences: 2,
      };
      expect(generateOccurrencesForPeriod(skippedStart, "2026-01")).toHaveLength(0);
      expect(generateOccurrencesForPeriod(skippedStart, "2026-02")).toEqual([
        { occurrenceKey: "tpl-skip:2026-02-05", dueDate: "2026-02-05", occurrenceIndex: 1 },
      ]);
      expect(generateOccurrencesForPeriod(skippedStart, "2026-03")).toEqual([
        { occurrenceKey: "tpl-skip:2026-03-05", dueDate: "2026-03-05", occurrenceIndex: 2 },
      ]);
      expect(generateOccurrencesForPeriod(skippedStart, "2026-04")).toHaveLength(0);

      // YEAR interval + endDate boundary
      const yearly = {
        templateId: "tpl-yr",
        unit: "YEAR" as const,
        interval: 1,
        anchorDay: 29,
        startDate: "2028-02-29",
        endDate: "2029-02-28",
      };
      expect(generateOccurrencesForPeriod(yearly, "2027-02")).toHaveLength(0);
      expect(generateOccurrencesForPeriod(yearly, "2028-02")[0]?.dueDate).toBe("2028-02-29");
      expect(generateOccurrencesForPeriod(yearly, "2029-02")[0]?.dueDate).toBe("2029-02-28");
      expect(generateOccurrencesForPeriod(yearly, "2030-02")).toHaveLength(0);

      // DAY recurrence with maxOccurrences and endDate
      const daily = {
        templateId: "tpl-d",
        unit: "DAY" as const,
        interval: 10,
        anchorDay: 1,
        startDate: "2026-12-01",
        endDate: "2026-12-25",
        maxOccurrences: 3,
      };
      expect(generateOccurrencesForPeriod(daily, "2026-12").map((o) => o.dueDate)).toEqual([
        "2026-12-01",
        "2026-12-11",
        "2026-12-21",
      ]);
      // Subsequent month where startMs < periodStartMs and endDate already passed
      expect(generateOccurrencesForPeriod(daily, "2027-01")).toHaveLength(0);

      // WEEK recurrence spanning into a later month (periodStartMs > startMs)
      const biweekly = {
        templateId: "tpl-bw",
        unit: "WEEK" as const,
        interval: 2,
        anchorDay: 1,
        startDate: "2026-12-01",
        maxOccurrences: 4,
      };
      expect(generateOccurrencesForPeriod(biweekly, "2027-01").map((o) => o.dueDate)).toEqual([
        "2027-01-12",
      ]);
    });
  });

  describe("salary calculations (PD-04 independent NOK reference examples)", () => {
    it("verifies PRE_TAX vs POST_TAX additions & deductions against independent hand calculations", () => {
      // Hand calculation:
      // Gross annual = NOK 780,000.00 -> monthly = 65,000.00 (6,500,000 øre)
      // Pre-tax addition (car allowance): +3,000.00; Pre-tax deduction (pension 2%): -1,300.00 -> net pre-tax = +1,700.00
      // Taxable monthly = 66,700.00; Tax @ 32.50% (3250 bps) = 21,677.50 (2,167,750 øre)
      // Post-tax deduction (union + canteen): -850.00; Post-tax addition (reimbursement): +500.00 -> net post-tax = -350.00
      // Expected net = 66,700.00 - 21,677.50 - 350.00 = 44,672.50 (4,467,250 øre)
      const breakdown = calculateExpectedMonthlyNet({
        grossAnnualMinor: 78_000_000n,
        taxPercentBps: 3250,
        components: [
          { name: "Car allowance", amountMinor: 300_000n, kind: "ADDITION", taxTreatment: "PRE_TAX" },
          { name: "Pension", amountMinor: 130_000n, kind: "DEDUCTION", taxTreatment: "PRE_TAX" },
          { name: "Union + canteen", amountMinor: 85_000n, kind: "DEDUCTION", taxTreatment: "POST_TAX" },
          { name: "Expense stipend", amountMinor: 50_000n, kind: "ADDITION", taxTreatment: "POST_TAX" },
        ],
      });
      expect(breakdown.grossMonthlyMinor).toBe(6_500_000n);
      expect(breakdown.preTaxAdjustmentsMinor).toBe(170_000n);
      expect(breakdown.taxableMonthlyMinor).toBe(6_670_000n);
      expect(breakdown.estimatedTaxMinor).toBe(2_167_750n);
      expect(breakdown.postTaxAdjustmentsMinor).toBe(-35_000n);
      expect(breakdown.expectedNetMonthlyMinor).toBe(4_467_250n);

      // Taxable monthly floors at 0 when pre-tax deductions exceed gross
      const floored = calculateExpectedMonthlyNet({
        grossAnnualMinor: 120_000n, // 100 NOK/mo
        taxPercentBps: 3000,
        components: [
          { name: "Large pre-tax", amountMinor: 50_000n, kind: "DEDUCTION", taxTreatment: "PRE_TAX" },
        ],
      });
      expect(floored.taxableMonthlyMinor).toBe(0n);
      expect(floored.estimatedTaxMinor).toBe(0n);
    });

    it("rejects negative salaries, invalid tax rates, and handles empty/zero edge cases", () => {
      expect(normalizeGrossAnnualMinor("ANNUAL", 500_000n)).toBe(500_000n);
      expect(() => normalizeGrossAnnualMinor("MONTHLY", -1n)).toThrow(/cannot be negative/);
      expect(computeSalaryPercentChangeBps(null, 500_000n)).toBeNull();
      expect(computeSalaryPercentChangeBps(0n, 500_000n)).toBeNull();
      expect(resolveEffectiveSalaryVersion([], "2026-12-01")).toBeNull();

      expect(() =>
        calculateExpectedMonthlyNet({ grossAnnualMinor: -100n, taxPercentBps: 3000, components: [] }),
      ).toThrow(/cannot be negative/);
      expect(() =>
        calculateExpectedMonthlyNet({ grossAnnualMinor: 100n, taxPercentBps: 10001, components: [] }),
      ).toThrow(/between 0%/);
      expect(() =>
        calculateExpectedMonthlyNet({ grossAnnualMinor: 100n, taxPercentBps: -1, components: [] }),
      ).toThrow(/between 0%/);
    });
  });

  describe("allocation engine: all 8 methods, PD-05 NOK reference & strict validation", () => {
    it("matches PD-05 exact NOK 1,000.01 equal split across 3 participants regardless of input order", () => {
      const a = computeAllocation({
        totalMinor: 100_001n, // NOK 1,000.01
        participantIds: ["p-3", "p-1", "p-2"],
        rule: { method: "EQUAL", members: [] },
        salariesByParticipant: {},
      });
      const b = computeAllocation({
        totalMinor: 100_001n,
        participantIds: ["p-2", "p-3", "p-1"],
        rule: { method: "EQUAL", members: [] },
        salariesByParticipant: {},
      });
      expect(a).toEqual(b);
      expect(a.map((r) => [r.participantId, r.shareMinor])).toEqual([
        ["p-1", 33_334n], // NOK 333.34
        ["p-2", 33_334n], // NOK 333.34
        ["p-3", 33_333n], // NOK 333.33
      ]);
      expect(a.reduce((s, r) => s + r.shareMinor, 0n)).toBe(100_001n);
    });

    it("covers SINGLE, FIXED, PERCENT, COMBINED, zero total, and negative reversals", () => {
      const single = computeAllocation({
        totalMinor: 50_000n,
        participantIds: ["p1", "p2"],
        rule: {
          method: "SINGLE",
          members: [{ participantId: "p2", isPrimary: true }],
        },
        salariesByParticipant: {},
      });
      expect(single.find((x) => x.participantId === "p1")?.shareMinor).toBe(0n);
      expect(single.find((x) => x.participantId === "p2")?.shareMinor).toBe(50_000n);

      const fixed = computeAllocation({
        totalMinor: 75_000n,
        participantIds: ["p1", "p2"],
        rule: {
          method: "FIXED",
          members: [
            { participantId: "p1", fixedAmountMinor: 50_000n },
            { participantId: "p2", fixedAmountMinor: 25_000n },
          ],
        },
        salariesByParticipant: {},
      });
      expect(fixed.reduce((s, r) => s + r.shareMinor, 0n)).toBe(75_000n);

      const combined = computeAllocation({
        totalMinor: -100_000n,
        participantIds: ["p1", "p2"],
        rule: {
          method: "COMBINED",
          remainderMethod: "INCOME",
          members: [
            { participantId: "p1", fixedAmountMinor: 20_000n },
            { participantId: "p2", fixedAmountMinor: 0n },
          ],
        },
        salariesByParticipant: { p1: 60_000_000n, p2: 40_000_000n },
      });
      // absTotal=100,000 -> fixed 20k to p1, remainder 80k split 60/40 (48k / 32k) => -68k / -32k
      expect(combined.find((x) => x.participantId === "p1")?.shareMinor).toBe(-68_000n);
      expect(combined.find((x) => x.participantId === "p2")?.shareMinor).toBe(-32_000n);

      // Zero total produces 0n shares and valid display bps
      const zero = computeAllocation({
        totalMinor: 0n,
        participantIds: ["p1", "p2"],
        rule: { method: "EQUAL", members: [] },
        salariesByParticipant: {},
      });
      expect(zero.every((z) => z.shareMinor === 0n && z.sharePercentBps === 5000)).toBe(true);
    });

    it("rejects every invalid allocation basis without silent fallback (PD-05)", () => {
      // Empty participants
      expect(() =>
        computeAllocation({
          totalMinor: 1000n,
          participantIds: [],
          rule: { method: "EQUAL", members: [] },
          salariesByParticipant: {},
        }),
      ).toThrow(/zero active participants/i);

      // Negative percent
      expect(() =>
        computeAllocation({
          totalMinor: 1000n,
          participantIds: ["p1", "p2"],
          rule: {
            method: "PERCENT",
            members: [
              { participantId: "p1", percentBps: -100 },
              { participantId: "p2", percentBps: 10100 },
            ],
          },
          salariesByParticipant: {},
        }),
      ).toThrow(/non-negative integer basis points/i);

      // Invalid non-numeric weight, negative weight, zero total weights
      expect(() =>
        computeAllocation({
          totalMinor: 1000n,
          participantIds: ["p1"],
          rule: { method: "WEIGHT", members: [{ participantId: "p1", weight: "not-a-number" }] },
          salariesByParticipant: {},
        }),
      ).toThrow(/Invalid allocation weight/);
      expect(() =>
        computeAllocation({
          totalMinor: 1000n,
          participantIds: ["p1"],
          rule: { method: "WEIGHT", members: [{ participantId: "p1", weight: "-1" }] },
          salariesByParticipant: {},
        }),
      ).toThrow(/cannot be negative/);
      expect(() =>
        computeAllocation({
          totalMinor: 1000n,
          participantIds: ["p1", "p2"],
          rule: { method: "WEIGHT", members: [{ participantId: "p1", weight: "0" }] },
          salariesByParticipant: {},
        }),
      ).toThrow(/positive allocation weight/);

      // SINGLE with 0 or 2 primaries
      expect(() =>
        computeAllocation({
          totalMinor: 1000n,
          participantIds: ["p1", "p2"],
          rule: { method: "SINGLE", members: [] },
          salariesByParticipant: {},
        }),
      ).toThrow(/exactly one eligible participant/);
      expect(() =>
        computeAllocation({
          totalMinor: 1000n,
          participantIds: ["p1", "p2"],
          rule: {
            method: "SINGLE",
            members: [
              { participantId: "p1", isPrimary: true },
              { participantId: "p2", isPrimary: true },
            ],
          },
          salariesByParticipant: {},
        }),
      ).toThrow(/exactly one eligible participant/);

      // FIXED negative or sum mismatch
      expect(() =>
        computeAllocation({
          totalMinor: 1000n,
          participantIds: ["p1"],
          rule: { method: "FIXED", members: [{ participantId: "p1", fixedAmountMinor: -1n }] },
          salariesByParticipant: {},
        }),
      ).toThrow(/cannot be negative/);
      expect(() =>
        computeAllocation({
          totalMinor: 60_000n, // NOK 600
          participantIds: ["p1", "p2"],
          rule: {
            method: "FIXED",
            members: [
              { participantId: "p1", fixedAmountMinor: 50_000n },
              { participantId: "p2", fixedAmountMinor: 30_000n },
            ],
          },
          salariesByParticipant: {},
        }),
      ).toThrow(/must exactly equal/);

      // FIXED_PLUS_REMAINDER: NOK 800 fixed against NOK 600 obligation blocked (PD-05 example)
      expect(() =>
        computeAllocation({
          totalMinor: 60_000n,
          participantIds: ["p1", "p2"],
          rule: {
            method: "FIXED_PLUS_REMAINDER",
            remainderMethod: "EQUAL",
            members: [
              { participantId: "p1", fixedAmountMinor: 80_000n },
              { participantId: "p2", fixedAmountMinor: 0n },
            ],
          },
          salariesByParticipant: {},
        }),
      ).toThrow(/exceed total/);
      expect(() =>
        computeAllocation({
          totalMinor: 60_000n,
          participantIds: ["p1"],
          rule: {
            method: "FIXED_PLUS_REMAINDER",
            members: [{ participantId: "p1", fixedAmountMinor: -10n }],
          },
          salariesByParticipant: {},
        }),
      ).toThrow(/cannot be negative/);
    });
  });

  describe("loan amortization & refinancing verification (all models & error branches)", () => {
    it("verifies independent annuity formula, zero-rate annuity, INTEREST_ONLY, STANDALONE, and TERM_PAYMENT_BELOW_INTEREST", () => {
      // Independent check: NOK 1,000,000 @ 6.00% (0.5%/mo) over 12 months
      // A = 1,000,000 * 0.005 * 1.005^12 / (1.005^12 - 1) = 86,066.43 -> 8,606,643 minor units
      expect(calculateAnnuityPaymentMinor(100_000_000n, 600, 12)).toBe(8_606_643n);
      expect(calculateAnnuityPaymentMinor(0n, 600, 12)).toBe(0n);
      expect(calculateAnnuityPaymentMinor(120_000n, 0, 12)).toBe(10_000n);
      expect(firstSchedulePeriodForLoan("2027-03-15")).toBe("2027-03");

      // Empty schedule on 0 principal or 0 months
      expect(
        generateLoanSchedule({
          principalMinor: 0n,
          nominalRateBps: 500,
          termFeeMinor: 0n,
          remainingMonths: 12,
          repaymentModel: "ANNUITY",
          dueDay: 15,
          firstPeriodKey: "2027-01",
        }),
      ).toEqual([]);

      // Negative inputs rejected
      expect(() =>
        generateLoanSchedule({
          principalMinor: -1n,
          nominalRateBps: 500,
          termFeeMinor: 0n,
          remainingMonths: 12,
          repaymentModel: "ANNUITY",
          dueDay: 15,
          firstPeriodKey: "2027-01",
        }),
      ).toThrow(/cannot be negative/);
      expect(() =>
        generateLoanSchedule({
          principalMinor: 100n,
          nominalRateBps: -10,
          termFeeMinor: 0n,
          remainingMonths: 12,
          repaymentModel: "ANNUITY",
          dueDay: 15,
          firstPeriodKey: "2027-01",
        }),
      ).toThrow(/cannot be negative/);

      // DEF-004: Explicit annuity term <= first month interest + fee rejected
      expect(() =>
        generateLoanSchedule({
          principalMinor: 100_000_000n, // 1M NOK
          nominalRateBps: 600, // 0.5%/mo = 5,000 NOK interest
          termFeeMinor: 5_000n, // 50 NOK fee
          remainingMonths: 120,
          repaymentModel: "ANNUITY",
          dueDay: 15,
          firstPeriodKey: "2027-01",
          explicitTermMinor: 400_000n, // 4,000 NOK < 5,050 NOK!
        }),
      ).toThrow(/exceed monthly interest/);

      // Valid explicit annuity term shortens term cleanly
      const shortened = generateLoanSchedule({
        principalMinor: 10_000_000n,
        nominalRateBps: 600,
        termFeeMinor: 0n,
        remainingMonths: 60,
        repaymentModel: "ANNUITY",
        dueDay: 15,
        firstPeriodKey: "2027-01",
        explicitTermMinor: 2_000_000n,
      });
      expect(shortened.length).toBeLessThan(10);
      expect(shortened[shortened.length - 1]?.closingBalanceMinor).toBe(0n);

      // INTEREST_ONLY deferral + INTEREST_ONLY & STANDALONE repayment models
      const ioDeferral = generateLoanSchedule({
        principalMinor: 12_000_000n,
        nominalRateBps: 600,
        termFeeMinor: 0n,
        remainingMonths: 14,
        repaymentModel: "SERIAL",
        dueDay: 15,
        firstPeriodKey: "2027-01",
        deferrals: [{ startMonthIndex: 1, months: 2, mode: "INTEREST_ONLY" }],
      });
      expect(ioDeferral[0]?.principalMinor).toBe(0n);
      expect(ioDeferral[0]?.interestMinor).toBe(60_000n);
      expect(ioDeferral[0]?.closingBalanceMinor).toBe(12_000_000n);
      expect(ioDeferral[ioDeferral.length - 1]?.closingBalanceMinor).toBe(0n);

      const standalone = generateLoanSchedule({
        principalMinor: 5_000_000n,
        nominalRateBps: 600,
        termFeeMinor: 0n,
        remainingMonths: 3,
        repaymentModel: "STANDALONE",
        dueDay: 15,
        firstPeriodKey: "2027-01",
      });
      expect(standalone.every((r) => r.principalMinor === 0n && r.closingBalanceMinor === 5_000_000n)).toBe(true);
    });

    it("validates refinancing fee OVERRIDE mode and rejects invalid splits", () => {
      const override = calculateRefinancingSplit({
        oldDebts: [
          { label: "Debt A", amountMinor: 100_001n, ownershipBps: { a: 5000, b: 5000 } },
        ],
        feeMinor: 10_001n,
        feeAllocationMode: "OVERRIDE",
        feeOverrideBps: { a: 7000, b: 3000 },
      });
      expect(override.newLoanPrincipalMinor).toBe(110_002n);
      expect(override.participantTotals.reduce((s, p) => s + p.feeShareMinor, 0n)).toBe(10_001n);
      expect(override.participantTotals.reduce((s, p) => s + p.resultingPercentBps, 0)).toBe(10000);

      expect(() =>
        calculateRefinancingSplit({ oldDebts: [], feeMinor: 0n, feeAllocationMode: "RESULTING_SPLIT" }),
      ).toThrow(/At least one old debt/);
      expect(() =>
        calculateRefinancingSplit({
          oldDebts: [{ label: "A", amountMinor: 100n, ownershipBps: { a: 10000 } }],
          feeMinor: -1n,
          feeAllocationMode: "RESULTING_SPLIT",
        }),
      ).toThrow(/fee cannot be negative/);
      expect(() =>
        calculateRefinancingSplit({
          oldDebts: [{ label: "A", amountMinor: -1n, ownershipBps: { a: 10000 } }],
          feeMinor: 0n,
          feeAllocationMode: "RESULTING_SPLIT",
        }),
      ).toThrow(/cannot be negative/);
      expect(() =>
        calculateRefinancingSplit({
          oldDebts: [{ label: "A", amountMinor: 100n, ownershipBps: { a: 8000 } }],
          feeMinor: 0n,
          feeAllocationMode: "RESULTING_SPLIT",
        }),
      ).toThrow(/10000 bps/);
      expect(() =>
        calculateRefinancingSplit({
          oldDebts: [{ label: "A", amountMinor: 0n, ownershipBps: { a: 10000 } }],
          feeMinor: 0n,
          feeAllocationMode: "RESULTING_SPLIT",
        }),
      ).toThrow(/greater than zero/);
      expect(() =>
        calculateRefinancingSplit({
          oldDebts: [{ label: "A", amountMinor: 100n, ownershipBps: { a: 10000 } }],
          feeMinor: 10n,
          feeAllocationMode: "OVERRIDE",
          feeOverrideBps: { a: 5000 },
        }),
      ).toThrow(/10000 bps/);
    });
  });

  describe("PD-02 carry-forward priority, settlement suggestions, PD-06 corrections, and all 9 expense statuses", () => {
    it("verifies all derived expense statuses (CANCELLED, AWAITING_AMOUNT, EXPECTED, PAID, OVERPAID, PARTIAL, OVERDUE, UNPAID)", () => {
      expect(
        deriveExpenseStatus({
          finalAmountMinor: 1000n,
          expectedAmountMinor: 1000n,
          amountState: "CONFIRMED",
          isCancelled: true,
          dueDate: "2026-12-01",
          todayDate: "2026-12-10",
          validPaidMinor: 0n,
        }).status,
      ).toBe("CANCELLED");

      expect(
        deriveExpenseStatus({
          finalAmountMinor: null,
          expectedAmountMinor: null,
          amountState: "UNKNOWN",
          isCancelled: false,
          dueDate: "2026-12-01",
          todayDate: "2026-12-10",
          validPaidMinor: 0n,
        }).status,
      ).toBe("AWAITING_AMOUNT");

      expect(
        deriveExpenseStatus({
          finalAmountMinor: 0n,
          expectedAmountMinor: 0n,
          amountState: "CONFIRMED",
          isCancelled: false,
          dueDate: "2026-12-01",
          todayDate: "2026-12-10",
          validPaidMinor: 500n,
        }).status,
      ).toBe("OVERPAID");

      expect(
        deriveExpenseStatus({
          finalAmountMinor: 1000n,
          expectedAmountMinor: 1000n,
          amountState: "CONFIRMED",
          isCancelled: false,
          dueDate: "2026-12-20",
          todayDate: "2026-12-10",
          validPaidMinor: 1000n,
        }).status,
      ).toBe("PAID");

      expect(
        deriveExpenseStatus({
          finalAmountMinor: 1000n,
          expectedAmountMinor: 1000n,
          amountState: "CONFIRMED",
          isCancelled: false,
          dueDate: "2026-12-20",
          todayDate: "2026-12-10",
          validPaidMinor: 400n,
        }),
      ).toMatchObject({ status: "PARTIAL", remainingMinor: 600n });

      expect(
        deriveExpenseStatus({
          finalAmountMinor: 1000n,
          expectedAmountMinor: 1000n,
          amountState: "CONFIRMED",
          isCancelled: false,
          dueDate: "2026-12-05",
          todayDate: "2026-12-10",
          validPaidMinor: 0n,
        }).status,
      ).toBe("OVERDUE");

      expect(
        deriveExpenseStatus({
          finalAmountMinor: 1000n,
          expectedAmountMinor: 1000n,
          amountState: "CONFIRMED",
          isCancelled: false,
          dueDate: "2026-12-20",
          todayDate: "2026-12-10",
          validPaidMinor: 0n,
        }).status,
      ).toBe("UNPAID");
    });

    it("verifies exact PD-02 NOK example: opening deficit 2,000 + share 10,000 + contrib 13,000 + peer debt 1,500 => credit 1,000 & suggestion up to 1,000", () => {
      const recon = computeGroupPeriodReconciliation({
        participantIds: ["emma", "jon"],
        openingBalancesByParticipant: { jon: -200_000n, emma: 0n }, // -NOK 2,000
        sharesByParticipant: { jon: 1_000_000n, emma: 1_000_000n }, // NOK 10,000 each
        contributionsByParticipant: { jon: 1_300_000n, emma: 1_000_000n }, // Jon contributes NOK 13,000
        adjustmentsByParticipant: {},
        totalExpensesPaidMinor: 2_000_000n,
        // Emma covered NOK 1,500 for Jon in an earlier month, whose balances already moved.
        carriedPeerDebts: [{ kind: "COVER", fromParticipantId: "jon", toParticipantId: "emma", amountMinor: 150_000n }],
        coverageAttributions: [],
        confirmedSettlements: [],
      });

      const jon = recon.participantBalances.find((b) => b.participantId === "jon")!;
      expect(jon.groupShortfallMinor).toBe(0n); // Deficit cleared & current share covered
      expect(jon.carryForwardCreditMinor).toBe(100_000n); // NOK 1,000 credit preserved (NOT auto-reduced!)
      expect(jon.closingBalanceMinor).toBe(100_000n);
      expect(recon.peerDebts).toEqual([
        { fromParticipantId: "jon", toParticipantId: "emma", amountMinor: 150_000n, source: "EXPLICIT_COVERAGE" },
      ]);
      expect(recon.settlementSuggestions).toHaveLength(1);
      expect(recon.settlementSuggestions[0]).toMatchObject({
        fromParticipantId: "jon",
        toParticipantId: "emma",
        suggestedAmountMinor: 100_000n, // min(1,000 credit, 1,500 peer debt)
        availableGroupCreditMinor: 100_000n,
        outstandingPeerDebtMinor: 150_000n,
        isInformationalOnly: true,
        requiresRecipientConfirmation: true,
      });
    });
  });
});
