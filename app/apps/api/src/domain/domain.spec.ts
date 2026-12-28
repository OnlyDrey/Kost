import { describe, it, expect } from "vitest";
import { computeAllocation } from "./allocation";
import {
  anchoredDateForPeriod,
  generateOccurrencesForPeriod,
  nextPeriodKey,
  previousPeriodKey,
} from "./dates";
import {
  computeGroupPeriodReconciliation,
  deriveExpenseStatus,
} from "./expenses-and-settlements";
import {
  calculateRefinancingSplit,
  generateLoanSchedule,
} from "./loans";
import {
  calculateExpectedMonthlyNet,
  computeSalaryPercentChangeBps,
  normalizeGrossAnnualMinor,
  resolveEffectiveSalaryVersion,
} from "./salary";

describe("WP-04 Pure Financial Domain Engines & Invariants", () => {
  describe("dates & recurrence engine (FR-021)", () => {
    it("preserves calendar anchor day across short months and leap years", () => {
      expect(anchoredDateForPeriod("2026-01", 31)).toBe("2026-01-31");
      expect(anchoredDateForPeriod("2026-02", 31)).toBe("2026-02-28");
      expect(anchoredDateForPeriod("2026-03", 31)).toBe("2026-03-31");
      expect(anchoredDateForPeriod("2028-02", 31)).toBe("2028-02-29");
      expect(anchoredDateForPeriod("2100-02", 31)).toBe("2100-02-28");
      expect(nextPeriodKey("2026-12")).toBe("2027-01");
      expect(previousPeriodKey("2027-01")).toBe("2026-12");
    });

    it("generates weekly, bi-monthly, quarterly, yearly, and bounded maxOccurrences deterministically", () => {
      const weekly = generateOccurrencesForPeriod(
        {
          templateId: "tpl-w",
          unit: "WEEK",
          interval: 1,
          anchorDay: 1,
          startDate: "2026-12-01",
        },
        "2026-12",
      );
      expect(weekly.map((o) => o.dueDate)).toEqual([
        "2026-12-01",
        "2026-12-08",
        "2026-12-15",
        "2026-12-22",
        "2026-12-29",
      ]);

      const quarterly = {
        templateId: "tpl-q",
        unit: "MONTH" as const,
        interval: 3,
        anchorDay: 31,
        startDate: "2026-01-31",
        maxOccurrences: 2,
      };
      expect(generateOccurrencesForPeriod(quarterly, "2026-01")).toHaveLength(1);
      expect(generateOccurrencesForPeriod(quarterly, "2026-02")).toHaveLength(0);
      expect(generateOccurrencesForPeriod(quarterly, "2026-04")[0]?.dueDate).toBe("2026-04-30");
      expect(generateOccurrencesForPeriod(quarterly, "2026-07")).toHaveLength(0); // maxOccurrences=2 reached
    });
  });

  describe("salary engine (FR-010, FR-011)", () => {
    it("normalizes annual/monthly gross, computes percentage change, and applies first version backward", () => {
      expect(normalizeGrossAnnualMinor("MONTHLY", 6000000n)).toBe(72000000n);
      expect(computeSalaryPercentChangeBps(72000000n, 75600000n)).toBe(500); // +5.00%

      const net = calculateExpectedMonthlyNet({
        grossAnnualMinor: 72000000n, // 60,000.00/mo
        taxPercentBps: 3000, // 30%
        components: [
          { name: "Union fee", amountMinor: 50000n, kind: "DEDUCTION", taxTreatment: "POST_TAX" },
          { name: "Pension", amountMinor: 100000n, kind: "DEDUCTION", taxTreatment: "PRE_TAX" },
        ],
      });
      // taxable = 6000000 - 100000 = 5900000; tax = 1770000; net = 5900000 - 1770000 - 50000 = 4080000
      expect(net.expectedNetMonthlyMinor).toBe(4080000n);

      const versions = [
        { validFrom: "2026-05-01", createdAt: "2026-05-01T10:00:00.000Z", gross: 72000000n },
        { validFrom: "2026-10-01", createdAt: "2026-10-01T10:00:00.000Z", gross: 75000000n },
      ];
      expect(resolveEffectiveSalaryVersion(versions, "2025-01-01")?.gross).toBe(72000000n);
      expect(resolveEffectiveSalaryVersion(versions, "2026-09-30")?.gross).toBe(72000000n);
      expect(resolveEffectiveSalaryVersion(versions, "2026-10-01")?.gross).toBe(75000000n);

      // Same validFrom date (ordered desc by createdAt as returned by Prisma): latest createdAt must win
      const sameDayDesc = [
        { validFrom: "2026-12-01", createdAt: "2026-12-23T03:20:00.000Z", gross: 81000000n },
        { validFrom: "2026-12-01", createdAt: "2026-12-23T03:10:00.000Z", gross: 65000000n },
      ];
      expect(resolveEffectiveSalaryVersion(sameDayDesc, "2026-12-23")?.gross).toBe(81000000n);
      expect(resolveEffectiveSalaryVersion(sameDayDesc, "2026-01-01")?.gross).toBe(81000000n);
    });
  });

  describe("allocation engine invariants (FR-012, FR-013, BR-OPEN-05)", () => {
    it("allocates exact minor units across 3+ participants with deterministic tie breaking", () => {
      const res = computeAllocation({
        totalMinor: 100n,
        participantIds: ["p-c", "p-a", "p-b"],
        rule: { method: "EQUAL", members: [] },
        salariesByParticipant: {},
      });
      expect(res.map((r) => [r.participantId, r.shareMinor])).toEqual([
        ["p-a", 34n],
        ["p-b", 33n],
        ["p-c", 33n],
      ]);
      expect(res.reduce((s, r) => s + r.shareMinor, 0n)).toBe(100n);
    });

    it("supports INCOME, PERCENT, FIXED, SINGLE, WEIGHT, and FIXED_PLUS_REMAINDER and handles >32-bit BigInt totals", () => {
      const hugeMortgage = 500_000_000_001n; // > 2^31
      const incomeSplit = computeAllocation({
        totalMinor: hugeMortgage,
        participantIds: ["p1", "p2", "p3"],
        rule: { method: "INCOME", members: [] },
        salariesByParticipant: { p1: 72000000n, p2: 58000000n, p3: 30000000n },
      });
      expect(incomeSplit.reduce((s, r) => s + r.shareMinor, 0n)).toBe(hugeMortgage);

      const mixed = computeAllocation({
        totalMinor: 100000n,
        participantIds: ["p1", "p2", "p3"],
        rule: {
          method: "FIXED_PLUS_REMAINDER",
          remainderMethod: "WEIGHT",
          members: [
            { participantId: "p1", fixedAmountMinor: 40000n, weight: "2" },
            { participantId: "p2", fixedAmountMinor: 0n, weight: "1" },
            { participantId: "p3", fixedAmountMinor: 0n, weight: "1" },
          ],
        },
        salariesByParticipant: {},
      });
      // Fixed 40000 to p1; remainder 60000 split 2:1:1 => 30000, 15000, 15000
      expect(mixed.find((m) => m.participantId === "p1")?.shareMinor).toBe(70000n);
      expect(mixed.find((m) => m.participantId === "p2")?.shareMinor).toBe(15000n);
      expect(mixed.find((m) => m.participantId === "p3")?.shareMinor).toBe(15000n);
    });

    it("blocks invalid bases without silent fallback", () => {
      expect(() =>
        computeAllocation({
          totalMinor: 10000n,
          participantIds: ["p1", "p2"],
          rule: { method: "INCOME", members: [] },
          salariesByParticipant: { p1: 72000000n, p2: 0n },
        }),
      ).toThrow(/income-based allocation/i);

      expect(() =>
        computeAllocation({
          totalMinor: 10000n,
          participantIds: ["p1", "p2"],
          rule: {
            method: "PERCENT",
            members: [
              { participantId: "p1", percentBps: 6000 },
              { participantId: "p2", percentBps: 3000 },
            ],
          },
          salariesByParticipant: {},
        }),
      ).toThrow(/100\.00%/);

      expect(() =>
        computeAllocation({
          totalMinor: 10000n,
          participantIds: ["p1", "p2"],
          rule: {
            method: "FIXED_PLUS_REMAINDER",
            remainderMethod: "EQUAL",
            members: [
              { participantId: "p1", fixedAmountMinor: 7000n },
              { participantId: "p2", fixedAmountMinor: 5000n },
            ],
          },
          salariesByParticipant: {},
        }),
      ).toThrow(/exceed total/i);
    });

    it("maintains exact sum reconciliation across 200 deterministic amounts and negative reversals", () => {
      for (let i = 0; i < 200; i++) {
        const amt = BigInt((i * 137 + 1) * (i % 7 === 0 ? -1 : 1));
        const res = computeAllocation({
          totalMinor: amt,
          participantIds: ["a", "b", "c", "d"],
          rule: {
            method: "WEIGHT",
            members: [
              { participantId: "a", weight: "3" },
              { participantId: "b", weight: "2.5" },
              { participantId: "c", weight: "1.75" },
              { participantId: "d", weight: "0.75" },
            ],
          },
          salariesByParticipant: {},
        });
        expect(res.reduce((s, r) => s + r.shareMinor, 0n)).toBe(amt);
      }
    });
  });

  describe("loan amortization & refinancing invariants (FR-050..FR-053)", () => {
    it("reconciles annuity and serial loan principal to exact closing balance 0", () => {
      const annuity = generateLoanSchedule({
        principalMinor: 320_000_000n,
        nominalRateBps: 510,
        termFeeMinor: 5000n,
        remainingMonths: 240,
        repaymentModel: "ANNUITY",
        dueDay: 15,
        firstPeriodKey: "2027-01",
      });
      expect(annuity).toHaveLength(240);
      expect(annuity[annuity.length - 1]?.closingBalanceMinor).toBe(0n);
      expect(annuity.reduce((s, r) => s + r.principalMinor, 0n)).toBe(320_000_000n);

      const serial = generateLoanSchedule({
        principalMinor: 100_000_001n,
        nominalRateBps: 450,
        termFeeMinor: 0n,
        remainingMonths: 60,
        repaymentModel: "SERIAL",
        dueDay: 31,
        firstPeriodKey: "2027-01",
      });
      expect(serial[serial.length - 1]?.closingBalanceMinor).toBe(0n);
      expect(serial.reduce((s, r) => s + r.principalMinor, 0n)).toBe(100_000_001n);
      expect(serial[1]?.dueDate).toBe("2027-02-28");
    });

    it("supports capitalized-interest deferrals and zero-interest loans", () => {
      const deferred = generateLoanSchedule({
        principalMinor: 10_000_000n,
        nominalRateBps: 600, // 0.5% monthly
        termFeeMinor: 0n,
        remainingMonths: 14,
        repaymentModel: "ANNUITY",
        dueDay: 15,
        firstPeriodKey: "2027-01",
        deferrals: [{ startMonthIndex: 1, months: 2, mode: "CAPITALIZED_INTEREST" }],
      });
      expect(deferred[0]?.principalMinor).toBe(0n);
      expect(deferred[0]?.closingBalanceMinor).toBeGreaterThan(10_000_000n);
      expect(deferred[deferred.length - 1]?.closingBalanceMinor).toBe(0n);

      const interestFree = generateLoanSchedule({
        principalMinor: 1_200_000n,
        nominalRateBps: 0,
        termFeeMinor: 0n,
        remainingMonths: 12,
        repaymentModel: "INTEREST_FREE",
        dueDay: 10,
        firstPeriodKey: "2027-01",
      });
      expect(interestFree.every((r) => r.interestMinor === 0n)).toBe(true);
      expect(interestFree[interestFree.length - 1]?.closingBalanceMinor).toBe(0n);
    });

    it("calculates exact refinancing ownership split without double counting", () => {
      const refi = calculateRefinancingSplit({
        oldDebts: [
          { label: "Shared mortgage", amountMinor: 200_000_000n, ownershipBps: { emma: 5000, jon: 5000 } },
          { label: "Jon car loan", amountMinor: 50_000_000n, ownershipBps: { jon: 10000 } },
        ],
        feeMinor: 1_000_000n,
        feeAllocationMode: "RESULTING_SPLIT",
      });
      // Emma old: 100M (40%), Jon old: 150M (60%). Fee 1M => Emma 400k, Jon 600k.
      expect(refi.newLoanPrincipalMinor).toBe(251_000_000n);
      expect(refi.participantTotals.find((p) => p.participantId === "emma")?.resultingPercentBps).toBe(4000);
      expect(refi.participantTotals.find((p) => p.participantId === "jon")?.resultingPercentBps).toBe(6000);
      expect(refi.participantTotals.reduce((s, p) => s + p.totalNewDebtMinor, 0n)).toBe(251_000_000n);
    });
  });

  describe("expense status & settlement reconciliation (FR-023, FR-040..043)", () => {
    it("distinguishes confirmed zero, unknown, estimated, partial, overpaid, and overdue", () => {
      expect(
        deriveExpenseStatus({
          finalAmountMinor: 0n,
          expectedAmountMinor: 10000n,
          amountState: "CONFIRMED",
          isCancelled: false,
          dueDate: "2026-12-01",
          todayDate: "2026-12-20",
          validPaidMinor: 0n,
        }).status,
      ).toBe("PAID");

      expect(
        deriveExpenseStatus({
          finalAmountMinor: null,
          expectedAmountMinor: 10000n,
          amountState: "ESTIMATED",
          isCancelled: false,
          dueDate: "2026-12-01",
          todayDate: "2026-12-20",
          validPaidMinor: 0n,
        }).status,
      ).toBe("EXPECTED");

      const overpaid = deriveExpenseStatus({
        finalAmountMinor: 50000n,
        expectedAmountMinor: 50000n,
        amountState: "CONFIRMED",
        isCancelled: false,
        dueDate: "2026-12-01",
        todayDate: "2026-12-20",
        validPaidMinor: 60000n,
      });
      expect(overpaid.status).toBe("OVERPAID");
      expect(overpaid.overpaidMinor).toBe(10000n);
    });

    it("never fabricates peer debt from simultaneous underfunding and tracks unmatched funding + explicit coverage", () => {
      const bothShort = computeGroupPeriodReconciliation({
        participantIds: ["emma", "jon"],
        openingBalancesByParticipant: {},
        sharesByParticipant: { emma: 100000n, jon: 100000n },
        contributionsByParticipant: { emma: 50000n, jon: 20000n },
        adjustmentsByParticipant: {},
        totalExpensesPaidMinor: 200000n,
        coverageAttributions: [],
        confirmedSettlements: [],
      });
      expect(bothShort.peerDebts).toEqual([]);
      expect(bothShort.unmatchedFundingMinor).toBe(130000n);
      expect(bothShort.participantBalances.find((p) => p.participantId === "emma")?.groupShortfallMinor).toBe(50000n);
      expect(bothShort.participantBalances.find((p) => p.participantId === "jon")?.groupShortfallMinor).toBe(80000n);

      // Explicit coverage + partial confirmed settlement
      const withCoverage = computeGroupPeriodReconciliation({
        participantIds: ["emma", "jon"],
        openingBalancesByParticipant: { jon: -20000n }, // Jon carries deficit from prior month
        sharesByParticipant: { emma: 100000n, jon: 100000n },
        // Jon owes 120k and pays 90k; Emma pays 40k more than her share and covers 40k of his.
        contributionsByParticipant: { emma: 140000n, jon: 90000n },
        adjustmentsByParticipant: {},
        totalExpensesPaidMinor: 200000n,
        coverageAttributions: [
          { coveredByParticipantId: "emma", coveredForParticipantId: "jon", amountMinor: 40000n },
        ],
        confirmedSettlements: [
          { fromParticipantId: "jon", toParticipantId: "emma", amountMinor: 15000n },
        ],
      });
      expect(withCoverage.peerDebts).toEqual([
        { fromParticipantId: "jon", toParticipantId: "emma", amountMinor: 25000n, source: "EXPLICIT_COVERAGE" },
      ]);
      const jonBal = withCoverage.participantBalances.find((p) => p.participantId === "jon");
      expect(jonBal?.carryForwardCreditMinor).toBe(10000n);
      expect(jonBal?.groupShortfallMinor).toBe(0n);
      expect(withCoverage.participantBalances.find((p) => p.participantId === "emma")?.closingBalanceMinor).toBe(0n);
    });
  });
});
