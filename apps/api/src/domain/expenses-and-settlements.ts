export type DerivedExpenseStatus =
  | "CANCELLED"
  | "AWAITING_AMOUNT"
  | "EXPECTED"
  | "PAID"
  | "OVERPAID"
  | "PARTIAL"
  | "OVERDUE"
  | "UNPAID"
  | "PLANNED";

export interface ExpenseStatusResult {
  status: DerivedExpenseStatus;
  effectiveAmountMinor: bigint | null;
  paidMinor: bigint;
  remainingMinor: bigint | null;
  overpaidMinor: bigint;
}

/**
 * Authoritatively derives expense payment status (FR-022, FR-023, FR-024).
 * - Never conflates unknown final amount (`finalAmountMinor === null`) with confirmed zero (`0n`).
 * - Confirmed zero requires no payment and is immediately PAID.
 * - Never marks cancelled, zero, or unknown bills falsely overdue.
 */
export function deriveExpenseStatus(input: {
  finalAmountMinor: bigint | null;
  expectedAmountMinor: bigint | null;
  amountState: string;
  isCancelled: boolean;
  dueDate: string;
  todayDate: string;
  validPaidMinor: bigint;
}): ExpenseStatusResult {
  const paidMinor = input.validPaidMinor;

  if (input.isCancelled) {
    return {
      status: "CANCELLED",
      effectiveAmountMinor: input.finalAmountMinor ?? input.expectedAmountMinor,
      paidMinor,
      remainingMinor: 0n,
      overpaidMinor: 0n,
    };
  }

  if (input.finalAmountMinor === null) {
    const status: DerivedExpenseStatus =
      input.expectedAmountMinor !== null && input.amountState === "ESTIMATED"
        ? "EXPECTED"
        : "AWAITING_AMOUNT";
    return {
      status,
      effectiveAmountMinor: input.expectedAmountMinor,
      paidMinor,
      remainingMinor: null,
      overpaidMinor: 0n,
    };
  }

  const finalAmt = input.finalAmountMinor;
  if (finalAmt === 0n) {
    return {
      status: paidMinor > 0n ? "OVERPAID" : "PAID",
      effectiveAmountMinor: 0n,
      paidMinor,
      remainingMinor: 0n,
      overpaidMinor: paidMinor > 0n ? paidMinor : 0n,
    };
  }

  if (paidMinor > finalAmt) {
    return {
      status: "OVERPAID",
      effectiveAmountMinor: finalAmt,
      paidMinor,
      remainingMinor: 0n,
      overpaidMinor: paidMinor - finalAmt,
    };
  }

  if (paidMinor === finalAmt) {
    return {
      status: "PAID",
      effectiveAmountMinor: finalAmt,
      paidMinor,
      remainingMinor: 0n,
      overpaidMinor: 0n,
    };
  }

  const remainingMinor = finalAmt - paidMinor;
  if (paidMinor > 0n) {
    return {
      status: "PARTIAL",
      effectiveAmountMinor: finalAmt,
      paidMinor,
      remainingMinor,
      overpaidMinor: 0n,
    };
  }

  return {
    status: input.dueDate < input.todayDate ? "OVERDUE" : "UNPAID",
    effectiveAmountMinor: finalAmt,
    paidMinor,
    remainingMinor,
    overpaidMinor: 0n,
  };
}

export interface ParticipantPeriodBalance {
  participantId: string;
  openingBalanceMinor: bigint; // negative = carried deficit, positive = carried credit
  periodShareMinor: bigint;
  contributionsMinor: bigint;
  adjustmentsMinor: bigint;
  settlementsNetMinor: bigint; // positive = paid out to settle deficit / negative = received
  groupShortfallMinor: bigint; // positive amount still missing to fund own share + carried deficit
  carryForwardCreditMinor: bigint; // positive surplus after own deficit is extinguished (BR-OPEN-02)
  closingBalanceMinor: bigint; // signed net group funding position
  recommendedContributionMinor: bigint;
}

export interface DirectionalPeerDebt {
  fromParticipantId: string;
  toParticipantId: string;
  amountMinor: bigint;
  source: "EXPLICIT_COVERAGE";
}

export interface GroupReconciliationResult {
  totalAllocatedExpensesMinor: bigint;
  totalExpensesPaidMinor: bigint;
  totalContributionsMinor: bigint;
  /**
   * Positive when expenses were paid without matching group contributions (BR-OPEN-01).
   * Explicitly surfaced so users record funding attribution rather than fabricating peer debt.
   */
  unmatchedFundingMinor: bigint;
  participantBalances: ParticipantPeriodBalance[];
  peerDebts: DirectionalPeerDebt[];
}

/**
 * Computes authoritative group balances and genuine peer debts (FR-040, FR-041, FR-042, FR-043,
 * BR-OPEN-01, BR-OPEN-02).
 *
 * Critical invariants:
 * 1. Contributions and bill payments are strictly separate (never double counted).
 * 2. Simultaneous underfunding by two participants NEVER creates peer debt — only shortfalls.
 * 3. Genuine peer debt arises ONLY from explicit confirmed coverage attributions (someone
 *    actually covered another participant's share), netted against confirmed direct settlements.
 * 4. Surplus contributions extinguish own carried deficit before creating forward credit.
 */
export function computeGroupPeriodReconciliation(input: {
  participantIds: string[];
  openingBalancesByParticipant: Record<string, bigint>;
  sharesByParticipant: Record<string, bigint>;
  contributionsByParticipant: Record<string, bigint>;
  adjustmentsByParticipant: Record<string, bigint>;
  totalExpensesPaidMinor: bigint;
  coverageAttributions: Array<{
    coveredByParticipantId: string;
    coveredForParticipantId: string;
    amountMinor: bigint;
  }>;
  confirmedSettlements: Array<{
    fromParticipantId: string;
    toParticipantId: string;
    amountMinor: bigint;
  }>;
}): GroupReconciliationResult {
  const uniqueIds = [...new Set(input.participantIds)].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );

  let totalAllocatedExpensesMinor = 0n;
  let totalContributionsMinor = 0n;

  // Net directional peer obligations ONLY from explicit coverage minus confirmed settlements
  const pairNet = new Map<string, bigint>(); // key = "a|b" where a < b; positive means a owes b
  const addPairDelta = (debtor: string, creditor: string, amount: bigint) => {
    if (debtor === creditor || amount === 0n) return;
    if (debtor < creditor) {
      const k = `${debtor}|${creditor}`;
      pairNet.set(k, (pairNet.get(k) ?? 0n) + amount);
    } else {
      const k = `${creditor}|${debtor}`;
      pairNet.set(k, (pairNet.get(k) ?? 0n) - amount);
    }
  };

  for (const cov of input.coverageAttributions) {
    // coveredFor owes coveredBy
    addPairDelta(cov.coveredForParticipantId, cov.coveredByParticipantId, cov.amountMinor);
  }

  const settlementsNetByParticipant = new Map<string, bigint>();
  for (const s of input.confirmedSettlements) {
    // Settlement from debtor -> creditor reduces debtor's debt to creditor
    addPairDelta(s.fromParticipantId, s.toParticipantId, -s.amountMinor);
    settlementsNetByParticipant.set(
      s.fromParticipantId,
      (settlementsNetByParticipant.get(s.fromParticipantId) ?? 0n) + s.amountMinor,
    );
    settlementsNetByParticipant.set(
      s.toParticipantId,
      (settlementsNetByParticipant.get(s.toParticipantId) ?? 0n) - s.amountMinor,
    );
  }

  const peerDebts: DirectionalPeerDebt[] = [];
  for (const [key, val] of [...pairNet.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const [a, b] = key.split("|") as [string, string];
    if (val > 0n) {
      peerDebts.push({
        fromParticipantId: a,
        toParticipantId: b,
        amountMinor: val,
        source: "EXPLICIT_COVERAGE",
      });
    } else if (val < 0n) {
      peerDebts.push({
        fromParticipantId: b,
        toParticipantId: a,
        amountMinor: -val,
        source: "EXPLICIT_COVERAGE",
      });
    }
  }

  const participantBalances: ParticipantPeriodBalance[] = uniqueIds.map((pid) => {
    const opening = input.openingBalancesByParticipant[pid] ?? 0n;
    const share = input.sharesByParticipant[pid] ?? 0n;
    const contrib = input.contributionsByParticipant[pid] ?? 0n;
    const adj = input.adjustmentsByParticipant[pid] ?? 0n;
    const settledNet = settlementsNetByParticipant.get(pid) ?? 0n;

    totalAllocatedExpensesMinor += share;
    totalContributionsMinor += contrib;

    // BR-OPEN-02: Positive contribution extinguishes carried deficit (negative opening) first,
    // then covers current period share; any positive remainder is individual credit.
    const closing = opening + contrib + adj - share;
    const groupShortfallMinor = closing < 0n ? -closing : 0n;
    const carryForwardCreditMinor = closing > 0n ? closing : 0n;

    // Recommended contribution = max(0, current share - opening balance - adjustments - already contributed)
    const recommended = share - opening - adj - contrib;
    const recommendedContributionMinor = recommended > 0n ? recommended : 0n;

    return {
      participantId: pid,
      openingBalanceMinor: opening,
      periodShareMinor: share,
      contributionsMinor: contrib,
      adjustmentsMinor: adj,
      settlementsNetMinor: settledNet,
      groupShortfallMinor,
      carryForwardCreditMinor,
      closingBalanceMinor: closing,
      recommendedContributionMinor,
    };
  });

  const unmatchedFundingMinor =
    input.totalExpensesPaidMinor > totalContributionsMinor
      ? input.totalExpensesPaidMinor - totalContributionsMinor
      : 0n;

  return {
    totalAllocatedExpensesMinor,
    totalExpensesPaidMinor: input.totalExpensesPaidMinor,
    totalContributionsMinor,
    unmatchedFundingMinor,
    participantBalances,
    peerDebts,
  };
}
