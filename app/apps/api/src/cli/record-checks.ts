/**
 * Checks of the records against each other and against what was approved, for `verify-db --financial`.
 * Reads only. A rule is applied from the time its upgrade was installed, so that what earlier versions
 * allowed is not called a violation. What each check proves, and what it cannot tell, is described in
 * docs/development/financial-verification.md.
 */
import type { DatabaseSync } from "node:sqlite";
import { computeGroupPeriodReconciliation } from "../domain/expenses-and-settlements";
import { coverAdjustmentId, includesCovers, reversedCoverId } from "../modules/payments/payments.service";
import { isTransactionCorrection, PAYMENT_CORRECTION, SETTLEMENT_CORRECTION, transactionCorrectionDetails } from "../modules/payments/transaction-corrections";

type Row = Record<string, string | number | bigint | null>;
type Amounts = Map<string, bigint>;

/** Prisma stores times as milliseconds; older rows may hold text. */
export const time = (value: Row[string] | undefined): number | null =>
  value === null || value === undefined ? null : typeof value === "string" ? Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`) : Number(value);
export const money = (value: Row[string] | undefined): bigint => BigInt(value ?? 0);

const add = (map: Amounts, key: string, amount: bigint) => map.set(key, (map.get(key) ?? 0n) + amount);
const text = (value: Row[string] | undefined) => String(value);

export function checkRecords(db: DatabaseSync) {
  const all = (query: string, ...values: string[]): Row[] => {
    const statement = db.prepare(query);
    statement.setReadBigInts(true);
    return statement.all(...values) as Row[];
  };
  const has = (table: string, column?: string) => all(column ? `SELECT 1 FROM pragma_table_info('${table}') WHERE name='${column}'` : `SELECT 1 FROM sqlite_master WHERE type='table' AND name='${table}'`).length > 0;
  /** When the upgrade that brought a rule was installed. Null when it is not known, and then the rule is not checked. */
  const since = (migration: string) => !has("_prisma_migrations") ? null : time(all("SELECT max(finished_at) AS t FROM _prisma_migrations WHERE migration_name=?", migration)[0]?.t);
  /** The records behind each count, for `--details`. */
  const records: Record<string, string[]> = {};
  const count = (name: string, ids: string[]) => {
    if (ids.length > 0) records[name] = ids;
    return ids.length;
  };
  const found = (name: string, query: string) => count(name, all(query).map((row) => text(row.id)));

  const covers = all("SELECT * FROM coverage_attributions ORDER BY id");
  const proposed = has("cover_proposals");
  const reversalColumn = has("cover_proposals", "reverses_cover_id");
  const proposals = new Set(proposed ? all(`SELECT id FROM cover_proposals ${reversalColumn ? "WHERE reverses_cover_id IS NULL" : ""}`).map((row) => text(row.id)) : []);
  /** Recorded by one person at once: neither from a proposal nor taking a cover back. */
  const direct = covers.filter((cover) => !proposals.has(text(cover.id)) && reversedCoverId(text(cover.id)) === null);
  const corrections = all("SELECT c.*, p.period_key AS booked_in FROM period_corrections c JOIN periods p ON p.id=c.target_active_period_id WHERE c.is_applied_to_reconciliation=1 AND c.group_id IS NOT NULL");

  const othersSince = proposed ? since("20261228130000_cover_proposals") : null;
  const personOf = new Map(all("SELECT id, participant_id FROM users").map((row) => [text(row.id), text(row.participant_id)]));
  const recordedForOthers = othersSince === null ? [] : direct.filter((cover) => {
    const recorder = personOf.get(text(cover.created_by_user_id));
    return time(cover.created_at)! > othersSince && recorder !== undefined && recorder !== cover.covered_by_participant_id && recorder !== cover.covered_for_participant_id;
  });

  const againstSince = reversalColumn ? since("20261228160000_cover_reversals") : null;
  const againstDebt = againstSince === null ? [] : direct.filter((cover) => time(cover.created_at)! > againstSince && reducedADebt(cover));

  /** Whether the one who covered owed the other when it was recorded, in its month or a later one open or closed then. */
  function reducedADebt(cover: Row): boolean {
    const at = time(cover.created_at)!;
    const [by, other] = [text(cover.covered_by_participant_id), text(cover.covered_for_participant_id)];
    const between = (a: Row[string] | undefined, b: Row[string] | undefined) => (a === by && b === other) || (a === other && b === by);
    const entries = [
      ...covers.filter((row) => row.group_id === cover.group_id && time(row.created_at)! < at && between(row.covered_by_participant_id, row.covered_for_participant_id))
        .map((row) => ({ kind: "COVER" as const, month: text(row.period_key), fromParticipantId: text(row.covered_for_participant_id), toParticipantId: text(row.covered_by_participant_id), amountMinor: money(row.amount_minor) })),
      ...all("SELECT * FROM settlements WHERE status='CONFIRMED' AND group_id=?", text(cover.group_id))
        .filter((row) => (time(row.approved_at) ?? time(row.created_at)!) < at && between(row.from_participant_id, row.to_participant_id))
        .map((row) => ({ kind: "SETTLEMENT" as const, month: text(row.period_key), fromParticipantId: text(row.from_participant_id), toParticipantId: text(row.to_participant_id), amountMinor: money(row.amount_minor) })),
      ...corrections.filter((row) => row.reference_type === SETTLEMENT_CORRECTION && row.group_id === cover.group_id && time(row.created_at)! < at).flatMap((row) => {
        const { fromParticipantId, toParticipantId } = transactionCorrectionDetails({ metadataJson: text(row.metadata_json) });
        return between(fromParticipantId, toParticipantId)
          ? [{ kind: "SETTLEMENT" as const, month: text(row.booked_in), fromParticipantId: fromParticipantId!, toParticipantId: toParticipantId!, amountMinor: money(row.delta_minor) }] : [];
      }),
    ];
    const months = all("SELECT period_key, opened_at FROM periods WHERE household_id=? AND period_key>=?", text(cover.household_id), text(cover.period_key));
    return months.filter((month) => (time(month.opened_at) ?? 0) <= at).some((month) => computeGroupPeriodReconciliation({
      participantIds: [], openingBalancesByParticipant: {}, sharesByParticipant: {}, contributionsByParticipant: {}, adjustmentsByParticipant: {}, totalExpensesPaidMinor: 0n,
      coverageAttributions: [], confirmedSettlements: [], carriedPeerDebts: entries.filter((entry) => entry.month <= text(month.period_key)),
    }).peerDebts.some((debt) => debt.fromParticipantId === by));
  }

  const paid = `SELECT i.id, max(coalesce(e.final_amount_minor,0)) AS due, coalesce(sum(p.amount_minor+coalesce((SELECT sum(c.delta_minor) FROM period_corrections c WHERE c.reference_type='${PAYMENT_CORRECTION}' AND c.reference_id=p.id),0)),0) AS paid
    FROM loan_installments i LEFT JOIN expenses e ON e.loan_installment_id=i.id LEFT JOIN expense_payments p ON p.expense_id=e.id AND p.is_reversed=0 WHERE i.status='PAID' GROUP BY i.id`;
  const confirmedCovers = `cover_proposals p JOIN coverage_attributions c ON p.status='CONFIRMED' AND c.id=${reversalColumn ? "CASE WHEN p.reverses_cover_id IS NULL THEN p.id ELSE p.reverses_cover_id||':reversed' END" : "p.id"}`;
  const statements = compareStatements(all, corrections);

  return {
    records,
    violations: {
      // Only a payment makes an installment paid, so its bill and that payment must exist.
      paidInstallmentsWithoutPayment: found("paidInstallmentsWithoutPayment", `SELECT id FROM (${paid}) WHERE paid<=0`),
      // PD-IPA-09: a cover between two others needs both of them.
      coversRecordedForOthers: count("coversRecordedForOthers", recordedForOthers.map((cover) => text(cover.id))),
      // PD-IPA-16: nobody reduces their own debt with an opposite cover alone, in whichever month (IVR-1).
      oppositeCoversWithoutConfirmation: count("oppositeCoversWithoutConfirmation", againstDebt.map((cover) => text(cover.id))),
      coversNotAsConfirmed: !proposed ? 0 : found("coversNotAsConfirmed", `SELECT c.id FROM ${confirmedCovers} WHERE c.group_id<>p.group_id OR c.household_id<>p.household_id OR c.period_id<>p.period_id OR c.period_key<>p.period_key OR c.expense_id IS NOT p.expense_id`),
      recordsOutsideTheirMonth: found("recordsOutsideTheirMonth", ["expenses", "contributions", "coverage_attributions", "settlements", "balance_adjustments"]
        .map((table) => `SELECT r.id FROM ${table} r LEFT JOIN periods p ON p.id=r.period_id WHERE p.id IS NULL OR p.period_key<>r.period_key OR p.household_id<>r.household_id`).join(" UNION ALL ")),
      // One month is worked in. While the latest closed one is reopened, the month after it waits.
      conflictingOpenMonths: found("conflictingOpenMonths", `SELECT household_id AS id FROM periods GROUP BY household_id HAVING sum(status='OPEN')>1 OR sum(status='FROZEN')>1
        OR (sum(status='FROZEN')=1 AND (sum(status='OPEN')=0 OR max(CASE WHEN status='OPEN' THEN period_key END)>max(CASE WHEN status='FROZEN' THEN period_key END)))`),
      settlementsWithoutApprover: found("settlementsWithoutApprover", "SELECT id FROM settlements WHERE status='CONFIRMED' AND approved_by_user_id IS NULL"),
      closedStatementsDiffer: count("closedStatementsDiffer", statements.differ),
    },
    warnings: {
      // The bill's amount may have been raised after it was paid, which earlier versions allowed.
      paidInstallmentsUnderpaid: found("paidInstallmentsUnderpaid", `SELECT id FROM (${paid}) WHERE paid>0 AND paid<due`),
      // Earlier versions let the payer confirm for a receiver who could not sign in (IVR-2).
      settlementsConfirmedByPayer: found("settlementsConfirmedByPayer", "SELECT s.id FROM settlements s JOIN users u ON u.id=s.approved_by_user_id WHERE s.status='CONFIRMED' AND u.participant_id=s.from_participant_id"),
      // Earlier versions let anybody in the household be named in a correction (IVR-3).
      correctionsForOutsiders: count("correctionsForOutsiders", correctionsForOutsiders()),
    },
    review: {
      // Closed before covers moved the balances: only the shares can be compared.
      olderStatementsDiffer: count("olderStatementsDiffer", statements.olderDiffer),
    },
  };

  /** Corrections that still count, for somebody who has never belonged to the group or had a share in it. */
  function correctionsForOutsiders(): string[] {
    const undone = new Set(all("SELECT reverses_correction_id AS id FROM period_corrections WHERE reverses_correction_id IS NOT NULL").map((row) => text(row.id)));
    const known = new Set(all(`SELECT group_id||'|'||participant_id AS id FROM group_memberships UNION SELECT id||'|'||owner_participant_id FROM financial_groups WHERE owner_participant_id IS NOT NULL
      UNION SELECT e.group_id||'|'||a.participant_id FROM expense_allocations a JOIN expenses e ON e.id=a.expense_id`).map((row) => text(row.id)));
    return corrections.filter((row) => !isTransactionCorrection(text(row.reference_type)) && row.reverses_correction_id === null && !undone.has(text(row.id)) &&
      [...sharesOf(row)].some(([person, amount]) => amount !== 0n && !known.has(`${text(row.group_id)}|${person}`))).map((row) => text(row.id));
  }
}

/** What a correction puts on each person, read as the month's balances read it. */
function sharesOf(correction: Row): Amounts {
  const result: Amounts = new Map();
  if (correction.allocation_shares_json) {
    try {
      for (const share of JSON.parse(text(correction.allocation_shares_json)) as Array<{ participantId: string; deltaMinor: string }>) add(result, share.participantId, BigInt(share.deltaMinor));
    } catch {
      return new Map();
    }
  } else if (correction.participant_id) add(result, text(correction.participant_id), money(correction.delta_minor));
  return result;
}

/**
 * Whether closed months' statements still follow from the records: each person's shares and
 * contributions, and the closing balance from the one before. Statements from before covers moved the
 * balances are compared by shares only, and by nothing when they hold none.
 */
function compareStatements(all: (query: string, ...values: string[]) => Row[], corrections: Row[]) {
  const differ: string[] = [];
  const olderDiffer: string[] = [];
  const latest = new Map(all("SELECT r.* FROM period_revisions r WHERE r.revision_number=(SELECT max(x.revision_number) FROM period_revisions x WHERE x.period_id=r.period_id)").map((row) => [text(row.period_id), row]));
  const adjusted = new Set(all("SELECT id FROM balance_adjustments WHERE id LIKE 'cover:%'").map((row) => text(row.id)));
  const allCovers = all("SELECT * FROM coverage_attributions");
  const groups = all("SELECT id, household_id, created_at FROM financial_groups");
  const periods = all("SELECT * FROM periods ORDER BY household_id, period_key");
  const sums = (query: string) => {
    const result = new Map<string, Amounts>();
    for (const row of all(query)) {
      const key = `${text(row.period_key)}|${text(row.group_id)}`;
      if (!result.has(key)) result.set(key, new Map());
      add(result.get(key)!, text(row.participant_id), money(row.amount));
    }
    return (month: Row, group: string): Amounts => new Map(result.get(`${text(month.period_key)}|${group}`));
  };
  const sharesIn = sums("SELECT e.period_key, e.group_id, a.participant_id, a.share_minor AS amount FROM expense_allocations a JOIN expenses e ON e.id=a.expense_id WHERE e.is_cancelled=0");
  const contributionsIn = sums("SELECT period_key, group_id, participant_id, amount_minor AS amount FROM contributions WHERE is_reversed=0");
  const adjustmentsIn = sums("SELECT period_key, group_id, participant_id, adjustment_minor AS amount FROM balance_adjustments");

  for (const month of periods.filter((row) => row.status === "CLOSED" && latest.has(text(row.id)))) {
    const own = periods.filter((row) => row.household_id === month.household_id);
    const revision = latest.get(text(month.id))!;
    const current = includesCovers(text(revision.snapshot_json));
    const snapshot = groupsOf(revision);
    if (!snapshot) {
      if (current) differ.push(text(month.id));
      continue;
    }
    const earlier = own.filter((row) => row.period_key! < month.period_key! && row.status === "CLOSED");
    const before = earlier[earlier.length - 1];
    const opening = before && latest.get(text(before.id));
    // A month before this one was closed again later: its statement followed from an earlier one.
    const isSuperseded = earlier.some((row) => (time(latest.get(text(row.id))?.created_at) ?? 0) > time(revision.created_at)!);
    const moves = (periodKey: Row[string]) => {
      const period = own.find((row) => row.period_key === periodKey);
      return period !== undefined && (period.status !== "CLOSED" || includesCovers(latest.has(text(period.id)) ? text(latest.get(text(period.id))!.snapshot_json) : undefined));
    };

    const matches = groups.filter((group) => group.household_id === month.household_id && snapshot[text(group.id)]).every((group) => {
      const id = text(group.id);
      const stated = snapshot[id]!;
      const shares = sharesIn(month, id);
      if (!current) return !stated.shares || same(shares, stated.shares);

      const contributions = contributionsIn(month, id);
      const booked = corrections.filter((row) => row.group_id === id && row.target_active_period_id === month.id);
      for (const row of booked.filter((entry) => entry.reference_type === PAYMENT_CORRECTION)) {
        const { contributionParticipantId } = transactionCorrectionDetails({ metadataJson: text(row.metadata_json) });
        if (contributionParticipantId) add(contributions, contributionParticipantId, money(row.delta_minor));
      }
      if (!same(shares, stated.shares) || !same(contributions, stated.contributions)) return false;
      if (isSuperseded) return true;

      // The same sum as in computeGroupPeriodReconciliation, from the records instead of the statement.
      const closing: Amounts = new Map();
      if (opening && time(group.created_at)! <= time(opening.created_at)!) {
        const carried = groupsOf(opening)?.[id]?.closingBalances;
        if (!carried) return true; // Without a readable opening there is nothing to compare with.
        for (const [person, amount] of Object.entries(carried)) add(closing, person, BigInt(amount));
      }
      for (const [person, amount] of contributions) add(closing, person, amount);
      for (const [person, amount] of adjustmentsIn(month, id)) add(closing, person, amount);
      for (const [person, amount] of shares) add(closing, person, -amount);
      for (const row of booked.filter((entry) => !isTransactionCorrection(text(entry.reference_type)))) for (const [person, amount] of sharesOf(row)) add(closing, person, -amount);
      for (const cover of allCovers.filter((row) => row.group_id === id && row.period_key === month.period_key)) {
        const originalId = reversedCoverId(text(cover.id));
        const original = originalId === null ? undefined : allCovers.find((row) => row.id === originalId);
        const counted = original ? adjusted.has(coverAdjustmentId(originalId!, "for")) || moves(original.period_key!) : !adjusted.has(coverAdjustmentId(text(cover.id), "for"));
        if (!counted) continue;
        add(closing, text(cover.covered_for_participant_id), money(cover.amount_minor));
        add(closing, text(cover.covered_by_participant_id), -money(cover.amount_minor));
      }
      return same(closing, stated.closingBalances);
    });
    if (!matches) (current ? differ : olderDiffer).push(text(month.id));
  }
  return { differ, olderDiffer };
}

type Stated = Partial<Record<"shares" | "contributions" | "closingBalances", Record<string, string>>>;
function groupsOf(revision: Row): Record<string, Stated> | null {
  try {
    return (JSON.parse(text(revision.snapshot_json)) as { groups?: Record<string, Stated> }).groups ?? null;
  } catch {
    return null;
  }
}

function same(found: Amounts, stated: Record<string, string> | undefined): boolean {
  if (!stated) return false;
  return [...new Set([...found.keys(), ...Object.keys(stated)])].every((person) => String(found.get(person) ?? 0n) === (stated[person] ?? "0"));
}
