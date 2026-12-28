import { HttpStatus, Injectable } from "@nestjs/common";
import type { CoverageAttribution, Loan } from "@prisma/client";
import type { AuthContext } from "../../common/decorators";
import { claimFinancialIntent } from "../../common/financial-intent";
import { DomainException } from "../../common/errors";
import { parseMinorUnits } from "../../common/money";
import { assertValidIsoDate, assertValidPeriodKey } from "../../domain/dates";
import { computeGroupPeriodReconciliation } from "../../domain/expenses-and-settlements";
import { loanStateForBalance, PAID_OFF } from "../../domain/loans";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import type {
  ApproveSettlementDto,
  CreateBalanceAdjustmentDto,
  CreateContributionDto,
  CreateCoverageAttributionDto,
  CreateExpensePaymentDto,
  CreateRepaymentPlanDto,
  CreateSettlementDto,
  ReversePaymentDto,
} from "./payments.dto";
import {
  isTransactionCorrection,
  PAYMENT_CORRECTION,
  SETTLEMENT_CORRECTION,
  transactionCorrectionDetails,
} from "./transaction-corrections";
import { paidTotal, postedPrincipal, withCorrections } from "./paid-totals";
import { assertNotPayer } from "./settlement-rules";

export interface ExpensePaymentPosting {
  expense: {
    id: string;
    householdId: string;
    groupId: string;
    periodId: string;
    periodKey: string;
    name: string;
    finalAmountMinor: bigint;
    requiresManualConfirm: boolean;
    loanInstallment: { id: string } | null;
  };
  payer: { id: string; displayName: string };
  amountMinor: bigint;
  paymentDate: string;
  paymentMethodId: string | null;
  notes: string;
  idempotencyKey: string | null;
  /** A null user is the scheduled job. */
  actor: { userId: string | null; name: string };
  isAutoMarked?: boolean;
  creditAsContribution?: boolean;
  loanPrincipalMinor?: bigint | null;
  loanInterestMinor?: bigint | null;
  loanFeeMinor?: bigint | null;
  /** The open month the payment is booked in, when the bill's month is closed. */
  bookedIn?: { id: string; periodKey: string };
}

/** A cover that takes another one back carries that one's id. */
const REVERSED = ":reversed";
const reversalId = (coverId: string) => coverId + REVERSED;
export const reversedCoverId = (id: string) => (id.endsWith(REVERSED) ? id.slice(0, -REVERSED.length) : null);
/** The approved adjustment that stands for a cover from before covers moved the balances. */
export const coverAdjustmentId = (coverId: string, side: "by" | "for") => `cover:${coverId}:${side}`;

/** Whether a closing statement was made after covers began to move the balances. */
export function includesCovers(snapshotJson: string | undefined): boolean {
  try {
    return (JSON.parse(snapshotJson ?? "{}") as { coversInBalances?: unknown }).coversInBalances === true;
  } catch {
    return false;
  }
}

@Injectable()
export class PaymentsService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  // ---- EXPENSE PAYMENTS & REVERSALS ----

  @Atomic
  async recordExpensePayment(
    auth: AuthContext,
    expenseId: string,
    dto: CreateExpensePaymentDto,
    headerIdempotencyKey?: string,
    /** A correction replaces a reviewed payment and may state more than the bill. */
    replacing = false,
  ) {
    assertValidIsoDate(dto.paymentDate, "paymentDate");
    const idempotencyKey = headerIdempotencyKey ?? dto.idempotencyKey ?? null;

    const expense = await this.prisma.expense.findUnique({
      where: { id: expenseId },
      include: {
        period: true,
        group: { select: { id: true, type: true } },
        payments: true,
        loanInstallment: {
          include: { scheduleVersion: { include: { loan: true } } },
        },
      },
    });
    if (!expense || expense.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "EXPENSE_NOT_FOUND", "Expense not found.");
    }
    await this.authz.assertGroupAccess(auth, expense.groupId, "payments", "write");

    const creditAsContribution = Boolean(dto.creditAsContribution);
    if (creditAsContribution) {
      // PD-01: Explicit opt-in requires explicit payer identification AND contributions:write authorization.
      if (!dto.payerParticipantId) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "EXPLICIT_PAYER_REQUIRED",
          "creditAsContribution=true requires an explicit payerParticipantId.",
        );
      }
      await this.authz.assertGroupAccess(auth, expense.groupId, "contributions", "write");
    }
    // Booking a payment for a closed month takes the same right as correcting one.
    if (dto.accountingPeriodKey && expense.period.status !== "OPEN") {
      await this.authz.assertGroupAccess(auth, expense.groupId, "periods", "write");
    }

    await claimFinancialIntent(this.prisma, auth, "expense-payment", idempotencyKey, { expenseId, dto });
    if (idempotencyKey) {
      const existing = await this.prisma.expensePayment.findUnique({
        where: { idempotencyKey }, include: { linkedContribution: true },
      });
      if (existing) {
        if (existing.expenseId !== expenseId || existing.householdId !== auth.householdId ||
            existing.createdByUserId !== auth.userId || existing.paymentDate !== dto.paymentDate ||
            existing.amountMinor !== parseMinorUnits(dto.amountMinor, "amountMinor") ||
            Boolean(existing.linkedContribution) !== creditAsContribution) {
          throw new DomainException(HttpStatus.CONFLICT, "IDEMPOTENCY_KEY_REUSED", "Operation does not match.");
        }
        return existing;
      }
    }

    let bookedIn: { id: string; periodKey: string } | undefined;
    if (expense.period.status === "CLOSED" && dto.accountingPeriodKey) {
      bookedIn = await this.openMonth(auth.householdId, dto.accountingPeriodKey);
    } else if (expense.period.status !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_CLOSED",
        "The bill's month is closed. State the open month the payment is booked in (accountingPeriodKey).",
      );
    } else if (dto.accountingPeriodKey && dto.accountingPeriodKey !== expense.periodKey) {
      throw new DomainException(HttpStatus.CONFLICT, "ACTIVE_PERIOD_CHANGED", "The bill's month is open again. Review and register the payment anew.");
    }
    if (expense.isCancelled) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "EXPENSE_CANCELLED",
        "Cannot record payment on a cancelled expense.",
      );
    }
    if (expense.finalAmountMinor === null) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "AMOUNT_NOT_CONFIRMED",
        "Confirm the final expense amount before recording a payment.",
      );
    }

    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor", { allowZero: false });
    // A closed month's bill is only ever paid up to what is still owed, so that it cannot be paid twice.
    if (bookedIn && !replacing) {
      const owed = expense.finalAmountMinor - paidTotal(await withCorrections(this.prisma, expense.payments));
      if (amountMinor > owed) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "PAYMENT_EXCEEDS_OUTSTANDING",
          "The amount is larger than what is still owed on this bill.",
        );
      }
    }
    const payerId = dto.payerParticipantId ?? auth.participantId;
    const payer = await this.prisma.participant.findUnique({ where: { id: payerId } });
    if (!payer || payer.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "PAYER_NOT_FOUND", "Payer participant not found.");
    }
    if (!replacing) await this.assertGroupParticipants(expense.groupId, [payerId], dto.paymentDate);

    const explicitPrincipal = dto.loanPrincipalMinor
      ? parseMinorUnits(dto.loanPrincipalMinor, "loanPrincipalMinor")
      : null;
    const explicitInterest = dto.loanInterestMinor
      ? parseMinorUnits(dto.loanInterestMinor, "loanInterestMinor")
      : null;
    const explicitFee = dto.loanFeeMinor
      ? parseMinorUnits(dto.loanFeeMinor, "loanFeeMinor")
      : null;

    // PD-03: Component sum must never exceed payment amount, and when all 3 are supplied must equal amountMinor.
    const suppliedSum =
      (explicitPrincipal ?? 0n) + (explicitInterest ?? 0n) + (explicitFee ?? 0n);
    if (suppliedSum > amountMinor) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "LOAN_BREAKDOWN_EXCEEDS_PAYMENT",
        "Sum of supplied loan payment components cannot exceed amountMinor.",
      );
    }
    if (
      explicitPrincipal !== null &&
      explicitInterest !== null &&
      explicitFee !== null &&
      suppliedSum !== amountMinor
    ) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "LOAN_BREAKDOWN_SUM_MISMATCH",
        "Sum of loanPrincipalMinor, loanInterestMinor, and loanFeeMinor must equal amountMinor.",
      );
    }

    return this.postExpensePayment({
      expense: { ...expense, finalAmountMinor: expense.finalAmountMinor },
      payer,
      amountMinor,
      paymentDate: dto.paymentDate,
      paymentMethodId: dto.paymentMethodId ?? expense.paymentMethodId,
      notes: dto.notes?.trim() ?? "",
      idempotencyKey,
      creditAsContribution,
      loanPrincipalMinor: explicitPrincipal,
      loanInterestMinor: explicitInterest,
      loanFeeMinor: explicitFee,
      actor: { userId: auth.userId, name: auth.displayName },
      bookedIn,
    });
  }

  /**
   * The month that new events for a closed month belong to. The caller states it,
   * so that nothing is booked in a month the person did not see. While an old
   * month is reopened nothing is booked from another closed one.
   */
  private async openMonth(householdId: string, statedKey: string) {
    const active = await this.prisma.period.findMany({
      where: { householdId, status: { in: ["OPEN", "FROZEN"] } },
    });
    if (active.some((p) => p.status === "FROZEN")) {
      throw new DomainException(HttpStatus.CONFLICT, "PERIOD_NOT_OPEN", "A closed month is reopened. Close it again first.");
    }
    const open = active.find((p) => p.status === "OPEN");
    if (!open) {
      throw new DomainException(HttpStatus.CONFLICT, "NO_ACTIVE_PERIOD_FOR_PAYMENT", "Open a month before recording the payment.");
    }
    if (open.periodKey !== statedKey) {
      throw new DomainException(HttpStatus.CONFLICT, "ACTIVE_PERIOD_CHANGED", "The open month has changed. Review and register the payment anew.");
    }
    return { id: open.id, periodKey: open.periodKey };
  }

  /**
   * The only path that writes an expense payment: payment, linked contribution,
   * installment principal and status, and the required audit commit together.
   * Callers authorize the actor and check the expense and period state inside
   * the same transaction.
   */
  @Atomic
  async postExpensePayment(posting: ExpensePaymentPosting) {
    const { expense, payer, amountMinor, paymentDate, idempotencyKey, actor } = posting;
    const expenseId = expense.id;
    const explicitPrincipal = posting.loanPrincipalMinor ?? null;
    const installment = expense.loanInstallment;
    const tx = this.prisma;

    // Re-compute paid total & installment principal state inside the transaction (DEF-009b, PD-03)
    const currentPayments = await tx.expensePayment.findMany({
      where: { expenseId, isReversed: false },
    });
    const effective = await withCorrections(tx, currentPayments);
    const nextPaidTotal = paidTotal(effective) + amountMinor;
    const isFullPayment = nextPaidTotal >= expense.finalAmountMinor;
    const alreadyPostedPrincipal = postedPrincipal(effective);

    let principalToPost: bigint | null = null;
    let loanId: string | null = null;
    let installmentNumber = 0;
    if (installment) {
      const freshInstallment = await tx.loanInstallment.findUniqueOrThrow({
        where: { id: installment.id },
        include: { scheduleVersion: { include: { loan: true } } },
      });
      const freshLoan = freshInstallment.scheduleVersion.loan;
      loanId = freshLoan.id;
      installmentNumber = freshInstallment.installmentNumber;
      if (!isFullPayment && explicitPrincipal === null) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "PARTIAL_LOAN_PRINCIPAL_REQUIRED",
          "Partial payment on a loan installment requires explicit loanPrincipalMinor breakdown (PD-03).",
        );
      }
      if (explicitPrincipal !== null) {
        if (explicitPrincipal > freshLoan.currentActualBalanceMinor) {
          throw new DomainException(
            HttpStatus.BAD_REQUEST,
            "PRINCIPAL_EXCEEDS_LOAN_BALANCE",
            "Supplied loanPrincipalMinor exceeds current outstanding loan principal.",
          );
        }
        if (alreadyPostedPrincipal + explicitPrincipal > freshInstallment.principalMinor) {
          throw new DomainException(
            HttpStatus.BAD_REQUEST,
            "PRINCIPAL_EXCEEDS_SCHEDULED_INSTALLMENT",
            "Cumulative principal posted for this installment cannot exceed scheduled installment principal. Use extra-repayments for additional principal reduction (PD-03).",
          );
        }
        principalToPost = explicitPrincipal;
      } else if (isFullPayment && freshInstallment.status !== "PAID") {
        // PD-03: Never auto-apply overpayment excess to principal; post only remaining scheduled principal.
        const remainingScheduledPrincipal =
          freshInstallment.principalMinor > alreadyPostedPrincipal
            ? freshInstallment.principalMinor - alreadyPostedPrincipal
            : 0n;
        principalToPost =
          remainingScheduledPrincipal > freshLoan.currentActualBalanceMinor
            ? freshLoan.currentActualBalanceMinor
            : remainingScheduledPrincipal;
      }
    }

    const payment = await tx.expensePayment.create({
      data: {
        householdId: expense.householdId,
        expenseId,
        payerParticipantId: payer.id,
        payerNameSnapshot: payer.displayName,
        amountMinor,
        paymentDate,
        paymentMethodId: posting.paymentMethodId,
        isAutoMarked: posting.isAutoMarked ?? false,
        loanPrincipalMinor: principalToPost,
        loanInterestMinor: posting.loanInterestMinor ?? null,
        loanFeeMinor: posting.loanFeeMinor ?? null,
        idempotencyKey,
        notes: posting.notes,
        createdByUserId: actor.userId,
        accountingPeriodKey: posting.bookedIn?.periodKey ?? null,
      },
    });

    let linkedContribution = null;
    if (posting.creditAsContribution) {
      linkedContribution = await tx.contribution.create({
        data: {
          householdId: expense.householdId,
          groupId: expense.groupId,
          participantId: payer.id,
          participantNameSnapshot: payer.displayName,
          periodId: posting.bookedIn?.id ?? expense.periodId,
          periodKey: posting.bookedIn?.periodKey ?? expense.periodKey,
          amountMinor,
          contributionDate: paymentDate,
          description: `Linked contribution from payment for ${expense.name}`,
          sourceExpensePaymentId: payment.id,
          idempotencyKey: idempotencyKey ? `linked-contrib:${idempotencyKey}` : null,
          createdByUserId: actor.userId,
        },
      });
    }

    if (installment && loanId) {
      if (principalToPost !== null && principalToPost > 0n) {
        await this.postInstallmentPrincipal({
          loanId,
          expenseId,
          paymentId: payment.id,
          principalMinor: principalToPost,
          eventType: isFullPayment ? "SCHEDULED_PAYMENT" : "PARTIAL_PAYMENT",
          effectiveDate: paymentDate,
          reason: `Installment #${installmentNumber} payment`,
          actor,
        });
      }
      // Status follows the amount paid, also when no principal is due (interest-only).
      await tx.loanInstallment.update({
        where: { id: installment.id },
        data: { status: isFullPayment ? "PAID" : "PARTIAL" },
      });
    }

    if (expense.requiresManualConfirm) {
      await tx.expense.update({
        where: { id: expenseId },
        data: { requiresManualConfirm: false, version: { increment: 1 } },
      });
    }

    const overpaymentMinor =
      nextPaidTotal > expense.finalAmountMinor
        ? nextPaidTotal - expense.finalAmountMinor
        : 0n;

    await this.audit.record({
      householdId: expense.householdId,
      actorUserId: actor.userId,
      actorName: actor.name,
      module: "payments",
      entityType: "expense_payment",
      entityId: payment.id,
      action: posting.isAutoMarked ? "AUTO_PAYMENT" : "CREATE",
      subject: `${expense.name} payment`,
      after: {
        amountMinor: payment.amountMinor,
        payer: payer.displayName,
        paymentDate,
        linkedContributionId: linkedContribution?.id ?? null,
        overpaymentMinor,
        ...(posting.bookedIn ? { billPeriodKey: expense.periodKey, bookedInPeriodKey: posting.bookedIn.periodKey } : {}),
      },
      metadata: {
        groupId: expense.groupId,
        expenseId,
        linkedContributionId: linkedContribution?.id ?? null,
      },
    });

    return {
      ...payment,
      linkedContribution,
      overpaymentMinor,
      ...(overpaymentMinor > 0n && installment
        ? {
            overpaymentNotice:
              "Overpayment was NOT automatically applied to loan principal. Submit POST /api/v1/loans/:id/extra-repayments to reduce principal explicitly (PD-03).",
          }
        : {}),
    };
  }

  private async postInstallmentPrincipal(input: {
    loanId: string;
    expenseId: string;
    paymentId: string;
    principalMinor: bigint;
    eventType: "SCHEDULED_PAYMENT" | "PARTIAL_PAYMENT";
    effectiveDate: string;
    reason: string;
    actor: ExpensePaymentPosting["actor"];
  }) {
    const loan = await this.prisma.loan.findUniqueOrThrow({ where: { id: input.loanId } });
    const nextBalance =
      loan.currentActualBalanceMinor > input.principalMinor
        ? loan.currentActualBalanceMinor - input.principalMinor
        : 0n;
    await this.prisma.loanPrincipalEvent.create({
      data: {
        loanId: loan.id,
        eventType: input.eventType,
        amountMinor: input.principalMinor,
        balanceAfterMinor: nextBalance,
        effectiveDate: input.effectiveDate,
        sourcePaymentId: input.paymentId,
        linkedExpenseId: input.expenseId,
        reason: input.reason,
        createdByUserId: input.actor.userId,
        createdByName: input.actor.name,
      },
    });
    await this.prisma.loan.update({
      where: { id: loan.id },
      data: { currentActualBalanceMinor: nextBalance, ...loanStateForBalance(loan, nextBalance), version: { increment: 1 } },
    });
    await this.recordLoanEnd(loan, nextBalance, input.actor);
  }

  /** A payment that ends a loan, or brings it back, shows in the loan's own history. */
  private async recordLoanEnd(loan: Loan, balanceMinor: bigint, actor: ExpensePaymentPosting["actor"]) {
    const { status } = loanStateForBalance(loan, balanceMinor);
    if (!status) return;
    await this.audit.record({
      householdId: loan.householdId, actorUserId: actor.userId, actorName: actor.name,
      module: "loans", entityType: "loan", entityId: loan.id, action: status === "ACTIVE" ? "REOPEN" : "CLOSE", subject: loan.name,
      reason: status === "ACTIVE" ? null : PAID_OFF, metadata: { groupId: loan.groupId },
    });
  }

  @Atomic
  async reverseExpensePayment(
    auth: AuthContext,
    expenseId: string,
    paymentId: string,
    dto: ReversePaymentDto,
  ) {
    const payment = await this.prisma.expensePayment.findUnique({
      where: { id: paymentId },
      include: {
        expense: {
          include: {
            period: true,
            loanInstallment: { include: { scheduleVersion: { include: { loan: true } } } },
          },
        },
        reversal: true,
        linkedContribution: true,
      },
    });
    if (
      !payment ||
      payment.expenseId !== expenseId ||
      payment.householdId !== auth.householdId
    ) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PAYMENT_NOT_FOUND", "Payment not found.");
    }
    await this.authz.assertGroupAccess(auth, payment.expense.groupId, "payments", "write");
    if (payment.linkedContribution && !payment.linkedContribution.isReversed) {
      await this.authz.assertGroupAccess(auth, payment.expense.groupId, "contributions", "write");
    }

    // A payment belongs to the month it was booked in, which is not always the bill's.
    const bookedStatus = payment.accountingPeriodKey
      ? (await this.prisma.period.findUniqueOrThrow({
          where: { householdId_periodKey: { householdId: auth.householdId, periodKey: payment.accountingPeriodKey } },
        })).status
      : payment.expense.period.status;
    if (payment.accountingPeriodKey) {
      await this.authz.assertGroupAccess(auth, payment.expense.groupId, "periods", "write");
    }
    if (bookedStatus !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_CLOSED",
        "Cannot directly reverse a payment in a closed period.",
      );
    }
    // A reversal on top of a correction would count the difference twice.
    if (await this.prisma.periodCorrection.findFirst({ where: { referenceType: PAYMENT_CORRECTION, referenceId: paymentId } })) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PAYMENT_HAS_CORRECTIONS",
        "This payment has been corrected. Correct it again instead of reversing it.",
      );
    }
    if (payment.isReversed || payment.reversal) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PAYMENT_ALREADY_REVERSED",
        "Payment has already been reversed.",
      );
    }

    const today = await this.store.householdToday(auth.householdId);
    const { reversal: result, reversedContributionId } = await this.store.atomic(
      async (tx) => {
        await tx.expensePayment.update({
          where: { id: paymentId },
          data: { isReversed: true },
        });
        const reversal = await tx.paymentReversal.create({
          data: {
            paymentId,
            reason: dto.reason.trim(),
            reversedByUserId: auth.userId,
            reversedByName: auth.displayName,
          },
        });

        // PD-01: Reversing a payment atomically reverses its linked group contribution.
        let revContribId: string | null = null;
        if (payment.linkedContribution && !payment.linkedContribution.isReversed) {
          await tx.contribution.update({
            where: { id: payment.linkedContribution.id },
            data: { isReversed: true, reversedAt: new Date(), version: { increment: 1 } },
          });
          revContribId = payment.linkedContribution.id;
        }

        const installment = payment.expense.loanInstallment;
        if (installment) {
          const loanId = installment.scheduleVersion.loan.id;
          const restored = payment.loanPrincipalMinor ?? 0n;
          // Restore loan principal if this payment posted principal
          if (restored > 0n) {
            const loan = await tx.loan.findUniqueOrThrow({ where: { id: loanId } });
            const restoredBalance = loan.currentActualBalanceMinor + restored;
            await tx.loanPrincipalEvent.create({
              data: {
                loanId,
                eventType: "RECONCILIATION",
                amountMinor: -restored,
                balanceAfterMinor: restoredBalance,
                effectiveDate: today,
                linkedExpenseId: expenseId,
                reason: `Payment reversal: ${dto.reason.trim()}`,
                createdByUserId: auth.userId,
                createdByName: auth.displayName,
              },
            });
            await tx.loan.update({
              where: { id: loanId },
              data: { currentActualBalanceMinor: restoredBalance, ...loanStateForBalance(loan, restoredBalance), version: { increment: 1 } },
            });
            await this.recordLoanEnd(loan, restoredBalance, { userId: auth.userId, name: auth.displayName });
          }

          // Re-derive installment status based on remaining non-reversed payments
          const remaining = await tx.expensePayment.findMany({
            where: { expenseId, isReversed: false },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          });
          const effective = await withCorrections(tx, remaining);
          const remainingPaid = paidTotal(effective);
          const stillCovered =
            payment.expense.finalAmountMinor !== null &&
            remainingPaid >= payment.expense.finalAmountMinor;

          // PD-03: a fully paid installment has its scheduled principal posted once. If an
          // earlier overpayment now covers it, that payment takes over the principal.
          const holder = remaining.find((p) => p.loanPrincipalMinor === null);
          if (restored > 0n && stillCovered && holder) {
            const posted = postedPrincipal(effective);
            const { currentActualBalanceMinor: balance } = await tx.loan.findUniqueOrThrow({
              where: { id: loanId },
            });
            const due = installment.principalMinor > posted ? installment.principalMinor - posted : 0n;
            const principalMinor = due > balance ? balance : due;
            if (principalMinor > 0n) {
              await tx.expensePayment.update({
                where: { id: holder.id },
                data: { loanPrincipalMinor: principalMinor },
              });
              await this.postInstallmentPrincipal({
                loanId,
                expenseId,
                paymentId: holder.id,
                principalMinor,
                eventType: "SCHEDULED_PAYMENT",
                effectiveDate: holder.paymentDate,
                reason: `Installment #${installment.installmentNumber} payment after reversal`,
                actor: { userId: auth.userId, name: auth.displayName },
              });
            }
          }

          await tx.loanInstallment.update({
            where: { id: installment.id },
            data: { status: remainingPaid === 0n ? "SCHEDULED" : stillCovered ? "PAID" : "PARTIAL" },
          });
        }

        return { reversal, reversedContributionId: revContribId };
      },
    );

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "payments",
      entityType: "payment_reversal",
      entityId: result.id,
      action: "REVERSE",
      subject: `${payment.expense.name} payment reversal`,
      reason: dto.reason.trim(),
      metadata: {
        groupId: payment.expense.groupId,
        paymentId,
        amountMinor: payment.amountMinor,
        reversedContributionId,
      },
    });

    return { ...result, reversedContributionId };
  }

  // ---- CONTRIBUTIONS & COVERAGE ATTRIBUTIONS ----

  async listContributions(
    auth: AuthContext,
    query: { groupId?: string; periodKey?: string },
  ) {
    await this.authz.assertPermission(auth, { module: "contributions", action: "read" });
    const [accessibleGroupIds, formerMemberships] = await Promise.all([
      this.authz.getAccessibleGroupIds(auth, "contributions", "read"),
      this.authz.getFormerGroupMemberships(auth.participantId),
    ]);
    const activeSet = new Set(accessibleGroupIds);
    const allAllowedGroups = [...new Set([...accessibleGroupIds, ...formerMemberships.keys()])];
    if (query.groupId && !allAllowedGroups.includes(query.groupId)) {
      throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group not accessible.");
    }
    const raw = await this.prisma.contribution.findMany({
      where: {
        householdId: auth.householdId,
        groupId: query.groupId ? query.groupId : { in: allAllowedGroups },
        isReversed: false,
        ...(query.periodKey ? { periodKey: query.periodKey } : {}),
      },
      orderBy: { contributionDate: "desc" },
    });
    const items = raw.filter((c) => {
      if (activeSet.has(c.groupId)) return true;
      const former = formerMemberships.get(c.groupId);
      return Boolean(
        former && c.participantId === auth.participantId && c.contributionDate <= former.validTo,
      );
    });
    return { items };
  }

  @Atomic
  async createContribution(
    auth: AuthContext,
    dto: CreateContributionDto,
    headerIdempotencyKey?: string,
  ) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "contributions", "write");
    assertValidPeriodKey(dto.periodKey, "periodKey");
    assertValidIsoDate(dto.contributionDate, "contributionDate");

    const idempotencyKey = headerIdempotencyKey ?? dto.idempotencyKey ?? null;
    await claimFinancialIntent(this.prisma, auth, "contribution", idempotencyKey, dto);
    if (idempotencyKey) {
      const existing = await this.prisma.contribution.findUnique({ where: { idempotencyKey } });
      if (existing) {
        if (existing.createdByUserId !== auth.userId || existing.contributionDate !== dto.contributionDate ||
            existing.amountMinor !== parseMinorUnits(dto.amountMinor, "amountMinor") || existing.participantId !== (dto.participantId ?? auth.participantId) ||
            existing.householdId !== auth.householdId || existing.groupId !== dto.groupId || existing.periodKey !== dto.periodKey) {
          throw new DomainException(HttpStatus.CONFLICT, "IDEMPOTENCY_KEY_REUSED", "Operation does not match.");
        }
        return existing;
      }
    }

    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey: dto.periodKey } },
    });
    if (!period || period.status !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_NOT_OPEN",
        `Period ${dto.periodKey} is not open.`,
      );
    }

    const participantId = dto.participantId ?? auth.participantId;
    const participant = await this.prisma.participant.findUnique({ where: { id: participantId } });
    if (!participant || participant.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "PARTICIPANT_NOT_FOUND", "Participant not found.");
    }
    await this.assertGroupParticipants(dto.groupId, [participantId], dto.contributionDate);

    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor", { allowZero: false });
    const created = await this.prisma.contribution.create({
      data: {
        householdId: auth.householdId,
        groupId: dto.groupId,
        participantId,
        participantNameSnapshot: participant.displayName,
        periodId: period.id,
        periodKey: dto.periodKey,
        amountMinor,
        contributionDate: dto.contributionDate,
        description: dto.description?.trim() ?? "",
        idempotencyKey,
        createdByUserId: auth.userId,
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "contributions",
      entityType: "contribution",
      entityId: created.id,
      action: "CREATE",
      subject: `Contribution by ${participant.displayName} (${dto.periodKey})`,
      after: { amountMinor: created.amountMinor, groupId: dto.groupId },
      metadata: { groupId: dto.groupId },
    });
    return created;
  }

  /** What every cover must satisfy, whether it is recorded now or proposed. */
  async checkCover(householdId: string, dto: CreateCoverageAttributionDto) {
    await this.assertGroupParticipants(dto.groupId, [dto.coveredByParticipantId, dto.coveredForParticipantId]);
    assertValidPeriodKey(dto.periodKey, "periodKey");
    if (dto.coveredByParticipantId === dto.coveredForParticipantId) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "SELF_COVERAGE_INVALID",
        "Coverage attribution must specify two distinct participants.",
      );
    }
    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId, periodKey: dto.periodKey } },
    });
    if (!period || period.status !== "OPEN") {
      throw new DomainException(HttpStatus.CONFLICT, "PERIOD_NOT_OPEN", "Period is not open.");
    }
    if (dto.expenseId) {
      const expense = await this.prisma.expense.findUnique({ where: { id: dto.expenseId }, select: { groupId: true, isCancelled: true } });
      if (!expense || expense.groupId !== dto.groupId || expense.isCancelled) {
        throw new DomainException(HttpStatus.BAD_REQUEST, "COVER_EXPENSE_INVALID", "The bill must belong to the group and not be cancelled.");
      }
    }
    return { period, amountMinor: parseMinorUnits(dto.amountMinor, "amountMinor", { allowZero: false }) };
  }

  /** Moves the balances. Its caller has checked who may do so; the ID makes it happen once. */
  @Atomic
  async postCover(auth: AuthContext, cover: CreateCoverageAttributionDto & { id: string }, posting: { createdByUserId: string; metadata?: Record<string, unknown> }) {
    const { period, amountMinor } = await this.checkCover(auth.householdId, cover);
    const created = await this.prisma.coverageAttribution.create({
      data: {
        id: cover.id,
        householdId: auth.householdId,
        groupId: cover.groupId,
        periodId: period.id,
        periodKey: period.periodKey,
        expenseId: cover.expenseId ?? null,
        coveredByParticipantId: cover.coveredByParticipantId,
        coveredForParticipantId: cover.coveredForParticipantId,
        amountMinor,
        reason: cover.reason?.trim() ?? "",
        createdByUserId: posting.createdByUserId,
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "contributions",
      entityType: "coverage_attribution",
      entityId: created.id,
      action: "CREATE",
      subject: `Funding coverage attribution (${cover.periodKey})`,
      reason: cover.reason ?? null,
      after: created,
      metadata: { groupId: cover.groupId, ...posting.metadata },
    });
    return created;
  }

  /** Takes back a contribution of the open month. A closed month's balance is corrected with an adjustment. */
  @Atomic
  async reverseContribution(auth: AuthContext, id: string, dto: ReversePaymentDto) {
    const existing = await this.prisma.contribution.findUnique({ where: { id }, include: { period: true } });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "CONTRIBUTION_NOT_FOUND", "Contribution not found.");
    }
    await this.authz.assertGroupAccess(auth, existing.groupId, "contributions", "write");
    if (existing.isReversed) throw new DomainException(HttpStatus.CONFLICT, "CONTRIBUTION_ALREADY_REVERSED", "The contribution has already been taken back.");
    if (existing.sourceExpensePaymentId) {
      throw new DomainException(HttpStatus.CONFLICT, "CONTRIBUTION_FROM_PAYMENT", "The contribution belongs to a payment. Reverse the payment instead.");
    }
    if (existing.period.status !== "OPEN") throw new DomainException(HttpStatus.CONFLICT, "PERIOD_NOT_OPEN", "Period is not open.");
    const reversed = await this.prisma.contribution.update({
      where: { id }, data: { isReversed: true, reversedAt: new Date(), version: { increment: 1 } },
    });
    await this.audit.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName,
      module: "contributions", entityType: "contribution", entityId: id, action: "REVERSE",
      subject: `Contribution (${existing.periodKey})`, reason: dto.reason.trim(),
      before: { amountMinor: existing.amountMinor }, metadata: { groupId: existing.groupId },
    });
    return reversed;
  }

  async listCoverage(auth: AuthContext, query: { groupId?: string; periodKey?: string }) {
    await this.authz.assertPermission(auth, { module: "contributions", action: "read" });
    const groupIds = await this.authz.getAccessibleGroupIds(auth, "contributions", "read");
    if (query.groupId && !groupIds.includes(query.groupId)) {
      throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group not accessible.");
    }
    const rows = await this.prisma.coverageAttribution.findMany({
      where: { householdId: auth.householdId, groupId: query.groupId ?? { in: groupIds }, ...(query.periodKey ? { periodKey: query.periodKey } : {}) },
      orderBy: { createdAt: "desc" },
    });
    const reversals = await this.prisma.coverageAttribution.findMany({ where: { id: { in: rows.map((row) => reversalId(row.id)) } }, select: { id: true } });
    const reversed = new Set(reversals.map((row) => row.id));
    return { items: rows.map((row) => ({ ...row, reversesId: reversedCoverId(row.id), isReversed: reversed.has(reversalId(row.id)) })) };
  }

  /** A cover that still stands. Taking it back is proposed and confirmed in CoverProposalsService. */
  async standingCover(auth: AuthContext, coverId: string) {
    const cover = await this.prisma.coverageAttribution.findUnique({ where: { id: coverId }, include: { period: true } });
    if (!cover || cover.householdId !== auth.householdId || reversedCoverId(coverId)) {
      throw new DomainException(HttpStatus.NOT_FOUND, "COVER_NOT_FOUND", "Cover not found.");
    }
    await this.authz.assertGroupAccess(auth, cover.groupId, "contributions", "write");
    if (cover.period.status !== "OPEN") await this.authz.assertGroupAccess(auth, cover.groupId, "periods", "write");
    if (await this.isReversed(coverId)) throw new DomainException(HttpStatus.CONFLICT, "COVER_ALREADY_REVERSED", "The cover has already been taken back.");
    return cover;
  }

  async isReversed(coverId: string): Promise<boolean> {
    return (await this.prisma.coverageAttribution.findUnique({ where: { id: reversalId(coverId) }, select: { id: true } })) !== null;
  }

  /**
   * What `for` owes `by` in a group, and has to their credit with them, in the given month. Negative
   * amounts go the other way. `without` leaves a cover out as if it were already taken back.
   */
  async positionBetween(people: { householdId: string; groupId: string; by: string; for: string }, periodKey: string, without?: CoverageAttribution) {
    const reversal = without && { ...without, id: reversalId(without.id), periodKey, coveredByParticipantId: without.coveredForParticipantId, coveredForParticipantId: without.coveredByParticipantId };
    const { peerDebts, settlementCredits } = await this.computeGroupReconciliationInternal(people.householdId, people.groupId, periodKey, reversal);
    const debt = (from: string, to: string) => peerDebts.find((d) => d.fromParticipantId === from && d.toParticipantId === to)?.amountMinor ?? 0n;
    const credit = (of: string, withWhom: string) => settlementCredits.find((c) => c.participantId === of && c.withParticipantId === withWhom)?.amountMinor ?? 0n;
    return { debtMinor: debt(people.for, people.by) - debt(people.by, people.for), creditMinor: credit(people.for, people.by) - credit(people.by, people.for) };
  }

  /**
   * Takes a cover back with an opposite one in the open month, so that a closed month keeps its
   * statement. What has been repaid already becomes a credit for the one who paid it. Its caller has
   * both people's confirmation; the ID follows from the cover, so it happens once.
   */
  @Atomic
  async postCoverReversal(auth: AuthContext, cover: CoverageAttribution, posting: { period: { id: string; periodKey: string }; reason: string; createdByUserId: string; metadata: Record<string, unknown> }) {
    const reversal = await this.prisma.coverageAttribution.create({
      data: {
        id: reversalId(cover.id), householdId: cover.householdId, groupId: cover.groupId, periodId: posting.period.id, periodKey: posting.period.periodKey,
        expenseId: cover.expenseId, coveredByParticipantId: cover.coveredForParticipantId, coveredForParticipantId: cover.coveredByParticipantId,
        amountMinor: cover.amountMinor, reason: posting.reason, createdByUserId: posting.createdByUserId,
      },
    });
    await this.audit.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName,
      module: "contributions", entityType: "coverage_attribution", entityId: cover.id, action: "REVERSE",
      subject: `Funding coverage attribution (${cover.periodKey})`, reason: posting.reason,
      after: { amountMinor: cover.amountMinor, bookedInPeriodKey: posting.period.periodKey }, metadata: { groupId: cover.groupId, reversalId: reversal.id, ...posting.metadata },
    });
    return reversal;
  }

  /**
   * Which covers a month's balances account for. Months closed by earlier versions did not move
   * covers between the balances; their statements stay as they were, and an approved balance
   * adjustment takes the place of the move. See docs/backend/group-accounting.md.
   */
  async coversMovingBalance(covers: Array<{ id: string; periodKey: string; householdId: string }>): Promise<Set<string>> {
    if (!covers.length) return new Set();
    const originals = await this.prisma.coverageAttribution.findMany({
      where: { id: { in: covers.map((cover) => reversedCoverId(cover.id)).filter((id): id is string => id !== null) } },
    });
    const all = [...covers, ...originals];
    const periods = await this.prisma.period.findMany({
      where: { householdId: covers[0]!.householdId, periodKey: { in: [...new Set(all.map((cover) => cover.periodKey))] } },
      include: { revisions: { orderBy: { revisionNumber: "desc" }, take: 1, select: { snapshotJson: true } } },
    });
    const included = new Set(periods.filter((period) => period.status !== "CLOSED" || includesCovers(period.revisions[0]?.snapshotJson)).map((period) => period.periodKey));
    const adjusted = new Set((await this.prisma.balanceAdjustment.findMany({
      where: { id: { in: all.map((cover) => coverAdjustmentId(cover.id, "for")) } }, select: { id: true },
    })).map((row) => row.id));
    const isAdjusted = (id: string) => adjusted.has(coverAdjustmentId(id, "for"));
    return new Set(covers.filter((cover) => {
      const original = originals.find((row) => row.id === reversedCoverId(cover.id));
      if (original) return included.has(cover.periodKey) && (isAdjusted(original.id) || included.has(original.periodKey));
      return included.has(cover.periodKey) && !isAdjusted(cover.id);
    }).map((cover) => cover.id));
  }

  /** Covers that no balance accounts for, because their month was closed before covers moved the balances. */
  async coversOutsideBalances(householdId: string, groupIds: string[]) {
    const rows = await this.prisma.coverageAttribution.findMany({
      where: { householdId, groupId: { in: groupIds }, period: { status: "CLOSED" } }, orderBy: { createdAt: "asc" },
    });
    const originals = rows.filter((row) => reversedCoverId(row.id) === null);
    const [moving, handled, reversed] = await Promise.all([
      this.coversMovingBalance(originals),
      this.prisma.balanceAdjustment.findMany({ where: { id: { in: originals.map((row) => coverAdjustmentId(row.id, "for")) } }, select: { id: true } }),
      this.prisma.coverageAttribution.findMany({ where: { id: { in: originals.map((row) => reversalId(row.id)) } }, select: { id: true } }),
    ]);
    const done = new Set([...handled, ...reversed].map((row) => row.id));
    return originals.filter((row) => !moving.has(row.id) && !done.has(coverAdjustmentId(row.id, "for")) && !done.has(reversalId(row.id)));
  }

  /** Lets the open month's balances account for such a cover. The closed month keeps its statement. */
  async adjustForCover(auth: AuthContext, coverId: string, period: { id: string; periodKey: string }, reason: string) {
    const cover = await this.prisma.coverageAttribution.findUniqueOrThrow({ where: { id: coverId } });
    const before = await this.computeGroupReconciliationInternal(auth.householdId, cover.groupId, period.periodKey);
    const rows = [];
    for (const [side, participantId, adjustmentMinor] of [
      ["by", cover.coveredByParticipantId, -cover.amountMinor], ["for", cover.coveredForParticipantId, cover.amountMinor],
    ] as const) {
      const previousBalanceMinor = before.participantBalances.find((b) => b.participantId === participantId)?.closingBalanceMinor ?? 0n;
      rows.push(await this.prisma.balanceAdjustment.create({
        data: {
          id: coverAdjustmentId(coverId, side), householdId: auth.householdId, groupId: cover.groupId, participantId,
          periodId: period.id, periodKey: period.periodKey, previousBalanceMinor, adjustmentMinor, newBalanceMinor: previousBalanceMinor + adjustmentMinor,
          reason, createdByUserId: auth.userId, createdByName: auth.displayName,
        },
      }));
    }
    return rows;
  }

  // ---- SETTLEMENTS (FR-042) ----

  async listSettlements(
    auth: AuthContext,
    query: { groupId?: string; periodKey?: string; status?: string },
  ) {
    await this.authz.assertPermission(auth, { module: "settlements", action: "read" });
    const [accessibleGroupIds, formerMemberships] = await Promise.all([
      this.authz.getAccessibleGroupIds(auth, "settlements", "read"),
      this.authz.getFormerGroupMemberships(auth.participantId),
    ]);
    const activeSet = new Set(accessibleGroupIds);
    const allAllowedGroups = [...new Set([...accessibleGroupIds, ...formerMemberships.keys()])];
    if (query.groupId && !allAllowedGroups.includes(query.groupId)) {
      throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group not accessible.");
    }
    const raw = await this.prisma.settlement.findMany({
      where: {
        householdId: auth.householdId,
        groupId: query.groupId ? query.groupId : { in: allAllowedGroups },
        ...(query.periodKey ? { periodKey: query.periodKey } : {}),
        ...(query.status ? { status: query.status.toUpperCase() } : {}),
      },
      orderBy: { settlementDate: "desc" },
    });
    const items = raw.filter((s) => {
      if (activeSet.has(s.groupId)) return true;
      const former = formerMemberships.get(s.groupId);
      return Boolean(
        former &&
          s.settlementDate <= former.validTo &&
          (s.fromParticipantId === auth.participantId || s.toParticipantId === auth.participantId),
      );
    });
    return { items };
  }

  @Atomic
  async createSettlement(
    auth: AuthContext,
    dto: CreateSettlementDto,
    headerIdempotencyKey?: string,
  ) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "settlements", "write");
    assertValidPeriodKey(dto.periodKey, "periodKey");
    assertValidIsoDate(dto.settlementDate, "settlementDate");
    if (dto.fromParticipantId === dto.toParticipantId) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "SELF_SETTLEMENT_INVALID",
        "Settlement sender and receiver must be distinct participants.",
      );
    }

    const idempotencyKey = headerIdempotencyKey ?? dto.idempotencyKey ?? null;
    await claimFinancialIntent(this.prisma, auth, "settlement", idempotencyKey, dto);
    if (idempotencyKey) {
      const existing = await this.prisma.settlement.findUnique({ where: { idempotencyKey } });
      if (existing) {
        if (existing.createdByUserId !== auth.userId || existing.settlementDate !== dto.settlementDate ||
            existing.amountMinor !== parseMinorUnits(dto.amountMinor, "amountMinor") || existing.fromParticipantId !== dto.fromParticipantId || existing.toParticipantId !== dto.toParticipantId ||
            existing.householdId !== auth.householdId || existing.groupId !== dto.groupId || existing.periodKey !== dto.periodKey) {
          throw new DomainException(HttpStatus.CONFLICT, "IDEMPOTENCY_KEY_REUSED", "Operation does not match.");
        }
        return existing;
      }
    }

    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey: dto.periodKey } },
    });
    if (!period || period.status !== "OPEN") {
      throw new DomainException(HttpStatus.CONFLICT, "PERIOD_NOT_OPEN", "Period is not open.");
    }

    const [fromP, toP] = await Promise.all([
      this.prisma.participant.findUnique({ where: { id: dto.fromParticipantId } }),
      this.prisma.participant.findUnique({
        where: { id: dto.toParticipantId },
        include: { user: true },
      }),
    ]);
    if (!fromP || !toP || fromP.householdId !== auth.householdId || toP.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "PARTICIPANT_NOT_FOUND", "Participant not found.");
    }

    await this.assertGroupParticipants(dto.groupId, [fromP.id, toP.id]);

    // FR-042: Receiver-initiated settlements auto-confirm; sender-initiated remain PENDING until receiver confirms.
    const isReceiverInitiated = dto.toParticipantId === auth.participantId;
    const initiatedByRole = isReceiverInitiated
      ? "RECEIVER"
      : dto.fromParticipantId === auth.participantId
        ? "SENDER"
        : "PROXY";
    const status = isReceiverInitiated ? "CONFIRMED" : "PENDING";
    const now = new Date();

    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor", { allowZero: false });
    const created = await this.prisma.settlement.create({
      data: {
        householdId: auth.householdId,
        groupId: dto.groupId,
        periodId: period.id,
        periodKey: dto.periodKey,
        fromParticipantId: fromP.id,
        fromNameSnapshot: fromP.displayName,
        toParticipantId: toP.id,
        toNameSnapshot: toP.displayName,
        amountMinor,
        settlementDate: dto.settlementDate,
        description: dto.description?.trim() ?? "",
        initiatedByRole,
        status,
        approvedByUserId: isReceiverInitiated ? auth.userId : null,
        approvedByName: isReceiverInitiated ? auth.displayName : null,
        approvedAt: isReceiverInitiated ? now : null,
        idempotencyKey,
        createdByUserId: auth.userId,
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "settlements",
      entityType: "settlement",
      entityId: created.id,
      action: isReceiverInitiated ? "CREATE_AUTO_CONFIRMED" : "CREATE_PENDING",
      subject: `${fromP.displayName} → ${toP.displayName}`,
      after: { amountMinor: created.amountMinor, status: created.status },
      metadata: { groupId: dto.groupId },
    });
    return created;
  }

  @Atomic
  async reviewSettlement(
    auth: AuthContext,
    settlementId: string,
    decision: "CONFIRMED" | "REJECTED",
    dto: ApproveSettlementDto,
  ) {
    const settlement = await this.prisma.settlement.findUnique({
      where: { id: settlementId },
      include: {
        period: true,
        toParticipant: { include: { user: true } },
      },
    });
    if (!settlement || settlement.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "SETTLEMENT_NOT_FOUND", "Settlement not found.");
    }
    await this.authz.assertGroupAccess(auth, settlement.groupId, "settlements", "write");
    // A settlement still pending when its month closed is booked where it is confirmed.
    let bookedIn: { id: string; periodKey: string } | undefined;
    if (settlement.period.status === "CLOSED" && dto.accountingPeriodKey) {
      await this.authz.assertGroupAccess(auth, settlement.groupId, "periods", "write");
      if (decision === "CONFIRMED") bookedIn = await this.openMonth(auth.householdId, dto.accountingPeriodKey);
    } else if (settlement.period.status !== "OPEN") {
      throw new DomainException(HttpStatus.CONFLICT, "PERIOD_CLOSED", "Period is not open.");
    }
    if (settlement.status !== "PENDING") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "SETTLEMENT_NOT_PENDING",
        `Settlement is already ${settlement.status}.`,
      );
    }

    // Calling it off moves nothing, so whoever paid may still do that where a proxy may.
    if (decision === "CONFIRMED") assertNotPayer(auth, settlement);
    const isRecipient = settlement.toParticipantId === auth.participantId;
    const recipientHasLogin = Boolean(settlement.toParticipant.user?.isActive);

    // FR-042: Only recipient can confirm — OR an authorized proxy, never the payer, with explicit reason for non-login recipient
    if (!isRecipient) {
      if (recipientHasLogin) {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          "RECIPIENT_CONFIRMATION_REQUIRED",
          "Only the receiving participant may confirm or reject this settlement.",
        );
      }
      if (!auth.isAdmin) {
        const mgr = await this.prisma.groupMembership.findUnique({
          where: {
            groupId_participantId: {
              groupId: settlement.groupId,
              participantId: auth.participantId,
            },
          },
        });
        if (!mgr || mgr.role !== "MANAGER" || mgr.status !== "ACTIVE") {
          throw new DomainException(
            HttpStatus.FORBIDDEN,
            "PROXY_APPROVAL_FORBIDDEN",
            "Proxy approval for a non-login participant requires Administrator or Group Manager role.",
          );
        }
      }
      if (!dto.reason || dto.reason.trim().length < 3) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "PROXY_REASON_REQUIRED",
          "Proxy approval for a non-login participant requires an explicit reason.",
        );
      }
    }

    const updated = await this.prisma.settlement.update({
      where: { id: settlementId },
      data: {
        status: decision,
        approvedByUserId: auth.userId,
        approvedByName: auth.displayName,
        approvalReason: dto.reason?.trim() ?? (isRecipient ? "Confirmed by recipient" : null),
        approvedAt: new Date(),
        version: { increment: 1 },
        ...(bookedIn ? { periodId: bookedIn.id, periodKey: bookedIn.periodKey } : {}),
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "settlements",
      entityType: "settlement",
      entityId: settlementId,
      action: decision === "CONFIRMED" ? "APPROVE" : "REJECT",
      subject: `${settlement.fromNameSnapshot} → ${settlement.toNameSnapshot}`,
      reason: updated.approvalReason,
      metadata: {
        groupId: settlement.groupId,
        proxyApproval: !isRecipient,
        ...(bookedIn ? { originalPeriodKey: settlement.periodKey, bookedInPeriodKey: bookedIn.periodKey } : {}),
      },
    });
    return updated;
  }

  // ---- BALANCE ADJUSTMENTS & REPAYMENT PLANS ----

  /**
   * Money in a group concerns only people who belong, or have belonged, to it. With a date, they
   * must still have belonged to it then: whoever left pays old debts, but not new bills (IPA-18).
   */
  private async assertGroupParticipants(groupId: string, participantIds: string[], onDate?: string) {
    const [group, memberships] = await Promise.all([
      this.prisma.financialGroup.findUniqueOrThrow({ where: { id: groupId }, select: { ownerParticipantId: true } }),
      this.prisma.groupMembership.findMany({ where: { groupId, participantId: { in: participantIds } }, select: { participantId: true, status: true, validTo: true } }),
    ]);
    const known = new Set([group.ownerParticipantId, ...memberships
      .filter((m) => !onDate || m.status === "ACTIVE" || (m.validTo !== null && onDate <= m.validTo)).map((m) => m.participantId)]);
    if (participantIds.some((id) => !known.has(id))) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "PARTICIPANT_NOT_IN_GROUP", "Every participant must belong to the group.");
    }
  }

  @Atomic
  async createBalanceAdjustment(auth: AuthContext, dto: CreateBalanceAdjustmentDto, key?: string) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "settlements", "write");
    const intent = await claimFinancialIntent(this.prisma, auth, "balance-adjustment", key, dto);
    if (intent.replay) return this.prisma.balanceAdjustment.findUniqueOrThrow({ where: { id: intent.id } });
    await this.assertGroupParticipants(dto.groupId, [dto.participantId]);
    assertValidPeriodKey(dto.periodKey, "periodKey");
    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey: dto.periodKey } },
    });
    if (!period || period.status !== "OPEN") {
      throw new DomainException(HttpStatus.CONFLICT, "PERIOD_NOT_OPEN", "Period is not open.");
    }

    const currentRecon = await this.computeGroupReconciliationInternal(
      auth.householdId,
      dto.groupId,
      dto.periodKey,
    );
    const prev =
      currentRecon.participantBalances.find((b) => b.participantId === dto.participantId)
        ?.closingBalanceMinor ?? 0n;
    const delta = parseMinorUnits(dto.adjustmentMinor, "adjustmentMinor", {
      allowNegative: true,
      allowZero: false,
    });
    const next = prev + delta;

    const adj = await this.prisma.balanceAdjustment.create({
      data: {
        id: intent.id,
        householdId: auth.householdId,
        groupId: dto.groupId,
        participantId: dto.participantId,
        periodId: period.id,
        periodKey: dto.periodKey,
        previousBalanceMinor: prev,
        adjustmentMinor: delta,
        newBalanceMinor: next,
        reason: dto.reason.trim(),
        createdByUserId: auth.userId,
        createdByName: auth.displayName,
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "settlements",
      entityType: "balance_adjustment",
      entityId: adj.id,
      action: "CREATE",
      subject: `Manual balance adjustment (${dto.periodKey})`,
      reason: dto.reason.trim(),
      before: { balanceMinor: prev },
      after: { balanceMinor: next, adjustmentMinor: delta },
      metadata: { groupId: dto.groupId },
    });
    return adj;
  }

  @Atomic
  async createRepaymentPlan(auth: AuthContext, dto: CreateRepaymentPlanDto, key?: string) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "settlements", "write");
    const intent = await claimFinancialIntent(this.prisma, auth, "repayment-plan", key, dto);
    if (intent.replay) return this.prisma.repaymentPlan.findUniqueOrThrow({ where: { id: intent.id } });
    await this.assertGroupParticipants(dto.groupId, [dto.fromParticipantId, dto.toParticipantId]);
    assertValidPeriodKey(dto.startPeriodKey, "startPeriodKey");
    const total = parseMinorUnits(dto.totalAmountMinor, "totalAmountMinor", { allowZero: false });
    const monthly = parseMinorUnits(dto.monthlyAmountMinor, "monthlyAmountMinor", { allowZero: false });

    const plan = await this.prisma.repaymentPlan.create({
      data: {
        id: intent.id,
        householdId: auth.householdId,
        groupId: dto.groupId,
        fromParticipantId: dto.fromParticipantId,
        toParticipantId: dto.toParticipantId,
        totalAmountMinor: total,
        monthlyAmountMinor: monthly,
        remainingMinor: total,
        startPeriodKey: dto.startPeriodKey,
        description: dto.description?.trim() ?? "",
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "settlements",
      entityType: "repayment_plan",
      entityId: plan.id,
      action: "CREATE",
      subject: `Repayment plan from ${plan.startPeriodKey}`,
      metadata: { groupId: plan.groupId },
    });
    return plan;
  }

  async listRepaymentPlans(auth: AuthContext, groupId?: string) {
    const accessibleGroupIds = await this.authz.getAccessibleGroupIds(auth, "settlements", "read");
    if (groupId && !accessibleGroupIds.includes(groupId)) {
      throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group not accessible.");
    }
    const items = await this.prisma.repaymentPlan.findMany({
      where: {
        householdId: auth.householdId,
        groupId: groupId ? groupId : { in: accessibleGroupIds },
      },
      orderBy: { createdAt: "desc" },
    });
    return { items };
  }

  // ---- GROUP PERIOD RECONCILIATION ----

  /**
   * A debt between two people stays until it is settled, also when its month is
   * closed. It is read from the records themselves, so earlier statements are
   * never rewritten and older months need no conversion.
   */
  private async peerDebtsBefore(householdId: string, groupId: string, periodKey: string) {
    const earlier = { householdId, groupId, periodKey: { lt: periodKey } };
    const [coverages, settlements, corrections] = await Promise.all([
      this.prisma.coverageAttribution.findMany({ where: earlier }),
      this.prisma.settlement.findMany({ where: { ...earlier, status: "CONFIRMED" } }),
      this.prisma.periodCorrection.findMany({
        where: {
          referenceType: SETTLEMENT_CORRECTION,
          groupId,
          isAppliedToReconciliation: true,
          targetPeriod: { householdId, periodKey: { lt: periodKey } },
        },
      }),
    ]);
    return [
      ...coverages.map((c) => ({
        kind: "COVER" as const,
        fromParticipantId: c.coveredForParticipantId,
        toParticipantId: c.coveredByParticipantId,
        amountMinor: c.amountMinor,
      })),
      ...settlements.map((s) => ({
        kind: "SETTLEMENT" as const,
        fromParticipantId: s.fromParticipantId,
        toParticipantId: s.toParticipantId,
        amountMinor: s.amountMinor,
      })),
      ...corrections.map((c) => {
        const details = transactionCorrectionDetails(c);
        return {
          kind: "SETTLEMENT" as const,
          fromParticipantId: details.fromParticipantId!,
          toParticipantId: details.toParticipantId!,
          amountMinor: c.deltaMinor,
        };
      }),
    ];
  }

  async computeGroupReconciliationInternal(
    householdId: string,
    groupId: string,
    periodKey: string,
    /** A cover counted as if it were already recorded, to show what it would change. */
    supposed?: CoverageAttribution,
  ) {
    const [
      group,
      expenses,
      contributions,
      recordedCovers,
      settlements,
      adjustments,
      priorPeriods,
      currentPeriod,
    ] = await Promise.all([
      this.prisma.financialGroup.findUniqueOrThrow({
        where: { id: groupId },
        include: { memberships: true },
      }),
      this.prisma.expense.findMany({
        where: { householdId, groupId, periodKey, isCancelled: false },
        include: { allocations: true, payments: true },
      }),
      this.prisma.contribution.findMany({
        where: { householdId, groupId, periodKey, isReversed: false },
      }),
      this.prisma.coverageAttribution.findMany({
        where: { householdId, groupId, periodKey },
      }),
      this.prisma.settlement.findMany({
        where: { householdId, groupId, periodKey, status: "CONFIRMED" },
      }),
      this.prisma.balanceAdjustment.findMany({
        where: { householdId, groupId, periodKey },
      }),
      // Derive opening carry-forward balances from latest closed revision of prior period
      this.prisma.period.findMany({
        where: { householdId, periodKey: { lt: periodKey }, status: "CLOSED" },
        orderBy: { periodKey: "desc" },
        take: 1,
        include: {
          revisions: { orderBy: { revisionNumber: "desc" }, take: 1 },
        },
      }),
      this.prisma.period.findUnique({
        where: { householdId_periodKey: { householdId, periodKey } },
        select: { id: true },
      }),
    ]);

    const appliedCorrections = currentPeriod
      ? await this.prisma.periodCorrection.findMany({
          where: {
            targetActivePeriodId: currentPeriod.id,
            groupId,
            isAppliedToReconciliation: true,
          },
        })
      : [];

    const openingBalancesByParticipant: Record<string, bigint> = Object.create(null);
    const prior = priorPeriods[0];
    const revision = prior?.revisions[0];
    // A newly created group has no closing balance in an older revision.
    // Historical groups must not silently lose carry-forward on malformed data.
    const priorBoundary = revision?.createdAt ?? prior?.closedAt;
    if (prior && (!priorBoundary || group.createdAt <= priorBoundary)) {
      try {
        if (!revision) throw new Error("Missing revision.");
        const snap = JSON.parse(revision.snapshotJson) as {
          groups?: Record<string, { closingBalances?: unknown }>;
          periodKey?: string;
        } | null;
        const balances = snap?.groups?.[groupId]?.closingBalances;
        if (snap?.periodKey !== prior.periodKey || !balances ||
            typeof balances !== "object" || Array.isArray(balances)) {
          throw new Error("Invalid closing balances.");
        }
        for (const [pid, value] of Object.entries(balances)) {
          if (!pid || typeof value !== "string" || !/^-?\d+$/.test(value)) {
            throw new Error("Invalid participant balance.");
          }
          openingBalancesByParticipant[pid] = BigInt(value);
        }
      } catch {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "HISTORICAL_BALANCE_UNAVAILABLE",
          "A historical balance is missing or invalid. Verify the prior revision before continuing.",
        );
      }
    }

    const participantSet = new Set<string>(group.memberships.map((m) => m.participantId));
    const sharesByParticipant: Record<string, bigint> = {};
    let totalExpensesPaidMinor = 0n;
    let totalOverpaymentsMinor = 0n;

    // Payments for earlier months' bills that are booked in this one.
    const late = await this.prisma.expensePayment.findMany({
      where: { householdId, accountingPeriodKey: periodKey, isReversed: false, expense: { groupId, isCancelled: false } },
    });
    for (const p of late) totalExpensesPaidMinor += p.amountMinor;

    for (const exp of expenses) {
      for (const alloc of exp.allocations) {
        participantSet.add(alloc.participantId);
        sharesByParticipant[alloc.participantId] =
          (sharesByParticipant[alloc.participantId] ?? 0n) + alloc.shareMinor;
      }
      let expPaid = 0n;
      for (const p of exp.payments) {
        // A payment booked in a later month is counted there, not here.
        if (!p.isReversed && !p.accountingPeriodKey) {
          totalExpensesPaidMinor += p.amountMinor;
          expPaid += p.amountMinor;
        }
      }
      if (exp.finalAmountMinor !== null && expPaid > exp.finalAmountMinor) {
        totalOverpaymentsMinor += expPaid - exp.finalAmountMinor;
      }
    }

    // PD-06: Apply persisted post-close correction participant deltas once to this period's reconciliation.
    const correctionsByParticipant: Record<string, bigint> = {};
    const settlementCorrections: Array<{ fromParticipantId: string; toParticipantId: string; amountMinor: bigint }> = [];
    const contributionCorrections: Array<{ participantId: string; amountMinor: bigint }> = [];
    for (const corr of appliedCorrections) {
      if (isTransactionCorrection(corr.referenceType)) {
        const details = transactionCorrectionDetails(corr);
        if (corr.referenceType === SETTLEMENT_CORRECTION) {
          settlementCorrections.push({
            fromParticipantId: details.fromParticipantId!,
            toParticipantId: details.toParticipantId!,
            amountMinor: corr.deltaMinor,
          });
        } else {
          totalExpensesPaidMinor += corr.deltaMinor;
          if (details.contributionParticipantId) {
            contributionCorrections.push({ participantId: details.contributionParticipantId, amountMinor: corr.deltaMinor });
          }
        }
        continue;
      }
      if (corr.allocationSharesJson) {
        try {
          const shares = JSON.parse(corr.allocationSharesJson) as Array<{
            participantId: string;
            deltaMinor: string;
          }>;
          for (const s of shares) {
            participantSet.add(s.participantId);
            correctionsByParticipant[s.participantId] =
              (correctionsByParticipant[s.participantId] ?? 0n) + BigInt(s.deltaMinor);
          }
        } catch {
          // Ignore malformed JSON safely
        }
      } else if (corr.participantId) {
        participantSet.add(corr.participantId);
        correctionsByParticipant[corr.participantId] =
          (correctionsByParticipant[corr.participantId] ?? 0n) + corr.deltaMinor;
      }
    }

    const contributionsByParticipant: Record<string, bigint> = {};
    for (const c of [...contributions, ...contributionCorrections]) {
      participantSet.add(c.participantId);
      contributionsByParticipant[c.participantId] =
        (contributionsByParticipant[c.participantId] ?? 0n) + c.amountMinor;
    }

    const adjustmentsByParticipant: Record<string, bigint> = {};
    for (const a of adjustments) {
      participantSet.add(a.participantId);
      adjustmentsByParticipant[a.participantId] =
        (adjustmentsByParticipant[a.participantId] ?? 0n) + a.adjustmentMinor;
    }

    const coverages = supposed ? [...recordedCovers, supposed] : recordedCovers;
    const moving = await this.coversMovingBalance(coverages);
    return computeGroupPeriodReconciliation({
      carriedPeerDebts: await this.peerDebtsBefore(householdId, groupId, periodKey),
      participantIds: [...participantSet],
      openingBalancesByParticipant,
      sharesByParticipant,
      correctionsByParticipant,
      contributionsByParticipant,
      adjustmentsByParticipant,
      totalExpensesPaidMinor,
      totalOverpaymentsMinor,
      coverageAttributions: coverages.map((c) => ({
        movesBalance: moving.has(c.id),
        coveredByParticipantId: c.coveredByParticipantId,
        coveredForParticipantId: c.coveredForParticipantId,
        amountMinor: c.amountMinor,
      })),
      confirmedSettlements: [...settlements, ...settlementCorrections].map((s) => ({
        fromParticipantId: s.fromParticipantId,
        toParticipantId: s.toParticipantId,
        amountMinor: s.amountMinor,
      })),
    });
  }

  async getGroupReconciliation(auth: AuthContext, groupId: string, periodKey: string) {
    await this.authz.assertGroupAccess(auth, groupId, "settlements", "read");
    assertValidPeriodKey(periodKey, "periodKey");
    return this.computeGroupReconciliationInternal(auth.householdId, groupId, periodKey);
  }
}
