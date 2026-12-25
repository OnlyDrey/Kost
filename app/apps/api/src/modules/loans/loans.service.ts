import { HttpStatus, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AuthContext } from "../../common/decorators";
import { claimFinancialIntent } from "../../common/financial-intent";
import { DomainException, throwVersionConflict } from "../../common/errors";
import { parseMinorUnits, parseOptionalMinorUnits } from "../../common/money";
import { assertValidIsoDate, periodKeyFromDate } from "../../domain/dates";
import {
  calculateAnnuityPaymentMinor,
  calculateRefinancingSplit,
  generateLoanSchedule,
  type RepaymentModel,
} from "../../domain/loans";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AllocationRulesService } from "../allocation/allocation.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import type {
  UpdateLoanDto,
  UpdateCreditCardDto,
  CreateCreditCardDto,
  CreateCreditCardInvoiceDto,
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
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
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
    const overlap = await this.detectRefinancingOverlaps(auth.householdId, items);
    return {
      items,
      totalActiveDebtMinor: items
        .filter((l) => l.status === "ACTIVE")
        .reduce((s, l) => s + l.currentActualBalanceMinor, 0n),
      overlappingDebtMinor: overlap.overlappingDebtMinor,
      refinancingOverlapWarnings: overlap.warnings,
    };
  }

  /**
   * PD-10: Detect active old loans that are simultaneously referenced by an active refinancing loan,
   * exposing potential debt double-counting without silently hiding valid active balances.
   */
  async detectRefinancingOverlaps(
    householdId: string,
    scopedLoans: Array<{
      id: string;
      name: string;
      status: string;
      currentActualBalanceMinor: bigint;
    }>,
  ): Promise<{
    overlappingDebtMinor: bigint;
    warnings: Array<{
      code: "REFINANCING_POTENTIAL_DOUBLE_COUNT";
      newLoanId: string;
      newLoanName: string;
      activeOldLoanIds: string[];
      activeOldLoansBalanceMinor: bigint;
      message: string;
    }>;
  }> {
    const activeById = new Map(
      scopedLoans.filter((l) => l.status === "ACTIVE").map((l) => [l.id, l]),
    );
    if (activeById.size < 2) {
      return { overlappingDebtMinor: 0n, warnings: [] };
    }

    const records = await this.prisma.refinancingRecord.findMany({
      where: {
        householdId,
        newLoanId: { in: [...activeById.keys()] },
      },
    });

    const warnings: Array<{
      code: "REFINANCING_POTENTIAL_DOUBLE_COUNT";
      newLoanId: string;
      newLoanName: string;
      activeOldLoanIds: string[];
      activeOldLoansBalanceMinor: bigint;
      message: string;
    }> = [];
    const countedOldIds = new Set<string>();
    let overlappingDebtMinor = 0n;

    for (const rec of records) {
      const newLoan = activeById.get(rec.newLoanId);
      if (!newLoan) continue;
      let oldIds: string[] = [];
      try {
        oldIds = JSON.parse(rec.oldLoanIdsJson) as string[];
      } catch {
        oldIds = [];
      }
      const stillActiveOld = oldIds
        .map((id) => activeById.get(id))
        .filter((l): l is NonNullable<typeof l> => Boolean(l));

      if (stillActiveOld.length > 0) {
        let sum = 0n;
        for (const oldLoan of stillActiveOld) {
          sum += oldLoan.currentActualBalanceMinor;
          if (!countedOldIds.has(oldLoan.id)) {
            countedOldIds.add(oldLoan.id);
            overlappingDebtMinor += oldLoan.currentActualBalanceMinor;
          }
        }
        warnings.push({
          code: "REFINANCING_POTENTIAL_DOUBLE_COUNT",
          newLoanId: newLoan.id,
          newLoanName: newLoan.name,
          activeOldLoanIds: stillActiveOld.map((l) => l.id),
          activeOldLoansBalanceMinor: sum,
          message: `Refinancing loan '${newLoan.name}' is active alongside ${stillActiveOld.length} replaced old loan(s). Close replaced loans if paid off to avoid debt double-counting.`,
        });
      }
    }

    return { overlappingDebtMinor, warnings };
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

  private async checkVendor(householdId: string, vendorId?: string | null) {
    if (vendorId != null && !await this.prisma.vendor.findFirst({
      where: { id: vendorId, householdId }, select: { id: true },
    })) throw new DomainException(HttpStatus.BAD_REQUEST, "VENDOR_NOT_FOUND", "Vendor unavailable.");
  }

  @Atomic
  async updateLoan(auth: AuthContext, id: string, dto: UpdateLoanDto) {
    const loan = await this.prisma.loan.findFirst({ where: { id, householdId: auth.householdId } });
    if (!loan) throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");
    if (loan.version !== dto.version) throwVersionConflict(loan.version, "Loan");
    await this.checkVendor(auth.householdId, dto.vendorId);
    const updated = await this.prisma.loan.update({
      where: { id, version: dto.version },
      data: { name: dto.name.trim(), lenderVendorId: dto.vendorId, version: { increment: 1 } },
    });
    await this.audit.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName,
      module: "loans", entityType: "loan", entityId: id, action: "UPDATE", subject: updated.name,
      before: { name: loan.name, vendorId: loan.lenderVendorId, version: loan.version },
      after: { name: updated.name, vendorId: updated.lenderVendorId, version: updated.version },
      metadata: { groupId: loan.groupId },
    });
    return updated;
  }

  @Atomic
  async updateCreditCard(auth: AuthContext, id: string, dto: UpdateCreditCardDto) {
    const card = await this.prisma.creditCard.findFirst({ where: { id, householdId: auth.householdId } });
    if (!card) throw new DomainException(HttpStatus.NOT_FOUND, "CARD_NOT_FOUND", "Card not found.");
    await this.authz.assertPermission(auth, { module: "credit_cards", action: "write" });
    await this.authz.assertParticipantPrivateAccess(auth, card.ownerParticipantId, "credit_cards", "write");
    if (card.groupId) await this.authz.assertGroupAccess(auth, card.groupId, "credit_cards", "write");
    if (card.version !== dto.version) throwVersionConflict(card.version, "CreditCard");
    await this.checkVendor(auth.householdId, dto.vendorId);
    const updated = await this.prisma.creditCard.update({
      where: { id, version: dto.version },
      data: {
        name: dto.name.trim(), vendorId: dto.vendorId, dueDay: dto.dueDay,
        creditLimitMinor: parseMinorUnits(dto.creditLimitMinor, "creditLimitMinor"),
        nominalRateBps: dto.nominalRateBps, version: { increment: 1 },
      },
    });
    await this.audit.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName,
      module: "credit_cards", entityType: "credit_card", entityId: id, action: "UPDATE", subject: updated.name,
      before: { version: card.version }, after: { version: updated.version },
      metadata: { ownerParticipantId: card.ownerParticipantId, groupId: card.groupId },
    });
    return updated;
  }

  @Atomic
  async createLoan(auth: AuthContext, dto: CreateLoanDto, key?: string) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "loans", "write");
    assertValidIsoDate(dto.startDate, "startDate");

    await this.checkVendor(auth.householdId, dto.lenderVendorId);
    const intent = await claimFinancialIntent(this.prisma, auth, "create-loan", key, dto);
    if (intent.replay) return this.getLoan(auth, intent.id);
    const created = await this.createLoanInClient(this.prisma, auth, dto, intent.id);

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
      metadata: { groupId: created.groupId },
    });
    return created;
  }

  private async createLoanInClient(
    db: Prisma.TransactionClient | PrismaService,
    auth: AuthContext,
    dto: CreateLoanDto,
    id?: string,
  ) {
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

    return db.loan.create({
      data: {
        id,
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
  }

  private async regenerateScheduleTx(
    tx: Prisma.TransactionClient,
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
    const loan = await tx.loan.findUniqueOrThrow({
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

    const scheduleVer = await tx.loanScheduleVersion.create({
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

    await tx.loan.update({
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

  @Atomic
  async recordRateChange(auth: AuthContext, loanId: string, dto: LoanRateChangeDto, key?: string) {
    assertValidIsoDate(dto.effectiveFrom, "effectiveFrom");
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");

    const intent = await claimFinancialIntent(this.prisma, auth, "loan-rate-change", key, { loanId, dto });
    if (intent.replay) return this.getLoan(auth, loanId);

    const feeMinor = dto.termFeeMinor
      ? parseMinorUnits(dto.termFeeMinor, "termFeeMinor")
      : loan.termFeeMinor;
    const mode = dto.adjustmentMode ?? "ADJUST_PAYMENT";

    await this.store.atomic(async (tx) => {
      const scheduleVer = await this.regenerateScheduleTx(
        tx,
        loanId,
        periodKeyFromDate(dto.effectiveFrom),
        dto.reason?.trim() || "Interest rate / terms update",
        {
          nominalRateBps: dto.nominalRateBps,
          termFeeMinor: feeMinor,
          explicitTermMinor: mode === "SHORTEN_TERM" ? loan.scheduledTermMinor : null,
        },
      );

      await tx.loanTermHistory.create({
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
      metadata: { groupId: loan.groupId },
    });

    return this.getLoan(auth, loanId);
  }

  @Atomic
  async addDeferral(auth: AuthContext, loanId: string, dto: LoanDeferralDto, key?: string) {
    assertValidIsoDate(dto.startDate, "startDate");
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");

    const intent = await claimFinancialIntent(this.prisma, auth, "loan-deferral", key, { loanId, dto });
    if (intent.replay) return this.getLoan(auth, loanId);

    await this.store.atomic(async (tx) => {
      await tx.loanDeferral.create({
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
        tx,
        loanId,
        periodKeyFromDate(dto.startDate),
        `Deferral (${dto.mode}, ${dto.months}m)`,
        {
          remainingMonths: loan.remainingMonths + dto.months,
          deferrals: [{ startMonthIndex: 1, months: dto.months, mode: dto.mode }],
        },
      );
    });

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
      metadata: { groupId: loan.groupId },
    });

    return this.getLoan(auth, loanId);
  }

  @Atomic
  async recordExtraRepayment(
    auth: AuthContext,
    loanId: string,
    dto: LoanExtraRepaymentDto,
    key?: string,
  ) {
    assertValidIsoDate(dto.effectiveDate, "effectiveDate");
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");

    const intent = await claimFinancialIntent(this.prisma, auth, "recordExtraRepayment", key, { loanId, dto });
    if (intent.replay) return this.getLoan(auth, loanId);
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

    const linkedExpenseId = await this.store.atomic(async (tx) => {
      let expId: string | null = null;
      if (dto.createLinkedExpense !== false) {
        const openPeriod = await tx.period.findUnique({
          where: { householdId_periodKey: { householdId: auth.householdId, periodKey } },
        });
        if (openPeriod && openPeriod.status === "OPEN") {
          const exp = await tx.expense.create({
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
          expId = exp.id;
        }
      }

      await tx.loanPrincipalEvent.create({
        data: {
          loanId,
          eventType: "EXTRA_REPAYMENT",
          amountMinor,
          balanceAfterMinor: newBalance,
          effectiveDate: dto.effectiveDate,
          linkedExpenseId: expId,
          reason: dto.reason?.trim() ?? "Extra principal repayment",
          createdByUserId: auth.userId,
          createdByName: auth.displayName,
        },
      });
      await tx.loan.update({
        where: { id: loanId, version: loan.version },
        data: {
          currentActualBalanceMinor: newBalance,
          status: newBalance === 0n ? "CLOSED" : loan.status,
          closedAt: newBalance === 0n ? new Date() : loan.closedAt,
          version: { increment: 1 },
        },
      });

      if (newBalance > 0n) {
        const mode = dto.adjustmentMode ?? "SHORTEN_TERM";
        await this.regenerateScheduleTx(
          tx,
          loanId,
          periodKey,
          "Extra principal repayment schedule update",
          {
            explicitTermMinor: mode === "SHORTEN_TERM" ? loan.scheduledTermMinor : null,
          },
        );
      }

      return expId;
    });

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
      metadata: { groupId: loan.groupId },
    });

    return this.getLoan(auth, loanId);
  }

  @Atomic
  async reconcileBalance(auth: AuthContext, loanId: string, dto: LoanReconcileDto, key?: string) {
    assertValidIsoDate(dto.effectiveDate, "effectiveDate");
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");

    const intent = await claimFinancialIntent(this.prisma, auth, "loan-reconcile", key, { loanId, dto });
    if (intent.replay) return this.getLoan(auth, loanId);

    const actualBalanceMinor = parseMinorUnits(dto.actualBalanceMinor, "actualBalanceMinor");
    const deltaReduction = loan.currentActualBalanceMinor - actualBalanceMinor;

    await this.store.atomic(async (tx) => {
      await tx.loanPrincipalEvent.create({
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
      });
      await tx.loan.update({
        where: { id: loanId, version: loan.version },
        data: {
          currentActualBalanceMinor: actualBalanceMinor,
          version: { increment: 1 },
        },
      });

      if (actualBalanceMinor > 0n) {
        await this.regenerateScheduleTx(
          tx,
          loanId,
          periodKeyFromDate(dto.effectiveDate),
          `Manual reconciliation: ${dto.reason.trim()}`,
        );
      }
    });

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
      metadata: { groupId: loan.groupId },
    });

    return this.getLoan(auth, loanId);
  }

  @Atomic
  async closeLoan(auth: AuthContext, loanId: string, reason?: string) {
    const loan = await this.prisma.loan.findUnique({ where: { id: loanId } });
    if (!loan || loan.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "LOAN_NOT_FOUND", "Loan not found.");
    }
    await this.authz.assertGroupAccess(auth, loan.groupId, "loans", "write");
    // A repeated close keeps the date and reason of the first one.
    if (loan.status === "CLOSED") return loan;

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
      metadata: { groupId: loan.groupId },
    });
    return updated;
  }

  // ---- REFINANCING (FR-053) ----

  async previewRefinanceAuthorized(auth: AuthContext, dto: RefinancePreviewDto) {
    await this.authz.assertPermission(auth, { module: "loans", action: "read" });
    return this.previewRefinance(dto);
  }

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

  @Atomic
  async executeRefinance(auth: AuthContext, dto: ExecuteRefinanceDto) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "loans", "write");
    assertValidIsoDate(dto.startDate, "startDate");

    if (dto.idempotencyKey) {
      await claimFinancialIntent(this.prisma, auth, "refinance", dto.idempotencyKey, dto);
      const existingRec = await this.prisma.refinancingRecord.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
        include: { newLoan: true },
      });
      if (existingRec) {
        if (existingRec.householdId !== auth.householdId || existingRec.createdByUserId !== auth.userId ||
            existingRec.newLoan.groupId !== dto.groupId) {
          throw new DomainException(
            HttpStatus.CONFLICT,
            "IDEMPOTENCY_KEY_REUSED",
            "Idempotency key already used.",
          );
        }
        return {
          newLoan: existingRec.newLoan,
          refinancingRecord: existingRec,
          closedOldLoanIds: existingRec.oldLoansClosedAtomically
            ? (JSON.parse(existingRec.oldLoanIdsJson) as string[])
            : [],
          idempotentReplay: true,
        };
      }
    }

    const split = this.previewRefinance(dto);
    const oldLoanIds = [
      ...new Set(dto.oldDebts.map((d) => d.oldLoanId).filter((id): id is string => Boolean(id))),
    ];
    const closeOldLoans = Boolean(dto.closeOldLoans);
    if (split.participantTotals.length !== await this.prisma.participant.count({
      where: { householdId: auth.householdId, id: { in: split.participantTotals.map(total => total.participantId) } },
    })) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "INVALID_REFINANCE_PARTICIPANT", "Refinancing participant unavailable.");
    }

    if (closeOldLoans && !oldLoanIds.length) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "NO_OLD_LOANS_SPECIFIED",
        "closeOldLoans=true requires at least one oldLoanId in oldDebts (PD-10).",
      );
    }
    if (oldLoanIds.length) {
      const oldLoans = await this.prisma.loan.findMany({
        where: { id: { in: oldLoanIds }, householdId: auth.householdId },
      });
      if (oldLoans.length !== oldLoanIds.length) {
        throw new DomainException(
          HttpStatus.NOT_FOUND,
          "OLD_LOAN_NOT_FOUND",
          "One or more referenced oldLoanIds were not found in this household.",
        );
      }
      for (const oldLoan of oldLoans) {
        await this.authz.assertGroupAccess(auth, oldLoan.groupId, "loans", closeOldLoans ? "write" : "read");
        if (!closeOldLoans) continue;
        if (oldLoan.status !== "ACTIVE") {
          throw new DomainException(
            HttpStatus.CONFLICT,
            "OLD_LOAN_NOT_ACTIVE",
            `Old loan '${oldLoan.name}' is already ${oldLoan.status} and cannot be refinanced/closed again.`,
          );
        }
        const includedAmount = dto.oldDebts
          .filter(debt => debt.oldLoanId === oldLoan.id)
          .reduce((sum, debt) => sum + parseMinorUnits(debt.amountMinor), 0n);
        if (includedAmount !== oldLoan.currentActualBalanceMinor) {
          throw new DomainException(
            HttpStatus.CONFLICT,
            "REFINANCE_BALANCE_CHANGED",
            "The refinanced amount must match the current balance before closing an old loan. Review again.",
          );
        }
      }
    }

    const now = new Date();
    const { debtRule, newLoan, record, closedOldLoanIds } = await this.store.atomic(
      async (tx) => {
        // Create dedicated debt allocation rule reflecting exact refinancing ownership split
        const createdDebtRule = await tx.allocationRule.create({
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

        const createdLoan = await this.createLoanInClient(tx, auth, {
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
          debtAllocationRuleId: createdDebtRule.id,
          termAllocationRuleId: createdDebtRule.id,
        });

        const closedIds: string[] = [];
        if (closeOldLoans) {
          // PD-10: Atomically mark user-confirmed old loans as REFINANCED while preserving complete history.
          for (const oldId of oldLoanIds) {
            const oldLoan = await tx.loan.findUniqueOrThrow({ where: { id: oldId } });
            await tx.loanPrincipalEvent.create({
              data: {
                loanId: oldId,
                eventType: "REFINANCE_CLOSE",
                amountMinor: oldLoan.currentActualBalanceMinor,
                balanceAfterMinor: 0n,
                effectiveDate: dto.startDate,
                reason: `Refinanced into ${createdLoan.name} (${createdLoan.id})`,
                createdByUserId: auth.userId,
                createdByName: auth.displayName,
              },
            });
            await tx.loan.update({
              where: { id: oldId },
              data: {
                status: "REFINANCED",
                currentActualBalanceMinor: 0n,
                closedAt: now,
                closeReason: `Refinanced into ${createdLoan.name}`,
                version: { increment: 1 },
              },
            });
            closedIds.push(oldId);
          }
        }

        const createdRecord = await tx.refinancingRecord.create({
          data: {
            householdId: auth.householdId,
            newLoanId: createdLoan.id,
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
            oldLoansClosedAtomically: closeOldLoans,
            idempotencyKey: dto.idempotencyKey ?? null,
            createdByUserId: auth.userId,
          },
        });

        return {
          debtRule: createdDebtRule,
          newLoan: createdLoan,
          record: createdRecord,
          closedOldLoanIds: closedIds,
        };
      },
    );

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "loans",
      entityType: "loan",
      entityId: newLoan.id,
      action: "REFINANCE",
      subject: newLoan.name,
      after: {
        newLoanId: newLoan.id,
        originalPrincipalMinor: newLoan.originalPrincipalMinor,
        oldLoanIds,
        closedOldLoanIds,
      },
      metadata: { groupId: dto.groupId },
    });

    return {
      newLoan,
      debtAllocationRule: debtRule,
      refinancingRecord: record,
      split,
      closedOldLoanIds,
      reminder: closeOldLoans
        ? "Referenced old loans were atomically marked REFINANCED with full history preserved."
        : "Old loans remain ACTIVE until explicitly closed via POST /api/v1/loans/:id/close. Active debt totals will surface a refinancing overlap warning until closed.",
    };
  }

  // ---- CREDIT CARDS (FR-054) ----

  async listCreditCards(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "credit_cards", action: "read" });
    const now = new Date();
    const [accessibleGroupIds, tempTargets, sharedCardGrants] = await Promise.all([
      this.authz.getAccessibleGroupIds(auth, "credit_cards", "read"),
      auth.isAdmin
        ? this.authz.getActiveTempAdminTargetIds(auth.userId, "credit_cards", "read")
        : Promise.resolve([] as string[]),
      this.prisma.accessGrant.findMany({
        where: {
          householdId: auth.householdId,
          userId: auth.userId,
          effect: "ALLOW",
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          objectType: "CREDIT_CARD",
          module: { in: ["credit_cards", "*"] },
          action: { in: ["read", "*"] },
        },
        select: { objectId: true },
      }),
    ]);
    const sharedCardIds = sharedCardGrants
      .map((g) => g.objectId)
      .filter((id): id is string => Boolean(id));

    const items = await this.prisma.creditCard.findMany({
      where: {
        householdId: auth.householdId,
        OR: [
          { ownerParticipantId: auth.participantId },
          ...(tempTargets.length ? [{ ownerParticipantId: { in: tempTargets } }] : []),
          ...(sharedCardIds.length ? [{ id: { in: sharedCardIds } }] : []),
          { groupId: { in: accessibleGroupIds } },
        ],
      },
      include: { vendor: { select: { id: true, name: true } } },
      orderBy: { name: "asc" },
    });
    return { items };
  }

  @Atomic
  async createCreditCard(auth: AuthContext, dto: CreateCreditCardDto, key?: string) {
    await this.authz.assertPermission(auth, { module: "credit_cards", action: "write" });
    if (dto.groupId) {
      await this.authz.assertGroupAccess(auth, dto.groupId, "credit_cards", "write");
    }
    await this.checkVendor(auth.householdId, dto.vendorId);
    const intent = await claimFinancialIntent(this.prisma, auth, "create-card", key, dto);
    if (intent.replay) return this.prisma.creditCard.findUniqueOrThrow({ where: { id: intent.id, ownerParticipantId: auth.participantId } });
    const card = await this.prisma.creditCard.create({
      data: {
        id: intent.id,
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
      metadata: { ownerParticipantId: card.ownerParticipantId, groupId: card.groupId },
    });
    return card;
  }

  @Atomic
  async createCreditCardInvoice(
    auth: AuthContext,
    cardId: string,
    dto: CreateCreditCardInvoiceDto,
    key?: string,
  ) {
    assertValidIsoDate(dto.dueDate, "dueDate");
    const card = await this.prisma.creditCard.findUnique({ where: { id: cardId } });
    if (!card || card.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "CARD_NOT_FOUND", "Credit card not found.");
    }
    if (card.groupId) {
      await this.authz.assertGroupAccess(auth, card.groupId, "credit_cards", "write");
    } else {
      await this.authz.assertParticipantPrivateAccess(
        auth,
        card.ownerParticipantId,
        "credit_cards",
        "write",
      );
    }

    const intent = await claimFinancialIntent(this.prisma, auth, "credit-card-invoice", key, { cardId, dto });
    if (intent.replay) return this.prisma.expense.findUniqueOrThrow({ where: { id: intent.id, creditCardId: cardId }, include: { allocations: true, payments: true } });

    const periodKey = periodKeyFromDate(dto.dueDate);
    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey } },
    });
    if (!period || period.status !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_NOT_OPEN",
        `Period ${periodKey} is not open.`,
      );
    }

    let targetGroupId = card.groupId;
    if (!targetGroupId) {
      const privateGroup = await this.prisma.financialGroup.findFirst({
        where: {
          householdId: auth.householdId,
          type: "PRIVATE",
          ownerParticipantId: card.ownerParticipantId,
        },
      });
      if (!privateGroup) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "PRIVATE_GROUP_NOT_FOUND",
          "No private financial group exists for the card owner.",
        );
      }
      targetGroupId = privateGroup.id;
    }

    let amountState = dto.amountState ?? "ESTIMATED";
    let finalAmountMinor = parseOptionalMinorUnits(dto.finalAmountMinor, "finalAmountMinor");
    let expectedAmountMinor = parseOptionalMinorUnits(
      dto.expectedAmountMinor,
      "expectedAmountMinor",
    );

    if (amountState === "CONFIRMED" && finalAmountMinor === null) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "AMOUNT_REQUIRED",
        "Confirmed credit card invoice requires finalAmountMinor.",
      );
    }
    if (amountState !== "CONFIRMED") {
      finalAmountMinor = null;
      if (expectedAmountMinor === null && amountState === "ESTIMATED") {
        amountState = "UNKNOWN";
      }
    } else if (expectedAmountMinor === null) {
      expectedAmountMinor = finalAmountMinor;
    }

    const allocTotal = finalAmountMinor ?? expectedAmountMinor ?? 0n;
    const resolvedAlloc = await this.allocation.computeForResource({
      householdId: auth.householdId,
      groupId: targetGroupId,
      explicitRuleId: card.allocationRuleId,
      totalMinor: allocTotal,
      asOfDate: dto.dueDate,
    });

    // FR-054: Monthly credit card invoice is a regular variable expense and does NOT mutate carriedDebtMinor.
    const expense = await this.prisma.expense.create({
      data: {
        id: intent.id,
        householdId: auth.householdId,
        periodId: period.id,
        periodKey,
        name: `${card.name} – invoice (${periodKey})`,
        description: dto.description?.trim() ?? "",
        groupId: targetGroupId,
        ownerParticipantId: card.ownerParticipantId,
        vendorId: card.vendorId,
        creditCardId: card.id,
        allocationRuleId: resolvedAlloc.ruleId === "private-owner" ? null : resolvedAlloc.ruleId,
        allocationRuleVersionId: resolvedAlloc.ruleVersionId || null,
        dueDate: dto.dueDate,
        amountState,
        finalAmountMinor,
        expectedAmountMinor,
        allocations: {
          create: resolvedAlloc.shares.map((s) => ({
            participantId: s.participantId,
            participantNameSnapshot: s.participantNameSnapshot,
            shareMinor: s.shareMinor,
            sharePercentBps: s.sharePercentBps,
            allocationRuleVersionId: resolvedAlloc.ruleVersionId || null,
            isFrozen: false,
          })),
        },
      },
      include: { allocations: true, payments: true },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "credit_cards",
      entityType: "credit_card_invoice",
      entityId: expense.id,
      action: "CREATE",
      subject: expense.name,
      after: {
        creditCardId: card.id,
        finalAmountMinor: expense.finalAmountMinor,
        expectedAmountMinor: expense.expectedAmountMinor,
      },
      metadata: { ownerParticipantId: card.ownerParticipantId, groupId: targetGroupId },
    });

    return expense;
  }

  @Atomic
  async repayCreditCardCarriedDebt(
    auth: AuthContext,
    cardId: string,
    dto: CreditCardDebtRepaymentDto,
    key?: string,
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

    const intent = await claimFinancialIntent(this.prisma, auth, "repayCreditCardCarriedDebt", key, { cardId, dto });
    if (intent.replay) return card;
    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor", { allowZero: false });
    if (amountMinor > card.carriedDebtMinor) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "REPAYMENT_EXCEEDS_CARRIED_DEBT",
        "Repayment exceeds carried credit card debt balance.",
      );
    }

    const updated = await this.prisma.creditCard.update({
      where: { id: cardId, version: card.version },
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
      metadata: {
        ownerParticipantId: card.ownerParticipantId,
        groupId: card.groupId,
        paymentDate: dto.paymentDate,
        notes: dto.notes ?? "",
      },
    });
    return updated;
  }

  // ---- PRIVATE LOANS (FR-055) ----

  async listPrivateLoans(auth: AuthContext, direction?: string) {
    await this.authz.assertPermission(auth, { module: "private_loans", action: "read" });
    const now = new Date();
    const [tempTargets, sharedLoanGrants] = await Promise.all([
      auth.isAdmin
        ? this.authz.getActiveTempAdminTargetIds(auth.userId, "private_loans", "read")
        : Promise.resolve([] as string[]),
      this.prisma.accessGrant.findMany({
        where: {
          householdId: auth.householdId,
          userId: auth.userId,
          effect: "ALLOW",
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          objectType: "PRIVATE_LOAN",
          module: { in: ["private_loans", "*"] },
          action: { in: ["read", "*"] },
        },
        select: { objectId: true },
      }),
    ]);
    const sharedLoanIds = sharedLoanGrants
      .map((g) => g.objectId)
      .filter((id): id is string => Boolean(id));

    const items = await this.prisma.privateLoan.findMany({
      where: {
        householdId: auth.householdId,
        OR: [
          { ownerParticipantId: { in: [auth.participantId, ...tempTargets] } },
          ...(sharedLoanIds.length ? [{ id: { in: sharedLoanIds } }] : []),
        ],
        ...(direction === "LENT" || direction === "BORROWED" ? { direction } : {}),
      },
      include: { payments: { orderBy: { paymentDate: "desc" } } },
      orderBy: { loanDate: "desc" },
    });
    return { items };
  }

  @Atomic
  async createPrivateLoan(auth: AuthContext, dto: CreatePrivateLoanDto, key?: string) {
    await this.authz.assertPermission(auth, { module: "private_loans", action: "write" });
    const intent = await claimFinancialIntent(this.prisma, auth, "create-private-loan", key, dto);
    if (intent.replay) return this.prisma.privateLoan.findUniqueOrThrow({ where: { id: intent.id, ownerParticipantId: auth.participantId } });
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
        id: intent.id,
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
      metadata: { ownerParticipantId: loan.ownerParticipantId },
    });
    return loan;
  }

  @Atomic
  async recordPrivateLoanRepayment(
    auth: AuthContext,
    privateLoanId: string,
    dto: PrivateLoanRepaymentDto,
    key?: string,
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

    const intent = await claimFinancialIntent(this.prisma, auth, "recordPrivateLoanRepayment", key, { privateLoanId, dto });
    if (intent.replay) return { payment: await this.prisma.privateLoanPayment.findUniqueOrThrow({ where: { id: intent.id, privateLoanId } }), privateLoan: loan };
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
    const payment = await this.prisma.privateLoanPayment.create({
        data: {
          id: intent.id,
          privateLoanId,
          amountMinor,
          paymentDate: dto.paymentDate,
          notes: dto.notes?.trim() ?? "",
          createdByUserId: auth.userId,
        },
      });
    const updated = await this.prisma.privateLoan.update({
        where: { id: privateLoanId, version: loan.version },
        data: {
          remainingPrincipalMinor: nextRemaining,
          status: nextRemaining === 0n ? "SETTLED" : "ACTIVE",
          version: { increment: 1 },
        },
      });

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
      metadata: { ownerParticipantId: loan.ownerParticipantId },
    });

    return { payment, privateLoan: updated };
  }
}
