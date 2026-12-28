import { createHash } from "node:crypto";
import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import {
  billReviewId, coverReviewId, duplicateReviewId, findBillingGaps, loanReviewId, reviewScope, undecided,
  type BillingGaps, type GapDoubt, type LoanScheduleIssue, type MissingBill,
} from "../../domain/billing-gaps";
import { addMonthsToPeriod, anchoredDateForPeriod } from "../../domain/dates";
import { loanStateForBalance } from "../../domain/loans";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import { HistoricalAllocationService, type MissedSource } from "../allocation/historical-allocation.service";
import { BillingService, type LateBill } from "../billing/billing.service";
import { LoanScheduleService } from "../billing/loan-schedule.service";
import { expensesWithCorrections, postedPrincipal } from "../payments/paid-totals";
import { PaymentsService } from "../payments/payments.service";
import type { RecordReviewDecisionDto, RecordReviewPreviewDto, ReviewAction, ReviewShareDto } from "./record-review.dto";

export interface ReviewItem {
  id: string;
  kind: "MISSING_BILL" | "LOAN_SCHEDULE" | "DUPLICATE_BILLS" | "COVER";
  /** Which module's permission covers it. */
  module: "expenses" | "loans" | "settlements";
  groupId: string;
  sourceId: string;
  installmentId: string | null;
  name: string;
  periodKey: string | null;
  dueDate: string | null;
  /** What the records should hold, and do not. */
  expectedMinor: bigint | null;
  principalMinor: bigint | null;
  certainty: "CONFIRMED" | "AMBIGUOUS";
  doubts: GapDoubt[];
  issues: Array<Pick<LoanScheduleIssue, "code" | "periodKey" | "amountMinor" | "months">>;
  /** For duplicates: how many bills there are. */
  count: number | null;
  /** The month a lengthened loan used to end in, when that is still ahead. */
  formerLastPeriodKey: string | null;
  coveredByParticipantId: string | null;
  coveredForParticipantId: string | null;
  actions: ReviewAction[];
}

/** Ends the preview's transaction without keeping anything. */
class PreviewDone extends Error {
  constructor(readonly outcome: unknown) {
    super("Preview");
  }
}

const blank = {
  installmentId: null,  periodKey: null, dueDate: null, expectedMinor: null, principalMinor: null, doubts: [], issues: [], count: null,
  formerLastPeriodKey: null, coveredByParticipantId: null, coveredForParticipantId: null,
};

/**
 * Earlier records that look wrong (PD-IPA-05). Kost finds them and shows what each choice would
 * change; a person decides, one item at a time. Corrections go into the open month, so closed
 * months keep their reports, and a decision is carried out once.
 */
@Injectable()
export class RecordReviewService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
    private readonly history: HistoricalAllocationService,
    private readonly schedules: LoanScheduleService,
    private readonly payments: PaymentsService,
  ) {}

  async list(auth: AuthContext) {
    const { items, skippedPeriods, openPeriodKey } = await this.find(auth);
    return { items, skippedPeriods, openPeriodKey };
  }

  /** Runs the decision itself and takes it back, so what is shown is what will happen. */
  async preview(auth: AuthContext, dto: RecordReviewPreviewDto) {
    try {
      return await this.store.atomic(async () => {
        const item = await this.itemFor(auth, dto);
        const outcome = await this.carryOut(auth, item, dto, "Preview");
        throw new PreviewDone({ itemId: item.id, action: dto.action, fingerprint: fingerprint(item, dto.action, outcome), outcome });
      });
    } catch (error) {
      if (error instanceof PreviewDone) return error.outcome;
      throw error;
    }
  }

  @Atomic
  async decide(auth: AuthContext, dto: RecordReviewDecisionDto) {
    const scopeKey = reviewScope(auth.householdId) + dto.itemId;
    const item = await this.itemFor(auth, dto);
    const reason = dto.reason.trim();
    const outcome = await this.carryOut(auth, item, dto, reason);
    if (fingerprint(item, dto.action, outcome) !== dto.fingerprint) {
      throw new DomainException(HttpStatus.CONFLICT, "REVIEW_ITEM_CHANGED", "The records have changed since the preview. Look at it again.");
    }
    // Kept with the receipts of financial operations, which are never cleaned up.
    await this.prisma.idempotencyRecord.create({
      data: { scopeKey, responseStatus: 200, responseBodyJson: JSON.stringify({ action: dto.action }), expiresAt: new Date("9999-12-31T00:00:00Z") },
    });
    await this.audit.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName,
      module: item.module, entityType: "record_review", entityId: item.id, action: dto.action,
      subject: `Earlier record reviewed: ${item.name}${item.periodKey ? ` (${item.periodKey})` : ""}`, reason,
      before: { certainty: item.certainty, expectedMinor: item.expectedMinor, issues: item.issues, doubts: item.doubts },
      after: outcome, metadata: { groupId: item.groupId },
    });
    return { itemId: item.id, action: dto.action, outcome };
  }

  private async itemFor(auth: AuthContext, dto: RecordReviewPreviewDto): Promise<ReviewItem> {
    const item = (await this.find(auth)).items.find((entry) => entry.id === dto.itemId);
    if (!item) {
      const decided = await this.prisma.idempotencyRecord.findUnique({ where: { scopeKey: reviewScope(auth.householdId) + dto.itemId }, select: { id: true } });
      throw decided
        ? new DomainException(HttpStatus.CONFLICT, "REVIEW_ITEM_DECIDED", "This has already been decided.")
        : new DomainException(HttpStatus.NOT_FOUND, "REVIEW_ITEM_NOT_FOUND", "There is nothing to decide here any more.");
    }
    await this.authz.assertGroupAccess(auth, item.groupId, item.module, "write");
    if (!item.actions.includes(dto.action)) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "REVIEW_ACTION_NOT_POSSIBLE", "This choice is not available for the record.");
    }
    return item;
  }

  private async carryOut(auth: AuthContext, item: ReviewItem, { action, shares }: RecordReviewPreviewDto, reason: string) {
    if (action === "DISMISS") return {};
    const open = await this.prisma.period.findFirst({ where: { householdId: auth.householdId, status: "OPEN" } });
    if (!open) throw new DomainException(HttpStatus.CONFLICT, "NO_OPEN_PERIOD", "Open a month before correcting earlier records.");
    if (item.kind === "MISSING_BILL") return this.recordBill(auth, item, open, shares);
    if (item.kind === "LOAN_SCHEDULE") return this.replan(item, action);
    const rows = await this.payments.adjustForCover(auth, item.sourceId, open, reason);
    return {
      bookedInPeriodKey: open.periodKey,
      adjustments: rows.map(({ participantId, previousBalanceMinor, adjustmentMinor, newBalanceMinor }) => ({ participantId, previousBalanceMinor, adjustmentMinor, newBalanceMinor })),
    };
  }

  /** Records the bill under the key it should have had, so that it can never be made twice. */
  private async recordBill(auth: AuthContext, item: ReviewItem, open: { id: string; periodKey: string }, shares: ReviewShareDto[] | undefined) {
    // A bill missing in a month that is still open belongs in that month.
    const own = item.periodKey === open.periodKey ? open : await this.prisma.period.findFirst({
      where: { householdId: auth.householdId, periodKey: item.periodKey!, status: { not: "CLOSED" } },
    });
    const period = own ?? open;
    const occurrenceKey = item.id.slice("bill:".length);
    const decide = own ? undefined : this.sharesOfItsMonth(auth, item, shares);
    if (item.module === "expenses") {
      const bill = await this.billing.billMissedOccurrence(auth.householdId, period, item.sourceId, { occurrenceKey, dueDate: item.dueDate! }, decide);
      return this.billOutcome(bill.id, null);
    }
    const before = await this.loanFigures(item.sourceId);
    const loan = await this.prisma.loan.findUniqueOrThrow({ where: { id: item.sourceId } });
    const inst = await this.prisma.loanInstallment.findUniqueOrThrow({ where: { id: item.installmentId! } });
    if (inst.principalMinor > loan.currentActualBalanceMinor - await this.schedules.billedPrincipal(loan.id)) {
      throw new DomainException(HttpStatus.CONFLICT, "PRINCIPAL_EXCEEDS_LOAN_BALANCE", "The bill's principal is more than is left to bill on the loan.");
    }
    const bill = await this.billing.billInstallment(auth.householdId, period, loan, inst, { dueDate: this.billing.dayIn(period.periodKey, inst.dueDate), decide });
    // A later schedule was made from the unpaid balance: without a new one the principal is billed twice.
    if (item.doubts.includes("IN_LATER_SCHEDULE")) await this.schedules.rebuild(loan.id, { reason: `Missed bill for ${inst.periodKey} recorded` });
    return this.billOutcome(bill.id, { before, after: await this.loanFigures(loan.id) });
  }

  /** The shares of the month the bill belongs to. Only when the records cannot tell them does a person decide. */
  private sharesOfItsMonth(auth: AuthContext, item: ReviewItem, shares: ReviewShareDto[] | undefined): LateBill["decide"] {
    const source: MissedSource = {
      householdId: auth.householdId, groupId: item.groupId, periodKey: item.periodKey!, dueDate: item.dueDate!,
      ...(item.module === "loans" ? { loanId: item.sourceId } : { templateId: item.sourceId }),
    };
    return async (totalMinor) => {
      const known = await this.history.resolve(source, totalMinor);
      if (known.basis) {
        if (shares) throw new DomainException(HttpStatus.BAD_REQUEST, "SHARES_ALREADY_KNOWN", "The records show how the bill was to be shared in its own month. That is used.");
        return known;
      }
      if (!shares) {
        throw new DomainException(HttpStatus.CONFLICT, "SHARES_DECISION_REQUIRED", "The records do not show how the bill was to be shared in its own month. State the shares.",
          { details: { reason: known.reason, originalPeriodKey: source.periodKey, participants: await this.history.everMembers(item.groupId) } });
      }
      // Deciding what others pay is the same as changing how the group shares its costs.
      await this.authz.assertMayChangeAllocation(auth, item.groupId);
      return this.history.manual(source, shares, totalMinor);
    };
  }

  private async billOutcome(expenseId: string, loan: { before: unknown; after: unknown } | null) {
    const bill = await this.prisma.expense.findUniqueOrThrow({ where: { id: expenseId }, include: { allocationRule: { select: { name: true } }, allocations: { orderBy: { participantId: "asc" } } } });
    return {
      bookedInPeriodKey: bill.periodKey,
      bill: {
        name: bill.name, dueDate: bill.dueDate, amountMinor: bill.finalAmountMinor ?? bill.expectedAmountMinor, isEstimate: bill.finalAmountMinor === null,
        originalPeriodKey: bill.originalPeriodKey, allocationBasis: bill.allocationBasis, allocationRuleName: bill.allocationRule?.name ?? null,
        shares: bill.allocations.map(({ participantId, participantNameSnapshot, shareMinor, sharePercentBps }) => ({ participantId, name: participantNameSnapshot, shareMinor, sharePercentBps })),
      },
      ...(loan ? { loan } : {}),
    };
  }

  private async replan(item: ReviewItem, action: ReviewAction) {
    const loan = await this.prisma.loan.findUniqueOrThrow({ where: { id: item.sourceId } });
    const before = await this.loanFigures(loan.id);
    if (item.issues.some((issue) => issue.code === "ACTIVE_WITHOUT_BALANCE")) {
      await this.prisma.loan.update({ where: { id: loan.id }, data: { ...loanStateForBalance(loan, 0n), remainingMonths: 0, version: { increment: 1 } } });
      return { loan: { before, after: await this.loanFigures(loan.id) } };
    }
    for (const issue of item.issues) {
      if (issue.code !== "INTEREST_NOT_ADDED") continue;
      await this.billing.addDeferredInterest(loan.id, {
        periodKey: issue.periodKey!, dueDate: anchoredDateForPeriod(issue.periodKey!, loan.dueDay),
        openingBalanceMinor: 0n, principalMinor: 0n, closingBalanceMinor: issue.amountMinor!,
      });
    }
    await this.schedules.rebuild(loan.id, {
      reason: "Schedule corrected after review",
      lastPeriodKey: action === "REPLAN_FORMER_END" ? item.formerLastPeriodKey! : before.lastPeriodKey ?? undefined,
    });
    return { loan: { before, after: await this.loanFigures(loan.id) } };
  }

  private async loanFigures(loanId: string) {
    const loan = await this.prisma.loan.findUniqueOrThrow({
      where: { id: loanId },
      include: { scheduleVersions: { orderBy: { versionNumber: "desc" }, take: 1, include: { installments: { where: { linkedExpense: null }, orderBy: { periodKey: "asc" } } } } },
    });
    const latest = await this.prisma.period.findFirst({ where: { householdId: loan.householdId }, orderBy: { periodKey: "desc" }, select: { periodKey: true } });
    const rows = (loan.scheduleVersions[0]?.installments ?? []).filter((row) => row.periodKey > (latest?.periodKey ?? ""));
    return {
      status: loan.status, balanceMinor: loan.currentActualBalanceMinor, installmentsAhead: rows.length,
      lastPeriodKey: rows[rows.length - 1]?.periodKey ?? null, nextInstallmentMinor: rows[0]?.totalMinor ?? null,
      plannedTotalMinor: rows.reduce((sum, row) => sum + row.totalMinor, 0n),
    };
  }

  /** Everything the user may change and nobody has decided about. */
  private async find(auth: AuthContext) {
    const { householdId } = auth;
    const writable = async (module: ReviewItem["module"]) =>
      (await this.authz.hasPermission(auth, { module, action: "write" })) ? this.authz.getAccessibleGroupIds(auth, module, "write") : [];
    const [expenseGroups, loanGroups, coverGroups, periods] = [
      await writable("expenses"), await writable("loans"), await writable("settlements"),
      await this.prisma.period.findMany({ where: { householdId }, include: { revisions: { orderBy: { createdAt: "asc" }, take: 1, select: { createdAt: true } } } }),
    ];
    const scope = reviewScope(householdId);
    const decided = (await this.prisma.idempotencyRecord.findMany({ where: { scopeKey: { startsWith: scope } }, select: { scopeKey: true } }))
      .map((row) => row.scopeKey.slice(scope.length));
    const loans = await this.prisma.loan.findMany({
      where: { householdId, groupId: { in: loanGroups } },
      include: {
        scheduleVersions: { orderBy: { versionNumber: "asc" }, include: { installments: { orderBy: [{ periodKey: "asc" }, { installmentNumber: "asc" }] } } },
        principalEvents: { where: { eventType: "CAPITALIZED_INTEREST" }, select: { effectiveDate: true } },
      },
    });
    const templates = await this.prisma.expenseTemplate.findMany({ where: { householdId, groupId: { in: expenseGroups } } });
    const expenses = await expensesWithCorrections(this.prisma, await this.prisma.expense.findMany({
      where: { householdId, groupId: { in: [...new Set([...expenseGroups, ...loanGroups])] } },
      select: {
        id: true, groupId: true, periodKey: true, name: true, templateId: true, loanInstallmentId: true, occurrenceKey: true,
        finalAmountMinor: true, expectedAmountMinor: true, isCancelled: true, payments: { select: { id: true, amountMinor: true, loanPrincipalMinor: true, isReversed: true } },
      },
    }));
    const gaps = undecided(findBillingGaps({
      periods: periods.map((p) => ({ id: p.id, periodKey: p.periodKey, status: p.status, openedAt: p.openedAt.getTime(), closedAt: (p.revisions[0]?.createdAt ?? p.closedAt)?.getTime() ?? null })),
      loans: loans.map((loan) => ({
        id: loan.id, groupId: loan.groupId, status: loan.status, repaymentModel: loan.repaymentModel, balanceMinor: loan.currentActualBalanceMinor,
        createdAt: loan.createdAt.getTime(), closedAt: loan.closedAt?.getTime() ?? null,
        versions: loan.scheduleVersions.map((v) => ({ versionNumber: v.versionNumber, reason: v.reason, createdAt: v.createdAt.getTime(), installments: v.installments })),
        capitalizedPeriods: loan.principalEvents.map((event) => event.effectiveDate.slice(0, 7)),
      })),
      templates: templates.map((t) => ({
        id: t.id, groupId: t.groupId, name: t.name, status: t.status, version: t.version, createdAt: t.createdAt.getTime(), amountMinor: t.amountMinor ?? t.expectedMinor,
        unit: t.recurrenceUnit, interval: t.recurrenceInterval, anchorDay: t.anchorDay, startDate: t.startDate, endDate: t.endDate, maxOccurrences: t.maxOccurrences,
      })),
      expenses: expenses.map((e) => ({ ...e, amountMinor: e.finalAmountMinor ?? e.expectedAmountMinor, postedPrincipalMinor: postedPrincipal(e.payments) })),
    }), decided);

    const names = new Map([...loans, ...templates].map((source) => [source.id, source.name]));
    const closed = new Set(periods.filter((p) => p.status === "CLOSED").map((p) => p.periodKey));
    const latest = periods.map((p) => p.periodKey).sort().pop() ?? "";
    const items: ReviewItem[] = [
      ...gaps.missing.map((bill) => this.missingItem(bill, names.get(bill.sourceId)!, closed.has(bill.periodKey))),
      ...this.scheduleItems(gaps, loans, latest),
      ...gaps.duplicates.map((item): ReviewItem => ({
        ...blank, id: duplicateReviewId(item.sourceId, item.periodKey), kind: "DUPLICATE_BILLS", module: "expenses", groupId: item.groupId,
        sourceId: item.sourceId, name: names.get(item.sourceId)!, periodKey: item.periodKey, count: item.count, certainty: "AMBIGUOUS", actions: ["DISMISS"],
      })),
      ...(await this.payments.coversOutsideBalances(householdId, coverGroups)).filter((cover) => !decided.includes(coverReviewId(cover.id))).map((cover): ReviewItem => ({
        ...blank, id: coverReviewId(cover.id), kind: "COVER", module: "settlements", groupId: cover.groupId, sourceId: cover.id, name: cover.reason ?? "",
        periodKey: cover.periodKey, expectedMinor: cover.amountMinor, certainty: "CONFIRMED",
        coveredByParticipantId: cover.coveredByParticipantId, coveredForParticipantId: cover.coveredForParticipantId, actions: ["ADJUST", "DISMISS"],
      })),
    ];
    return { items, skippedPeriods: gaps.skippedPeriods, openPeriodKey: periods.find((p) => p.status === "OPEN")?.periodKey ?? null };
  }

  private missingItem(bill: MissingBill, name: string, isClosed: boolean): ReviewItem {
    const canRecord = bill.kind === "RECURRING" || !bill.doubts.includes("SOURCE_NOT_ACTIVE");
    return {
      ...blank, id: billReviewId(bill.occurrenceKey), kind: "MISSING_BILL", module: bill.kind === "LOAN" ? "loans" : "expenses", groupId: bill.groupId,
      sourceId: bill.sourceId, installmentId: bill.installmentId, name, periodKey: bill.periodKey, dueDate: bill.dueDate, expectedMinor: bill.expectedMinor,
      principalMinor: bill.kind === "LOAN" ? bill.principalMinor : null, certainty: bill.certainty, doubts: bill.doubts,
      // In a month that is still open the bill would be made anyway; it can be recorded and then cancelled.
      actions: [...(canRecord ? ["RECORD" as const] : []), ...(isClosed ? ["DISMISS" as const] : [])],
    };
  }

  private scheduleItems(gaps: BillingGaps, loans: Array<{ id: string; name: string; groupId: string; status: string; scheduleVersions: Array<{ versionNumber: number; installments: Array<{ periodKey: string }> }> }>, latest: string): ReviewItem[] {
    return loans.flatMap((loan): ReviewItem[] => {
      const issues = gaps.loanIssues.filter((issue) => issue.loanId === loan.id);
      const newest = loan.scheduleVersions[loan.scheduleVersions.length - 1];
      if (!issues.length || !newest) return [];
      const longer = issues.reduce((sum, issue) => sum + (issue.code === "TERM_EXTENDED" ? issue.months ?? 0 : 0), 0);
      const end = newest.installments[newest.installments.length - 1]?.periodKey;
      const former = longer > 0 && end ? addMonthsToPeriod(end, -longer) : null;
      const active = loan.status === "ACTIVE";
      const formerLastPeriodKey = active && former !== null && former > latest ? former : null;
      return [{
        ...blank, id: loanReviewId(loan.id, newest.versionNumber), kind: "LOAN_SCHEDULE", module: "loans", groupId: loan.groupId, sourceId: loan.id, name: loan.name,
        // A longer term can be what was agreed with the lender.
        certainty: issues.some((issue) => issue.code !== "TERM_EXTENDED" && issue.code !== "STARTED_BEFORE_REGISTRATION") ? "CONFIRMED" : "AMBIGUOUS",
        issues: issues.map(({ code, periodKey, amountMinor, months }) => ({ code, periodKey, amountMinor, months })),
        formerLastPeriodKey,
        actions: [...(active ? ["REPLAN" as const] : []), ...(formerLastPeriodKey ? ["REPLAN_FORMER_END" as const] : []), "DISMISS"],
      }];
    });
  }
}

function fingerprint(item: ReviewItem, action: ReviewAction, outcome: unknown): string {
  return createHash("sha256").update(JSON.stringify([item, action, outcome], (_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value))).digest("hex");
}
