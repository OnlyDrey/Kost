import { HttpStatus, Injectable } from "@nestjs/common";
import type { ExpenseAllocation } from "@prisma/client";
import { DomainException } from "../../common/errors";
import { computeAllocation } from "../../domain/allocation";
import { PrismaService } from "../../prisma/prisma.service";
import { AllocationRulesService, type AllocationMembers } from "./allocation.service";

/** Why the shares of an earlier month cannot be known, so that a person must decide. */
export type UnknownSharesReason =
  | "RULE_UNKNOWN" // no rule applied, or the records do not say which
  | "MEMBERS_UNKNOWN" // the group's members then cannot be read back
  | "SALARY_UNKNOWN" // the rule shares by income, and an income was not recorded then
  | "CHANGED_THAT_MONTH" // the rule or the members changed while the month was open
  | "DIFFERS_FROM_STATEMENT"; // another bill in the closed month was shared differently

export interface DecidedShares {
  basis: "HISTORICAL" | "MANUAL";
  originalPeriodKey: string;
  ruleId: string | null;
  ruleName: string | null;
  ruleVersionId: string | null;
  shares: Array<{ participantId: string; participantNameSnapshot: string; shareMinor: bigint; sharePercentBps: number }>;
}
export type HistoricalShares = DecidedShares | { basis: null; reason: UnknownSharesReason };

/** What the missing bill would have been made from. */
export interface MissedSource {
  householdId: string;
  groupId: string;
  templateId?: string;
  loanId?: string;
  periodKey: string;
  /** In its own month, which decides the rule version and the income. */
  dueDate: string;
}

/**
 * How the records connect a person to a closed month of a group, best first: through the record that
 * is corrected, through the group's costs that month, or as a member while the month was open.
 * NONE says that they show no connection, UNKNOWN that they cannot tell.
 */
export type Association = "RECORD" | "MONTH" | "MEMBER" | "NONE" | "UNKNOWN";

const unknown = (reason: UnknownSharesReason) => ({ basis: null, reason }) as const;
class Unknown extends Error {
  constructor(readonly reason: UnknownSharesReason) {
    super(reason);
  }
}

/**
 * How a bill that was left out would have been shared in its own month (PD-IPA-10). Uses only what
 * was recorded before that month was closed: rule versions and salaries, which are never changed,
 * and the members and rule choices of that time read back from the history. Today's rule, salaries
 * and members are not evidence. When the records are silent or disagree, it says so.
 */
@Injectable()
export class HistoricalAllocationService {
  private get prisma() {
    return this.store.current();
  }

  constructor(
    readonly store: PrismaService,
    private readonly allocation: AllocationRulesService,
  ) {}

  async resolve(source: MissedSource, totalMinor: bigint): Promise<HistoricalShares> {
    try {
      return await this.fromRecords(source, totalMinor);
    } catch (error) {
      if (error instanceof Unknown) return unknown(error.reason);
      // The rule could not have shared this amount then either.
      if (error instanceof DomainException) return unknown(/SALARY|INCOME/.test(error.code) ? "SALARY_UNKNOWN" : "RULE_UNKNOWN");
      throw error;
    }
  }

  /**
   * Who a correction of a closed month can concern (IVR-3). Being in the household, or a member of the
   * group today, is no evidence. A repayment is between two people and gives no part in the bills.
   */
  async associations(source: { householdId: string; groupId: string; periodKey: string }, participantIds: string[], reference?: { type: string; id: string }): Promise<Map<string, Association>> {
    const { householdId, groupId, periodKey } = source;
    const where = { householdId, groupId };
    const inMonth = { ...where, periodKey };
    const [corrected, bills, late, contributions, covers, adjustments, standing] = await Promise.all([
      this.partiesOf({ ...where, id: reference?.id ?? "" }, reference?.type),
      this.prisma.expense.findMany({ where: { ...inMonth, isCancelled: false }, select: { allocations: { where: HAS_SHARE, select: { participantId: true } }, payments: { where: { isReversed: false, accountingPeriodKey: null }, select: { payerParticipantId: true } } } }),
      this.prisma.expensePayment.findMany({ where: { householdId, accountingPeriodKey: periodKey, isReversed: false, expense: { groupId, isCancelled: false } }, select: { payerParticipantId: true } }),
      this.prisma.contribution.findMany({ where: { ...inMonth, isReversed: false }, select: { participantId: true } }),
      this.prisma.coverageAttribution.findMany({ where: inMonth, select: { coveredByParticipantId: true, coveredForParticipantId: true } }),
      this.prisma.balanceAdjustment.findMany({ where: inMonth, select: { participantId: true } }),
      this.membersDuring(source),
    ]);
    const thatMonth = new Set([
      ...bills.flatMap(partiesOfBill), ...late.map((row) => row.payerParticipantId), ...contributions.map((row) => row.participantId),
      ...covers.flatMap((row) => [row.coveredByParticipantId, row.coveredForParticipantId]), ...adjustments.map((row) => row.participantId),
    ]);
    return new Map(participantIds.map((id) => [id, corrected.has(id) ? "RECORD" : thatMonth.has(id) ? "MONTH" : standing.get(id) ?? "NONE"]));
  }

  /** The people in the record that is corrected. */
  private async partiesOf(where: { householdId: string; groupId: string; id: string }, type: string | undefined): Promise<Set<string>> {
    const bill = { allocations: { where: HAS_SHARE, select: { participantId: true } }, payments: { where: { isReversed: false }, select: { payerParticipantId: true } } } as const;
    const { householdId, groupId, id } = where;
    if (type === "EXPENSE") return new Set(partiesOfBill(await this.prisma.expense.findFirst({ where, select: bill })));
    if (type === "PAYMENT") {
      const payment = await this.prisma.expensePayment.findFirst({ where: { id, householdId, expense: { groupId } }, select: { payerParticipantId: true, expense: { select: bill } } });
      return new Set(payment ? [payment.payerParticipantId, ...partiesOfBill(payment.expense)] : []);
    }
    if (type === "CONTRIBUTION") {
      const contribution = await this.prisma.contribution.findFirst({ where, select: { participantId: true } });
      return new Set(contribution ? [contribution.participantId] : []);
    }
    if (type === "SETTLEMENT") {
      const settlement = await this.prisma.settlement.findFirst({ where, select: { fromParticipantId: true, toParticipantId: true } });
      return new Set(settlement ? [settlement.fromParticipantId, settlement.toParticipantId] : []);
    }
    return new Set();
  }

  /** Everybody who has been in the group: a member at some time while the month was open, not, or unknown. */
  private async membersDuring({ householdId, groupId, periodKey }: { householdId: string; groupId: string; periodKey: string }): Promise<Map<string, "MEMBER" | "NONE" | "UNKNOWN">> {
    const [group, period, memberships] = await Promise.all([
      this.prisma.financialGroup.findUniqueOrThrow({ where: { id: groupId }, select: { ownerParticipantId: true, createdAt: true } }),
      this.prisma.period.findUnique({
        where: { householdId_periodKey: { householdId, periodKey } }, include: { revisions: { orderBy: { revisionNumber: "asc" }, take: 1, select: { createdAt: true } } },
      }),
      this.memberships(groupId),
    ]);
    const closed = period?.revisions[0]?.createdAt ?? period?.closedAt;
    const standing = new Map<string, "MEMBER" | "NONE" | "UNKNOWN">(group.ownerParticipantId ? [[group.ownerParticipantId, "UNKNOWN"]] : []);
    for (const { row, changes, isTraced } of memberships) {
      const wasMember = () => {
        // Recorded as having left without ever having joined.
        if (row.createdAt > closed! || (row.status === "INACTIVE" && row.validTo === null)) return false;
        const atOpening = changes.filter((change) => change.at <= period!.openedAt).pop()?.status ?? "ACTIVE";
        return atOpening === "ACTIVE" || changes.some((change) => change.status === "ACTIVE" && change.at > period!.openedAt && change.at <= closed!);
      };
      // A group made after the month has no history from it.
      standing.set(row.participantId, !closed || !isTraced || group.createdAt > closed ? "UNKNOWN" : wasMember() ? "MEMBER" : "NONE");
    }
    return standing;
  }

  /**
   * Shares given by a person, as parts of the whole. The person decides who took part where the records
   * cannot tell, but not against them.
   */
  async manual(source: MissedSource, parts: Array<{ participantId: string; parts: number }>, totalMinor: bigint): Promise<DecidedShares> {
    const people = new Map((await this.possibleMembers(source)).map((person) => [person.participantId, person.displayName]));
    const invalid = (message: string) => new DomainException(HttpStatus.BAD_REQUEST, "INVALID_SHARES", message);
    if (new Set(parts.map((part) => part.participantId)).size !== parts.length) throw invalid("Each person can have one share.");
    if (parts.some((part) => !people.has(part.participantId))) throw invalid("Only people the records can connect to the group in that month can have a share.");
    if (!parts.some((part) => part.parts > 0)) throw invalid("At least one person must have a share.");
    const weights = parts.filter((part) => part.parts > 0).map((part) => ({ participantId: part.participantId, weight: String(part.parts) }));
    return {
      basis: "MANUAL", originalPeriodKey: source.periodKey, ruleId: null, ruleName: null, ruleVersionId: null,
      shares: byWeight(weights, totalMinor).map((share) => ({ ...share, participantNameSnapshot: people.get(share.participantId)! })),
    };
  }

  /** For the choice above: everybody who is or was a member, except those the records show had no part in that month. */
  async possibleMembers(source: { householdId: string; groupId: string; periodKey: string }): Promise<Array<{ participantId: string; displayName: string; isMember: boolean }>> {
    const { groupId } = source;
    const rows = await this.prisma.groupMembership.findMany({ where: { groupId }, include: { participant: { select: { displayName: true } } }, orderBy: { participantId: "asc" } });
    const associations = await this.associations(source, rows.map((row) => row.participantId));
    return rows.filter((row) => associations.get(row.participantId) !== "NONE")
      .map((row) => ({ participantId: row.participantId, displayName: row.participant.displayName, isMember: row.status === "ACTIVE" }));
  }

  /** New shares when the amount of a recovered bill changes. What was decided about it still holds. */
  async forChangedAmount(expenseId: string, totalMinor: bigint): Promise<Omit<DecidedShares, "ruleName">> {
    const bill = await this.prisma.expense.findUniqueOrThrow({
      where: { id: expenseId },
      include: { allocations: true, loanInstallment: { select: { dueDate: true, scheduleVersion: { select: { loanId: true } } } } },
    });
    const originalPeriodKey = bill.originalPeriodKey!;
    if (bill.allocationBasis === "HISTORICAL" && (bill.loanInstallment || (bill.templateId && bill.occurrenceKey))) {
      const known = await this.resolve({
        householdId: bill.householdId, groupId: bill.groupId, periodKey: originalPeriodKey,
        ...(bill.loanInstallment
          ? { loanId: bill.loanInstallment.scheduleVersion.loanId, dueDate: bill.loanInstallment.dueDate }
          : { templateId: bill.templateId!, dueDate: bill.occurrenceKey!.slice(-10) }),
      }, totalMinor);
      if (known.basis) return known;
    }
    const names = new Map(bill.allocations.map((row) => [row.participantId, row.participantNameSnapshot]));
    return {
      basis: bill.allocationBasis as DecidedShares["basis"], originalPeriodKey, ruleId: bill.allocationRuleId, ruleVersionId: bill.allocationRuleVersionId,
      shares: byWeight(storedWeights(bill.allocations), totalMinor).map((share) => ({ ...share, participantNameSnapshot: names.get(share.participantId)! })),
    };
  }

  private async fromRecords(source: MissedSource, totalMinor: bigint): Promise<DecidedShares> {
    const period = await this.prisma.period.findUniqueOrThrow({
      where: { householdId_periodKey: { householdId: source.householdId, periodKey: source.periodKey } },
      include: { revisions: { orderBy: { revisionNumber: "asc" }, take: 1, select: { createdAt: true } } },
    });
    const closed = period.revisions[0]?.createdAt ?? period.closedAt;
    const obligation = await this.obligation(source);
    if (!closed) throw new Unknown("RULE_UNKNOWN");
    // The bill would have been made when the month opened, or when its source was entered in that month.
    const made = obligation.createdAt > period.openedAt ? obligation.createdAt : period.openedAt;
    const members = await this.membersAt(source.groupId, closed);
    const rule = await this.ruleAt(source, obligation, closed);
    const share = async (total: bigint, asOfDate: string, recordedBy: Date, ruleId: string) =>
      this.allocation.sharesUnder({ householdId: source.householdId, ruleId, totalMinor: total, asOfDate, members, recordedBy, salariesRecordedBy: closed });

    if (!same(ids(members), ids(await this.membersAt(source.groupId, made))) || rule !== await this.ruleAt(source, obligation, made)) throw new Unknown("CHANGED_THAT_MONTH");
    if (rule === null) {
      const group = await this.prisma.financialGroup.findUniqueOrThrow({ where: { id: source.groupId }, select: { type: true, ownerParticipantId: true } });
      const owner = members.find((member) => member.participantId === group.ownerParticipantId);
      if (group.type !== "PRIVATE" || !owner) throw new Unknown("RULE_UNKNOWN");
      return {
        basis: "HISTORICAL", originalPeriodKey: source.periodKey, ruleId: null, ruleName: null, ruleVersionId: null,
        shares: [{ participantId: owner.participantId, participantNameSnapshot: owner.displayName, shareMinor: totalMinor, sharePercentBps: 10000 }],
      };
    }
    // An unknown amount still has known proportions.
    const basis = totalMinor === 0n ? 10000n : totalMinor;
    const result = await share(basis, source.dueDate, closed, rule);
    if (result.ruleVersionId !== (await share(basis, source.dueDate, made, rule)).ruleVersionId) throw new Unknown("CHANGED_THAT_MONTH");
    await this.compareWithStatement(source, result.ruleVersionId, (total, date) => share(total, date, closed, rule));
    return {
      basis: "HISTORICAL", originalPeriodKey: source.periodKey, ruleId: result.ruleId, ruleName: result.ruleName, ruleVersionId: result.ruleVersionId,
      shares: totalMinor === 0n ? result.shares.map((row) => ({ ...row, shareMinor: 0n })) : result.shares,
    };
  }

  /** The closed month's own shares are the best evidence there is: other bills under the same rule must agree. */
  private async compareWithStatement(
    source: MissedSource, ruleVersionId: string, share: (total: bigint, date: string) => Promise<{ ruleVersionId: string; shares: Array<{ participantId: string; shareMinor: bigint }> }>,
  ): Promise<void> {
    const others = await this.prisma.expense.findMany({
      where: { groupId: source.groupId, periodKey: source.periodKey, isCancelled: false, allocationRuleVersionId: ruleVersionId, allocationBasis: null, allocations: { some: { isFrozen: true } } },
      include: { allocations: true }, orderBy: { id: "asc" }, take: 50,
    });
    for (const bill of others) {
      const total = bill.allocations.reduce((sum, row) => sum + row.shareMinor, 0n);
      if (total === 0n) continue;
      const expected = await share(total, bill.dueDate);
      const figures = (rows: Array<{ participantId: string; shareMinor: bigint }>) => rows.filter((row) => row.shareMinor !== 0n).map((row) => `${row.participantId}:${row.shareMinor}`).sort();
      if (expected.ruleVersionId === ruleVersionId && !same(figures(expected.shares), figures(bill.allocations))) throw new Unknown("DIFFERS_FROM_STATEMENT");
    }
  }

  private async obligation(source: MissedSource): Promise<{ createdAt: Date; ruleId: string | null; categoryId: string | null }> {
    if (source.loanId) {
      // A loan keeps the rule it was entered with.
      const loan = await this.prisma.loan.findUniqueOrThrow({ where: { id: source.loanId }, select: { createdAt: true, termAllocationRuleId: true } });
      return { createdAt: loan.createdAt, ruleId: loan.termAllocationRuleId, categoryId: null };
    }
    const template = await this.prisma.expenseTemplate.findUniqueOrThrow({ where: { id: source.templateId! }, select: { createdAt: true, allocationRuleId: true, categoryId: true } });
    return { createdAt: template.createdAt, ruleId: template.allocationRuleId, categoryId: template.categoryId };
  }

  /** The rule in the approved order: the bill's own, its category's, the group's. */
  private async ruleAt(source: MissedSource, obligation: { ruleId: string | null; categoryId: string | null }, at: Date): Promise<string | null> {
    const { householdId } = source;
    const ofTemplate = (field: string, current: string | null) =>
      source.templateId ? this.valueAt({ householdId, module: "templates", entityType: "expense_template", entityId: source.templateId }, field, at, current) : current;
    const own = await ofTemplate("allocationRuleId", obligation.ruleId);
    if (own) return own;
    const categoryId = await ofTemplate("categoryId", obligation.categoryId);
    if (categoryId) {
      const category = await this.prisma.category.findUnique({ where: { id: categoryId }, select: { defaultAllocationRuleId: true } });
      if (!category) throw new Unknown("RULE_UNKNOWN");
      const rule = await this.valueAt({ householdId, module: "registers", entityType: "categories", entityId: categoryId }, "defaultAllocationRuleId", at, category.defaultAllocationRuleId);
      if (rule) return rule;
    }
    const group = await this.prisma.financialGroup.findUniqueOrThrow({ where: { id: source.groupId }, select: { defaultAllocationRuleId: true } });
    return this.valueAt({ householdId, module: "groups", entityType: "financial_group", entityId: source.groupId }, "defaultAllocationRuleId", at, group.defaultAllocationRuleId);
  }

  /** What a field held at a time: the value before the first change recorded after it, or today's. */
  private async valueAt(entity: { householdId: string; module: string; entityType: string; entityId: string }, field: string, at: Date, current: string | null): Promise<string | null> {
    const next = await this.prisma.auditEvent.findFirst({ where: { ...entity, action: "UPDATE", createdAt: { gt: at } }, orderBy: { createdAt: "asc" }, select: { beforeJson: true } });
    if (!next) return current;
    const before = parsed(next.beforeJson);
    if (!before || !(field in before)) throw new Unknown("RULE_UNKNOWN");
    return typeof before[field] === "string" ? before[field] : null;
  }

  /** Members at a time, read back from the history. A row says only how things are now. */
  private async membersAt(groupId: string, at: Date): Promise<AllocationMembers> {
    return (await this.memberships(groupId)).flatMap(({ row, changes, isTraced }) => {
      if (!isTraced) throw new Unknown("MEMBERS_UNKNOWN");
      if (row.createdAt > at) return [];
      const status = changes.filter((change) => change.at <= at).pop()?.status ?? "ACTIVE";
      return status === "ACTIVE" ? [{ participantId: row.participantId, displayName: row.participant.displayName }] : [];
    });
  }

  /** Every membership with its recorded changes. One is traced when they lead to how it stands now. */
  private async memberships(groupId: string) {
    const rows = await this.prisma.groupMembership.findMany({ where: { groupId }, include: { participant: { select: { displayName: true } } } });
    const events = await this.prisma.auditEvent.findMany({
      where: { module: "groups", OR: [{ entityType: "group_membership", entityId: { in: rows.map((row) => row.id) } }, { entityType: "financial_group", entityId: groupId, action: "UPDATE" }] },
      orderBy: { createdAt: "asc" }, select: { createdAt: true, entityType: true, entityId: true, afterJson: true },
    });
    const changes = events.flatMap((event) => {
      const after = parsed(event.afterJson);
      const states = event.entityType === "group_membership" ? [after] : Array.isArray(after?.memberships) ? after.memberships as Array<Record<string, unknown>> : [];
      return states.map((state) => ({ at: event.createdAt, id: String(state?.id ?? event.entityId), status: state?.status }));
    });
    return rows.map((row) => {
      const own = changes.filter((change) => change.id === row.id && typeof change.status === "string");
      // A membership begins as active, and its last recorded change must be how it stands now.
      return { row, changes: own, isTraced: (own[own.length - 1]?.status ?? "ACTIVE") === row.status };
    });
  }
}

/** Everybody in the group can have a line in a bill, also with nothing on it. */
const HAS_SHARE = { OR: [{ shareMinor: { not: 0n } }, { sharePercentBps: { not: 0 } }] };
const partiesOfBill = (bill: { allocations: Array<{ participantId: string }>; payments: Array<{ payerParticipantId: string }> } | null) =>
  bill ? [...bill.allocations.map((row) => row.participantId), ...bill.payments.map((row) => row.payerParticipantId)] : [];
const ids = (members: AllocationMembers) => members.map((member) => member.participantId).sort();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index]);

function parsed(json: string | null): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(json ?? "null");
    return value !== null && typeof value === "object" ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** Amounts are what each really carried; the stored percentages are rounded and serve only without an amount. */
function storedWeights(rows: Array<Pick<ExpenseAllocation, "participantId" | "shareMinor" | "sharePercentBps">>) {
  const useAmounts = rows.some((row) => row.shareMinor !== 0n);
  return rows.map((row) => ({ participantId: row.participantId, weight: useAmounts ? (row.shareMinor < 0n ? -row.shareMinor : row.shareMinor).toString() : String(row.sharePercentBps) }));
}

function byWeight(members: Array<{ participantId: string; weight: string }>, totalMinor: bigint) {
  const shares = computeAllocation({
    totalMinor: totalMinor === 0n ? 10000n : totalMinor, participantIds: members.map((member) => member.participantId), rule: { method: "WEIGHT", members }, salariesByParticipant: {},
  });
  return totalMinor === 0n ? shares.map((share) => ({ ...share, shareMinor: 0n })) : shares;
}
