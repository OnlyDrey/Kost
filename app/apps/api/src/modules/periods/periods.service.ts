import { createHash } from "node:crypto";
import { HttpStatus, Injectable } from "@nestjs/common";
import type { AuthContext } from "../../common/decorators";
import { claimFinancialIntent } from "../../common/financial-intent";
import { DomainException } from "../../common/errors";
import { parseMinorUnits } from "../../common/money";
import { computeAllocation } from "../../domain/allocation";
import {
  assertValidPeriodKey,
  generateOccurrencesForPeriod,
  type RecurrenceUnit,
} from "../../domain/dates";
import { Atomic, PrismaService } from "../../prisma/prisma.service";
import { AllocationRulesService } from "../allocation/allocation.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizationService } from "../authorization/authorization.service";
import { PaymentsService } from "../payments/payments.service";
import { expensesWithCorrections, paidTotal } from "../payments/paid-totals";
import { isTransactionCorrection } from "../payments/transaction-corrections";
import { SecurityEventsService } from "../security/security-events.service";
import type {
  ClosePeriodDto,
  CreatePeriodCorrectionDto,
  OpenPeriodDto,
  ReopenPeriodDto,
} from "./periods.dto";

export interface CloseWarning {
  code: string;
  message: string;
  entityId?: string;
  groupId?: string;
}

/**
 * History is stored for the whole household. A reader only gets the groups they
 * may see; unreadable history fails instead of being passed on unfiltered.
 */
function visibleRevision<T extends { snapshotJson: string; warningsJson: string }>(revision: T, groupIds: Set<string>): T {
  let snapshot: { groups?: Record<string, unknown> };
  let warnings: CloseWarning[];
  try {
    snapshot = JSON.parse(revision.snapshotJson);
    warnings = JSON.parse(revision.warningsJson);
    if (!snapshot.groups || !Array.isArray(warnings)) throw new Error("Incomplete revision.");
  } catch {
    throw new DomainException(HttpStatus.CONFLICT, "HISTORICAL_BALANCE_UNAVAILABLE", "A historical revision is missing or invalid.");
  }
  return {
    ...revision,
    snapshotJson: JSON.stringify({
      ...snapshot,
      groups: Object.fromEntries(Object.entries(snapshot.groups).filter(([id]) => groupIds.has(id))),
    }),
    warningsJson: JSON.stringify(warnings.filter((w) => w.groupId && groupIds.has(w.groupId))),
  };
}

@Injectable()
export class PeriodsService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly allocation: AllocationRulesService,
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  private async readableGroups(auth: AuthContext) {
    const ids = await this.authz.getAccessibleGroupIds(auth);
    return {
      ids: new Set(ids),
      inGroups: { groupId: { in: ids } },
      corrections: {
        OR: [{ groupId: { in: ids } }, { createdByUserId: auth.userId }, { participantId: auth.participantId }],
      },
    };
  }

  async listPeriods(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "periods", action: "read" });
    const readable = await this.readableGroups(auth);
    const items = await this.prisma.period.findMany({
      where: { householdId: auth.householdId },
      orderBy: { periodKey: "desc" },
      include: {
        revisions: {
          orderBy: { revisionNumber: "desc" },
          take: 1,
          select: {
            id: true,
            revisionNumber: true,
            createdAt: true,
            createdByName: true,
            reason: true,
          },
        },
        _count: {
          select: {
            expenses: { where: readable.inGroups },
            revisions: true,
            sourceCorrections: { where: readable.corrections },
          },
        },
      },
    });
    return { items };
  }

  async getActivePeriod(auth: AuthContext) {
    await this.authz.assertPermission(auth, { module: "periods", action: "read" });
    const { inGroups } = await this.readableGroups(auth);
    const active = await this.prisma.period.findFirst({
      where: { householdId: auth.householdId, status: "OPEN" },
      include: {
        _count: {
          select: { expenses: { where: inGroups }, contributions: { where: inGroups }, settlements: { where: inGroups } },
        },
      },
    });
    return { activePeriod: active };
  }

  async getPeriodDetail(auth: AuthContext, periodKey: string) {
    await this.authz.assertPermission(auth, { module: "periods", action: "read" });
    assertValidPeriodKey(periodKey, "periodKey");
    const readable = await this.readableGroups(auth);
    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey } },
      include: {
        revisions: { orderBy: { revisionNumber: "desc" } },
        sourceCorrections: { where: readable.corrections, orderBy: { createdAt: "desc" } },
        targetCorrections: { where: readable.corrections, orderBy: { createdAt: "desc" } },
      },
    });
    if (!period) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PERIOD_NOT_FOUND", "Financial period not found.");
    }
    return { ...period, revisions: period.revisions.map((r) => visibleRevision(r, readable.ids)) };
  }

  /**
   * Opens a financial period and idempotently generates all eligible recurring template
   * expenses and scheduled loan installments (FR-021, FR-044, NFR-05).
   */
  @Atomic
  async openPeriod(auth: AuthContext, dto: OpenPeriodDto) {
    await this.authz.assertPermission(auth, { module: "periods", action: "write" });
    assertValidPeriodKey(dto.periodKey, "periodKey");

    const { period, createdNew } = await this.store.atomic(async (tx) => {
      const existingTarget = await tx.period.findUnique({
        where: {
          householdId_periodKey: {
            householdId: auth.householdId,
            periodKey: dto.periodKey,
          },
        },
      });

      if (existingTarget && existingTarget.status === "CLOSED") {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "PERIOD_ALREADY_CLOSED",
          `Period ${dto.periodKey} is already closed. Use admin reopen if historical edits are required.`,
        );
      }

      const otherOpen = await tx.period.findFirst({
        where: {
          householdId: auth.householdId,
          status: { in: ["OPEN", "FROZEN"] },
          periodKey: { not: dto.periodKey },
        },
      });
      if (otherOpen) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "ACTIVE_PERIOD_EXISTS",
          `Close existing active period ${otherOpen.periodKey} before opening ${dto.periodKey}.`,
        );
      }

      if (existingTarget) {
        return { period: existingTarget, createdNew: false };
      }

      const created = await tx.period.create({
        data: {
          householdId: auth.householdId,
          periodKey: dto.periodKey,
          status: "OPEN",
          openedByUserId: auth.userId,
        },
      });
      return { period: created, createdNew: true };
    });

    // Idempotent generation of recurring template occurrences
    const generated = await this.generateRecurringRecordsForPeriod(
      auth.householdId,
      period.id,
      period.periodKey,
    );

    if (createdNew) {
      await this.audit.record({
        householdId: auth.householdId,
        actorUserId: auth.userId,
        actorName: auth.displayName,
        module: "periods",
        entityType: "period",
        entityId: period.id,
        action: "OPEN",
        subject: period.periodKey,
        metadata: generated,
      });
    }

    return { period, generated };
  }

  async generateRecurringRecordsForPeriod(
    householdId: string,
    periodId: string,
    periodKey: string,
  ): Promise<{ createdFromTemplates: number; createdFromLoans: number; skippedDuplicates: number }> {
    let createdFromTemplates = 0;
    let createdFromLoans = 0;
    let skippedDuplicates = 0;

    // 1. Recurring Expense Templates
    const templates = await this.prisma.expenseTemplate.findMany({
      where: { householdId, status: "ACTIVE" },
      include: { lines: { orderBy: { sortOrder: "asc" } } },
    });

    for (const tpl of templates) {
      const occurrences = generateOccurrencesForPeriod(
        {
          templateId: tpl.id,
          unit: tpl.recurrenceUnit as RecurrenceUnit,
          interval: tpl.recurrenceInterval,
          anchorDay: tpl.anchorDay,
          startDate: tpl.startDate,
          endDate: tpl.endDate,
          maxOccurrences: tpl.maxOccurrences,
        },
        periodKey,
      );

      for (const occ of occurrences) {
        const exists = await this.prisma.expense.findUnique({
          where: { householdId_occurrenceKey: { householdId, occurrenceKey: occ.occurrenceKey } },
        });
        if (exists) {
          skippedDuplicates++;
          continue;
        }

        const finalAmt = tpl.amountState === "CONFIRMED" ? tpl.amountMinor : null;
        const expectedAmt = tpl.expectedMinor ?? tpl.amountMinor;
        const allocTotal = finalAmt ?? expectedAmt ?? 0n;

        let resolvedShares: Array<{
          participantId: string;
          participantNameSnapshot: string;
          shareMinor: bigint;
          sharePercentBps: number;
        }> = [];
        let ruleVersionId: string | null = null;
        try {
          const resolved = await this.allocation.computeForResource({
            householdId,
            groupId: tpl.groupId,
            explicitRuleId: tpl.allocationRuleId,
            categoryId: tpl.categoryId,
            totalMinor: allocTotal,
            asOfDate: occ.dueDate,
          });
          resolvedShares = resolved.shares;
          ruleVersionId = resolved.ruleVersionId || null;
        } catch (err: unknown) {
          // Only a rejected basis leaves allocations empty, for the close checklist to surface.
          if (!(err instanceof DomainException)) throw err;
        }

        await this.prisma.expense.create({
          data: {
            householdId,
            periodId,
            periodKey,
            templateId: tpl.id,
            occurrenceKey: occ.occurrenceKey,
            name: tpl.name,
            description: tpl.description,
            groupId: tpl.groupId,
            ownerParticipantId: tpl.ownerParticipantId,
            categoryId: tpl.categoryId,
            vendorId: tpl.vendorId,
            paymentMethodId: tpl.paymentMethodId,
            allocationRuleId: tpl.allocationRuleId,
            allocationRuleVersionId: ruleVersionId,
            responsiblePayerId: tpl.responsiblePayerId,
            dueDate: occ.dueDate,
            amountState: tpl.amountState,
            finalAmountMinor: finalAmt,
            expectedAmountMinor: expectedAmt,
            autoMarkPaid: tpl.autoMarkPaid,
            lines: {
              create: tpl.lines.map((l) => ({
                name: l.name,
                amountMinor: l.amountMinor,
                sortOrder: l.sortOrder,
              })),
            },
            allocations: {
              create: resolvedShares.map((s) => ({
                participantId: s.participantId,
                participantNameSnapshot: s.participantNameSnapshot,
                shareMinor: s.shareMinor,
                sharePercentBps: s.sharePercentBps,
                allocationRuleVersionId: ruleVersionId,
                isFrozen: false,
              })),
            },
          },
        });

        await this.prisma.expenseTemplate.update({
          where: { id: tpl.id },
          data: { generatedCount: { increment: 1 } },
        });
        createdFromTemplates++;
      }
    }

    // 2. Scheduled Loan Installments for active loans in this period
    const activeLoans = await this.prisma.loan.findMany({
      where: { householdId, status: "ACTIVE" },
      include: {
        scheduleVersions: {
          orderBy: { versionNumber: "desc" },
          take: 1,
          include: {
            installments: {
              where: { periodKey, status: "SCHEDULED" },
            },
          },
        },
      },
    });

    for (const loan of activeLoans) {
      const dueInstallments = loan.scheduleVersions[0]?.installments ?? [];
      for (const inst of dueInstallments) {
        const exists = await this.prisma.expense.findUnique({
          where: { loanInstallmentId: inst.id },
        });
        if (exists) {
          skippedDuplicates++;
          continue;
        }

        let resolvedShares: Array<{
          participantId: string;
          participantNameSnapshot: string;
          shareMinor: bigint;
          sharePercentBps: number;
        }> = [];
        let ruleVersionId: string | null = null;
        try {
          const resolved = await this.allocation.computeForResource({
            householdId,
            groupId: loan.groupId,
            explicitRuleId: loan.termAllocationRuleId,
            totalMinor: inst.totalMinor,
            asOfDate: inst.dueDate,
          });
          resolvedShares = resolved.shares;
          ruleVersionId = resolved.ruleVersionId || null;
        } catch (err: unknown) {
          if (!(err instanceof DomainException)) throw err;
        }

        await this.prisma.expense.create({
          data: {
            householdId,
            periodId,
            periodKey,
            loanInstallmentId: inst.id,
            occurrenceKey: `loan:${loan.id}:${inst.periodKey}`,
            name: `${loan.name} – term ${inst.installmentNumber}`,
            description: `Principal ${inst.principalMinor}, interest ${inst.interestMinor}, fee ${inst.feeMinor}`,
            groupId: loan.groupId,
            ownerParticipantId: loan.ownerParticipantId,
            vendorId: loan.lenderVendorId,
            allocationRuleId: loan.termAllocationRuleId,
            allocationRuleVersionId: ruleVersionId,
            dueDate: inst.dueDate,
            amountState: "CONFIRMED",
            finalAmountMinor: inst.totalMinor,
            expectedAmountMinor: inst.totalMinor,
            allocations: {
              create: resolvedShares.map((s) => ({
                participantId: s.participantId,
                participantNameSnapshot: s.participantNameSnapshot,
                shareMinor: s.shareMinor,
                sharePercentBps: s.sharePercentBps,
                allocationRuleVersionId: ruleVersionId,
                isFrozen: false,
              })),
            },
          },
        });
        createdFromLoans++;
      }
    }

    return { createdFromTemplates, createdFromLoans, skippedDuplicates };
  }

  /** The reader's view. Items in other people's private groups are reported without details. */
  async getCloseChecklist(auth: AuthContext, periodKey: string) {
    await this.authz.assertPermission(auth, { module: "periods", action: "read" });
    const checklist = await this.buildCloseChecklist(auth, periodKey);
    const { ids } = await this.readableGroups(auth);
    const warnings = checklist.warnings.filter((w) => w.groupId && ids.has(w.groupId));
    if (warnings.length < checklist.warnings.length) {
      warnings.push({ code: "RESTRICTED_GROUP_ITEMS", message: "There are unresolved items in groups you cannot view." });
    }
    return { ...checklist, warnings, warningCount: warnings.length };
  }

  /** The complete household checklist, used to close and to record history. */
  private async buildCloseChecklist(auth: AuthContext, periodKey: string) {
    assertValidPeriodKey(periodKey, "periodKey");

    const period = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey } },
    });
    if (!period) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PERIOD_NOT_FOUND", "Period not found.");
    }

    const warnings: CloseWarning[] = [];
    const [recorded, pendingSettlements, groups] = await Promise.all([
      this.prisma.expense.findMany({
        where: { householdId: auth.householdId, periodKey, isCancelled: false },
        include: { payments: true, allocations: true },
      }),
      this.prisma.settlement.findMany({
        where: { householdId: auth.householdId, periodKey, status: "PENDING" },
      }),
      this.prisma.financialGroup.findMany({
        where: { householdId: auth.householdId, isArchived: false },
      }),
    ]);

    const expenses = await expensesWithCorrections(this.prisma, recorded);
    for (const exp of expenses) {
      if (exp.finalAmountMinor === null) {
        warnings.push({
          code: "UNKNOWN_FINAL_AMOUNT",
          message: `Expense '${exp.name}' does not have a confirmed final amount.`,
          entityId: exp.id,
          groupId: exp.groupId,
        });
      } else {
        const paid = paidTotal(exp.payments);
        if (paid < exp.finalAmountMinor) {
          warnings.push({
            code: "UNPAID_EXPENSE",
            message: `Expense '${exp.name}' is unpaid or partially paid (${paid}/${exp.finalAmountMinor}).`,
            entityId: exp.id,
            groupId: exp.groupId,
          });
        }
      }
      if (exp.allocations.length === 0) {
        warnings.push({
          code: "MISSING_ALLOCATION",
          message: `Expense '${exp.name}' has no computed allocations.`,
          entityId: exp.id,
          groupId: exp.groupId,
        });
      }
    }

    for (const s of pendingSettlements) {
      warnings.push({
        code: "PENDING_SETTLEMENT",
        message: `Settlement from ${s.fromNameSnapshot} to ${s.toNameSnapshot} is still awaiting confirmation.`,
        entityId: s.id,
        groupId: s.groupId,
      });
    }

    for (const group of groups) {
      const recon = await this.payments.computeGroupReconciliationInternal(
        auth.householdId,
        group.id,
        periodKey,
      );
      if (recon.unmatchedFundingMinor > 0n) {
        warnings.push({
          code: "UNMATCHED_GROUP_FUNDING",
          message: `Group '${group.name}' has ${recon.unmatchedFundingMinor} minor units paid without matching contributions.`,
          groupId: group.id,
        });
      }
      for (const bal of recon.participantBalances) {
        if (bal.groupShortfallMinor > 0n) {
          warnings.push({
            code: "MISSING_CONTRIBUTION",
            message: `Participant ${bal.participantId} has a shortfall of ${bal.groupShortfallMinor} in group '${group.name}'.`,
            groupId: group.id,
          });
        }
      }
    }

    return {
      periodKey,
      status: period.status,
      warningCount: warnings.length,
      checklistVersion: createHash("sha256").update(JSON.stringify([
        period.id, period.version, warnings.map(warning => JSON.stringify(warning)).sort(),
      ])).digest("hex"),
      warnings,
      canCloseWithConfirmation: period.status === "OPEN",
    };
  }

  /**
   * Transactionally closes an OPEN period, freezes expense allocations, saves an immutable
   * PeriodRevision snapshot, and restores any FROZEN active period if closing a reopened month (FR-045).
   */
  @Atomic
  async closePeriod(auth: AuthContext, periodKey: string, dto: ClosePeriodDto) {
    await this.authz.assertPermission(auth, { module: "periods", action: "write" });
    const checklist = await this.buildCloseChecklist(auth, periodKey);
    if (checklist.status !== "OPEN") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_NOT_OPEN",
        `Period ${periodKey} is not open.`,
      );
    }
    if (dto.checklistVersion && dto.checklistVersion !== checklist.checklistVersion) {
      throw new DomainException(HttpStatus.CONFLICT, "CHECKLIST_CHANGED", "Review the updated close checklist before closing.");
    }
    if (checklist.warningCount > 0 && !dto.acknowledgeWarnings) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "CLOSE_WARNINGS_REQUIRE_CONFIRMATION",
        "Period has unresolved warnings. Review the checklist and pass acknowledgeWarnings=true to close.",
      );
    }

    const period = await this.prisma.period.findUniqueOrThrow({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey } },
    });
    const groups = await this.prisma.financialGroup.findMany({
      where: { householdId: auth.householdId },
    });

    const groupSnapshots: Record<
      string,
      {
        groupName: string;
        totalAllocatedExpensesMinor: string;
        totalExpensesPaidMinor: string;
        totalContributionsMinor: string;
        unmatchedFundingMinor: string;
        closingBalances: Record<string, string>;
        shares: Record<string, string>;
        contributions: Record<string, string>;
        peerDebts: Array<{ fromParticipantId: string; toParticipantId: string; amountMinor: string }>;
      }
    > = {};

    for (const g of groups) {
      const recon = await this.payments.computeGroupReconciliationInternal(
        auth.householdId,
        g.id,
        periodKey,
      );
      groupSnapshots[g.id] = {
        groupName: g.name,
        totalAllocatedExpensesMinor: recon.totalAllocatedExpensesMinor.toString(),
        totalExpensesPaidMinor: recon.totalExpensesPaidMinor.toString(),
        totalContributionsMinor: recon.totalContributionsMinor.toString(),
        unmatchedFundingMinor: recon.unmatchedFundingMinor.toString(),
        closingBalances: Object.fromEntries(
          recon.participantBalances.map((b) => [b.participantId, b.closingBalanceMinor.toString()]),
        ),
        shares: Object.fromEntries(
          recon.participantBalances.map((b) => [b.participantId, b.periodShareMinor.toString()]),
        ),
        contributions: Object.fromEntries(
          recon.participantBalances.map((b) => [b.participantId, b.contributionsMinor.toString()]),
        ),
        peerDebts: recon.peerDebts.map((d) => ({
          fromParticipantId: d.fromParticipantId,
          toParticipantId: d.toParticipantId,
          amountMinor: d.amountMinor.toString(),
        })),
      };
    }

    const nextRevisionNumber = period.activeRevisionNumber + 1;
    const snapshotPayload = {
      periodKey,
      revisionNumber: nextRevisionNumber,
      closedAt: new Date().toISOString(),
      closedBy: auth.displayName,
      groups: groupSnapshots,
    };

    const result = await this.store.atomic(async (tx) => {
      // Freeze allocations for all period expenses
      const periodExpenses = await tx.expense.findMany({
        where: { periodId: period.id },
        select: { id: true },
      });
      if (periodExpenses.length > 0) {
        await tx.expenseAllocation.updateMany({
          where: { expenseId: { in: periodExpenses.map((e) => e.id) } },
          data: { isFrozen: true },
        });
      }

      const revision = await tx.periodRevision.create({
        data: {
          periodId: period.id,
          revisionNumber: nextRevisionNumber,
          snapshotJson: JSON.stringify(snapshotPayload),
          warningsJson: JSON.stringify(checklist.warnings),
          reason: dto.note?.trim() ?? null,
          createdByUserId: auth.userId,
          createdByName: auth.displayName,
        },
      });

      const closed = await tx.period.update({
        where: { id: period.id },
        data: {
          status: "CLOSED",
          closedAt: new Date(),
          closedByUserId: auth.userId,
          activeRevisionNumber: nextRevisionNumber,
          version: { increment: 1 },
        },
      });

      // Restore any FROZEN active period back to OPEN (single active month invariant)
      const frozen = await tx.period.findFirst({
        where: { householdId: auth.householdId, status: "FROZEN" },
      });
      if (frozen) {
        await tx.period.update({
          where: { id: frozen.id },
          data: { status: "OPEN", version: { increment: 1 } },
        });
      }

      return { period: closed, revision, restoredActivePeriodKey: frozen?.periodKey ?? null };
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "periods",
      entityType: "period",
      entityId: period.id,
      action: "CLOSE",
      subject: periodKey,
      reason: dto.note ?? null,
      metadata: {
        revisionNumber: nextRevisionNumber,
        warningCount: checklist.warningCount,
      },
    });

    const { ids } = await this.readableGroups(auth);
    return { ...result, revision: visibleRevision(result.revision, ids) };
  }

  /**
   * Admin-only re-authenticated historical reopen. Temporarily freezes the active open month
   * so the single-open-month invariant is preserved (FR-045).
   */
  @Atomic
  async reopenPeriod(auth: AuthContext, periodKey: string, dto: ReopenPeriodDto) {
    if (!auth.isAdmin) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        "FORBIDDEN",
        "Only administrators may reopen a closed financial period.",
      );
    }
    assertValidPeriodKey(periodKey, "periodKey");

    const target = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey } },
    });
    if (!target) {
      throw new DomainException(HttpStatus.NOT_FOUND, "PERIOD_NOT_FOUND", "Period not found.");
    }
    if (target.status !== "CLOSED") {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "PERIOD_NOT_CLOSED",
        `Period ${periodKey} is currently ${target.status} and cannot be reopened.`,
      );
    }

    const existingFrozen = await this.prisma.period.findFirst({
      where: { householdId: auth.householdId, status: "FROZEN" },
    });
    if (existingFrozen) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "REOPEN_ALREADY_IN_PROGRESS",
        `Close the currently reopened period before reopening another (frozen period: ${existingFrozen.periodKey}).`,
      );
    }

    const result = await this.store.atomic(async (tx) => {
      const currentActive = await tx.period.findFirst({
        where: { householdId: auth.householdId, status: "OPEN" },
      });
      if (currentActive) {
        await tx.period.update({
          where: { id: currentActive.id },
          data: { status: "FROZEN", version: { increment: 1 } },
        });
      }

      const reopened = await tx.period.update({
        where: { id: target.id },
        data: {
          status: "OPEN",
          reopenedAt: new Date(),
          reopenedByUserId: auth.userId,
          reopenReason: dto.reason.trim(),
          version: { increment: 1 },
        },
      });

      return { reopened, frozenPeriodKey: currentActive?.periodKey ?? null };
    });

    await this.securityEvents.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      eventType: "CLOSED_PERIOD_REOPENED",
      severity: "HIGH",
      metadata: {
        periodKey,
        reason: dto.reason.trim(),
        frozenPeriodKey: result.frozenPeriodKey,
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "periods",
      entityType: "period",
      entityId: target.id,
      action: "REOPEN",
      subject: periodKey,
      reason: dto.reason.trim(),
    });

    return result;
  }

  /**
   * Records a traceable post-close correction against a CLOSED period without mutating
   * its immutable snapshot revisions, applying the attributed participant delta to the
   * active open period's financial reconciliation exactly once (FR-045, PD-06).
   */
  @Atomic
  async createCorrection(
    auth: AuthContext,
    periodKey: string,
    dto: CreatePeriodCorrectionDto,
  ) {
    await this.authz.assertPermission(auth, { module: "periods", action: "write" });
    assertValidPeriodKey(periodKey, "periodKey");

    if (dto.idempotencyKey) {
      await claimFinancialIntent(this.prisma, auth, "period-correction", dto.idempotencyKey, { periodKey, dto });
      const existing = await this.prisma.periodCorrection.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
        include: {
          targetPeriod: { select: { periodKey: true } },
          sourcePeriod: { select: { householdId: true, periodKey: true } },
        },
      });
      if (existing) {
        const { sourcePeriod, ...correction } = existing;
        if (sourcePeriod.householdId !== auth.householdId ||
            sourcePeriod.periodKey !== periodKey || existing.createdByUserId !== auth.userId ||
            existing.referenceId !== dto.referenceId || existing.referenceType !== dto.referenceType) {
          throw new DomainException(HttpStatus.CONFLICT, "IDEMPOTENCY_KEY_REUSED", "Operation does not match.");
        }
        if (existing.groupId) {
          await this.authz.assertGroupAccess(auth, existing.groupId, "periods", "write");
        }
        return {
          correction,
          propagatedToPeriodKey: correction.targetPeriod?.periodKey ?? null,
          allocatedShares: existing.allocationSharesJson
            ? (JSON.parse(existing.allocationSharesJson) as Array<{
                participantId: string;
                deltaMinor: string;
                sharePercentBps?: number;
              }>)
            : [],
          idempotentReplay: true,
        };
      }
    }

    const sourcePeriod = await this.prisma.period.findUnique({
      where: { householdId_periodKey: { householdId: auth.householdId, periodKey } },
    });
    if (!sourcePeriod || sourcePeriod.status !== "CLOSED") {
      throw new DomainException(
        HttpStatus.BAD_REQUEST,
        "CORRECTION_REQUIRES_CLOSED_PERIOD",
        "Post-close corrections can only be recorded against a CLOSED period.",
      );
    }

    const activePeriod = await this.prisma.period.findFirst({
      where: { householdId: auth.householdId, status: "OPEN" },
    });
    if (!activePeriod) {
      throw new DomainException(
        HttpStatus.CONFLICT,
        "NO_ACTIVE_PERIOD_FOR_CORRECTION",
        "An active OPEN period is required to apply a post-close financial correction (PD-06).",
      );
    }

    let deltaMinor = parseMinorUnits(dto.deltaMinor, "deltaMinor", {
      allowNegative: true,
      allowZero: false,
    });
    let resolvedGroupId: string | null = dto.reversesCorrectionId ? null
      : await this.correctionGroup(auth, sourcePeriod, dto);
    let resolvedParticipantId: string | null = dto.participantId ?? null;
    let allocatedShares: Array<{
      participantId: string;
      deltaMinor: string;
      sharePercentBps?: number;
    }> = [];

    if (dto.reversesCorrectionId) {
      // Auditable compensating reversal of an existing correction
      const orig = await this.prisma.periodCorrection.findUnique({
        where: { id: dto.reversesCorrectionId },
      });
      if (!orig || orig.periodId !== sourcePeriod.id) {
        throw new DomainException(
          HttpStatus.NOT_FOUND,
          "CORRECTION_NOT_FOUND",
          "Original period correction not found in this closed period.",
        );
      }
      const alreadyReversed = await this.prisma.periodCorrection.findUnique({
        where: { reversesCorrectionId: orig.id },
      });
      if (alreadyReversed) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "CORRECTION_ALREADY_REVERSED",
          "This correction has already been reversed.",
        );
      }
      if (isTransactionCorrection(orig.referenceType)) {
        throw new DomainException(
          HttpStatus.CONFLICT,
          "CORRECT_TRANSACTION_AGAIN",
          "A payment or settlement correction is undone by correcting the transaction again.",
        );
      }
      deltaMinor = -orig.deltaMinor;
      resolvedGroupId = orig.groupId;
      resolvedParticipantId = orig.participantId;
      if (orig.allocationSharesJson) {
        const origShares = JSON.parse(orig.allocationSharesJson) as Array<{
          participantId: string;
          deltaMinor: string;
          sharePercentBps?: number;
        }>;
        allocatedShares = origShares.map((s) => ({
          participantId: s.participantId,
          deltaMinor: (-BigInt(s.deltaMinor)).toString(),
          sharePercentBps: s.sharePercentBps,
        }));
      }
    } else if (dto.explicitShares && dto.explicitShares.length > 0) {
      let sum = 0n;
      for (const s of dto.explicitShares) {
        const pDelta = parseMinorUnits(s.deltaMinor, "explicitShares.deltaMinor", {
          allowNegative: true,
        });
        sum += pDelta;
        allocatedShares.push({ participantId: s.participantId, deltaMinor: pDelta.toString() });
      }
      if (sum !== deltaMinor) {
        throw new DomainException(
          HttpStatus.BAD_REQUEST,
          "CORRECTION_SHARES_SUM_MISMATCH",
          "Sum of explicitShares must equal deltaMinor.",
        );
      }
      await this.assertHouseholdParticipants(auth, allocatedShares.map((share) => share.participantId));
    } else if (resolvedParticipantId) {
      await this.assertHouseholdParticipants(auth, [resolvedParticipantId]);
      allocatedShares = [
        { participantId: resolvedParticipantId, deltaMinor: deltaMinor.toString(), sharePercentBps: 10000 },
      ];
    } else if (dto.referenceType === "EXPENSE") {
      // PD-06: Use the original expense's historical frozen allocation context — NEVER silently
      // substitute a newer/unrelated allocation rule or invent participant responsibility.
      const origExp = await this.prisma.expense.findUnique({
        where: { id: dto.referenceId },
        include: { allocations: true },
      });
      if (!origExp || origExp.householdId !== auth.householdId || origExp.periodId !== sourcePeriod.id) {
        throw new DomainException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          "HISTORICAL_ALLOCATION_UNAVAILABLE",
          "Original expense was not found in the specified closed period. Supply explicitShares or participantId to attribute this correction (PD-06).",
        );
      }
      if (origExp.allocations.length === 0) {
        throw new DomainException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          "HISTORICAL_ALLOCATION_UNAVAILABLE",
          "Original expense has no historical allocation context. Supply explicitShares or participantId explicitly (PD-06).",
        );
      }

      // The stored amounts are what each participant really carried. Stored percentages are rounded
      // for display: three equal shares add up to 99.99 %.
      const useAmounts = origExp.allocations.some((a) => a.shareMinor !== 0n);
      if (!useAmounts && origExp.allocations.every((a) => a.sharePercentBps === 0)) {
        throw new DomainException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          "HISTORICAL_ALLOCATION_UNAVAILABLE",
          "Original expense has no usable shares. Supply explicitShares or participantId explicitly (PD-06).",
        );
      }
      const computed = computeAllocation({
        totalMinor: deltaMinor,
        participantIds: origExp.allocations.map((a) => a.participantId),
        rule: {
          method: "WEIGHT",
          members: origExp.allocations.map((a) => ({
            participantId: a.participantId,
            weight: useAmounts ? (a.shareMinor < 0n ? -a.shareMinor : a.shareMinor).toString() : String(a.sharePercentBps),
          })),
        },
        salariesByParticipant: {},
      });
      allocatedShares = computed.map((c) => ({
        participantId: c.participantId,
        deltaMinor: c.shareMinor.toString(),
        sharePercentBps: c.sharePercentBps,
      }));
    } else if (resolvedGroupId) {
      throw new DomainException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "HISTORICAL_ALLOCATION_UNAVAILABLE",
        "Group correction without an original EXPENSE reference requires explicitShares or participantId (PD-06).",
      );
    }

    if (resolvedGroupId && dto.reversesCorrectionId) {
      await this.authz.assertGroupAccess(auth, resolvedGroupId, "periods", "write");
    }

    const correction = await this.prisma.periodCorrection.create({
      data: {
        periodId: sourcePeriod.id,
        targetActivePeriodId: activePeriod.id,
        groupId: resolvedGroupId,
        participantId: resolvedParticipantId,
        referenceType: dto.reversesCorrectionId ? "CORRECTION_REVERSAL" : dto.referenceType,
        referenceId: dto.referenceId,
        deltaMinor,
        description: dto.description.trim(),
        reason: dto.reason.trim(),
        allocationSharesJson: allocatedShares.length ? JSON.stringify(allocatedShares) : null,
        reversesCorrectionId: dto.reversesCorrectionId ?? null,
        isAppliedToReconciliation: Boolean(resolvedGroupId && allocatedShares.length > 0),
        idempotencyKey: dto.idempotencyKey ?? null,
        createdByUserId: auth.userId,
        createdByName: auth.displayName,
      },
    });

    await this.audit.record({
      householdId: auth.householdId,
      actorUserId: auth.userId,
      actorName: auth.displayName,
      module: "periods",
      entityType: "period_correction",
      entityId: correction.id,
      action: dto.reversesCorrectionId ? "REVERSE" : "CREATE",
      subject: `Correction for ${periodKey}: ${dto.description.trim()}`,
      reason: dto.reason.trim(),
      after: {
        deltaMinor,
        propagatedToPeriod: activePeriod.periodKey,
        groupId: resolvedGroupId,
        allocatedShares,
      },
      metadata: {
        ...(resolvedGroupId ? { groupId: resolvedGroupId } : {}),
        reversesCorrectionId: dto.reversesCorrectionId ?? null,
      },
    });

    return {
      correction,
      propagatedToPeriodKey: activePeriod.periodKey,
      allocatedShares,
    };
  }

  private async assertHouseholdParticipants(auth: AuthContext, participantIds: string[]): Promise<void> {
    const ids = [...new Set(participantIds)];
    const known = await this.prisma.participant.count({ where: { id: { in: ids }, householdId: auth.householdId } });
    if (known !== ids.length) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "PARTICIPANT_NOT_FOUND", "Correction participant not found.");
    }
  }

  /**
   * A correction belongs to the group and month of the record it corrects, never to one the caller
   * picks instead. A bill that was never recorded has no record; the caller then names a group.
   */
  private async correctionGroup(
    auth: AuthContext,
    source: { id: string; periodKey: string },
    dto: CreatePeriodCorrectionDto,
  ): Promise<string | null> {
    const where = { id: dto.referenceId, householdId: auth.householdId };
    const select = { groupId: true, periodId: true };
    let record: { groupId: string; periodId: string } | null = null;
    if (dto.referenceType === "EXPENSE") {
      record = await this.prisma.expense.findFirst({ where, select });
    } else if (dto.referenceType === "PAYMENT") {
      const payment = await this.prisma.expensePayment.findFirst({
        where, select: { accountingPeriodKey: true, expense: { select } },
      });
      record = payment && (payment.accountingPeriodKey === source.periodKey
        ? { ...payment.expense, periodId: source.id } : payment.expense);
    } else if (dto.referenceType === "CONTRIBUTION") {
      record = await this.prisma.contribution.findFirst({ where, select });
    } else if (dto.referenceType === "SETTLEMENT") {
      record = await this.prisma.settlement.findFirst({ where, select });
    }
    const groupId = record?.groupId ?? dto.groupId ?? null;
    if (groupId) await this.authz.assertGroupAccess(auth, groupId, "periods", "write");
    if (record && dto.groupId && dto.groupId !== record.groupId) {
      throw new DomainException(HttpStatus.BAD_REQUEST, "CORRECTION_GROUP_MISMATCH", "The corrected record belongs to another group.");
    }
    if (record && record.periodId !== source.id) {
      throw new DomainException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "HISTORICAL_ALLOCATION_UNAVAILABLE",
        "The record to correct does not belong to the specified closed period (PD-06).",
      );
    }
    return groupId;
  }
}
