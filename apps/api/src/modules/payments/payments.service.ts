import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { parseMinorUnits } from "../../common/money";
import { assertValidIsoDate, assertValidPeriodKey } from "../../domain/dates";
import { computeGroupPeriodReconciliation } from "../../domain/expenses-and-settlements";
import { PrismaService } from "../../prisma/prisma.service";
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

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  // ---- EXPENSE PAYMENTS & REVERSALS ----

  async recordExpensePayment(
    auth: AuthContext,
    expenseId: string,
    dto: CreateExpensePaymentDto,
    headerIdempotencyKey?: string,
  ) {
    assertValidIsoDate(dto.paymentDate, "paymentDate");
    const idempotencyKey = headerIdempotencyKey ?? dto.idempotencyKey ?? null;

    if (idempotencyKey) {
      const existing = await this.prisma.expensePayment.findUnique({
        where: { idempotencyKey },
      });
      if (existing) {
        if (existing.expenseId !== expenseId || existing.householdId !== auth.householdId) {
          throw new DomainException(
            HttpStatus.CONFLICT,
            "IDEMPOTENCY_KEY_REUSED",
            "Idempotency key already used for a different payment.",
          );
        }
        return existing;
      }
    }

    const expense = await this.prisma.expense.findUnique({
      where: { id: expenseId },
      include: {
        period: true,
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

    if (expense.period.status !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_CLOSED",
        "Cannot record a payment directly on a closed-period expense. Use a post-close correction.",
      );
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
    const payerId = dto.payerParticipantId ?? auth.participantId;
    const payer = await this.prisma.participant.findUnique({ where: { id: payerId } });
    if (!payer || payer.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "PAYER_NOT_FOUND", "Payer participant not found.");
    }

    const explicitPrincipal = dto.loanPrincipalMinor
      ? parseMinorUnits(dto.loanPrincipalMinor, "loanPrincipalMinor")
      : null;
    const explicitInterest = dto.loanInterestMinor
      ? parseMinorUnits(dto.loanInterestMinor, "loanInterestMinor")
      : null;
    const explicitFee = dto.loanFeeMinor
      ? parseMinorUnits(dto.loanFeeMinor, "loanFeeMinor")
      : null;

    if (
      explicitPrincipal !== null &&
      explicitInterest !== null &&
      explicitFee !== null &&
      explicitPrincipal + explicitInterest + explicitFee !== amountMinor
    ) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "LOAN_BREAKDOWN_SUM_MISMATCH",
        "Sum of loanPrincipalMinor, loanInterestMinor, and loanFeeMinor must equal amountMinor.",
      );
    }

    const installment = expense.loanInstallment;

    const created = await this.prisma.$transaction(async (tx) => {
      // Re-compute paid total & installment principal state atomically inside transaction (DEF-009b)
      const currentPayments = await tx.expensePayment.findMany({
        where: { expenseId, isReversed: false },
      });
      const currentPaid = currentPayments.reduce((s, p) => s + p.amountMinor, 0n);
      const nextPaidTotal = currentPaid + amountMinor;

      let principalToPost: bigint | null = null;
      if (installment) {
        const freshInstallment = await tx.loanInstallment.findUniqueOrThrow({
          where: { id: installment.id },
          include: { scheduleVersion: { include: { loan: true } } },
        });
        const isFullPayment = nextPaidTotal >= expense.finalAmountMinor!;
        if (!isFullPayment && explicitPrincipal === null) {
          throw new DomainException(
            HttpStatus.BAD_REQUEST,
            "PARTIAL_LOAN_PRINCIPAL_REQUIRED",
            "Partial payment on a loan installment requires explicit loanPrincipalMinor breakdown (BR-OPEN-03).",
          );
        }
        if (explicitPrincipal !== null) {
          principalToPost = explicitPrincipal;
        } else if (isFullPayment && freshInstallment.status !== "PAID") {
          const alreadyPosted = await tx.loanPrincipalEvent.findFirst({
            where: { linkedExpenseId: expenseId, eventType: "SCHEDULED_PAYMENT" },
          });
          if (!alreadyPosted) {
            principalToPost = freshInstallment.principalMinor;
          }
        }
      }

      const payment = await tx.expensePayment.create({
        data: {
          householdId: auth.householdId,
          expenseId,
          payerParticipantId: payer.id,
          payerNameSnapshot: payer.displayName,
          amountMinor,
          paymentDate: dto.paymentDate,
          paymentMethodId: dto.paymentMethodId ?? expense.paymentMethodId,
          loanPrincipalMinor: principalToPost,
          loanInterestMinor: explicitInterest,
          loanFeeMinor: explicitFee,
          idempotencyKey,
          notes: dto.notes?.trim() ?? "",
          createdByUserId: auth.userId,
        },
      });

      if (installment && principalToPost !== null && principalToPost > 0n) {
        const freshLoan = await tx.loan.findUniqueOrThrow({
          where: { id: installment.scheduleVersion.loan.id },
        });
        const nextBalance =
          freshLoan.currentActualBalanceMinor > principalToPost
            ? freshLoan.currentActualBalanceMinor - principalToPost
            : 0n;

        await tx.loanPrincipalEvent.create({
          data: {
            loanId: freshLoan.id,
            eventType:
              nextPaidTotal >= expense.finalAmountMinor!
                ? "SCHEDULED_PAYMENT"
                : "PARTIAL_PAYMENT",
            amountMinor: principalToPost,
            balanceAfterMinor: nextBalance,
            effectiveDate: dto.paymentDate,
            sourcePaymentId: payment.id,
            linkedExpenseId: expenseId,
            reason: `Installment #${installment.installmentNumber} payment`,
            createdByUserId: auth.userId,
            createdByName: auth.displayName,
          },
        });

        await tx.loan.update({
          where: { id: freshLoan.id },
          data: { currentActualBalanceMinor: nextBalance, version: { increment: 1 } },
        });

        await tx.loanInstallment.update({
          where: { id: installment.id },
          data: {
            status: nextPaidTotal >= expense.finalAmountMinor! ? "PAID" : "PARTIAL",
          },
        });
      }

      if (expense.requiresManualConfirm) {
        await tx.expense.update({
          where: { id: expenseId },
          data: { requiresManualConfirm: false, version: { increment: 1 } },
        });
      }

      return payment;
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "payments",
      entityType: "expense_payment",
      entityId: created.id,
      action: "CREATE",
      subject: `${expense.name} payment`,
      after: {
        amountMinor: created.amountMinor,
        payer: payer.displayName,
        paymentDate: dto.paymentDate,
      },
      metadata: { groupId: expense.groupId },
    });

    return created;
  }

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

    if (payment.expense.period.status !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_CLOSED",
        "Cannot directly reverse a payment in a closed period.",
      );
    }
    if (payment.isReversed || payment.reversal) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PAYMENT_ALREADY_REVERSED",
        "Payment has already been reversed.",
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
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

      // Restore loan principal if this payment posted principal
      if (payment.loanPrincipalMinor && payment.loanPrincipalMinor > 0n && payment.expense.loanInstallment) {
        const loan = payment.expense.loanInstallment.scheduleVersion.loan;
        const restoredBalance = loan.currentActualBalanceMinor + payment.loanPrincipalMinor;
        await tx.loanPrincipalEvent.create({
          data: {
            loanId: loan.id,
            eventType: "RECONCILIATION",
            amountMinor: -payment.loanPrincipalMinor,
            balanceAfterMinor: restoredBalance,
            effectiveDate: new Date().toISOString().slice(0, 10),
            linkedExpenseId: expenseId,
            reason: `Payment reversal: ${dto.reason.trim()}`,
            createdByUserId: auth.userId,
            createdByName: auth.displayName,
          },
        });
        await tx.loan.update({
          where: { id: loan.id },
          data: { currentActualBalanceMinor: restoredBalance, version: { increment: 1 } },
        });
        await tx.loanInstallment.update({
          where: { id: payment.expense.loanInstallment.id },
          data: { status: "SCHEDULED" },
        });
      }

      return reversal;
    });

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
      metadata: { groupId: payment.expense.groupId, paymentId, amountMinor: payment.amountMinor },
    });

    return result;
  }

  // ---- CONTRIBUTIONS & COVERAGE ATTRIBUTIONS ----

  async listContributions(
    auth: AuthContext,
    query: { groupId?: string; periodKey?: string },
  ) {
    await this.authz.assertPermission(auth, { module: "contributions", action: "read" });
    const accessibleGroupIds = await this.authz.getAccessibleGroupIds(
      auth,
      "contributions",
      "read",
    );
    if (query.groupId && !accessibleGroupIds.includes(query.groupId)) {
      throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group not accessible.");
    }
    const items = await this.prisma.contribution.findMany({
      where: {
        householdId: auth.householdId,
        groupId: query.groupId ? query.groupId : { in: accessibleGroupIds },
        ...(query.periodKey ? { periodKey: query.periodKey } : {}),
      },
      orderBy: { contributionDate: "desc" },
    });
    return { items };
  }

  async createContribution(
    auth: AuthContext,
    dto: CreateContributionDto,
    headerIdempotencyKey?: string,
  ) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "contributions", "write");
    assertValidPeriodKey(dto.periodKey, "periodKey");
    assertValidIsoDate(dto.contributionDate, "contributionDate");

    const idempotencyKey = headerIdempotencyKey ?? dto.idempotencyKey ?? null;
    if (idempotencyKey) {
      const existing = await this.prisma.contribution.findUnique({ where: { idempotencyKey } });
      if (existing) return existing;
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

  async createCoverageAttribution(auth: AuthContext, dto: CreateCoverageAttributionDto) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "contributions", "write");
    assertValidPeriodKey(dto.periodKey, "periodKey");
    if (dto.coveredByParticipantId === dto.coveredForParticipantId) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "SELF_COVERAGE_INVALID",
        "Coverage attribution must specify two distinct participants.",
      );
    }

    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey: dto.periodKey } },
    });
    if (!period || period.status !== "OPEN") {
      throw new DomainException(HttpStatus.CONFLICT, "PERIOD_NOT_OPEN", "Period is not open.");
    }

    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor", { allowZero: false });
    const created = await this.prisma.coverageAttribution.create({
      data: {
        householdId: auth.householdId,
        groupId: dto.groupId,
        periodId: period.id,
        periodKey: dto.periodKey,
        expenseId: dto.expenseId ?? null,
        coveredByParticipantId: dto.coveredByParticipantId,
        coveredForParticipantId: dto.coveredForParticipantId,
        amountMinor,
        reason: dto.reason?.trim() ?? "",
        createdByUserId: auth.userId,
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
      subject: `Funding coverage attribution (${dto.periodKey})`,
      reason: dto.reason ?? null,
      after: created,
      metadata: { groupId: dto.groupId },
    });
    return created;
  }

  // ---- SETTLEMENTS (FR-042) ----

  async listSettlements(
    auth: AuthContext,
    query: { groupId?: string; periodKey?: string; status?: string },
  ) {
    await this.authz.assertPermission(auth, { module: "settlements", action: "read" });
    const accessibleGroupIds = await this.authz.getAccessibleGroupIds(auth, "settlements", "read");
    if (query.groupId && !accessibleGroupIds.includes(query.groupId)) {
      throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group not accessible.");
    }
    const items = await this.prisma.settlement.findMany({
      where: {
        householdId: auth.householdId,
        groupId: query.groupId ? query.groupId : { in: accessibleGroupIds },
        ...(query.periodKey ? { periodKey: query.periodKey } : {}),
        ...(query.status ? { status: query.status.toUpperCase() } : {}),
      },
      orderBy: { settlementDate: "desc" },
    });
    return { items };
  }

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
    if (idempotencyKey) {
      const existing = await this.prisma.settlement.findUnique({ where: { idempotencyKey } });
      if (existing) return existing;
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
    if (settlement.period.status !== "OPEN") {
      throw new DomainException(HttpStatus.CONFLICT, "PERIOD_CLOSED", "Period is not open.");
    }
    if (settlement.status !== "PENDING") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "SETTLEMENT_NOT_PENDING",
        `Settlement is already ${settlement.status}.`,
      );
    }

    const isRecipient = settlement.toParticipantId === auth.participantId;
    const recipientHasLogin = Boolean(settlement.toParticipant.user?.isActive);

    // FR-042: Only recipient can confirm — OR authorized proxy with explicit reason for non-login recipient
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
      metadata: { groupId: settlement.groupId, proxyApproval: !isRecipient },
    });
    return updated;
  }

  // ---- BALANCE ADJUSTMENTS & REPAYMENT PLANS ----

  async createBalanceAdjustment(auth: AuthContext, dto: CreateBalanceAdjustmentDto) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "settlements", "write");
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

  async createRepaymentPlan(auth: AuthContext, dto: CreateRepaymentPlanDto) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "settlements", "write");
    assertValidPeriodKey(dto.startPeriodKey, "startPeriodKey");
    const total = parseMinorUnits(dto.totalAmountMinor, "totalAmountMinor", { allowZero: false });
    const monthly = parseMinorUnits(dto.monthlyAmountMinor, "monthlyAmountMinor", { allowZero: false });

    return this.prisma.repaymentPlan.create({
      data: {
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

  async computeGroupReconciliationInternal(
    householdId: string,
    groupId: string,
    periodKey: string,
  ) {
    const [group, expenses, contributions, coverages, settlements, adjustments, priorPeriods] =
      await Promise.all([
        this.prisma.financialGroup.findUniqueOrThrow({
          where: { id: groupId },
          include: { memberships: true },
        }),
        this.prisma.expense.findMany({
          where: { householdId, groupId, periodKey, isCancelled: false },
          include: { allocations: true, payments: true },
        }),
        this.prisma.contribution.findMany({
          where: { householdId, groupId, periodKey },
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
      ]);

    const openingBalancesByParticipant: Record<string, bigint> = {};
    const prevSnapshotRaw = priorPeriods[0]?.revisions[0]?.snapshotJson;
    if (prevSnapshotRaw) {
      try {
        const snap = JSON.parse(prevSnapshotRaw) as {
          groups?: Record<string, { closingBalances?: Record<string, string> }>;
        };
        const prevClosing = snap.groups?.[groupId]?.closingBalances;
        if (prevClosing) {
          for (const [pid, val] of Object.entries(prevClosing)) {
            openingBalancesByParticipant[pid] = BigInt(val);
          }
        }
      } catch {
        // Malformed legacy snapshot ignored safely
      }
    }

    const participantSet = new Set<string>(group.memberships.map((m) => m.participantId));
    const sharesByParticipant: Record<string, bigint> = {};
    let totalExpensesPaidMinor = 0n;

    for (const exp of expenses) {
      for (const alloc of exp.allocations) {
        participantSet.add(alloc.participantId);
        sharesByParticipant[alloc.participantId] =
          (sharesByParticipant[alloc.participantId] ?? 0n) + alloc.shareMinor;
      }
      for (const p of exp.payments) {
        if (!p.isReversed) totalExpensesPaidMinor += p.amountMinor;
      }
    }

    const contributionsByParticipant: Record<string, bigint> = {};
    for (const c of contributions) {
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

    return computeGroupPeriodReconciliation({
      participantIds: [...participantSet],
      openingBalancesByParticipant,
      sharesByParticipant,
      contributionsByParticipant,
      adjustmentsByParticipant,
      totalExpensesPaidMinor,
      coverageAttributions: coverages.map((c) => ({
        coveredByParticipantId: c.coveredByParticipantId,
        coveredForParticipantId: c.coveredForParticipantId,
        amountMinor: c.amountMinor,
      })),
      confirmedSettlements: settlements.map((s) => ({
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
