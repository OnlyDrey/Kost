import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { DomainException } from "../../common/errors";
import { parseMinorUnits } from "../../common/money";
import { assertValidIsoDate, periodKeyFromDate } from "../../domain/dates";
import {
  calculateAnnuityPaymentMinor,
  calculateRefinancingSplit,
  generateLoanSchedule,
  type RepaymentModel,
} from "../../domain/loans";
import { PrismaService } from "../../prisma/prisma.service";
import { AllocationRulesService } from "../allocation/allocation.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import type {
  CreateCreditCardDto,
  CreateLoanDto,
  CreatePrivateLoanDto,
  CreditCardDebtRepaymentDto,
  ExecuteRefinanceDto,
  LoanDeferralDto,
  LoanExtraRepaymentDto,
  LoanRateChangeDto,
  LoanReconcileDto,
  PrivateLoanRepaymentDto,
  RefinancePreviewDto,
} from "./loans.dto";

@Injectable()
export class LoansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly allocation: AllocationRulesService,
    private readonly audit: AuditService,
  ) {}

  async listLoans(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "loans", action: "read" });
    const accessibleGroupIds = await this.authz.getAccessibleGroupIds(auth, "loans", "read");
    const items = await this.prisma.loan.findMany({
      where: { householdId: auth.householdId, groupId: { in: accessibleGroupIds } },
      orderBy: [{ status: "asc" }, { name: "asc" }],
      include: {
        group: { select: { id: true, name: true, type: true } },
        lenderVendor: { select: { id: true, name: true } },
        borrowers: {
          include: { participant: { select: { id: true, displayName: true } } },
        },
        termAllocationRule: { select: { id: true, name: true } },
        debtAllocationRule: { select: { id: true, name: true } },
      },
    });
    return { items };
  }

  async getLoan(auth: AuthContext, loanId: string) {
    const loan = await this.prisma.loan.findUnique({
      where: { id: loanId },
      include: {
        group: { select: { id: true, name: true, type: true } },
        lenderVendor: true,
        borrowers: { include: { participant: { select: { id: true, displayName: true } } } },
        termHistory: { orderBy: { effectiveFrom: "desc" } },
        deferrals: { orderBy: { startDate: "asc" } },
        scheduleVersions: {
          orderBy: { versionNumber: "desc" },
          take: 1,
          include: { installments: { orderBy: { installmentNumber: "asc" } } },
        },
        principalEvents: { orderBy: { createdAt: "desc" } },
        refinancingRecord: true,
      },
    });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "read");

    const latestSchedule = loan.scheduleVersions[0]?.installments ?? [];
    const expectedBalanceMinor =
      latestSchedule[0]?.openingBalanceMinor ?? loan.currentActualBalanceMinor;

    // Separate debt vs term allocation preview (FR-013, FR-050)
    const todayIso = new Date().toISOString().slice(0, 10);
    let debtAllocation = null;
    let termAllocation = null;
    try {
      debtAllocation = await this.allocation.computeForResource({
        householdId: auth.householdId,
        groupId: loan.groupId,
        explicitRuleId: loan.debtAllocationRuleId,
        totalMinor: loan.currentActualBalanceMinor,
        asOfDate: todayIso,
      });
    } catch {
      debtAllocation = null;
    }
    try {
      termAllocation = await this.allocation.computeForResource({
        householdId: auth.householdId,
        groupId: loan.groupId,
        explicitRuleId: loan.termAllocationRuleId,
        totalMinor: loan.scheduledTermMinor,
        asOfDate: todayIso,
      });
    } catch {
      termAllocation = null;
    }

    return {
      ...loan,
      expectedBalanceMinor,
      debtAllocation,
      termAllocation,
    };
  }

  async createLoan(auth: AuthContext, dto: CreateLoanDto) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "loans", "write");
    assertValidIsoDate(dto.startDate, "startDate");

    const originalPrincipalMinor = parseMinorUnits(
      dto.originalPrincipalMinor,
      "originalPrincipalMinor",
      { allowZero: false },
    );
    const currentActualBalanceMinor = dto.currentActualBalanceMinor
      ? parseMinorUnits(dto.currentActualBalanceMinor, "currentActualBalanceMinor")
      : originalPrincipalMinor;
    const termFeeMinor = parseMinorUnits(dto.termFeeMinor ?? "0", "termFeeMinor");
    const dueDay = dto.dueDay ?? 15;

    const firstPeriodKey = periodKeyFromDate(dto.startDate);
    const explicitTermMinor = dto.scheduledTermMinor
      ? parseMinorUnits(dto.scheduledTermMinor, "scheduledTermMinor")
      : null;

    const scheduleRows = generateLoanSchedule({
      principalMinor: currentActualBalanceMinor,
      nominalRateBps: dto.nominalRateBps,
      termFeeMinor,
      remainingMonths: dto.remainingMonths,
      repaymentModel: dto.repaymentModel,
      dueDay,
      firstPeriodKey,
      explicitTermMinor,
    });

    const computedTermMinor =
      explicitTermMinor ??
      scheduleRows[0]?.totalMinor ??
      calculateAnnuityPaymentMinor(
        currentActualBalanceMinor,
        dto.nominalRateBps,
        dto.remainingMonths,
      ) + termFeeMinor;

    const endDate = scheduleRows[scheduleRows.length - 1]?.dueDate ?? null;
    const borrowers = dto.borrowerParticipantIds?.length
      ? dto.borrowerParticipantIds
      : [auth.participantId];

    const created = await this.prisma.loan.create({
      data: {
        householdId: auth.householdId,
        name: dto.name.trim(),
        loanType: dto.loanType,
        repaymentModel: dto.repaymentModel,
        lenderVendorId: dto.lenderVendorId ?? null,
        lenderName: dto.lenderName?.trim() ?? "",
        accountRef: dto.accountRef?.trim() ?? null,
        groupId: dto.groupId,
        ownerParticipantId: auth.participantId,
        originalPrincipalMinor,
        currentActualBalanceMinor,
        nominalRateBps: dto.nominalRateBps,
        effectiveRateBps: dto.effectiveRateBps ?? null,
        scheduledTermMinor: computedTermMinor,
        termFeeMinor,
        dueDay,
        startDate: dto.startDate,
        endDate,
        remainingMonths: dto.remainingMonths,
        termAllocationRuleId: dto.termAllocationRuleId ?? null,
        debtAllocationRuleId: dto.debtAllocationRuleId ?? null,
        borrowers: {
          create: borrowers.map((pid, idx) => ({
            participantId: pid,
            role: idx === 0 ? "PRIMARY" : "CO_BORROWER",
          })),
        },
        termHistory: {
          create: {
            effectiveFrom: dto.startDate,
            nominalRateBps: dto.nominalRateBps,
            effectiveRateBps: dto.effectiveRateBps ?? null,
            termFeeMinor,
            scheduledTermMinor: computedTermMinor,
            adjustmentMode: "ADJUST_PAYMENT",
            reason: "Initial loan terms",
            createdByUserId: auth.userId,
            createdByName: auth.displayName,
          },
        },
        scheduleVersions: {
          create: {
            versionNumber: 1,
            reason: "Initial schedule",
            installments: {
              create: scheduleRows.map((r) => ({
                installmentNumber: r.installmentNumber,
                periodKey: r.periodKey,
                dueDate: r.dueDate,
                openingBalanceMinor: r.openingBalanceMinor,
                principalMinor: r.principalMinor,
                interestMinor: r.interestMinor,
                feeMinor: r.feeMinor,
                totalMinor: r.totalMinor,
                closingBalanceMinor: r.closingBalanceMinor,
                status: r.isDeferred ? "DEFERRED" : "SCHEDULED",
              })),
            },
          },
        },
      },
      include: {
        borrowers: true,
        scheduleVersions: { include: { installments: { orderBy: { installmentNumber: "asc" } } } },
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "loans",
      entityType: "loan",
      entityId: created.id,
      action: "CREATE",
      subject: created.name,
      after: {
        id: created.id,
        originalPrincipalMinor: created.originalPrincipalMinor,
        nominalRateBps: created.nominalRateBps,
        remainingMonths: created.remainingMonths,
      },
    });
    return created;
  }

  private async regenerateScheduleTx(
    loanId: string,
    firstPeriodKey: string,
    reason: string,
    opts?: {
      nominalRateBps?: number;
      termFeeMinor?: bigint;
      remainingMonths?: number;
      explicitTermMinor?: bigint | null;
      deferrals?: Array<{
        startMonthIndex: number;
        months: number;
        mode: "INTEREST_ONLY" | "CAPITALIZED_INTEREST";
      }>;
    },
  ) {
    const loan = await this.prisma.loan.findUniqueOrThrow({
      where: { id: loanId },
      include: {
        scheduleVersions: { orderBy: { versionNumber: "desc" }, take: 1 },
      },
    });

    const nextVer = (loan.scheduleVersions[0]?.versionNumber ?? 0) + 1;
    const rateBps = opts?.nominalRateBps ?? loan.nominalRateBps;
    const feeMinor = opts?.termFeeMinor ?? loan.termFeeMinor;
    const months = opts?.remainingMonths ?? loan.remainingMonths;

    const rows = generateLoanSchedule({
      principalMinor: loan.currentActualBalanceMinor,
      nominalRateBps: rateBps,
      termFeeMinor: feeMinor,
      remainingMonths: months,
      repaymentModel: loan.repaymentModel as RepaymentModel,
      dueDay: loan.dueDay,
      firstPeriodKey,
      explicitTermMinor: opts?.explicitTermMinor ?? null,
      deferrals: opts?.deferrals,
    });

    const newTermMinor = rows[0]?.totalMinor ?? loan.scheduledTermMinor;
    const endDate = rows[rows.length - 1]?.dueDate ?? loan.endDate;

    const scheduleVer = await this.prisma.loanScheduleVersion.create({
      data: {
        loanId,
        versionNumber: nextVer,
        reason,
        installments: {
          create: rows.map((r) => ({
            installmentNumber: r.installmentNumber,
            periodKey: r.periodKey,
            dueDate: r.dueDate,
            openingBalanceMinor: r.openingBalanceMinor,
            principalMinor: r.principalMinor,
            interestMinor: r.interestMinor,
            feeMinor: r.feeMinor,
            totalMinor: r.totalMinor,
            closingBalanceMinor: r.closingBalanceMinor,
            status: r.isDeferred ? "DEFERRED" : "SCHEDULED",
          })),
        },
      },
      include: { installments: { orderBy: { installmentNumber: "asc" } } },
    });

    await this.prisma.loan.update({
      where: { id: loanId },
      data: {
        nominalRateBps: rateBps,
        termFeeMinor: feeMinor,
        scheduledTermMinor: newTermMinor,
        remainingMonths: rows.length,
        endDate,
        version: { increment: 1 },
      },
    });

    return scheduleVer;
  }

  async recordRateChange(auth: AuthContext, loanId: string, dto: LoanRateChangeDto) {
    assertValidIsoDate(dto.effectiveFrom, "effectiveFrom");
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");

    const feeMinor = dto.termFeeMinor
      ? parseMinorUnits(dto.termFeeMinor, "termFeeMinor")
      : loan.termFeeMinor;
    const mode = dto.adjustmentMode ?? "ADJUST_PAYMENT";

    const scheduleVer = await this.regenerateScheduleTx(
      loanId,
      periodKeyFromDate(dto.effectiveFrom),
      dto.reason?.trim() || "Interest rate / terms update",
      {
        nominalRateBps: dto.nominalRateBps,
        termFeeMinor: feeMinor,
        explicitTermMinor: mode === "SHORTEN_TERM" ? loan.scheduledTermMinor : null,
      },
    );

    await this.prisma.loanTermHistory.create({
      data: {
        loanId,
        effectiveFrom: dto.effectiveFrom,
        nominalRateBps: dto.nominalRateBps,
        effectiveRateBps: dto.effectiveRateBps ?? null,
        termFeeMinor: feeMinor,
        scheduledTermMinor: scheduleVer.installments[0]?.totalMinor ?? loan.scheduledTermMinor,
        adjustmentMode: mode,
        reason: dto.reason?.trim() ?? "",
        createdByUserId: auth.userId,
        createdByName: auth.displayName,
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "loans",
      entityType: "loan",
      entityId: loanId,
      action: "RATE_CHANGE",
      subject: loan.name,
      reason: dto.reason ?? null,
      before: { nominalRateBps: loan.nominalRateBps, termFeeMinor: loan.termFeeMinor },
      after: { nominalRateBps: dto.nominalRateBps, termFeeMinor: feeMinor },
    });

    return this.getLoan(auth, loanId);
  }

  async addDeferral(auth: AuthContext, loanId: string, dto: LoanDeferralDto) {
    assertValidIsoDate(dto.startDate, "startDate");
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");

    await this.prisma.loanDeferral.create({
      data: {
        loanId,
        startDate: dto.startDate,
        months: dto.months,
        mode: dto.mode,
        reason: dto.reason?.trim() ?? "",
        createdByUserId: auth.userId,
      },
    });

    await this.regenerateScheduleTx(
      loanId,
      periodKeyFromDate(dto.startDate),
      `Deferral (${dto.mode}, ${dto.months}m)`,
      {
        remainingMonths: loan.remainingMonths + dto.months,
        deferrals: [{ startMonthIndex: 1, months: dto.months, mode: dto.mode }],
      },
    );

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "loans",
      entityType: "loan_deferral",
      entityId: loanId,
      action: "CREATE",
      subject: `${loan.name} deferral`,
      reason: dto.reason ?? null,
    });

    return this.getLoan(auth, loanId);
  }

  async recordExtraRepayment(
    auth: AuthContext,
    loanId: string,
    dto: LoanExtraRepaymentDto,
  ) {
    assertValidIsoDate(dto.effectiveDate, "effectiveDate");
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");

    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor", { allowZero: false });
    if (amountMinor > loan.currentActualBalanceMinor) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "EXTRA_REPAYMENT_EXCEEDS_BALANCE",
        "Extra principal repayment cannot exceed current actual loan balance.",
      );
    }

    const newBalance = loan.currentActualBalanceMinor - amountMinor;
    const periodKey = periodKeyFromDate(dto.effectiveDate);

    let linkedExpenseId: string | null = null;
    if (dto.createLinkedExpense !== false) {
      const openPeriod = await this.prisma.period.findUnique({
        where: { householdId_periodKey: { householdId: auth.householdId, periodKey } },
      });
      if (openPeriod && openPeriod.status === "OPEN") {
        const exp = await this.prisma.expense.create({
          data: {
            householdId: auth.householdId,
            periodId: openPeriod.id,
            periodKey,
            name: `${loan.name} – extra repayment`,
            description: dto.reason?.trim() ?? "",
            groupId: loan.groupId,
            ownerParticipantId: auth.participantId,
            vendorId: loan.lenderVendorId,
            allocationRuleId: loan.debtAllocationRuleId ?? loan.termAllocationRuleId,
            dueDate: dto.effectiveDate,
            amountState: "CONFIRMED",
            finalAmountMinor: amountMinor,
            expectedAmountMinor: amountMinor,
          },
        });
        linkedExpenseId = exp.id;
      }
    }

    await this.prisma.$transaction([
      this.prisma.loanPrincipalEvent.create({
        data: {
          loanId,
          eventType: "EXTRA_REPAYMENT",
          amountMinor,
          balanceAfterMinor: newBalance,
          effectiveDate: dto.effectiveDate,
          linkedExpenseId,
          reason: dto.reason?.trim() ?? "Extra principal repayment",
          createdByUserId: auth.userId,
          createdByName: auth.displayName,
        },
      }),
      this.prisma.loan.update({
        where: { id: loanId },
        data: {
          currentActualBalanceMinor: newBalance,
          status: newBalance === 0n ? "CLOSED" : loan.status,
          closedAt: newBalance === 0n ? new Date() : loan.closedAt,
          version: { increment: 1 },
        },
      }),
    ]);

    if (newBalance > 0n) {
      const mode = dto.adjustmentMode ?? "SHORTEN_TERM";
      await this.regenerateScheduleTx(
        loanId,
        periodKey,
        "Extra principal repayment schedule update",
        {
          explicitTermMinor: mode === "SHORTEN_TERM" ? loan.scheduledTermMinor : null,
        },
      );
    }

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "loans",
      entityType: "loan_principal_event",
      entityId: loanId,
      action: "EXTRA_REPAYMENT",
      subject: loan.name,
      reason: dto.reason ?? null,
      after: { amountMinor, balanceAfterMinor: newBalance, linkedExpenseId },
    });

    return this.getLoan(auth, loanId);
  }

  async reconcileBalance(auth: AuthContext, loanId: string, dto: LoanReconcileDto) {
    assertValidIsoDate(dto.effectiveDate, "effectiveDate");
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");

    const actualBalanceMinor = parseMinorUnits(dto.actualBalanceMinor, "actualBalanceMinor");
    const deltaReduction = loan.currentActualBalanceMinor - actualBalanceMinor;

    await this.prisma.$transaction([
      this.prisma.loanPrincipalEvent.create({
        data: {
          loanId,
          eventType: "RECONCILIATION",
          amountMinor: deltaReduction,
          balanceAfterMinor: actualBalanceMinor,
          effectiveDate: dto.effectiveDate,
          reason: dto.reason.trim(),
          createdByUserId: auth.userId,
          createdByName: auth.displayName,
        },
      }),
      this.prisma.loan.update({
        where: { id: loanId },
        data: {
          currentActualBalanceMinor: actualBalanceMinor,
          version: { increment: 1 },
        },
      }),
    ]);

    if (actualBalanceMinor > 0n) {
      await this.regenerateScheduleTx(
        loanId,
        periodKeyFromDate(dto.effectiveDate),
        `Manual reconciliation: ${dto.reason.trim()}`,
      );
    }

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "loans",
      entityType: "loan",
      entityId: loanId,
      action: "RECONCILE",
      subject: loan.name,
      reason: dto.reason,
      before: { currentActualBalanceMinor: loan.currentActualBalanceMinor },
      after: { currentActualBalanceMinor: actualBalanceMinor },
    });

    return this.getLoan(auth, loanId);
  }

  async closeLoan(auth: AuthContext, loanId: string, reason?: string) {
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");

    const updated = await this.prisma.loan.update({
      where: { id: loanId },
      data: {
        status: "CLOSED",
        closedAt: new Date(),
        closeReason: reason?.trim() ?? "Manually closed",
        version: { increment: 1 },
      },
    });
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "loans",
      entityType: "loan",
      entityId: loanId,
      action: "CLOSE",
      subject: loan.name,
      reason: reason ?? null,
    });
    return updated;
  }

  // ---- REFINANCING (FR-053) ----

  previewRefinance(dto: RefinancePreviewDto) {
    return calculateRefinancingSplit({
      oldDebts: dto.oldDebts.map((d) => ({
        label: d.label,
        amountMinor: parseMinorUnits(d.amountMinor, "oldDebt.amountMinor"),
        ownershipBps: d.ownershipBps,
      })),
      feeMinor: parseMinorUnits(dto.feeMinor ?? "0", "feeMinor"),
      feeAllocationMode: dto.feeAllocationMode ?? "RESULTING_SPLIT",
      feeOverrideBps: dto.feeOverrideBps,
    });
  }

  async executeRefinance(auth: AuthContext, dto: ExecuteRefinanceDto) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "loans", "write");
    const split = this.previewRefinance(dto);

    // Create dedicated debt allocation rule reflecting exact refinancing ownership split
    const debtRule = await this.prisma.allocationRule.create({
      data: {
        householdId: auth.householdId,
        name: `${dto.newLoanName.trim()} – refinanced debt split`,
        scopeType: "LOAN_DEBT",
        groupId: dto.groupId,
        versions: {
          create: {
            versionNumber: 1,
            effectiveFrom: dto.startDate,
            method: "PERCENT",
            createdByUserId: auth.userId,
            createdByName: auth.displayName,
            members: {
              create: split.participantTotals.map((p) => ({
                participantId: p.participantId,
                percentBps: p.resultingPercentBps,
              })),
            },
          },
        },
      },
    });

    const newLoan = await this.createLoan(auth, {
      name: dto.newLoanName,
      loanType: "REFINANCED",
      repaymentModel: dto.repaymentModel,
      lenderName: dto.lenderName,
      groupId: dto.groupId,
      originalPrincipalMinor: split.newLoanPrincipalMinor.toString(),
      nominalRateBps: dto.nominalRateBps,
      termFeeMinor: dto.termFeeMinor ?? "0",
      dueDay: dto.dueDay ?? 15,
      startDate: dto.startDate,
      remainingMonths: dto.remainingMonths,
      debtAllocationRuleId: debtRule.id,
      termAllocationRuleId: debtRule.id,
    });

    const oldLoanIds = dto.oldDebts
      .map((d) => d.oldLoanId)
      .filter((id): id is string => Boolean(id));

    const record = await this.prisma.refinancingRecord.create({
      data: {
        householdId: auth.householdId,
        newLoanId: newLoan.id,
        oldLoanIdsJson: JSON.stringify(oldLoanIds),
        inputsJson: JSON.stringify(dto.oldDebts),
        feeMinor: split.feeMinor,
        feeAllocationMode: dto.feeAllocationMode ?? "RESULTING_SPLIT",
        resultingSplitJson: JSON.stringify(
          split.participantTotals.map((p) => ({
            participantId: p.participantId,
            oldDebtMinor: p.oldDebtMinor.toString(),
            feeShareMinor: p.feeShareMinor.toString(),
            totalNewDebtMinor: p.totalNewDebtMinor.toString(),
            resultingPercentBps: p.resultingPercentBps,
          })),
        ),
        createdByUserId: auth.userId,
      },
    });

    // Per FR-053: old loans remain intact until explicitly closed via POST /loans/:id/close
    // so history is never overwritten silently.
    return {
      newLoan,
      debtAllocationRule: debtRule,
      refinancingRecord: record,
      split,
      reminder: "Close replaced old loans manually via POST /api/v1/loans/:id/close to prevent double counting in active debt.",
    };
  }

  // ---- CREDIT CARDS (FR-054) ----

  async listCreditCards(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "credit_cards", action: "read" });
    const accessibleGroupIds = await this.authz.getAccessibleGroupIds(auth, "credit_cards", "read");
    const tempTargets = auth.isAdmin
      ? await this.authz.getActiveTempAdminTargetIds(auth.userId)
      : [];

    const items = await this.prisma.creditCard.findMany({
      where: {
        householdId: auth.householdId,
        OR: [
          { ownerParticipantId: auth.participantId },
          ...(tempTargets.length ? [{ ownerParticipantId: { in: tempTargets } }] : []),
          { groupId: { in: accessibleGroupIds } },
        ],
      },
      include: { vendor: { select: { id: true, name: true } } },
      orderBy: { name: "asc" },
    });
    return { items };
  }

  async createCreditCard(auth: AuthContext, dto: CreateCreditCardDto) {
    await this.authz.assertPermission(auth, { module: "credit_cards", action: "write" });
    if (dto.groupId) {
      await this.authz.assertGroupAccess(auth, dto.groupId, "credit_cards", "write");
    }
    const card = await this.prisma.creditCard.create({
      data: {
        householdId: auth.householdId,
        name: dto.name.trim(),
        vendorId: dto.vendorId ?? null,
        ownerParticipantId: auth.participantId,
        groupId: dto.groupId ?? null,
        creditLimitMinor: parseMinorUnits(dto.creditLimitMinor, "creditLimitMinor"),
        carriedDebtMinor: parseMinorUnits(dto.carriedDebtMinor ?? "0", "carriedDebtMinor"),
        nominalRateBps: dto.nominalRateBps ?? 0,
        dueDay: dto.dueDay ?? 20,
        allocationRuleId: dto.allocationRuleId ?? null,
      },
    });
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "credit_cards",
      entityType: "credit_card",
      entityId: card.id,
      action: "CREATE",
      subject: card.name,
    });
    return card;
  }

  async repayCreditCardCarriedDebt(
    auth: AuthContext,
    cardId: string,
    dto: CreditCardDebtRepaymentDto,
  ) {
    assertValidIsoDate(dto.paymentDate, "paymentDate");
    const card = await this.prisma.creditCard.findUnique({ where: { id: cardId } });
    if (!card || card.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "CARD_NOT_FOUND", "Credit card not found.");
    }
    await this.authz.assertParticipantPrivateAccess(
      auth,
      card.ownerParticipantId,
      "credit_cards",
      "write",
    );

    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor", { allowZero: false });
    if (amountMinor > card.carriedDebtMinor) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "REPAYMENT_EXCEEDS_CARRIED_DEBT",
        "Repayment exceeds carried credit card debt balance.",
      );
    }

    const updated = await this.prisma.creditCard.update({
      where: { id: cardId },
      data: {
        carriedDebtMinor: card.carriedDebtMinor - amountMinor,
        version: { increment: 1 },
      },
    });
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "credit_cards",
      entityType: "credit_card",
      entityId: cardId,
      action: "CARRIED_DEBT_REPAYMENT",
      subject: card.name,
      before: { carriedDebtMinor: card.carriedDebtMinor },
      after: { carriedDebtMinor: updated.carriedDebtMinor },
      metadata: { paymentDate: dto.paymentDate, notes: dto.notes ?? "" },
    });
    return updated;
  }

  // ---- PRIVATE LOANS (FR-055) ----

  async listPrivateLoans(auth: AuthContext, direction?: string) {
    await this.authz.assertPermission(auth, { module: "private_loans", action: "read" });
    const tempTargets = auth.isAdmin
      ? await this.authz.getActiveTempAdminTargetIds(auth.userId)
      : [];

    const items = await this.prisma.privateLoan.findMany({
      where: {
        householdId: auth.householdId,
        ownerParticipantId: { in: [auth.participantId, ...tempTargets] },
        ...(direction === "LENT" || direction === "BORROWED" ? { direction } : {}),
      },
      include: { payments: { orderBy: { paymentDate: "desc" } } },
      orderBy: { loanDate: "desc" },
    });
    return { items };
  }

  async createPrivateLoan(auth: AuthContext, dto: CreatePrivateLoanDto) {
    await this.authz.assertPermission(auth, { module: "private_loans", action: "write" });
    assertValidIsoDate(dto.loanDate, "loanDate");
    if (dto.dueDate) assertValidIsoDate(dto.dueDate, "dueDate");

    const initial = parseMinorUnits(dto.initialPrincipalMinor, "initialPrincipalMinor", {
      allowZero: false,
    });
    const remaining = dto.remainingPrincipalMinor
      ? parseMinorUnits(dto.remainingPrincipalMinor, "remainingPrincipalMinor")
      : initial;

    const loan = await this.prisma.privateLoan.create({
      data: {
        householdId: auth.householdId,
        ownerParticipantId: auth.participantId,
        name: dto.name.trim(),
        direction: dto.direction,
        counterpartyParticipantId: dto.counterpartyParticipantId ?? null,
        counterpartyName: dto.counterpartyName.trim(),
        purpose: dto.purpose?.trim() ?? "",
        initialPrincipalMinor: initial,
        remainingPrincipalMinor: remaining,
        loanDate: dto.loanDate,
        dueDate: dto.dueDate ?? null,
        status: remaining === 0n ? "SETTLED" : "ACTIVE",
      },
    });
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "private_loans",
      entityType: "private_loan",
      entityId: loan.id,
      action: "CREATE",
      subject: `${loan.direction}: ${loan.name}`,
    });
    return loan;
  }

  async recordPrivateLoanRepayment(
    auth: AuthContext,
    privateLoanId: string,
    dto: PrivateLoanRepaymentDto,
  ) {
    assertValidIsoDate(dto.paymentDate, "paymentDate");
    const loan = await this.prisma.privateLoan.findUnique({ where: { id: privateLoanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PRIVATE_LOAN_NOT_FOUND", "Private loan not found.");
    }
    await this.authz.assertParticipantPrivateAccess(
      auth,
      loan.ownerParticipantId,
      "private_loans",
      "write",
    );

    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor", { allowZero: false });
    if (amountMinor > loan.remainingPrincipalMinor) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "REPAYMENT_EXCEEDS_REMAINING",
        "Repayment exceeds remaining private loan principal.",
      );
    }

    const nextRemaining = loan.remainingPrincipalMinor - amountMinor;
    // Incoming repayment on LENT reduces receivable only — never treated as salary income (FR-055).
    const [payment, updated] = await this.prisma.$transaction([
      this.prisma.privateLoanPayment.create({
        data: {
          privateLoanId,
          amountMinor,
          paymentDate: dto.paymentDate,
          notes: dto.notes?.trim() ?? "",
          createdByUserId: auth.userId,
        },
      }),
      this.prisma.privateLoan.update({
        where: { id: privateLoanId },
        data: {
          remainingPrincipalMinor: nextRemaining,
          status: nextRemaining === 0n ? "SETTLED" : "ACTIVE",
          version: { increment: 1 },
        },
      }),
    ]);

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "private_loans",
      entityType: "private_loan_payment",
      entityId: payment.id,
      action: "REPAYMENT",
      subject: loan.name,
      after: { amountMinor, remainingPrincipalMinor: nextRemaining },
    });

    return { payment, privateLoan: updated };
  }
}
