import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { claimFinancialIntent } from "../../common/financial-intent";
import { parseMinorUnits } from "../../common/money";
import { assertValidIsoDate, assertValidPeriodKey } from "../../domain/dates";
import { loanStateForBalance } from "../../domain/loans";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import { PaymentsService } from "./payments.service";
import { assertNotPayer } from "./settlement-rules";
import type { TransactionCorrectionDto, TransactionCorrectionPreviewDto, TransactionType } from "./payments.dto";
import {
  PAYMENT_CORRECTION,
  SETTLEMENT_CORRECTION,
  transactionCorrectionDetails,
  type TransactionCorrectionDetails,
} from "./transaction-corrections";

/** What a correction changes, as codes the client words itself. */
export type CorrectionEffect =
  | { code: "PEER_SETTLEMENT"; fromParticipantId: string; toParticipantId: string; deltaMinor: bigint }
  | { code: "GROUP_PAID_TOTAL"; deltaMinor: bigint }
  | { code: "CONTRIBUTION"; participantId: string; deltaMinor: bigint }
  | { code: "LOAN_PRINCIPAL"; deltaMinor: bigint };

/**
 * Corrects a recorded payment or settlement. An open month's payment is replaced
 * through the normal reversal and posting paths. Everything else is recorded as
 * a correction that references the original, which is never edited.
 */
@Injectable()
export class TransactionCorrectionsService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly payments: PaymentsService,
  ) {}

  /** Recorded transactions of one month that the reader may see, for picking one to correct. */
  async listTransactions(auth: AuthContext, periodKey: string) {
    assertValidPeriodKey(periodKey, "periodKey");
    const [paymentGroups, settlementGroups] = await Promise.all([
      this.authz.getAccessibleGroupIds(auth, "payments", "read"),
      this.authz.getAccessibleGroupIds(auth, "settlements", "read"),
    ]);
    const [payments, settlements] = await Promise.all([
      this.prisma.expensePayment.findMany({
        where: {
          householdId: auth.householdId, isReversed: false,
          // By the month the payment is booked in, which is not always the bill's.
          OR: [
            { accountingPeriodKey: periodKey, expense: { groupId: { in: paymentGroups } } },
            { accountingPeriodKey: null, expense: { periodKey, groupId: { in: paymentGroups } } },
          ],
        },
        include: { expense: { select: { name: true, groupId: true } } },
        orderBy: [{ paymentDate: "asc" }, { id: "asc" }],
      }),
      this.prisma.settlement.findMany({
        where: { householdId: auth.householdId, periodKey, status: "CONFIRMED", groupId: { in: settlementGroups } },
        orderBy: [{ settlementDate: "asc" }, { id: "asc" }],
      }),
    ]);
    const corrections = await this.prisma.periodCorrection.findMany({
      where: {
        referenceType: { in: [PAYMENT_CORRECTION, SETTLEMENT_CORRECTION] },
        referenceId: { in: [...payments.map((p) => p.id), ...settlements.map((s) => s.id)] },
      },
    });
    const current = (id: string, original: bigint) =>
      corrections.filter((c) => c.referenceId === id).reduce((sum, c) => sum + c.deltaMinor, original);
    return {
      items: [
        ...payments.map((p) => ({
          type: "PAYMENT" as const, id: p.id, date: p.paymentDate, groupId: p.expense.groupId,
          label: p.expense.name, participantId: p.payerParticipantId, toParticipantId: null as string | null,
          originalAmountMinor: p.amountMinor, currentAmountMinor: current(p.id, p.amountMinor),
        })),
        ...settlements.map((s) => ({
          type: "SETTLEMENT" as const, id: s.id, date: s.settlementDate, groupId: s.groupId,
          label: `${s.fromNameSnapshot} → ${s.toNameSnapshot}`,
          participantId: s.fromParticipantId, toParticipantId: s.toParticipantId as string | null,
          originalAmountMinor: s.amountMinor, currentAmountMinor: current(s.id, s.amountMinor),
        })),
      ],
    };
  }

  async preview(auth: AuthContext, dto: TransactionCorrectionPreviewDto) {
    const plan = await this.plan(auth, dto);
    return this.summary(plan);
  }

  @Atomic
  async apply(auth: AuthContext, dto: TransactionCorrectionDto) {
    // Authorization and state are checked first; a replay must still be allowed to read.
    await this.authorize(auth, dto.type, dto.transactionId);
    const { replay } = await claimFinancialIntent(this.prisma, auth, "transaction-correction", dto.idempotencyKey, dto);
    if (replay) return { replayed: true };

    const plan = await this.plan(auth, dto);
    if (plan.currentMinor !== parseMinorUnits(dto.expectedCurrentAmountMinor, "expectedCurrentAmountMinor")) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "TRANSACTION_CHANGED",
        "The transaction was changed after it was reviewed. Review the current values.",
      );
    }
    const reason = dto.reason.trim();

    if (plan.mode === "REPLACE") {
      const payment = plan.payment!;
      await this.payments.reverseExpensePayment(auth, payment.expenseId, payment.id, { reason });
      const replacement = plan.correctedMinor === 0n ? null : await this.payments.recordExpensePayment(
        auth,
        payment.expenseId,
        {
          amountMinor: plan.correctedMinor.toString(),
          paymentDate: plan.correctedDate,
          payerParticipantId: payment.payerParticipantId,
          paymentMethodId: payment.paymentMethodId ?? undefined,
          loanPrincipalMinor: dto.loanPrincipalMinor,
          creditAsContribution: plan.hasContribution,
          notes: `Correction of an earlier payment: ${reason}`,
          idempotencyKey: `correction:${dto.idempotencyKey}`,
          accountingPeriodKey: payment.accountingPeriodKey ?? undefined,
        },
        undefined,
        true,
      );
      await this.recordAudit(auth, plan, reason, { replacementPaymentId: replacement?.id ?? null });
      return { replayed: false, mode: plan.mode, appliedToPeriodKey: plan.targetPeriod.periodKey };
    }

    const details: TransactionCorrectionDetails = {
      previousAmountMinor: plan.currentMinor.toString(),
      correctedAmountMinor: plan.correctedMinor.toString(),
      transactionDate: plan.correctedDate,
      fromParticipantId: plan.settlement?.fromParticipantId,
      toParticipantId: plan.settlement?.toParticipantId,
      contributionParticipantId: plan.hasContribution ? plan.payment!.payerParticipantId : undefined,
      principalDeltaMinor: plan.principalDelta.toString(),
    };
    const correction = await this.prisma.periodCorrection.create({
      data: {
        periodId: plan.sourcePeriod.id,
        targetActivePeriodId: plan.targetPeriod.id,
        groupId: plan.groupId,
        referenceType: dto.type === "PAYMENT" ? PAYMENT_CORRECTION : SETTLEMENT_CORRECTION,
        referenceId: dto.transactionId,
        deltaMinor: plan.difference,
        description: plan.label,
        reason,
        metadataJson: JSON.stringify(details),
        isAppliedToReconciliation: true,
        createdByUserId: auth.userId,
        createdByName: auth.displayName,
      },
    });
    if (plan.loan) await this.applyLoanCorrection(auth, plan, reason);
    await this.recordAudit(auth, plan, reason, { correctionId: correction.id });
    return { replayed: false, mode: plan.mode, appliedToPeriodKey: plan.targetPeriod.periodKey };
  }

  private async applyLoanCorrection(auth: AuthContext, plan: Plan, reason: string) {
    const { loanId, installmentId, installmentStatus } = plan.loan!;
    if (plan.principalDelta !== 0n) {
      const loan = await this.prisma.loan.findUniqueOrThrow({ where: { id: loanId } });
      const balance = loan.currentActualBalanceMinor - plan.principalDelta;
      await this.prisma.loanPrincipalEvent.create({
        data: {
          loanId,
          eventType: "RECONCILIATION",
          amountMinor: plan.principalDelta,
          balanceAfterMinor: balance,
          effectiveDate: await this.store.householdToday(auth.householdId),
          linkedExpenseId: plan.payment!.expenseId,
          reason: `Payment correction: ${reason}`,
          createdByUserId: auth.userId,
          createdByName: auth.displayName,
        },
      });
      await this.prisma.loan.update({
        where: { id: loanId },
        data: { currentActualBalanceMinor: balance, ...loanStateForBalance(loan, balance), version: { increment: 1 } },
      });
    }
    await this.prisma.loanInstallment.update({ where: { id: installmentId }, data: { status: installmentStatus } });
  }

  private async recordAudit(auth: AuthContext, plan: Plan, reason: string, after: Record<string, unknown>) {
    const isPayment = Boolean(plan.payment);
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: isPayment ? "payments" : "settlements",
      entityType: isPayment ? "expense_payment" : "settlement",
      entityId: plan.transactionId,
      action: "CORRECT",
      subject: plan.label,
      reason,
      before: { amountMinor: plan.currentMinor },
      after: { amountMinor: plan.correctedMinor, ...after },
      metadata: { groupId: plan.groupId, periodKey: plan.sourcePeriod.periodKey },
    });
  }

  /** Existence and write access, before anything about the transaction is revealed. */
  private async authorize(auth: AuthContext, type: TransactionType, id: string) {
    const notFound = new DomainException(HttpStatus.NOT_FOUND, "TRANSACTION_NOT_FOUND", "Transaction not found.");
    if (type === "PAYMENT") {
      const payment = await this.prisma.expensePayment.findUnique({
        where: { id }, include: { expense: { include: { period: true, loanInstallment: true } }, linkedContribution: true },
      });
      if (!payment || payment.householdId !== auth.householdId) throw notFound;
      await this.authz.assertGroupAccess(auth, payment.expense.groupId, "payments", "write");
      if (payment.linkedContribution) {
        await this.authz.assertGroupAccess(auth, payment.expense.groupId, "contributions", "write");
      }
      if (payment.expense.period.status !== "OPEN") {
        await this.authz.assertGroupAccess(auth, payment.expense.groupId, "periods", "write");
      }
      return { payment, settlement: null };
    }
    const settlement = await this.prisma.settlement.findUnique({
      where: { id }, include: { period: true, toParticipant: { include: { user: true } } },
    });
    if (!settlement || settlement.householdId !== auth.householdId) throw notFound;
    await this.authz.assertGroupAccess(auth, settlement.groupId, "settlements", "write");
    // The same people who may confirm a settlement may change its amount (FR-042).
    assertNotPayer(auth, settlement);
    if (settlement.toParticipantId !== auth.participantId) {
      const manager = auth.isAdmin ? null : await this.prisma.groupMembership.findUnique({
        where: { groupId_participantId: { groupId: settlement.groupId, participantId: auth.participantId } },
      });
      const proxy = auth.isAdmin || (manager?.role === "MANAGER" && manager.status === "ACTIVE");
      if (settlement.toParticipant.user?.isActive || !proxy) {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          "RECIPIENT_CONFIRMATION_REQUIRED",
          "Only the receiving participant may correct this settlement.",
        );
      }
    }
    return { payment: null, settlement };
  }

  private async plan(auth: AuthContext, dto: TransactionCorrectionPreviewDto) {
    const { payment, settlement } = await this.authorize(auth, dto.type, dto.transactionId);
    const correctedMinor = parseMinorUnits(dto.correctedAmountMinor, "correctedAmountMinor");
    if (dto.correctedDate) assertValidIsoDate(dto.correctedDate, "correctedDate");
    const sourcePeriod = !payment ? settlement!.period
      : !payment.accountingPeriodKey ? payment.expense.period
      : await this.prisma.period.findUniqueOrThrow({
          where: { householdId_periodKey: { householdId: auth.householdId, periodKey: payment.accountingPeriodKey } },
        });
    if (payment?.isReversed) {
      throw new DomainException(HttpStatus.CONFLICT, "PAYMENT_ALREADY_REVERSED", "Payment has already been reversed.");
    }
    if (settlement && settlement.status !== "CONFIRMED") {
      throw new DomainException(HttpStatus.CONFLICT, "SETTLEMENT_NOT_CONFIRMED", "Only a confirmed settlement can be corrected.");
    }
    if (sourcePeriod.status === "FROZEN") {
      throw new DomainException(HttpStatus.CONFLICT, "PERIOD_NOT_OPEN", "The month is temporarily read-only.");
    }
    const targetPeriod = sourcePeriod.status === "OPEN" ? sourcePeriod : await this.prisma.period.findFirst({
      where: { householdId: auth.householdId, status: "OPEN" },
    });
    if (!targetPeriod) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "NO_ACTIVE_PERIOD_FOR_CORRECTION",
        "Open a month before recording a correction.",
      );
    }

    const originalMinor = payment ? payment.amountMinor : settlement!.amountMinor;
    const originalDate = payment ? payment.paymentDate : settlement!.settlementDate;
    const earlier = await this.prisma.periodCorrection.findMany({
      where: {
        referenceType: payment ? PAYMENT_CORRECTION : SETTLEMENT_CORRECTION,
        referenceId: dto.transactionId,
      },
      orderBy: { createdAt: "asc" },
    });
    const currentMinor = earlier.reduce((sum, c) => sum + c.deltaMinor, originalMinor);
    const correctedDate = dto.correctedDate ?? originalDate;
    const difference = correctedMinor - currentMinor;
    const mode: "REPLACE" | "ADJUST" = payment && sourcePeriod.status === "OPEN" && earlier.length === 0 ? "REPLACE" : "ADJUST";
    if (difference === 0n && (mode === "ADJUST" || correctedDate === originalDate)) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "NOTHING_TO_CORRECT", "The corrected values equal the current ones.");
    }

    const hasContribution = Boolean(payment?.linkedContribution && !payment.linkedContribution.isReversed);
    const effects: CorrectionEffect[] = [];
    let principalDelta = 0n;
    let loan: { loanId: string; installmentId: string; installmentStatus: string } | null = null;

    if (settlement) {
      effects.push({
        code: "PEER_SETTLEMENT", fromParticipantId: settlement.fromParticipantId,
        toParticipantId: settlement.toParticipantId, deltaMinor: difference,
      });
    } else if (difference !== 0n) {
      effects.push({ code: "GROUP_PAID_TOTAL", deltaMinor: difference });
      if (hasContribution) {
        effects.push({ code: "CONTRIBUTION", participantId: payment!.payerParticipantId, deltaMinor: difference });
      }
    }

    const installment = payment?.expense.loanInstallment ?? null;
    if (payment && installment && mode === "ADJUST") {
      const planned = await this.planLoan(payment, installment, currentMinor, correctedMinor, earlier, dto.loanPrincipalMinor);
      principalDelta = planned.principalDelta;
      loan = planned.loan;
      if (principalDelta !== 0n) effects.push({ code: "LOAN_PRINCIPAL", deltaMinor: principalDelta });
    }

    return {
      transactionId: dto.transactionId,
      label: payment ? payment.expense.name : `${settlement!.fromNameSnapshot} → ${settlement!.toNameSnapshot}`,
      groupId: payment ? payment.expense.groupId : settlement!.groupId,
      payment, settlement, mode, sourcePeriod, targetPeriod,
      originalMinor, currentMinor, correctedMinor, difference,
      originalDate, correctedDate, hasContribution, principalDelta, loan, effects,
    };
  }

  /** PD-03 applied to the corrected amount: full coverage keeps the scheduled principal. */
  private async planLoan(
    payment: { id: string; expenseId: string; loanPrincipalMinor: bigint | null; expense: { finalAmountMinor: bigint | null } },
    installment: { id: string; principalMinor: bigint; scheduleVersionId: string },
    currentMinor: bigint,
    correctedMinor: bigint,
    earlier: Array<{ metadataJson: string }>,
    requestedPrincipal: string | undefined,
  ) {
    const schedule = await this.prisma.loanScheduleVersion.findUniqueOrThrow({
      where: { id: installment.scheduleVersionId }, include: { loan: true },
    });
    const siblings = await this.prisma.expensePayment.findMany({
      where: { expenseId: payment.expenseId, isReversed: false },
    });
    const siblingCorrections = await this.prisma.periodCorrection.findMany({
      where: { referenceType: PAYMENT_CORRECTION, referenceId: { in: siblings.map((p) => p.id) } },
    });
    const paid = siblings.reduce((sum, p) => sum + p.amountMinor, 0n) +
      siblingCorrections.reduce((sum, c) => sum + c.deltaMinor, 0n);
    const posted = siblings.reduce((sum, p) => sum + (p.loanPrincipalMinor ?? 0n), 0n) +
      siblingCorrections.reduce((sum, c) => sum + BigInt(transactionCorrectionDetails(c).principalDeltaMinor), 0n);

    const thisPosted = earlier.reduce(
      (sum, c) => sum + BigInt(transactionCorrectionDetails(c).principalDeltaMinor),
      payment.loanPrincipalMinor ?? 0n,
    );

    const due = payment.expense.finalAmountMinor ?? 0n;
    const paidAfter = paid - currentMinor + correctedMinor;
    const covered = paidAfter >= due;
    let principal: bigint;
    if (requestedPrincipal !== undefined) {
      principal = parseMinorUnits(requestedPrincipal, "loanPrincipalMinor");
    } else if (covered && paid >= due) {
      principal = thisPosted;
    } else if (covered) {
      // Now paid in full: the rest of the scheduled principal is posted, never more than the balance.
      const rest = installment.principalMinor > posted ? installment.principalMinor - posted : 0n;
      const balance = schedule.loan.currentActualBalanceMinor;
      principal = thisPosted + (rest > balance ? balance : rest);
    } else if (correctedMinor === 0n) {
      principal = 0n;
    } else {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "PARTIAL_LOAN_PRINCIPAL_REQUIRED",
        "State the principal part of the corrected payment.",
      );
    }
    if (principal > correctedMinor) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "LOAN_BREAKDOWN_EXCEEDS_PAYMENT", "Principal cannot exceed the payment.");
    }
    const principalDelta = principal - thisPosted;
    if (posted + principalDelta > installment.principalMinor) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "PRINCIPAL_EXCEEDS_SCHEDULED_INSTALLMENT",
        "Principal posted for this installment cannot exceed the scheduled principal.",
      );
    }
    if (principalDelta > schedule.loan.currentActualBalanceMinor) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "PRINCIPAL_EXCEEDS_LOAN_BALANCE", "Principal exceeds the loan balance.");
    }
    const installmentStatus = paidAfter === 0n ? "SCHEDULED" : covered ? "PAID" : "PARTIAL";
    return { principalDelta, loan: { loanId: schedule.loanId, installmentId: installment.id, installmentStatus } };
  }

  private summary(plan: Plan) {
    return {
      mode: plan.mode,
      label: plan.label,
      originalAmountMinor: plan.originalMinor,
      currentAmountMinor: plan.currentMinor,
      correctedAmountMinor: plan.correctedMinor,
      differenceMinor: plan.difference,
      originalDate: plan.originalDate,
      correctedDate: plan.correctedDate,
      originalPeriodKey: plan.sourcePeriod.periodKey,
      affectedPeriodKey: plan.targetPeriod.periodKey,
      effects: plan.effects,
      loanInstallment: Boolean(plan.payment?.expense.loanInstallment),
    };
  }
}

type Plan = Awaited<ReturnType<TransactionCorrectionsService["plan"]>>;
