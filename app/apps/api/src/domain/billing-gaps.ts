import { addMonthsToPeriod, generateOccurrencesForPeriod, periodKeyFromDate, type RecurrenceUnit } from "./dates";

/**
 * Finds bills that should exist and do not, and loan schedules that no longer add up (PD-IPA-05).
 * Reads plain records only, so that the integrity check on a database copy and the application
 * judge by the same rules. Proposes; never changes anything.
 */

export interface GapPeriod {
  id: string;
  periodKey: string;
  status: string;
  openedAt: number;
  /** When it was first closed; a reopening does not move this. */
  closedAt: number | null;
}

export interface GapInstallment {
  id: string;
  installmentNumber: number;
  periodKey: string;
  dueDate: string;
  openingBalanceMinor: bigint;
  principalMinor: bigint;
  interestMinor: bigint;
  feeMinor: bigint;
  totalMinor: bigint;
  closingBalanceMinor: bigint;
  status: string;
}

export interface GapLoan {
  id: string;
  groupId: string;
  status: string;
  repaymentModel: string;
  balanceMinor: bigint;
  createdAt: number;
  closedAt: number | null;
  /** Oldest first. */
  versions: Array<{ versionNumber: number; reason: string; createdAt: number; installments: GapInstallment[] }>;
  /** Months whose interest was added to the balance. */
  capitalizedPeriods: string[];
}

export interface GapTemplate {
  id: string;
  groupId: string;
  name: string;
  status: string;
  version: number;
  createdAt: number;
  amountMinor: bigint | null;
  unit: string;
  interval: number;
  anchorDay: number;
  startDate: string;
  endDate: string | null;
  maxOccurrences: number | null;
}

export interface GapExpense {
  id: string;
  groupId: string;
  periodKey: string;
  name: string;
  templateId: string | null;
  loanInstallmentId: string | null;
  occurrenceKey: string | null;
  amountMinor: bigint | null;
  isCancelled: boolean;
  /** Principal already posted by payments that count. */
  postedPrincipalMinor: bigint;
}

export interface GapInput {
  periods: GapPeriod[];
  loans: GapLoan[];
  templates: GapTemplate[];
  expenses: GapExpense[];
}

/** Why a missing bill may not be a mistake, or may not simply be billed now. */
export type GapDoubt =
  | "SIMILAR_BILL_EXISTS" // another bill in that month has the same name or amount
  | "SOURCE_CHANGED" // the template was edited, so the month may have been left out on purpose
  | "SOURCE_NOT_ACTIVE" // paused, stopped or ended; the records do not say when
  | "IN_LATER_SCHEDULE"; // a later schedule was made from the unpaid balance and includes the principal

export interface MissingBill {
  kind: "LOAN" | "RECURRING";
  /** Stable per occurrence, and what a correction must be recorded under. */
  occurrenceKey: string;
  sourceId: string;
  installmentId: string | null;
  groupId: string;
  periodKey: string;
  dueDate: string;
  expectedMinor: bigint | null;
  principalMinor: bigint;
  certainty: "CONFIRMED" | "AMBIGUOUS";
  doubts: GapDoubt[];
}

export type LoanScheduleIssueCode =
  | "ENDS_WITH_BALANCE" // paying every remaining installment does not clear the loan
  | "PAYS_TOO_MUCH" // the remaining installments pay off more than is owed
  | "MONTHS_NOT_SCHEDULED" // a later schedule left out months ahead that were planned before
  | "TERM_EXTENDED" // a change moved the last installment without a deferral
  | "INTEREST_NOT_ADDED" // deferred interest was never added to the balance
  | "STARTED_BEFORE_REGISTRATION" // installments fall in months before the loan was entered
  | "ACTIVE_WITHOUT_BALANCE"; // nothing is owed, but the loan is still billed

export interface LoanScheduleIssue {
  code: LoanScheduleIssueCode;
  loanId: string;
  groupId: string;
  periodKey: string | null;
  amountMinor: bigint | null;
  months: number | null;
  /** The schedule version it shows in; a decision about that version settles it. */
  version: number;
}

export interface BillingGaps {
  missing: MissingBill[];
  loanIssues: LoanScheduleIssue[];
  /** Two or more bills for the same monthly occurrence. */
  duplicates: Array<{ sourceId: string; groupId: string; periodKey: string; count: number }>;
  /** Months between the first and the latest that were never opened. */
  skippedPeriods: string[];
}

/** What a decision by the household is kept under. Such a decision is never made automatically. */
export const reviewScope = (householdId: string) => `review:${householdId}:`;
export const billReviewId = (occurrenceKey: string) => `bill:${occurrenceKey}`;
export const loanReviewId = (loanId: string, version: number) => `loan:${loanId}:v${version}`;
export const duplicateReviewId = (sourceId: string, periodKey: string) => `duplicate:${sourceId}:${periodKey}`;
export const coverReviewId = (coverId: string) => `cover:${coverId}`;

/** Leaves out what the household has already decided about. */
export function undecided(gaps: BillingGaps, decided: Iterable<string>): BillingGaps {
  const ids = new Set(decided);
  const versions = new Map<string, number>();
  for (const id of ids) {
    const [, loanId, version] = /^loan:(.+):v(\d+)$/.exec(id) ?? [];
    if (loanId) versions.set(loanId, Math.max(versions.get(loanId) ?? 0, Number(version)));
  }
  return {
    ...gaps,
    missing: gaps.missing.filter((bill) => !ids.has(billReviewId(bill.occurrenceKey))),
    loanIssues: gaps.loanIssues.filter((issue) => issue.version > (versions.get(issue.loanId) ?? -1)),
    duplicates: gaps.duplicates.filter((item) => !ids.has(duplicateReviewId(item.sourceId, item.periodKey))),
  };
}

const AMORTISING = new Set(["ANNUITY", "SERIAL", "INTEREST_FREE"]);
const byKey = (a: { periodKey: string }, b: { periodKey: string }) => (a.periodKey < b.periodKey ? -1 : a.periodKey > b.periodKey ? 1 : 0);
const monthIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
const sum = (values: bigint[]) => values.reduce((total, value) => total + value, 0n);
const last = <T>(items: T[]): T | undefined => items[items.length - 1];

/** Whether something recorded at this time could still be billed in the month. */
const couldBill = (period: GapPeriod, recordedAt: number) =>
  period.status !== "CLOSED" || period.closedAt === null || recordedAt < period.closedAt;

export function findBillingGaps(input: GapInput): BillingGaps {
  const periods = [...input.periods].sort(byKey);
  const result: BillingGaps = { missing: [], loanIssues: [], duplicates: [], skippedPeriods: [] };
  if (!periods.length) return result;

  const opened = new Set(periods.map((p) => p.periodKey));
  for (let index = monthIndex(periods[0]!.periodKey); index < monthIndex(last(periods)!.periodKey); index++) {
    const key = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
    if (!opened.has(key)) result.skippedPeriods.push(key);
  }

  const inPeriod = new Map<string, GapExpense[]>();
  for (const expense of input.expenses) inPeriod.set(expense.periodKey, [...(inPeriod.get(expense.periodKey) ?? []), expense]);
  /** A bill entered by hand that may be the missing one. */
  const similar = (periodKey: string, groupId: string, amount: bigint | null, name: string | null) =>
    (inPeriod.get(periodKey) ?? []).some((e) => !e.isCancelled && !e.templateId && !e.loanInstallmentId && e.groupId === groupId &&
      ((amount !== null && amount > 0n && e.amountMinor === amount) ||
        (name !== null && e.name.trim().toLowerCase() === name.trim().toLowerCase())));

  for (const loan of input.loans) findLoanGaps(loan, periods, input.expenses, similar, result);
  for (const template of input.templates) findTemplateGaps(template, periods, input.expenses, similar, result);
  result.missing.sort((a, b) => byKey(a, b) || (a.occurrenceKey < b.occurrenceKey ? -1 : 1));
  return result;
}

function findLoanGaps(
  loan: GapLoan,
  periods: GapPeriod[],
  expenses: GapExpense[],
  similar: (periodKey: string, groupId: string, amount: bigint | null, name: string | null) => boolean,
  result: BillingGaps,
): void {
  const newestVersion = last(loan.versions)?.versionNumber ?? 0;
  const issue = (code: LoanScheduleIssueCode, periodKey: string | null, amountMinor: bigint | null, months: number | null = null, version = newestVersion) =>
    result.loanIssues.push({ code, loanId: loan.id, groupId: loan.groupId, periodKey, amountMinor, months, version });
  const rowOf = new Map<string, GapInstallment>();
  for (const version of loan.versions) for (const row of version.installments) rowOf.set(row.id, row);
  const bills = expenses.filter((e) => (e.loanInstallmentId && rowOf.has(e.loanInstallmentId)) || e.occurrenceKey?.startsWith(`loan:${loan.id}:`));
  // A bill recorded for a missed month keeps that month in its key, whichever month it was booked in.
  const billed = new Set(bills.map((e) => e.occurrenceKey?.startsWith(`loan:${loan.id}:`) ? e.occurrenceKey.slice(-7) : rowOf.get(e.loanInstallmentId!)!.periodKey));
  const capitalized = new Set(loan.capitalizedPeriods);

  for (const period of periods) {
    if (!couldBill(period, loan.createdAt)) continue;
    if (loan.status !== "ACTIVE" && loan.closedAt !== null && period.openedAt > loan.closedAt) continue;
    // The newest schedule that has this month and existed while the month could be billed.
    let index = loan.versions.length - 1;
    while (index >= 0 && !(couldBill(period, loan.versions[index]!.createdAt) && loan.versions[index]!.installments.some((r) => r.periodKey === period.periodKey))) index--;
    if (index < 0) continue;
    const row = loan.versions[index]!.installments.find((r) => r.periodKey === period.periodKey)!;
    const added = row.closingBalanceMinor + row.principalMinor - row.openingBalanceMinor;
    if (added > 0n && !capitalized.has(period.periodKey)) issue("INTEREST_NOT_ADDED", period.periodKey, added, null, loan.versions[index]!.versionNumber);
    if (row.totalMinor === 0n || row.status === "PAID" || billed.has(period.periodKey)) continue;
    const doubts: GapDoubt[] = [];
    if (similar(period.periodKey, loan.groupId, row.totalMinor, null)) doubts.push("SIMILAR_BILL_EXISTS");
    if (loan.status !== "ACTIVE") doubts.push("SOURCE_NOT_ACTIVE");
    if (loan.versions.length - 1 > index) doubts.push("IN_LATER_SCHEDULE");
    result.missing.push({
      kind: "LOAN", occurrenceKey: `loan:${loan.id}:${period.periodKey}`, sourceId: loan.id, installmentId: row.id,
      groupId: loan.groupId, periodKey: period.periodKey, dueDate: row.dueDate,
      expectedMinor: row.totalMinor, principalMinor: row.principalMinor,
      // The bill is missing either way; what is unclear is how to put the loan right.
      certainty: doubts.some((d) => d !== "IN_LATER_SCHEDULE") ? "AMBIGUOUS" : "CONFIRMED", doubts,
    });
  }

  for (let i = 1; i < loan.versions.length; i++) {
    const before = last(loan.versions[i - 1]!.installments);
    const after = last(loan.versions[i]!.installments);
    const deferred = Number(/^Deferral \(\w+, (\d+)m\)/.exec(loan.versions[i]!.reason)?.[1] ?? 0);
    // Taking back a repayment gives the loan its former length again.
    if (!before || !after || loan.versions[i]!.reason === "Extra repayment taken back") continue;
    const longer = monthIndex(after.periodKey) - monthIndex(before.periodKey) - deferred;
    if (longer > 0) issue("TERM_EXTENDED", loan.versions[i]!.installments[0]!.periodKey, null, longer, loan.versions[i]!.versionNumber);
  }

  if (loan.status !== "ACTIVE" || !AMORTISING.has(loan.repaymentModel)) return;
  if (loan.balanceMinor === 0n) {
    issue("ACTIVE_WITHOUT_BALANCE", null, null);
    return;
  }
  const newest = last(loan.versions);
  if (!newest) return;
  const latest = last(periods)!.periodKey;
  const enteredIn = periods.find((p) => couldBill(p, loan.createdAt))?.periodKey ?? latest;
  const early = newest.installments.filter((r) => r.periodKey < enteredIn && !billed.has(r.periodKey) && r.principalMinor > 0n);
  if (early.length) issue("STARTED_BEFORE_REGISTRATION", early[0]!.periodKey, sum(early.map((r) => r.principalMinor)), early.length);

  // What is owed must equal what is billed and unpaid plus what is still to be billed.
  const unpaid = sum(bills.filter((e) => !e.isCancelled && e.loanInstallmentId).map((e) => {
    const row = rowOf.get(e.loanInstallmentId!)!;
    return row.status !== "PAID" && row.principalMinor > e.postedPrincipalMinor ? row.principalMinor - e.postedPrincipalMinor : 0n;
  }));
  const future = newest.installments.filter((r) => r.periodKey > latest && !billed.has(r.periodKey));
  const next = addMonthsToPeriod(latest, 1);
  const from = future[0]?.periodKey;
  if (from !== undefined && from > next) {
    const planned = new Set(loan.versions.slice(0, -1).flatMap((v) => v.installments).map((r) => r.periodKey).filter((key) => key >= next && key < from && !billed.has(key)));
    if (planned.size) issue("MONTHS_NOT_SCHEDULED", next, null, planned.size);
  }
  // Interest that future months will add to the balance is paid off by the same schedule.
  const toCome = sum(future.map((r) => r.principalMinor)) - sum(future.map((r) => r.closingBalanceMinor + r.principalMinor - r.openingBalanceMinor));
  const difference = loan.balanceMinor - unpaid - toCome;
  if (difference > 0n) issue("ENDS_WITH_BALANCE", last(newest.installments)?.periodKey ?? null, difference);
  else if (difference < 0n) issue("PAYS_TOO_MUCH", last(newest.installments)?.periodKey ?? null, -difference);
}

function findTemplateGaps(
  template: GapTemplate,
  periods: GapPeriod[],
  expenses: GapExpense[],
  similar: (periodKey: string, groupId: string, amount: bigint | null, name: string | null) => boolean,
  result: BillingGaps,
): void {
  const own = expenses.filter((e) => e.templateId === template.id || e.occurrenceKey?.startsWith(`${template.id}:`));
  const monthly = template.unit === "MONTH" || template.unit === "YEAR";
  // The month a bill stands for is in its key; a missed month may be billed in a later one.
  const monthOf = (e: GapExpense) => e.occurrenceKey?.startsWith(`${template.id}:`) ? periodKeyFromDate(e.occurrenceKey.slice(-10)) : e.periodKey;
  for (const period of periods) {
    if (monthly) {
      const count = own.filter((e) => !e.isCancelled && monthOf(e) === period.periodKey).length;
      if (count > 1) result.duplicates.push({ sourceId: template.id, groupId: template.groupId, periodKey: period.periodKey, count });
    }
    if (!couldBill(period, template.createdAt)) continue;
    const due = generateOccurrencesForPeriod({
      templateId: template.id, unit: template.unit as RecurrenceUnit, interval: template.interval, anchorDay: template.anchorDay,
      startDate: template.startDate, endDate: template.endDate, maxOccurrences: template.maxOccurrences,
    }, period.periodKey);
    for (const occurrence of due) {
      if (own.some((e) => (monthly ? monthOf(e) === period.periodKey : e.occurrenceKey === occurrence.occurrenceKey))) continue;
      const doubts: GapDoubt[] = [];
      if (similar(period.periodKey, template.groupId, template.amountMinor, template.name)) doubts.push("SIMILAR_BILL_EXISTS");
      if (template.version > 1) doubts.push("SOURCE_CHANGED");
      if (template.status !== "ACTIVE") doubts.push("SOURCE_NOT_ACTIVE");
      result.missing.push({
        kind: "RECURRING", occurrenceKey: occurrence.occurrenceKey, sourceId: template.id, installmentId: null,
        groupId: template.groupId, periodKey: period.periodKey, dueDate: occurrence.dueDate,
        expectedMinor: template.amountMinor, principalMinor: 0n, certainty: doubts.length ? "AMBIGUOUS" : "CONFIRMED", doubts,
      });
    }
  }
}
