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
  correctionsMinor: bigint; // signed net post-close corrections applied to this period (PD-06)
  contributionsMinor: bigint;
  adjustmentsMinor: bigint;
  coversMinor: bigint; // positive = others covered this person; negative = this person covered others
  settlementsNetMinor: bigint; // positive = paid out to settle deficit / negative = received
  groupShortfallMinor: bigint; // positive amount still missing to fund own share + carried deficit
  carryForwardCreditMinor: bigint; // positive surplus after own deficit is extinguished (PD-02)
  closingBalanceMinor: bigint; // signed net group funding position
  recommendedContributionMinor: bigint;
}

export interface DirectionalPeerDebt {
  fromParticipantId: string;
  toParticipantId: string;
  amountMinor: bigint;
  source: "EXPLICIT_COVERAGE";
}

/** What somebody has paid another beyond the debt between them (PD-IPA-06). */
export interface SettlementCredit {
  /** Who has the credit. */
  participantId: string;
  /** Who owes it back, or whose next cover it pays for. */
  withParticipantId: string;
  amountMinor: bigint;
}

export interface SettlementSuggestion {
  fromParticipantId: string;
  toParticipantId: string;
  suggestedAmountMinor: bigint;
  availableGroupCreditMinor: bigint;
  outstandingPeerDebtMinor: bigint;
  isInformationalOnly: true;
  requiresRecipientConfirmation: true;
  note: string;
}

export interface GroupReconciliationResult {
  totalAllocatedExpensesMinor: bigint;
  totalCorrectionsMinor: bigint;
  totalExpensesPaidMinor: bigint;
  totalOverpaymentsMinor: bigint;
  totalContributionsMinor: bigint;
  /**
   * Positive when raw actual payments exceed group contributions (PD-01, PD-11).
   * Explicitly surfaced so users record funding attribution rather than fabricating peer debt.
   */
  unmatchedFundingMinor: bigint;
  participantBalances: ParticipantPeriodBalance[];
  peerDebts: DirectionalPeerDebt[];
  settlementCredits: SettlementCredit[];
  /**
   * Non-mutating settlement suggestions when a participant has both individual group credit
   * and outstanding directional peer debt (PD-02). Never auto-creates settlements or reduces credit.
   */
  settlementSuggestions: SettlementSuggestion[];
}

/**
 * Computes authoritative group balances and genuine peer debts (FR-040..043, PD-01, PD-02, PD-06, PD-11).
 *
 * Critical invariants:
 * 1. Contributions and bill payments are strictly separate (never double counted).
 * 2. Simultaneous underfunding by two participants NEVER creates peer debt — only shortfalls.
 * 3. Genuine peer debt arises ONLY from explicit confirmed coverage attributions (someone
 *    actually covered another participant's share), netted against confirmed direct settlements.
 * 4. Group-first priority (PD-02): contribution extinguishes own carried deficit first, then
 *    covers current period share (+ active corrections), preserving surplus as individual credit.
 * 5. Informational settlement suggestions are surfaced when group credit and peer debt coexist.
 * 6. A cover moves the amount between the two group balances when it is recorded, and a settlement
 *    never touches them: the obligation is either the group's or the two persons', not both (PD-IPA-03).
 * 7. What is settled beyond the debt is the payer's credit with that person in that group (PD-IPA-06).
 * Worked examples: docs/backend/group-accounting.md.
 */
export function computeGroupPeriodReconciliation(input: {
  participantIds: string[];
  openingBalancesByParticipant: Record<string, bigint>;
  sharesByParticipant: Record<string, bigint>;
  correctionsByParticipant?: Record<string, bigint>;
  contributionsByParticipant: Record<string, bigint>;
  adjustmentsByParticipant: Record<string, bigint>;
  totalExpensesPaidMinor: bigint;
  totalOverpaymentsMinor?: bigint;
  coverageAttributions: Array<{
    coveredByParticipantId: string;
    coveredForParticipantId: string;
    amountMinor: bigint;
    /** False when the balances already account for this cover, or never did (see group-accounting.md). */
    movesBalance?: boolean;
  }>;
  confirmedSettlements: Array<{
    fromParticipantId: string;
    toParticipantId: string;
    amountMinor: bigint;
  }>;
  /** What earlier months left between two people; negative amounts are what has been settled. */
  carriedPeerDebts?: Array<{
    fromParticipantId: string;
    toParticipantId: string;
    amountMinor: bigint;
    kind: "COVER" | "SETTLEMENT";
  }>;
}): GroupReconciliationResult {
  const uniqueIds = [...new Set(input.participantIds)].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );

  let totalAllocatedExpensesMinor = 0n;
  let totalCorrectionsMinor = 0n;
  let totalContributionsMinor = 0n;

  // Per pair "a|b" with a < b: what a owes b from covers, and what a has paid b.
  const pairs = new Map<string, { covered: bigint; settled: bigint }>();
  const addToPair = (kind: "covered" | "settled", from: string, to: string, amount: bigint) => {
    if (from === to || amount === 0n) return;
    const key = from < to ? `${from}|${to}` : `${to}|${from}`;
    const pair = pairs.get(key) ?? { covered: 0n, settled: 0n };
    pair[kind] += from < to ? amount : -amount;
    pairs.set(key, pair);
  };

  for (const entry of input.carriedPeerDebts ?? []) {
    if (entry.kind === "COVER") addToPair("covered", entry.fromParticipantId, entry.toParticipantId, entry.amountMinor);
    else addToPair("settled", entry.fromParticipantId, entry.toParticipantId, entry.amountMinor);
  }

  const coversByParticipant = new Map<string, bigint>();
  const move = (map: Map<string, bigint>, id: string, amount: bigint) => map.set(id, (map.get(id) ?? 0n) + amount);
  for (const cov of input.coverageAttributions) {
    addToPair("covered", cov.coveredForParticipantId, cov.coveredByParticipantId, cov.amountMinor);
    if (cov.movesBalance === false) continue;
    move(coversByParticipant, cov.coveredForParticipantId, cov.amountMinor);
    move(coversByParticipant, cov.coveredByParticipantId, -cov.amountMinor);
  }

  const settlementsNetByParticipant = new Map<string, bigint>();
  for (const s of input.confirmedSettlements) {
    addToPair("settled", s.fromParticipantId, s.toParticipantId, s.amountMinor);
    move(settlementsNetByParticipant, s.fromParticipantId, s.amountMinor);
    move(settlementsNetByParticipant, s.toParticipantId, -s.amountMinor);
  }

  const peerDebts: DirectionalPeerDebt[] = [];
  const settlementCredits: SettlementCredit[] = [];
  for (const [key, { covered, settled }] of [...pairs.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const [a, b] = key.split("|") as [string, string];
    const position = covered - settled; // positive: a owes b
    if (position === 0n) continue;
    const [debtor, creditor] = position > 0n ? [a, b] : [b, a];
    const owed = position > 0n ? position : -position;
    // The part that comes from covers is debt; anything beyond it was paid without being owed.
    const fromCovers = position > 0n ? covered : -covered;
    const debt = fromCovers <= 0n ? 0n : fromCovers < owed ? fromCovers : owed;
    if (debt > 0n) peerDebts.push({ fromParticipantId: debtor, toParticipantId: creditor, amountMinor: debt, source: "EXPLICIT_COVERAGE" });
    if (owed > debt) settlementCredits.push({ participantId: creditor, withParticipantId: debtor, amountMinor: owed - debt });
  }

  const participantBalances: ParticipantPeriodBalance[] = uniqueIds.map((pid) => {
    const opening = input.openingBalancesByParticipant[pid] ?? 0n;
    const share = input.sharesByParticipant[pid] ?? 0n;
    const corr = input.correctionsByParticipant?.[pid] ?? 0n;
    const contrib = input.contributionsByParticipant[pid] ?? 0n;
    const adj = input.adjustmentsByParticipant[pid] ?? 0n;
    const covers = coversByParticipant.get(pid) ?? 0n;
    const settledNet = settlementsNetByParticipant.get(pid) ?? 0n;

    totalAllocatedExpensesMinor += share;
    totalCorrectionsMinor += corr;
    totalContributionsMinor += contrib;

    // PD-02 & PD-06: Positive contribution extinguishes carried deficit (negative opening) first,
    // then covers current period share + attributed closed-period corrections; surplus is credit.
    const effectiveResponsibility = share + corr;
    const closing = opening + contrib + adj + covers - effectiveResponsibility;
    const groupShortfallMinor = closing < 0n ? -closing : 0n;
    const carryForwardCreditMinor = closing > 0n ? closing : 0n;

    const recommendedContributionMinor = groupShortfallMinor;

    return {
      participantId: pid,
      openingBalanceMinor: opening,
      periodShareMinor: share,
      correctionsMinor: corr,
      contributionsMinor: contrib,
      adjustmentsMinor: adj,
      coversMinor: covers,
      settlementsNetMinor: settledNet,
      groupShortfallMinor,
      carryForwardCreditMinor,
      closingBalanceMinor: closing,
      recommendedContributionMinor,
    };
  });

  // PD-02: Non-mutating settlement suggestions when individual group credit and peer debt coexist.
  const creditByParticipant = new Map<string, bigint>();
  for (const b of participantBalances) {
    if (b.carryForwardCreditMinor > 0n) {
      creditByParticipant.set(b.participantId, b.carryForwardCreditMinor);
    }
  }
  const settlementSuggestions: SettlementSuggestion[] = [];
  for (const debt of peerDebts) {
    const availCredit = creditByParticipant.get(debt.fromParticipantId) ?? 0n;
    if (availCredit > 0n && debt.amountMinor > 0n) {
      const suggested = availCredit < debt.amountMinor ? availCredit : debt.amountMinor;
      settlementSuggestions.push({
        fromParticipantId: debt.fromParticipantId,
        toParticipantId: debt.toParticipantId,
        suggestedAmountMinor: suggested,
        availableGroupCreditMinor: availCredit,
        outstandingPeerDebtMinor: debt.amountMinor,
        isInformationalOnly: true,
        requiresRecipientConfirmation: true,
        note: "Informational suggestion only. Kost does not hold bank funds; record an explicit settlement with recipient confirmation to settle peer debt.",
      });
      // Do not suggest more total settlement across multiple peers than the participant's available credit
      creditByParticipant.set(debt.fromParticipantId, availCredit - suggested);
    }
  }

  // PD-11: Use raw actual payment totals (uncapped at expense obligation) for unmatched funding.
  const unmatchedFundingMinor =
    input.totalExpensesPaidMinor > totalContributionsMinor
      ? input.totalExpensesPaidMinor - totalContributionsMinor
      : 0n;

  return {
    totalAllocatedExpensesMinor,
    totalCorrectionsMinor,
    totalExpensesPaidMinor: input.totalExpensesPaidMinor,
    totalOverpaymentsMinor: input.totalOverpaymentsMinor ?? 0n,
    totalContributionsMinor,
    unmatchedFundingMinor,
    participantBalances,
    peerDebts,
    settlementCredits,
    settlementSuggestions,
  };
}
