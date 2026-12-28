import { HttpStatus, Injectable } from "@nestjs/common";
import { claimFinancialIntent } from "../../common/financial-intent";
import type { AuthContext } from "../../common/decorators";
import { DomainException, throwVersionConflict } from "../../common/errors";
import { parseMinorUnits, parseOptionalMinorUnits } from "../../common/money";
import { buildPaginatedResult, normalizePagination } from "../../common/pagination";
import {
  anchoredDateForPeriod,
  assertValidIsoDate,
  nextPeriodKey,
  periodKeyFromDate,
  todayInTimeZone,
} from "../../domain/dates";
import { deriveExpenseStatus } from "../../domain/expenses-and-settlements";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AllocationRulesService } from "../allocation/allocation.service";
import { HistoricalAllocationService } from "../allocation/historical-allocation.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import { BillingService } from "../billing/billing.service";
import { LoanScheduleService } from "../billing/loan-schedule.service";
import type {
  AddSubscriptionPriceVersionDto,
  BulkExpenseActionDto,
  CancelExpenseDto,
  CreateExpenseDto,
  CreateSubscriptionDto,
  CreateTemplateDto,
  DuplicateExpenseDto,
  UpdateExpenseDto,
  UpdateSubscriptionDto,
  UpdateTemplateDto,
} from "./expenses.dto";
import { expensesWithCorrections, paidTotal, type EffectivePayment } from "../payments/paid-totals";

@Injectable()
export class ExpensesService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly allocation: AllocationRulesService,
    private readonly history: HistoricalAllocationService,
    private readonly billing: BillingService,
    private readonly schedules: LoanScheduleService,
    private readonly audit: AuditService,
  ) {}

  private async getHouseholdToday(householdId: string): Promise<string> {
    const settings = await this.prisma.householdSettings.findUnique({
      where: { householdId },
      select: { timeZone: true },
    });
    return todayInTimeZone(settings?.timeZone ?? "Europe/Oslo");
  }

  /**
   * PD-08: Enabling autoMarkPaid strictly requires an explicit, active, group-authorized responsiblePayerId.
   * Never infer or fall back to owner, creator, or group admin.
   */
  private async assertValidAutoPayPayer(
    householdId: string,
    groupId: string,
    autoMarkPaid: boolean,
    responsiblePayerId: string | null | undefined,
  ): Promise<void> {
    if (!autoMarkPaid) return;
    if (!responsiblePayerId) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "AUTO_PAY_PAYER_REQUIRED",
        "Enabling automatic payment requires an explicit responsiblePayerId (PD-08).",
      );
    }
    const payer = await this.prisma.participant.findUnique({
      where: { id: responsiblePayerId },
    });
    if (!payer || payer.householdId !== householdId) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "AUTO_PAY_PAYER_INVALID",
        "Configured responsiblePayerId does not belong to this household.",
      );
    }
    if (payer.isArchived) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "AUTO_PAY_PAYER_INACTIVE",
        "Configured responsiblePayerId is archived/inactive and cannot be used for automatic payments.",
      );
    }
    const group = await this.prisma.financialGroup.findUnique({
      where: { id: groupId },
      include: { memberships: { where: { participantId: responsiblePayerId, status: "ACTIVE" } } },
    });
    const isAuthorizedPayer =
      Boolean(group) &&
      (group!.ownerParticipantId === responsiblePayerId || group!.memberships.length > 0);
    if (!isAuthorizedPayer) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "AUTO_PAY_PAYER_NOT_IN_GROUP",
        "Configured responsiblePayerId must be an active member of the expense's financial group.",
      );
    }
  }

  private async assertOpenPeriod(householdId: string, periodKey: string) {
    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId, periodKey } },
    });
    if (!period) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "PERIOD_NOT_FOUND",
        `Financial period ${periodKey} does not exist. Open the period first.`,
      );
    }
    if (period.status !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_NOT_OPEN",
        `Financial period ${periodKey} is ${period.status} and cannot be modified directly.`,
      );
    }
    return period;
  }

  private decorateExpense<
    T extends {
      finalAmountMinor: bigint | null;
      expectedAmountMinor: bigint | null;
      amountState: string;
      isCancelled: boolean;
      dueDate: string;
      period?: { status: string };
      payments: EffectivePayment[];
    },
  >(expense: T, todayDate: string, mayWrite: boolean) {
    const validPaidMinor = paidTotal(expense.payments);

    const derived = deriveExpenseStatus({
      finalAmountMinor: expense.finalAmountMinor,
      expectedAmountMinor: expense.expectedAmountMinor,
      amountState: expense.amountState,
      isCancelled: expense.isCancelled,
      dueDate: expense.dueDate,
      todayDate,
      validPaidMinor,
    });

    const isOpen = (expense.period?.status ?? "OPEN") === "OPEN";
    return {
      ...expense,
      derivedStatus: derived.status,
      effectiveAmountMinor: derived.effectiveAmountMinor,
      paidMinor: derived.paidMinor,
      remainingMinor: derived.remainingMinor,
      overpaidMinor: derived.overpaidMinor,
      capabilities: {
        mayEdit: mayWrite && isOpen && !expense.isCancelled,
        mayPay:
          mayWrite &&
          isOpen &&
          !expense.isCancelled &&
          expense.finalAmountMinor !== null &&
          expense.finalAmountMinor > 0n,
        mayReverse: mayWrite && isOpen && validPaidMinor > 0n,
        mayCancel: mayWrite && isOpen && !expense.isCancelled,
      },
    };
  }

  async listExpenses(
    auth: AuthContext,
    query: {
      page?: string;
      pageSize?: string;
      search?: string;
      periodKey?: string;
      groupId?: string;
      categoryId?: string;
      vendorId?: string;
      status?: string;
      dueFrom?: string;
      dueTo?: string;
      minAmountMinor?: string;
      maxAmountMinor?: string;
      sortBy?: string;
      sortDir?: string;
    },
  ) {
    await this.authz.assertPermission(auth, { module: "expenses", action: "read" });
    const [accessibleGroupIds, writableGroupIds, formerMemberships, mayWrite, todayDate] = await Promise.all([
      this.authz.getAccessibleGroupIds(auth, "expenses", "read"),
      this.authz.getAccessibleGroupIds(auth, "expenses", "write"),
      this.authz.getFormerGroupMemberships(auth.participantId),
      this.authz.hasPermission(auth, { module: "expenses", action: "write" }),
      this.getHouseholdToday(auth.householdId),
    ]);

    const activeGroupSet = new Set(accessibleGroupIds);
    const formerGroupIds = [...formerMemberships.keys()].filter((gid) => !activeGroupSet.has(gid));
    const allQueryableGroupIds = [...activeGroupSet, ...formerGroupIds];

    if (query.groupId && !allQueryableGroupIds.includes(query.groupId)) {
      throw new DomainException(HttpStatus.FORBIDDEN, "GROUP_ACCESS_DENIED", "Group not accessible.");
    }

    const params = normalizePagination(query, 25, 200);
    const where = {
      householdId: auth.householdId,
      groupId: query.groupId ? query.groupId : { in: allQueryableGroupIds },
      ...(query.periodKey ? { periodKey: query.periodKey } : {}),
      ...(query.categoryId === "uncategorized"
        ? { categoryId: null }
        : query.categoryId
          ? { categoryId: query.categoryId }
          : {}),
      ...(query.vendorId ? { vendorId: query.vendorId } : {}),
      ...(query.dueFrom || query.dueTo
        ? {
            dueDate: {
              ...(query.dueFrom ? { gte: query.dueFrom } : {}),
              ...(query.dueTo ? { lte: query.dueTo } : {}),
            },
          }
        : {}),
      ...(params.search
        ? {
            OR: [
              { name: { contains: params.search } },
              { description: { contains: params.search } },
            ],
          }
        : {}),
    };

    const dir = query.sortDir === "desc" ? "desc" : "asc";
    const orderBy =
      query.sortBy === "name"
        ? { name: dir as "asc" | "desc" }
        : query.sortBy === "amount"
          ? { finalAmountMinor: dir as "asc" | "desc" }
          : { dueDate: dir as "asc" | "desc" };

    const raw = await this.prisma.expense.findMany({
      where,
      orderBy: [orderBy, { id: "asc" }],
      include: {
        period: { select: { status: true } },
        category: { select: { id: true, name: true, artworkKind: true, artworkValue: true, artworkColor: true } },
        vendor: { select: { id: true, name: true, artworkKind: true, artworkValue: true, artworkColor: true } },
        paymentMethod: { select: { id: true, name: true } },
        group: { select: { id: true, name: true, type: true } },
        lines: { orderBy: { sortOrder: "asc" } },
        allocations: true,
        payments: { orderBy: { paymentDate: "asc" }, include: { reversal: true } },
        loanInstallment: { select: { principalMinor: true, interestMinor: true, feeMinor: true } },
      },
    });

    // PD-07: Former group members retain read-only access ONLY to their own historical records up to validTo.
    const authorizedRaw = raw.filter((e) => {
      if (activeGroupSet.has(e.groupId)) return true;
      const former = formerMemberships.get(e.groupId);
      if (!former) return false;
      if (e.dueDate > former.validTo) return false;
      return (
        e.ownerParticipantId === auth.participantId ||
        e.allocations.some((a) => a.participantId === auth.participantId) ||
        e.payments.some((p) => p.payerParticipantId === auth.participantId)
      );
    });

    let decorated = (await expensesWithCorrections(this.prisma, authorizedRaw)).map((e) =>
      this.decorateExpense(e, todayDate, mayWrite && writableGroupIds.includes(e.groupId)),
    );
    if (query.status) {
      const target = query.status.toUpperCase();
      decorated = decorated.filter((e) => e.derivedStatus === target);
    }
    if (query.minAmountMinor) {
      const minAmt = parseMinorUnits(query.minAmountMinor, "minAmountMinor");
      decorated = decorated.filter(
        (e) => e.effectiveAmountMinor !== null && e.effectiveAmountMinor >= minAmt,
      );
    }
    if (query.maxAmountMinor) {
      const maxAmt = parseMinorUnits(query.maxAmountMinor, "maxAmountMinor");
      decorated = decorated.filter(
        (e) => e.effectiveAmountMinor !== null && e.effectiveAmountMinor <= maxAmt,
      );
    }
    if (query.sortBy === "status") {
      decorated.sort((a, b) =>
        dir === "desc"
          ? b.derivedStatus.localeCompare(a.derivedStatus)
          : a.derivedStatus.localeCompare(b.derivedStatus),
      );
    }

    const total = decorated.length;
    const start = (params.page - 1) * params.pageSize;
    const paged = decorated.slice(start, start + params.pageSize);
    return buildPaginatedResult(paged, total, params);
  }

  async getExpense(auth: AuthContext, expenseId: string) {
    const expense = await this.prisma.expense.findUnique({
      where: { id: expenseId },
      include: {
        period: { select: { status: true } },
        category: true,
        vendor: true,
        paymentMethod: true,
        group: { select: { id: true, name: true, type: true } },
        lines: { orderBy: { sortOrder: "asc" } },
        allocations: true,
        allocationRevisions: { orderBy: { createdAt: "desc" } },
        payments: { orderBy: { createdAt: "asc" }, include: { reversal: true } },
      },
    });
    if (!expense || expense.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "EXPENSE_NOT_FOUND", "Expense not found.");
    }

    const accessible = await this.authz.getAccessibleGroupIds(auth, "expenses", "read");
    let isFormerHistoricalRead = false;
    if (accessible.includes(expense.groupId)) {
      await this.authz.assertGroupAccess(auth, expense.groupId, "expenses", "read");
    } else {
      // PD-07: Check former-member historical read boundary
      await this.authz.assertPermission(auth, { module: "expenses", action: "read" });
      const former = (await this.authz.getFormerGroupMemberships(auth.participantId)).get(
        expense.groupId,
      );
      const isOwnHistorical =
        Boolean(former) &&
        expense.dueDate <= former!.validTo &&
        (expense.ownerParticipantId === auth.participantId ||
          expense.allocations.some((a) => a.participantId === auth.participantId) ||
          expense.payments.some((p) => p.payerParticipantId === auth.participantId));
      if (!isOwnHistorical) {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          "GROUP_ACCESS_DENIED",
          "You do not have access to this financial group.",
        );
      }
      isFormerHistoricalRead = true;
    }
    const mayWrite =
      !isFormerHistoricalRead &&
      (await this.authz.hasPermission(auth, { module: "expenses", action: "write", groupId: expense.groupId })) &&
      (await this.authz.getAccessibleGroupIds(auth, "expenses", "write")).includes(expense.groupId);
    const todayDate = await this.getHouseholdToday(auth.householdId);
    const [effective] = await expensesWithCorrections(this.prisma, [expense]);
    return this.decorateExpense(effective!, todayDate, mayWrite);
  }

  @Atomic
  async createExpense(auth: AuthContext, dto: CreateExpenseDto, key?: string) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "expenses", "write");
    const intent = await claimFinancialIntent(this.prisma, auth, "create-expense", key, dto);
    if (intent.replay) return this.getExpense(auth, intent.id);
    return this.insertExpense(auth, dto, intent.id);
  }

  /** The caller has checked write access and claimed the operation inside this transaction. */
  private async insertExpense(auth: AuthContext, dto: CreateExpenseDto, id: string) {
    assertValidIsoDate(dto.dueDate, "dueDate");
    await this.assertValidAutoPayPayer(
      auth.householdId,
      dto.groupId,
      Boolean(dto.autoMarkPaid),
      dto.responsiblePayerId,
    );

    const periodKey = periodKeyFromDate(dto.dueDate);
    const period = await this.assertOpenPeriod(auth.householdId, periodKey);

    const parsedLines = (dto.lines ?? []).map((line, idx) => ({
      name: line.name.trim(),
      amountMinor: parseMinorUnits(line.amountMinor, `lines[${idx}].amountMinor`),
      sortOrder: idx,
    }));

    const lineSum = parsedLines.length
      ? parsedLines.reduce((s, l) => s + l.amountMinor, 0n)
      : null;

    let amountState = dto.amountState ?? "CONFIRMED";
    let finalAmountMinor =
      lineSum !== null
        ? lineSum
        : parseOptionalMinorUnits(dto.finalAmountMinor, "finalAmountMinor");
    let expectedAmountMinor =
      lineSum !== null
        ? lineSum
        : parseOptionalMinorUnits(dto.expectedAmountMinor, "expectedAmountMinor");

    if (amountState === "CONFIRMED" && finalAmountMinor === null) {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "AMOUNT_REQUIRED",
        "Confirmed expense requires finalAmountMinor or invoice lines.",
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

    await this.allocation.assertRuleSelectable(auth.householdId, dto.groupId, dto.allocationRuleId);
    const allocTotal = finalAmountMinor ?? expectedAmountMinor ?? 0n;
    const resolvedAlloc = await this.allocation.computeForResource({
      householdId: auth.householdId,
      groupId: dto.groupId,
      explicitRuleId: dto.allocationRuleId ?? null,
      categoryId: dto.categoryId ?? null,
      totalMinor: allocTotal,
      asOfDate: dto.dueDate,
    });

    const created = await this.prisma.expense.create({
      data: {
        id,
        householdId: auth.householdId,
        periodId: period.id,
        periodKey,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? "",
        groupId: dto.groupId,
        ownerParticipantId: auth.participantId,
        categoryId: dto.categoryId ?? null,
        vendorId: dto.vendorId ?? null,
        paymentMethodId: dto.paymentMethodId ?? null,
        allocationRuleId:
          resolvedAlloc.ruleId === "private-owner" ? null : resolvedAlloc.ruleId,
        allocationRuleVersionId: resolvedAlloc.ruleVersionId || null,
        responsiblePayerId: dto.responsiblePayerId ?? null,
        dueDate: dto.dueDate,
        amountState,
        finalAmountMinor,
        expectedAmountMinor,
        autoMarkPaid: dto.autoMarkPaid ?? false,
        lines: { create: parsedLines },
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
      include: {
        period: { select: { status: true } },
        lines: true,
        allocations: true,
        payments: true,
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "expenses",
      entityType: "expense",
      entityId: created.id,
      action: "CREATE",
      subject: created.name,
      after: {
        id: created.id,
        periodKey: created.periodKey,
        finalAmountMinor: created.finalAmountMinor,
        expectedAmountMinor: created.expectedAmountMinor,
      },
      metadata: { groupId: created.groupId },
    });

    const todayDate = await this.getHouseholdToday(auth.householdId);
    return this.decorateExpense(created, todayDate, true);
  }

  @Atomic
  async updateExpense(auth: AuthContext, expenseId: string, dto: UpdateExpenseDto) {
    const existing = await this.prisma.expense.findUnique({
      where: { id: expenseId },
      include: {
        period: true,
        payments: true,
        lines: true,
        allocations: true,
      },
    });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "EXPENSE_NOT_FOUND", "Expense not found.");
    }
    await this.authz.assertGroupAccess(auth, existing.groupId, "expenses", "write");

    if (existing.version !== dto.version) {
      throwVersionConflict(existing.version, "Expense");
    }

    // Reject edits to closed-period expenses even if client attempts to move dueDate to open period
    if (existing.period.status !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_CLOSED",
        "Cannot edit an expense belonging to a closed or frozen period. Use authorized post-close corrections.",
      );
    }

    const nextDueDate = dto.dueDate ?? existing.dueDate;
    assertValidIsoDate(nextDueDate, "dueDate");
    const nextPeriodKey = periodKeyFromDate(nextDueDate);
    const nextPeriod =
      nextPeriodKey === existing.periodKey
        ? existing.period
        : await this.assertOpenPeriod(auth.householdId, nextPeriodKey);

    const parsedLines =
      dto.lines !== undefined
        ? dto.lines.map((line, idx) => ({
            name: line.name.trim(),
            amountMinor: parseMinorUnits(line.amountMinor, `lines[${idx}].amountMinor`),
            sortOrder: idx,
          }))
        : null;

    let nextAmountState = dto.amountState ?? existing.amountState;
    let nextFinalMinor =
      parsedLines !== null && parsedLines.length > 0
        ? parsedLines.reduce((s, l) => s + l.amountMinor, 0n)
        : dto.finalAmountMinor !== undefined
          ? parseOptionalMinorUnits(dto.finalAmountMinor, "finalAmountMinor")
          : existing.finalAmountMinor;
    const nextExpectedMinor =
      dto.expectedAmountMinor !== undefined
        ? parseOptionalMinorUnits(dto.expectedAmountMinor, "expectedAmountMinor")
        : existing.expectedAmountMinor;

    if (nextAmountState !== "CONFIRMED" && dto.finalAmountMinor === undefined && parsedLines === null) {
      nextFinalMinor = null;
    } else if (nextFinalMinor !== null && dto.amountState === undefined) {
      nextAmountState = "CONFIRMED";
    }
    if (nextFinalMinor !== existing.finalAmountMinor) await this.assertNotCorrected(expenseId);
    const loanParts = await this.loanBillChange(existing, dto, nextFinalMinor);

    // FR-024: If final amount was unknown and confirmed AFTER due date while autoMarkPaid is on,
    // require explicit manual payment confirmation rather than silently auto-paying late.
    const todayDate = await this.getHouseholdToday(auth.householdId);
    const wasUnknown = existing.finalAmountMinor === null;
    const isNowConfirmed = nextFinalMinor !== null;
    const autoMark = dto.autoMarkPaid ?? existing.autoMarkPaid;
    const nextResponsiblePayerId =
      dto.responsiblePayerId !== undefined
        ? dto.responsiblePayerId
        : existing.responsiblePayerId;
    await this.assertValidAutoPayPayer(
      auth.householdId,
      existing.groupId,
      autoMark,
      nextResponsiblePayerId,
    );
    const requiresManualConfirm =
      existing.requiresManualConfirm ||
      (wasUnknown && isNowConfirmed && autoMark && nextDueDate < todayDate);

    const nextCategoryId =
      dto.categoryId !== undefined ? dto.categoryId : existing.categoryId;
    const nextRuleId =
      dto.allocationRuleId !== undefined ? dto.allocationRuleId : existing.allocationRuleId;
    if (nextRuleId !== existing.allocationRuleId) await this.allocation.assertRuleSelectable(auth.householdId, existing.groupId, nextRuleId);

    const allocTotal = nextFinalMinor ?? nextExpectedMinor ?? 0n;
    // A bill from an earlier month keeps the shares decided for it, until somebody chooses another rule.
    const kept = existing.allocationBasis && nextRuleId === existing.allocationRuleId ? await this.history.forChangedAmount(expenseId, allocTotal) : null;
    const resolvedAlloc = kept ?? await this.allocation.computeForResource({
      householdId: auth.householdId,
      groupId: existing.groupId,
      explicitRuleId: nextRuleId,
      categoryId: nextCategoryId,
      totalMinor: allocTotal,
      asOfDate: nextDueDate,
    });

    // Preserves ALL existing ExpensePayment records while recomputing status (FR-024)
    // Uses atomic compare-and-swap on `version` inside the transaction to prevent lost updates (DEF-015)
    const updated = await this.store.atomic(async (tx) => {
      const cas = await tx.expense.updateMany({
        where: { id: expenseId, version: dto.version },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
          categoryId: nextCategoryId,
          ...(dto.vendorId !== undefined ? { vendorId: dto.vendorId } : {}),
          ...(dto.paymentMethodId !== undefined ? { paymentMethodId: dto.paymentMethodId } : {}),
          allocationRuleId:
            resolvedAlloc.ruleId === "private-owner" ? null : resolvedAlloc.ruleId,
          allocationRuleVersionId: resolvedAlloc.ruleVersionId || null,
          ...(existing.allocationBasis && !kept ? { allocationBasis: "MANUAL" } : {}),
          ...(dto.responsiblePayerId !== undefined
            ? { responsiblePayerId: dto.responsiblePayerId }
            : {}),
          periodId: nextPeriod.id,
          periodKey: nextPeriodKey,
          dueDate: nextDueDate,
          amountState: nextAmountState,
          finalAmountMinor: nextFinalMinor,
          expectedAmountMinor: nextExpectedMinor,
          autoMarkPaid: autoMark,
          requiresManualConfirm,
          version: { increment: 1 },
        },
      });
      if (cas.count === 0) {
        const latest = await tx.expense.findUnique({
          where: { id: expenseId },
          select: { version: true },
        });
        throwVersionConflict(latest?.version ?? existing.version + 1, "Expense");
      }

      if (parsedLines !== null) {
        await tx.expenseLine.deleteMany({ where: { expenseId } });
        if (parsedLines.length > 0) {
          await tx.expenseLine.createMany({
            data: parsedLines.map((l) => ({ ...l, expenseId })),
          });
        }
      }

      await tx.expenseAllocation.deleteMany({ where: { expenseId } });
      await tx.expenseAllocation.createMany({
        data: resolvedAlloc.shares.map((s) => ({
          expenseId,
          participantId: s.participantId,
          participantNameSnapshot: s.participantNameSnapshot,
          shareMinor: s.shareMinor,
          sharePercentBps: s.sharePercentBps,
          allocationRuleVersionId: resolvedAlloc.ruleVersionId || null,
          isFrozen: false,
        })),
      });

      if (loanParts) await this.schedules.setInvoiced(existing.loanInstallmentId!, loanParts);

      return tx.expense.findUniqueOrThrow({
        where: { id: expenseId },
        include: {
          period: { select: { status: true } },
          lines: true,
          allocations: true,
          payments: { include: { reversal: true } },
        },
      });
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "expenses",
      entityType: "expense",
      entityId: expenseId,
      action: "UPDATE",
      subject: updated.name,
      before: {
        finalAmountMinor: existing.finalAmountMinor,
        dueDate: existing.dueDate,
        categoryId: existing.categoryId,
      },
      after: {
        finalAmountMinor: updated.finalAmountMinor,
        dueDate: updated.dueDate,
        categoryId: updated.categoryId,
      },
      metadata: { groupId: existing.groupId },
    });

    const [effective] = await expensesWithCorrections(this.prisma, [updated]);
    return this.decorateExpense(effective!, todayDate, true);
  }

  /** In a reopened month: a correction already carries the difference in a later month. */
  private async assertNotCorrected(expenseId: string) {
    const corrections = await this.prisma.periodCorrection.findMany({ where: { referenceType: "EXPENSE", referenceId: expenseId }, select: { id: true } });
    const reversals = await this.prisma.periodCorrection.count({ where: { reversesCorrectionId: { in: corrections.map((correction) => correction.id) } } });
    if (corrections.length > reversals) {
      throw new DomainException(HttpStatus.CONFLICT, "EXPENSE_HAS_CORRECTIONS",
        "A correction of this bill is already booked in a later month. Record a further correction instead of changing the bill.");
    }
  }

  /**
   * The amount of a loan bill consists of principal, interest and fee, and the principal is what
   * reduces the debt. A new amount therefore needs all three (IPA-11).
   */
  private async loanBillChange(existing: { id: string; loanInstallmentId: string | null; finalAmountMinor: bigint | null; payments: EffectivePayment[] }, dto: UpdateExpenseDto, nextFinalMinor: bigint | null) {
    const given = [dto.loanPrincipalMinor, dto.loanInterestMinor, dto.loanFeeMinor];
    if (nextFinalMinor !== existing.finalAmountMinor && await this.prisma.loanPrincipalEvent.findFirst({
      where: { linkedExpenseId: existing.id, eventType: "EXTRA_REPAYMENT" }, select: { id: true },
    })) {
      throw new DomainException(HttpStatus.CONFLICT, "LOAN_REPAYMENT_AMOUNT_FIXED",
        "The loan balance already includes this repayment. Cancel the bill and register the repayment again.");
    }
    if (!existing.loanInstallmentId) return null;
    if (nextFinalMinor === existing.finalAmountMinor && given.every((part) => part === undefined)) return null;
    if (nextFinalMinor === null || given.some((part) => part === undefined)) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "LOAN_BILL_SPLIT_REQUIRED",
        "State the principal, interest and fee of the changed loan bill.");
    }
    const [principalMinor, interestMinor, feeMinor] = given.map((part) => parseMinorUnits(part!, "loanPart")) as [bigint, bigint, bigint];
    if (principalMinor + interestMinor + feeMinor !== nextFinalMinor) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "LOAN_BREAKDOWN_SUM_MISMATCH", "Principal, interest and fee must add up to the amount.");
    }
    if (existing.payments.some((payment) => !payment.isReversed)) {
      throw new DomainException(HttpStatus.CONFLICT, "EXPENSE_HAS_PAYMENTS", "Reverse the payments before changing the amount of a loan bill.");
    }
    return { principalMinor, interestMinor, feeMinor };
  }

  @Atomic
  async cancelExpense(auth: AuthContext, expenseId: string, dto: CancelExpenseDto) {
    const existing = await this.prisma.expense.findUnique({
      where: { id: expenseId },
      include: { period: true, payments: true },
    });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "EXPENSE_NOT_FOUND", "Expense not found.");
    }
    await this.authz.assertGroupAccess(auth, existing.groupId, "expenses", "write");
    if (existing.version !== dto.version) throwVersionConflict(existing.version, "Expense");
    if (existing.period.status !== "OPEN") {
      throw new DomainException(HttpStatus.CONFLICT, "PERIOD_CLOSED", "Cannot cancel a closed-period expense.");
    }
    if (existing.isCancelled) {
      throw new DomainException(HttpStatus.CONFLICT, "EXPENSE_CANCELLED", "The bill is already cancelled.");
    }
    await this.assertNotCorrected(expenseId);
    // A cancelled bill counts for nobody; money already paid on it would have no counterpart.
    const [current] = await expensesWithCorrections(this.prisma, [existing]);
    if (paidTotal(current!.payments) > 0n) {
      throw new DomainException(HttpStatus.CONFLICT, "EXPENSE_HAS_PAYMENTS", "Reverse the payments on this bill before cancelling it.");
    }

    const updated = await this.prisma.expense.update({
      where: { id: expenseId, version: dto.version, period: { status: "OPEN" } },
      data: {
        isCancelled: true,
        cancelledAt: new Date(),
        cancelReason: dto.reason?.trim() ?? null,
        version: { increment: 1 },
      },
      include: { period: { select: { status: true } }, payments: true },
    });
    if (existing.loanInstallmentId) await this.schedules.releaseBill(existing.loanInstallmentId, existing.periodKey);
    else await this.schedules.undoExtraRepayment(expenseId, auth, dto.reason?.trim() || "Bill for the extra repayment cancelled");

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "expenses",
      entityType: "expense",
      entityId: expenseId,
      action: "CANCEL",
      subject: updated.name,
      reason: dto.reason ?? null,
      metadata: { groupId: existing.groupId },
    });

    const todayDate = await this.getHouseholdToday(auth.householdId);
    const [effective] = await expensesWithCorrections(this.prisma, [updated]);
    return this.decorateExpense(effective!, todayDate, true);
  }

  @Atomic
  async duplicateExpense(auth: AuthContext, expenseId: string, dto: DuplicateExpenseDto, key?: string) {
    const source = await this.prisma.expense.findUnique({
      where: { id: expenseId },
      include: { lines: true },
    });
    if (!source || source.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "EXPENSE_NOT_FOUND", "Expense not found.");
    }
    await this.authz.assertGroupAccess(auth, source.groupId, "expenses", "write");
    const intent = await claimFinancialIntent(this.prisma, auth, "duplicate-expense", key, { expenseId, dto });
    if (intent.replay) return this.getExpense(auth, intent.id);

    const activePeriod = await this.prisma.period.findFirst({
      where: { householdId: auth.householdId, status: "OPEN" },
    });
    if (!activePeriod) {
      throw new DomainException(HttpStatus.CONFLICT, "NO_OPEN_PERIOD", "No active open period.");
    }

    const dueDate =
      dto.dueDate ??
      anchoredDateForPeriod(activePeriod.periodKey, Number(source.dueDate.slice(8, 10)));
    return this.insertExpense(auth, {
      name: source.name,
      description: source.description,
      groupId: source.groupId,
      categoryId: source.categoryId,
      vendorId: source.vendorId,
      paymentMethodId: source.paymentMethodId,
      allocationRuleId: source.allocationRuleId,
      responsiblePayerId: source.responsiblePayerId,
      dueDate,
      amountState: source.amountState as "CONFIRMED" | "ESTIMATED" | "UNKNOWN",
      finalAmountMinor: source.finalAmountMinor?.toString() ?? null,
      expectedAmountMinor: source.expectedAmountMinor?.toString() ?? null,
      autoMarkPaid: source.autoMarkPaid,
      lines: source.lines.map((l) => ({ name: l.name, amountMinor: l.amountMinor.toString() })),
    }, intent.id);
  }

  @Atomic
  async createTemplateFromExpense(auth: AuthContext, expenseId: string, key?: string) {
    const source = await this.prisma.expense.findUnique({
      where: { id: expenseId },
      include: { lines: true },
    });
    if (!source || source.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "EXPENSE_NOT_FOUND", "Expense not found.");
    }
    await this.authz.assertGroupAccess(auth, source.groupId, "templates", "write");
    const intent = await claimFinancialIntent(this.prisma, auth, "template-from-expense", key, { expenseId });
    if (intent.replay) return this.prisma.expenseTemplate.findUniqueOrThrow({ where: { id: intent.id }, include: { lines: true } });
    const anchorDay = Number(source.dueDate.slice(8, 10));
    return this.insertTemplate(auth, {
      name: source.name,
      description: source.description,
      groupId: source.groupId,
      categoryId: source.categoryId,
      vendorId: source.vendorId,
      paymentMethodId: source.paymentMethodId,
      allocationRuleId: source.allocationRuleId,
      responsiblePayerId: source.responsiblePayerId,
      amountState: source.amountState as "CONFIRMED" | "ESTIMATED" | "UNKNOWN",
      amountMinor: source.finalAmountMinor?.toString() ?? null,
      expectedMinor: source.expectedAmountMinor?.toString() ?? null,
      autoMarkPaid: source.autoMarkPaid,
      recurrenceUnit: "MONTH",
      recurrenceInterval: 1,
      anchorDay,
      // The expense itself is the bill for its own month.
      startDate: anchoredDateForPeriod(nextPeriodKey(source.periodKey), anchorDay),
      lines: source.lines.map((l) => ({ name: l.name, amountMinor: l.amountMinor.toString() })),
    }, intent.id);
  }

  // Not @Atomic: each item commits or rolls back alone, so a reported failure leaves no partial writes.
  async bulkAction(auth: AuthContext, dto: BulkExpenseActionDto) {
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const id of dto.expenseIds) {
      try {
        const exp = await this.prisma.expense.findUnique({
          where: { id },
          include: { period: true },
        });
        if (!exp || exp.householdId !== auth.householdId) {
          results.push({ id, ok: false, error: "NOT_FOUND" });
          continue;
        }
        await this.authz.assertGroupAccess(auth, exp.groupId, "expenses", "write");
        if (exp.period.status !== "OPEN") {
          results.push({ id, ok: false, error: "PERIOD_CLOSED" });
          continue;
        }
        if (dto.action === "CANCEL") {
          await this.cancelExpense(auth, id, { reason: dto.reason, version: exp.version });
        } else if (dto.action === "CONFIRM_ESTIMATE") {
          if (exp.expectedAmountMinor === null) {
            results.push({ id, ok: false, error: "NO_EXPECTED_AMOUNT" });
            continue;
          }
          await this.updateExpense(auth, id, {
            amountState: "CONFIRMED",
            finalAmountMinor: exp.expectedAmountMinor.toString(),
            version: exp.version,
          });
        }
        results.push({ id, ok: true });
      } catch (err: unknown) {
        results.push({
          id,
          ok: false,
          error: err instanceof DomainException ? err.message : "FAILED",
        });
      }
    }
    return { results };
  }

  // ---- RECURRING TEMPLATES ----

  async listTemplates(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "templates", action: "read" });
    const accessibleGroupIds = await this.authz.getAccessibleGroupIds(auth, "templates", "read");
    const items = await this.prisma.expenseTemplate.findMany({
      where: { householdId: auth.householdId, groupId: { in: accessibleGroupIds } },
      orderBy: { name: "asc" },
      include: {
        category: { select: { id: true, name: true } },
        vendor: { select: { id: true, name: true } },
        paymentMethod: { select: { id: true, name: true } },
        lines: true,
        subscription: true,
      },
    });
    return { items };
  }

  @Atomic
  async createTemplate(auth: AuthContext, dto: CreateTemplateDto, key?: string) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "templates", "write");
    const intent = await claimFinancialIntent(this.prisma, auth, "create-template", key, dto);
    if (intent.replay) return this.prisma.expenseTemplate.findUniqueOrThrow({ where: { id: intent.id }, include: { lines: true } });
    return this.insertTemplate(auth, dto, intent.id);
  }

  /** The caller has checked write access and claimed the operation inside this transaction. */
  private async insertTemplate(auth: AuthContext, dto: CreateTemplateDto, id: string) {
    await this.allocation.assertRuleSelectable(auth.householdId, dto.groupId, dto.allocationRuleId);
    assertValidIsoDate(dto.startDate, "startDate");
    if (dto.endDate) assertValidIsoDate(dto.endDate, "endDate");
    await this.assertValidAutoPayPayer(
      auth.householdId,
      dto.groupId,
      Boolean(dto.autoMarkPaid),
      dto.responsiblePayerId,
    );

    const lines = (dto.lines ?? []).map((l, idx) => ({
      name: l.name.trim(),
      amountMinor: parseMinorUnits(l.amountMinor, `lines[${idx}].amountMinor`),
      sortOrder: idx,
    }));

    const amountMinor =
      lines.length > 0
        ? lines.reduce((s, l) => s + l.amountMinor, 0n)
        : parseOptionalMinorUnits(dto.amountMinor, "amountMinor");
    const expectedMinor =
      parseOptionalMinorUnits(dto.expectedMinor, "expectedMinor") ?? amountMinor;

    const template = await this.prisma.expenseTemplate.create({
      data: {
        id,
        householdId: auth.householdId,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? "",
        groupId: dto.groupId,
        ownerParticipantId: auth.participantId,
        categoryId: dto.categoryId ?? null,
        vendorId: dto.vendorId ?? null,
        paymentMethodId: dto.paymentMethodId ?? null,
        allocationRuleId: dto.allocationRuleId ?? null,
        responsiblePayerId: dto.responsiblePayerId ?? null,
        amountState: dto.amountState ?? "CONFIRMED",
        amountMinor,
        expectedMinor,
        autoMarkPaid: dto.autoMarkPaid ?? false,
        recurrenceUnit: dto.recurrenceUnit,
        recurrenceInterval: dto.recurrenceInterval,
        anchorDay: dto.anchorDay,
        startDate: dto.startDate,
        endDate: dto.endDate ?? null,
        maxOccurrences: dto.maxOccurrences ?? null,
        lines: { create: lines },
      },
      include: { lines: true },
    });
    const billed = await this.billing.billOpenMonths(auth.householdId, { templateId: template.id });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "templates",
      entityType: "expense_template",
      entityId: template.id,
      action: "CREATE",
      subject: template.name,
      metadata: { groupId: template.groupId, billedInOpenMonths: billed.createdFromTemplates },
    });
    return template;
  }

  @Atomic
  async updateTemplate(auth: AuthContext, id: string, dto: UpdateTemplateDto) {
    const existing = await this.prisma.expenseTemplate.findUnique({
      where: { id }, include: { subscription: { select: { id: true } }, lines: { select: { id: true } } },
    });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "TEMPLATE_NOT_FOUND", "Template not found.");
    }
    await this.authz.assertGroupAccess(auth, existing.groupId, "templates", "write");
    if (existing.version !== dto.version) throwVersionConflict(existing.version, "ExpenseTemplate");
    if (dto.allocationRuleId !== undefined && dto.allocationRuleId !== existing.allocationRuleId) {
      await this.allocation.assertRuleSelectable(auth.householdId, existing.groupId, dto.allocationRuleId);
    }

    const nextAutoMarkPaid = dto.autoMarkPaid ?? existing.autoMarkPaid;
    const nextTemplatePayerId =
      dto.responsiblePayerId !== undefined
        ? dto.responsiblePayerId
        : existing.responsiblePayerId;
    await this.assertValidAutoPayPayer(
      auth.householdId,
      existing.groupId,
      nextAutoMarkPaid,
      nextTemplatePayerId,
    );

    const nextAmountMinor =
      dto.amountMinor !== undefined
        ? parseOptionalMinorUnits(dto.amountMinor, "amountMinor")
        : existing.amountMinor;
    const nextExpectedMinor =
      dto.expectedMinor !== undefined
        ? parseOptionalMinorUnits(dto.expectedMinor, "expectedMinor")
        : existing.expectedMinor;

    const updated = await this.prisma.expenseTemplate.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
        ...(dto.vendorId !== undefined ? { vendorId: dto.vendorId } : {}),
        ...(dto.paymentMethodId !== undefined ? { paymentMethodId: dto.paymentMethodId } : {}),
        ...(dto.allocationRuleId !== undefined ? { allocationRuleId: dto.allocationRuleId } : {}),
        ...(dto.responsiblePayerId !== undefined
          ? { responsiblePayerId: dto.responsiblePayerId }
          : {}),
        ...(dto.amountState !== undefined ? { amountState: dto.amountState } : {}),
        amountMinor: nextAmountMinor,
        expectedMinor: nextExpectedMinor,
        ...(dto.autoMarkPaid !== undefined ? { autoMarkPaid: dto.autoMarkPaid } : {}),
        ...(dto.anchorDay !== undefined ? { anchorDay: dto.anchorDay } : {}),
        ...(dto.endDate !== undefined ? { endDate: dto.endDate } : {}),
        ...(dto.maxOccurrences !== undefined ? { maxOccurrences: dto.maxOccurrences } : {}),
        version: { increment: 1 },
      },
    });

    // FR-022: a changed amount reaches the open month's unpaid bills that still have the former one.
    // Paid bills, and bills somebody has given an amount of their own, stay as they are.
    if (nextAmountMinor !== existing.amountMinor || nextExpectedMinor !== existing.expectedMinor || updated.amountState !== existing.amountState) {
      if (existing.lines.length) await this.prisma.templateLine.deleteMany({ where: { templateId: id } });
      if (existing.subscription && nextAmountMinor !== null && nextAmountMinor !== existing.amountMinor) {
        const open = await this.prisma.period.findFirst({ where: { householdId: auth.householdId, status: "OPEN" } });
        await this.prisma.subscriptionPriceVersion.create({
          data: {
            subscriptionId: existing.subscription.id, amountMinor: nextAmountMinor, reason: "",
            effectiveFrom: open ? `${open.periodKey}-01` : await this.getHouseholdToday(auth.householdId),
            createdByUserId: auth.userId, createdByName: auth.displayName,
          },
        });
      }
      await this.repriceOpenBills(auth, existing, () => updated);
    }
    await this.billing.billOpenMonths(auth.householdId, { templateId: id });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "templates",
      entityType: "expense_template",
      entityId: id,
      action: "UPDATE",
      subject: updated.name,
      before: existing,
      after: updated,
      metadata: { groupId: existing.groupId },
    });
    return updated;
  }

  /** Gives unpaid bills in the open month a new amount, if they still have the one they were made with. */
  private async repriceOpenBills(
    auth: AuthContext,
    former: { id: string; amountState: string; amountMinor: bigint | null; expectedMinor: bigint | null },
    amountsFor: (dueDate: string) => { amountState: string; amountMinor: bigint | null; expectedMinor: bigint | null },
  ) {
    const bills = await this.prisma.expense.findMany({
      where: { templateId: former.id, isCancelled: false, period: { status: "OPEN" } },
      include: { payments: true, lines: { select: { id: true } } },
    });
    const formerFinal = former.amountState === "CONFIRMED" ? former.amountMinor : null;
    for (const bill of bills) {
      if (bill.payments.some((p) => !p.isReversed && p.amountMinor > 0n)) continue;
      if (bill.finalAmountMinor !== formerFinal || bill.expectedAmountMinor !== (former.expectedMinor ?? former.amountMinor)) continue;
      const next = amountsFor(bill.dueDate);
      const nextFinal = next.amountState === "CONFIRMED" ? next.amountMinor : null;
      const nextExpected = next.expectedMinor ?? next.amountMinor;
      if (nextFinal === bill.finalAmountMinor && nextExpected === bill.expectedAmountMinor) continue;
      await this.updateExpense(auth, bill.id, {
        amountState: next.amountState as "CONFIRMED" | "ESTIMATED" | "UNKNOWN",
        finalAmountMinor: nextFinal?.toString() ?? null,
        expectedAmountMinor: nextExpected?.toString() ?? null,
        ...(bill.lines.length ? { lines: [] } : {}),
        version: bill.version,
      });
    }
  }

  @Atomic
  async setTemplateStatus(
    auth: AuthContext,
    id: string,
    status: "ACTIVE" | "PAUSED" | "STOPPED",
  ) {
    const existing = await this.prisma.expenseTemplate.findUnique({ where: { id } });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "TEMPLATE_NOT_FOUND", "Template not found.");
    }
    await this.authz.assertGroupAccess(auth, existing.groupId, "templates", "write");
    // FR-022: Pausing/stopping preserves all already generated expense instances
    const updated = await this.prisma.expenseTemplate.update({
      where: { id },
      data: { status, version: { increment: 1 } },
    });
    if (status === "ACTIVE") await this.billing.billOpenMonths(auth.householdId, { templateId: id });
    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "templates",
      entityType: "expense_template",
      entityId: id,
      action: status,
      subject: updated.name,
      metadata: { groupId: existing.groupId },
    });
    return updated;
  }

  // ---- SUBSCRIPTIONS ----

  async listSubscriptions(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "subscriptions", action: "read" });
    const accessibleGroupIds = await this.authz.getAccessibleGroupIds(
      auth,
      "subscriptions",
      "read",
    );
    const items = await this.prisma.subscription.findMany({
      where: {
        householdId: auth.householdId,
        expenseTemplate: { groupId: { in: accessibleGroupIds } },
      },
      orderBy: { name: "asc" },
      include: {
        expenseTemplate: true,
        vendor: { select: { id: true, name: true } },
        priceVersions: { orderBy: { effectiveFrom: "desc" } },
      },
    });
    return { items };
  }

  /**
   * PD-13: Validates that every explicitly configured subscription reminder recipient belongs to
   * this household, is active, and has legitimate access to the subscription's group.
   */
  private async validateSubscriptionRecipients(
    householdId: string,
    groupId: string,
    recipientUserIds: string[] | null | undefined,
  ): Promise<string | null> {
    if (!recipientUserIds || recipientUserIds.length === 0) return null;
    const uniqueIds = [...new Set(recipientUserIds)];
    const group = await this.prisma.financialGroup.findUniqueOrThrow({
      where: { id: groupId },
      include: {
        memberships: {
          where: { status: "ACTIVE" },
          include: { participant: { include: { user: true } } },
        },
      },
    });
    if (group.householdId !== householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "GROUP_NOT_FOUND", "Financial group not found.");
    }
    const allowedUserIds = new Set(
      group.memberships
        .map((m) => m.participant.user)
        .filter((u): u is NonNullable<typeof u> => Boolean(u && u.isActive))
        .map((u) => u.id),
    );
    for (const uid of uniqueIds) {
      if (!allowedUserIds.has(uid)) {
        throw new DomainException(
          HttpStatus.FORBIDDEN,
          "RECIPIENT_NOT_AUTHORIZED",
          "Subscription reminder recipient must be an active authorized member of the subscription's group (PD-13).",
        );
      }
    }
    return JSON.stringify(uniqueIds);
  }

  @Atomic
  async createSubscription(auth: AuthContext, dto: CreateSubscriptionDto, key?: string) {
    await this.authz.assertGroupAccess(auth, dto.groupId, "subscriptions", "write");
    const intent = await claimFinancialIntent(this.prisma, auth, "create-subscription", key, dto);
    if (intent.replay) return this.prisma.subscription.findUniqueOrThrow({ where: { id: intent.id }, include: { expenseTemplate: true, priceVersions: true } });
    await this.allocation.assertRuleSelectable(auth.householdId, dto.groupId, dto.allocationRuleId);
    assertValidIsoDate(dto.startDate, "startDate");
    if (dto.nextRenewalDate) assertValidIsoDate(dto.nextRenewalDate, "nextRenewalDate");
    if (dto.bindingEndDate) assertValidIsoDate(dto.bindingEndDate, "bindingEndDate");
    if (dto.cancellationDeadline) assertValidIsoDate(dto.cancellationDeadline, "cancellationDeadline");

    const validatedRecipientsJson = await this.validateSubscriptionRecipients(
      auth.householdId,
      dto.groupId,
      dto.reminderRecipientUserIds,
    );
    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor");

    const sub = await this.store.atomic(async (tx) => {
      const template = await tx.expenseTemplate.create({
        data: {
          householdId: auth.householdId,
          name: dto.name.trim(),
          groupId: dto.groupId,
          ownerParticipantId: auth.participantId,
          categoryId: dto.categoryId ?? null,
          vendorId: dto.vendorId ?? null,
          paymentMethodId: dto.paymentMethodId ?? null,
          allocationRuleId: dto.allocationRuleId ?? null,
          amountState: "CONFIRMED",
          amountMinor,
          expectedMinor: amountMinor,
          recurrenceUnit: dto.recurrenceUnit ?? "MONTH",
          recurrenceInterval: dto.recurrenceInterval ?? 1,
          anchorDay: dto.anchorDay ?? Number(dto.startDate.slice(8, 10)),
          startDate: dto.startDate,
        },
      });

      return tx.subscription.create({
        data: {
          id: intent.id,
          householdId: auth.householdId,
          expenseTemplateId: template.id,
          name: dto.name.trim(),
          vendorId: dto.vendorId ?? null,
          ownerParticipantId: auth.participantId,
          website: dto.website?.trim() ?? null,
          billingIntervalLabel: dto.billingIntervalLabel ?? "monthly",
          nextRenewalDate: dto.nextRenewalDate ?? dto.startDate,
          bindingEndDate: dto.bindingEndDate ?? null,
          cancellationDeadline: dto.cancellationDeadline ?? null,
          renewalReminderEnabled: dto.renewalReminderEnabled ?? true,
          renewalLeadDays: dto.renewalLeadDays ?? null,
          cancellationReminderEnabled: dto.cancellationReminderEnabled ?? true,
          cancellationLeadDays: dto.cancellationLeadDays ?? null,
          reminderRecipientUserIdsJson: validatedRecipientsJson,
          startDate: dto.startDate,
          priceVersions: {
            create: {
              effectiveFrom: dto.startDate,
              amountMinor,
              reason: "Initial subscription price",
              createdByUserId: auth.userId,
              createdByName: auth.displayName,
            },
          },
        },
        include: { expenseTemplate: true, priceVersions: true },
      });
    });
    await this.billing.billOpenMonths(auth.householdId, { templateId: sub.expenseTemplateId });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "subscriptions",
      entityType: "subscription",
      entityId: sub.id,
      action: "CREATE",
      subject: sub.name,
      metadata: { groupId: dto.groupId },
    });
    return sub;
  }

  @Atomic
  async updateSubscription(
    auth: AuthContext,
    subscriptionId: string,
    dto: UpdateSubscriptionDto,
  ) {
    const existing = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      include: { expenseTemplate: true },
    });
    if (!existing || existing.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "SUBSCRIPTION_NOT_FOUND", "Subscription not found.");
    }
    await this.authz.assertGroupAccess(auth, existing.expenseTemplate.groupId, "subscriptions", "write");
    if (existing.version !== dto.version) throwVersionConflict(existing.version, "Subscription");

    if (dto.nextRenewalDate) assertValidIsoDate(dto.nextRenewalDate, "nextRenewalDate");
    if (dto.bindingEndDate) assertValidIsoDate(dto.bindingEndDate, "bindingEndDate");
    if (dto.cancellationDeadline) assertValidIsoDate(dto.cancellationDeadline, "cancellationDeadline");

    const recipientsJson =
      dto.reminderRecipientUserIds !== undefined
        ? await this.validateSubscriptionRecipients(
            auth.householdId,
            existing.expenseTemplate.groupId,
            dto.reminderRecipientUserIds,
          )
        : existing.reminderRecipientUserIdsJson;

    const updated = await this.store.atomic(async (tx) => {
      const nextSub = await tx.subscription.update({
        where: { id: subscriptionId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.nextRenewalDate !== undefined ? { nextRenewalDate: dto.nextRenewalDate } : {}),
          ...(dto.bindingEndDate !== undefined ? { bindingEndDate: dto.bindingEndDate } : {}),
          ...(dto.cancellationDeadline !== undefined
            ? { cancellationDeadline: dto.cancellationDeadline }
            : {}),
          ...(dto.renewalReminderEnabled !== undefined
            ? { renewalReminderEnabled: dto.renewalReminderEnabled }
            : {}),
          ...(dto.renewalLeadDays !== undefined ? { renewalLeadDays: dto.renewalLeadDays } : {}),
          ...(dto.cancellationReminderEnabled !== undefined
            ? { cancellationReminderEnabled: dto.cancellationReminderEnabled }
            : {}),
          ...(dto.cancellationLeadDays !== undefined
            ? { cancellationLeadDays: dto.cancellationLeadDays }
            : {}),
          reminderRecipientUserIdsJson: recipientsJson,
          version: { increment: 1 },
        },
        include: { expenseTemplate: true, priceVersions: true },
      });

      // PD-13: Invalidate obsolete unread reminders when renewal or cancellation dates change.
      if (
        dto.nextRenewalDate !== undefined &&
        dto.nextRenewalDate !== existing.nextRenewalDate &&
        existing.nextRenewalDate
      ) {
        await tx.notification.deleteMany({
          where: {
            householdId: auth.householdId,
            type: "SUBSCRIPTION_RENEWAL",
            readAt: null,
            dedupeKey: { startsWith: `SUB_RENEWAL:${subscriptionId}:` },
          },
        });
      }
      if (
        dto.cancellationDeadline !== undefined &&
        dto.cancellationDeadline !== existing.cancellationDeadline &&
        existing.cancellationDeadline
      ) {
        await tx.notification.deleteMany({
          where: {
            householdId: auth.householdId,
            type: "SUBSCRIPTION_CANCELLATION_DEADLINE",
            readAt: null,
            dedupeKey: { startsWith: `SUB_CANCEL_DEADLINE:${subscriptionId}:` },
          },
        });
      }

      return nextSub;
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "subscriptions",
      entityType: "subscription",
      entityId: subscriptionId,
      action: "UPDATE",
      subject: updated.name,
      before: {
        nextRenewalDate: existing.nextRenewalDate,
        cancellationDeadline: existing.cancellationDeadline,
      },
      after: {
        nextRenewalDate: updated.nextRenewalDate,
        cancellationDeadline: updated.cancellationDeadline,
      },
      metadata: { groupId: existing.expenseTemplate.groupId },
    });
    return updated;
  }

  @Atomic
  async addSubscriptionPriceVersion(
    auth: AuthContext,
    subscriptionId: string,
    dto: AddSubscriptionPriceVersionDto,
    key?: string,
  ) {
    assertValidIsoDate(dto.effectiveFrom, "effectiveFrom");
    const sub = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      include: { expenseTemplate: true },
    });
    if (!sub || sub.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "SUBSCRIPTION_NOT_FOUND", "Subscription not found.");
    }
    await this.authz.assertGroupAccess(auth, sub.expenseTemplate.groupId, "subscriptions", "write");
    const intent = await claimFinancialIntent(this.prisma, auth, "subscription-price-version", key, { subscriptionId, dto });
    if (intent.replay) return this.prisma.subscriptionPriceVersion.findUniqueOrThrow({ where: { id: intent.id, subscriptionId } });

    const amountMinor = parseMinorUnits(dto.amountMinor, "amountMinor");
    const priceVersion = await this.prisma.subscriptionPriceVersion.create({
      data: {
        id: intent.id,
        subscriptionId,
        // A date before the first price would never apply; it means from the beginning.
        effectiveFrom: dto.effectiveFrom < sub.startDate ? sub.startDate : dto.effectiveFrom,
        amountMinor,
        reason: dto.reason?.trim() ?? "",
        createdByUserId: auth.userId,
        createdByName: auth.displayName,
      },
    });

    // Each bill costs what applied on its due date; a price for later is used when its time comes.
    const prices = await this.prisma.subscriptionPriceVersion.findMany({
      where: { subscriptionId }, orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
    });
    const template = sub.expenseTemplate;
    const priceOn = (date: string) => prices.filter((price) => price.effectiveFrom <= date).pop()?.amountMinor ?? template.amountMinor;
    await this.repriceOpenBills(auth, template, (dueDate) => ({ amountState: template.amountState, amountMinor: priceOn(dueDate), expectedMinor: priceOn(dueDate) }));
    const open = await this.prisma.period.findFirst({ where: { householdId: auth.householdId, status: "OPEN" } });
    const current = priceOn(open ? anchoredDateForPeriod(open.periodKey, 31) : await this.getHouseholdToday(auth.householdId));
    await this.prisma.expenseTemplate.update({
      where: { id: template.id, version: template.version },
      data: { amountMinor: current, expectedMinor: current, version: { increment: 1 } },
    });
    await this.audit.record({
      householdId: auth.householdId, actorUserId: auth.userId, actorName: auth.displayName,
      module: "subscriptions", entityType: "subscription", entityId: subscriptionId, action: "PRICE_CHANGE", subject: sub.name,
      reason: dto.reason?.trim() || null, after: { effectiveFrom: dto.effectiveFrom, amountMinor }, metadata: { groupId: template.groupId },
    });

    return priceVersion;
  }

  @Atomic
  async cancelSubscription(auth: AuthContext, subscriptionId: string) {
    const sub = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      include: { expenseTemplate: true },
    });
    if (!sub || sub.householdId !== auth.householdId) {
      throw new DomainException(HttpStatus.NOT_FOUND, "SUBSCRIPTION_NOT_FOUND", "Subscription not found.");
    }
    await this.authz.assertGroupAccess(auth, sub.expenseTemplate.groupId, "subscriptions", "write");

    const todayDate = await this.getHouseholdToday(auth.householdId);
    const updated = await this.store.atomic(async (tx) => {
      await tx.expenseTemplate.update({
        where: { id: sub.expenseTemplateId },
        data: { status: "STOPPED", endDate: todayDate, version: { increment: 1 } },
      });
      return tx.subscription.update({
        where: { id: subscriptionId },
        data: { status: "CANCELLED", endDate: todayDate, version: { increment: 1 } },
        include: { expenseTemplate: true },
      });
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "subscriptions",
      entityType: "subscription",
      entityId: subscriptionId,
      action: "CANCEL",
      subject: updated.name,
      metadata: { groupId: sub.expenseTemplate.groupId },
    });
    return updated;
  }
}
