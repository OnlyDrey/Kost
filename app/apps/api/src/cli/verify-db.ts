/**
 * Reusable operator CLI tool for verifying a SQLite database or backup archive.
 * Checks file existence, SQLite 3 header, SHA-256, PRAGMA integrity_check, and applied Prisma migrations.
 * Strictly read-only with respect to application data; never prints secrets.
 *
 * Usage:
 *   pnpm --filter @kost/api cli:verify-db --file <sqlitePath> [--json]
 *   pnpm --filter @kost/api cli:verify-db --file <sqlitePath> --restorable
 *   pnpm --filter @kost/api cli:verify-db --file <sqlitePath> --financial [--details]
 *
 * `--financial` prints counts only, which are safe to share. `--details` adds the records, months
 * and amounts behind them: private figures, for the owner alone.
 *
 * `--restorable` says whether a restore would accept the database's schema and
 * content, so that a difference is found before the backup is needed.
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync, statSync } from "fs";
import { resolve } from "path";
import { PrismaClient } from "@prisma/client";
import { fileMagic, filePart } from "../modules/data/backup-bundle";
import { findBillingGaps, reviewScope, undecided, type BillingGaps, type GapInput } from "../domain/billing-gaps";
import { verifyRestoreDatabase } from "../modules/data/restore-schema";

const SQLITE_HEADER = "SQLite format 3\0";

export interface DbVerificationReport {
  ok: boolean;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  sqliteHeaderValid: boolean;
  integrityCheck: string;
  appliedMigrations: string[];
  latestMigration: string | null;
  failedMigrations: string[];
  error?: string;
}

export async function verifySqliteFile(filePath: string): Promise<DbVerificationReport> {
  const resolved = resolve(filePath);
  if (!existsSync(resolved)) {
    return {
      ok: false,
      filePath: resolved,
      sizeBytes: 0,
      sha256: "",
      sqliteHeaderValid: false,
      integrityCheck: "missing",
      appliedMigrations: [],
      latestMigration: null,
      failedMigrations: [],
      error: `Database file does not exist: ${resolved}`,
    };
  }

  const stat = statSync(resolved);
  const { sha256 } = filePart(resolved);
  const sqliteHeaderValid = fileMagic(resolved).toString("ascii") === SQLITE_HEADER;

  if (!sqliteHeaderValid || stat.size < 4096) {
    return {
      ok: false,
      filePath: resolved,
      sizeBytes: stat.size,
      sha256,
      sqliteHeaderValid,
      integrityCheck: "invalid_header_or_size",
      appliedMigrations: [],
      latestMigration: null,
      failedMigrations: [],
      error: "File is not a valid SQLite 3 database or is unexpectedly small.",
    };
  }

  const normalizedUrl = `file:${resolved.replace(/\\/g, "/")}?connection_limit=1`;
  const prisma = new PrismaClient({
    datasources: { db: { url: normalizedUrl } },
  });

  try {
    await prisma.$connect();
    const res = await prisma.$queryRawUnsafe<Array<{ integrity_check?: string }>>(
      "PRAGMA integrity_check;",
    );
    const integrityCheck = String(res[0]?.integrity_check ?? "failed");

    let appliedMigrations: string[] = [];
    let failedMigrations: string[] = [];
    try {
      const rows = await prisma.$queryRawUnsafe<
        Array<{
          migration_name: string;
          finished_at: string | null;
          rolled_back_at: string | null;
        }>
      >(
        `SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY migration_name ASC;`,
      );
      appliedMigrations = rows
        .filter((r) => r.finished_at !== null && r.rolled_back_at === null)
        .map((r) => String(r.migration_name));
      failedMigrations = rows
        .filter((r) => r.finished_at === null && r.rolled_back_at === null)
        .map((r) => String(r.migration_name));
    } catch {
      // Fresh/empty SQLite without _prisma_migrations yet
    }

    const latestMigration = appliedMigrations.length
      ? (appliedMigrations[appliedMigrations.length - 1] ?? null)
      : null;

    const ok = integrityCheck === "ok" && failedMigrations.length === 0;
    return {
      ok,
      filePath: resolved,
      sizeBytes: stat.size,
      sha256,
      sqliteHeaderValid: true,
      integrityCheck,
      appliedMigrations,
      latestMigration,
      failedMigrations,
      ...(ok ? {} : { error: `Verification failed: integrity=${integrityCheck}, failedMigrations=${failedMigrations.length}` }),
    };
  } catch (err: unknown) {
    return {
      ok: false,
      filePath: resolved,
      sizeBytes: stat.size,
      sha256,
      sqliteHeaderValid: true,
      integrityCheck: "error",
      appliedMigrations: [],
      latestMigration: null,
      failedMigrations: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await prisma.$disconnect();
  }
}

type Row = Record<string, string | number | bigint | null>;

/** Prisma stores times as milliseconds; older rows may hold text. */
const time = (value: Row[string] | undefined): number | null =>
  value === null || value === undefined ? null : typeof value === "string" ? Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`) : Number(value);
const money = (value: Row[string] | undefined): bigint => BigInt(value ?? 0);

/** What the billing check needs, one household at a time. Reads only columns that every version has. */
function readBilling(db: DatabaseSync, householdId: string): GapInput {
  const all = (query: string): Row[] => {
    const statement = db.prepare(query);
    statement.setReadBigInts(true);
    return statement.all(householdId) as Row[];
  };
  const installments = all(`SELECT i.*, s.loan_id FROM loan_installments i JOIN loan_schedule_versions s ON s.id=i.schedule_version_id
    JOIN loans l ON l.id=s.loan_id WHERE l.household_id=? ORDER BY i.period_key, i.installment_number`);
  const versions = all(`SELECT s.* FROM loan_schedule_versions s JOIN loans l ON l.id=s.loan_id WHERE l.household_id=? ORDER BY s.version_number`);
  const interest = all(`SELECT e.loan_id, e.effective_date FROM loan_principal_events e JOIN loans l ON l.id=e.loan_id
    WHERE l.household_id=? AND e.event_type='CAPITALIZED_INTEREST'`);
  return {
    periods: all(`SELECT p.*, (SELECT min(r.created_at) FROM period_revisions r WHERE r.period_id=p.id) AS first_closed FROM periods p WHERE household_id=?`)
      .map((p) => ({ id: String(p.id), periodKey: String(p.period_key), status: String(p.status), openedAt: time(p.opened_at) ?? 0, closedAt: time(p.first_closed) ?? time(p.closed_at) })),
    loans: all("SELECT * FROM loans WHERE household_id=?").map((l) => ({
      id: String(l.id), groupId: String(l.group_id), status: String(l.status), repaymentModel: String(l.repayment_model),
      balanceMinor: money(l.current_actual_balance_minor), createdAt: time(l.created_at) ?? 0, closedAt: time(l.closed_at),
      versions: versions.filter((v) => v.loan_id === l.id).map((v) => ({
        versionNumber: Number(v.version_number), reason: String(v.reason), createdAt: time(v.created_at) ?? 0,
        installments: installments.filter((i) => i.schedule_version_id === v.id).map((i) => ({
          id: String(i.id), installmentNumber: Number(i.installment_number), periodKey: String(i.period_key), dueDate: String(i.due_date),
          openingBalanceMinor: money(i.opening_balance_minor), principalMinor: money(i.principal_minor), interestMinor: money(i.interest_minor),
          feeMinor: money(i.fee_minor), totalMinor: money(i.total_minor), closingBalanceMinor: money(i.closing_balance_minor), status: String(i.status),
        })),
      })),
      capitalizedPeriods: interest.filter((e) => e.loan_id === l.id).map((e) => String(e.effective_date).slice(0, 7)),
    })),
    templates: all("SELECT * FROM expense_templates WHERE household_id=?").map((t) => ({
      id: String(t.id), groupId: String(t.group_id), name: String(t.name), status: String(t.status), version: Number(t.version),
      createdAt: time(t.created_at) ?? 0, amountMinor: (t.amount_minor ?? t.expected_minor ?? null) === null ? null : money(t.amount_minor ?? t.expected_minor),
      unit: String(t.recurrence_unit), interval: Number(t.recurrence_interval), anchorDay: Number(t.anchor_day),
      startDate: String(t.start_date), endDate: t.end_date === null ? null : String(t.end_date), maxOccurrences: t.max_occurrences === null ? null : Number(t.max_occurrences),
    })),
    expenses: all(`SELECT e.*, coalesce((SELECT sum(p.loan_principal_minor) FROM expense_payments p WHERE p.expense_id=e.id AND p.is_reversed=0),0) AS posted
      FROM expenses e WHERE household_id=?`).map((e) => ({
      id: String(e.id), groupId: String(e.group_id), periodKey: String(e.period_key), name: String(e.name),
      templateId: e.template_id === null ? null : String(e.template_id), loanInstallmentId: e.loan_installment_id === null ? null : String(e.loan_installment_id),
      occurrenceKey: e.occurrence_key === null ? null : String(e.occurrence_key),
      amountMinor: (e.final_amount_minor ?? e.expected_amount_minor ?? null) === null ? null : money(e.final_amount_minor ?? e.expected_amount_minor),
      isCancelled: Number(e.is_cancelled) === 1, postedPrincipalMinor: money(e.posted),
    })),
  };
}

/** Diagnostics for a database copy, which is opened read-only. Never infers duplicates from
 * names, dates or amounts; imported opening balances can differ.
 * - violations: the records contradict each other, or a bill that should exist does not
 * - warnings: figures that are probably wrong, or settings without the expected effect
 * - review: the records alone cannot decide
 */
export function checkFinancialIntegrity(file: string) {
  const db = new DatabaseSync(resolve(file), { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON; BEGIN");
    // Automatic installment payments recorded before postings went through the
    // payment service reduced no principal. Listed by ID for operator review only.
    const affectedAutoPayments = db.prepare(`
      SELECT p.id AS paymentId, p.expense_id AS expenseId, s.loan_id AS loanId,
             i.installment_number AS installmentNumber, e.period_key AS periodKey,
             CAST(p.amount_minor AS TEXT) AS amountMinor,
             CAST(i.principal_minor AS TEXT) AS scheduledPrincipalMinor,
             EXISTS (SELECT 1 FROM loan_principal_events r
                     WHERE r.loan_id = s.loan_id AND r.event_type = 'RECONCILIATION'
                       AND r.linked_expense_id IS NULL AND r.created_at >= p.created_at) AS reconciledSince
      FROM expense_payments p
      JOIN expenses e ON e.id = p.expense_id
      JOIN loan_installments i ON i.id = e.loan_installment_id
      JOIN loan_schedule_versions s ON s.id = i.schedule_version_id
      WHERE p.is_auto_marked = 1 AND p.is_reversed = 0
        AND p.loan_principal_minor IS NULL AND i.principal_minor > 0
      ORDER BY e.period_key, p.id`).all()
      .map(row => ({ ...row, reconciledSince: Boolean(row.reconciledSince) }));
    const households = db.prepare("SELECT id FROM households").all().map((row) => String(row.id));
    const billing: BillingGaps = { missing: [], loanIssues: [], duplicates: [], skippedPeriods: [] };
    let reviewed = 0;
    for (const household of households) {
      const scope = reviewScope(household);
      const decisions = db.prepare("SELECT scope_key FROM idempotency_records WHERE substr(scope_key,1,?)=?").all(scope.length, scope).map((row) => String(row.scope_key).slice(scope.length));
      reviewed += decisions.length;
      const found = undecided(findBillingGaps(readBilling(db, household)), decisions);
      billing.missing.push(...found.missing);
      billing.loanIssues.push(...found.loanIssues);
      billing.duplicates.push(...found.duplicates);
      billing.skippedPeriods.push(...found.skippedPeriods);
    }
    const missing = (kind: string, certainty: string) => billing.missing.filter((m) => m.kind === kind && m.certainty === certainty).length;
    const loansWith = (...codes: string[]) => new Set(billing.loanIssues.filter((i) => codes.includes(i.code)).map((i) => i.loanId)).size;

    const count = (query: string) => Number(db.prepare("SELECT count(*) AS n FROM (" + query + ")").get()?.n);
    // A database from before an upgrade has no such table, and so nothing to check in it.
    const has = (table: string) => count(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='${table}'`) > 0;
    const hasColumn = (table: string, column: string) => count(`SELECT 1 FROM pragma_table_info('${table}') WHERE name='${column}'`) > 0;
    // One person could take a cover back until the upgrade that brought this migration.
    const bothConfirmSince = has("_prisma_migrations") ? "coalesce((SELECT max(finished_at) FROM _prisma_migrations WHERE migration_name='20261228160000_cover_reversals'),0)" : "0";
    const violations = {
      foreignKeys: count("SELECT * FROM pragma_foreign_key_check"),
      orphanPayments: count("SELECT p.id FROM expense_payments p LEFT JOIN expenses e ON e.id=p.expense_id WHERE e.id IS NULL OR e.household_id<>p.household_id"),
      duplicateSources: count("SELECT source_payment_id FROM loan_principal_events WHERE source_payment_id IS NOT NULL GROUP BY source_payment_id HAVING count(*)>1"),
      reversalMismatch: count("SELECT p.id FROM expense_payments p LEFT JOIN payment_reversals r ON p.id=r.payment_id WHERE p.is_reversed<>(r.id IS NOT NULL)"),
      allocationMismatch: count("SELECT e.id FROM expenses e JOIN expense_allocations a ON e.id=a.expense_id WHERE e.is_cancelled=0 GROUP BY e.id HAVING sum(a.share_minor)<>coalesce(e.final_amount_minor,e.expected_amount_minor,0)"),
      unpostedAutoInstallments: affectedAutoPayments.length,
      installmentStatusMismatch: count("SELECT i.id FROM loan_installments i JOIN expenses e ON e.loan_installment_id=i.id JOIN expense_payments p ON p.expense_id=e.id AND p.is_reversed=0 WHERE i.status<>'PAID' AND e.final_amount_minor>0 GROUP BY i.id HAVING sum(p.amount_minor+coalesce((SELECT sum(c.delta_minor) FROM period_corrections c WHERE c.reference_type='PAYMENT_AMOUNT' AND c.reference_id=p.id),0))>=max(e.final_amount_minor)"),
      impossiblePrivateBalances: count("SELECT l.id FROM private_loans l LEFT JOIN private_loan_payments p ON p.private_loan_id=l.id GROUP BY l.id HAVING l.remaining_principal_minor<0 OR l.remaining_principal_minor+coalesce(sum(p.amount_minor),0)>l.initial_principal_minor"),
      missingLoanInstallments: missing("LOAN", "CONFIRMED"),
      missingRecurringBills: missing("RECURRING", "CONFIRMED"),
      duplicateRecurringBills: billing.duplicates.length,
      loansNotEndingAtZero: loansWith("ENDS_WITH_BALANCE", "PAYS_TOO_MUCH"),
      loansWithMonthsLeftOut: loansWith("MONTHS_NOT_SCHEDULED"),
      deferredInterestNotAdded: loansWith("INTEREST_NOT_ADDED"),
      principalAbovePayment: count("SELECT p.id FROM expense_payments p WHERE p.is_reversed=0 AND p.loan_principal_minor>p.amount_minor+max(0,coalesce((SELECT sum(c.delta_minor) FROM period_corrections c WHERE c.reference_type='PAYMENT_AMOUNT' AND c.reference_id=p.id),0))"),
      // A cover others proposed must have been confirmed by both, and be posted as it was confirmed.
      coversWithoutConfirmation: !has("cover_proposals") ? 0 : count("SELECT p.id FROM cover_proposals p LEFT JOIN coverage_attributions c ON c.id=p.id WHERE ((p.status<>'CONFIRMED' AND c.id IS NOT NULL) OR (p.status='CONFIRMED' AND (c.id IS NULL OR p.by_confirmed_at IS NULL OR p.for_confirmed_at IS NULL OR c.amount_minor<>p.amount_minor OR c.covered_by_participant_id<>p.covered_by_participant_id OR c.covered_for_participant_id<>p.covered_for_participant_id)))" + (hasColumn("cover_proposals", "reverses_cover_id") ? " AND p.reverses_cover_id IS NULL" : "")),
      // Taking a cover back mirrors that cover, and since both must confirm it, has their confirmation.
      reversalsWithoutConfirmation: !hasColumn("cover_proposals", "reverses_cover_id") ? 0 : count(`
        SELECT r.id FROM coverage_attributions r LEFT JOIN coverage_attributions c ON r.id=c.id||':reversed' WHERE r.id LIKE '%:reversed' AND (
          c.id IS NULL OR c.amount_minor<>r.amount_minor OR c.covered_by_participant_id<>r.covered_for_participant_id OR c.covered_for_participant_id<>r.covered_by_participant_id
          OR (r.created_at>${bothConfirmSince} AND NOT EXISTS (SELECT 1 FROM cover_proposals p WHERE p.reverses_cover_id=c.id AND p.status='CONFIRMED' AND p.by_confirmed_at IS NOT NULL AND p.for_confirmed_at IS NOT NULL AND p.amount_minor=c.amount_minor)))
        UNION ALL SELECT p.id FROM cover_proposals p WHERE p.reverses_cover_id IS NOT NULL AND p.status='CONFIRMED' AND NOT EXISTS (SELECT 1 FROM coverage_attributions r WHERE r.id=p.reverses_cover_id||':reversed')`),
      // A bill recorded for an earlier month must say which one, and have the shares decided for it.
      recoveredBillsIncomplete: !hasColumn("expenses", "allocation_basis") ? 0 : count("SELECT e.id FROM expenses e WHERE e.is_cancelled=0 AND e.allocation_basis IS NOT NULL AND (e.original_period_key IS NULL OR NOT EXISTS (SELECT 1 FROM expense_allocations a WHERE a.expense_id=e.id))"),
      cancelledBillsWithPayments: count("SELECT DISTINCT e.id FROM expenses e JOIN expense_payments p ON p.expense_id=e.id AND p.is_reversed=0 WHERE e.is_cancelled=1"),
      cancelledExtraRepayments: count("SELECT v.id FROM loan_principal_events v JOIN expenses e ON e.id=v.linked_expense_id WHERE v.event_type='EXTRA_REPAYMENT' AND v.amount_minor>0 AND e.is_cancelled=1 AND NOT EXISTS (SELECT 1 FROM loan_principal_events r WHERE r.linked_expense_id=e.id AND r.amount_minor<0)"),
      billsAfterLoanEnded: count("SELECT e.id FROM expenses e JOIN loan_installments i ON i.id=e.loan_installment_id JOIN loan_schedule_versions s ON s.id=i.schedule_version_id JOIN loans l ON l.id=s.loan_id WHERE l.status<>'ACTIVE' AND e.is_cancelled=0 AND l.closed_at IS NOT NULL AND e.created_at>l.closed_at"),
    };
    const warnings = {
      extendedLoanTerms: loansWith("TERM_EXTENDED"),
      loansStartedBeforeRegistration: loansWith("STARTED_BEFORE_REGISTRATION"),
      activeLoansWithoutBalance: loansWith("ACTIVE_WITHOUT_BALANCE"),
      skippedPeriods: billing.skippedPeriods.length,
      unsharedExtraRepayments: count("SELECT v.id FROM loan_principal_events v JOIN expenses e ON e.id=v.linked_expense_id WHERE v.event_type='EXTRA_REPAYMENT' AND e.is_cancelled=0 AND e.final_amount_minor>0 AND NOT EXISTS (SELECT 1 FROM expense_allocations a WHERE a.expense_id=e.id)"),
      // An older month closed again after a later one: the later opening balances did not follow.
      olderMonthsClosedAgain: count("SELECT DISTINCT p.id FROM periods p JOIN period_revisions r ON r.period_id=p.id AND r.revision_number>1 JOIN periods q ON q.household_id=p.household_id AND q.period_key>p.period_key JOIN period_revisions s ON s.period_id=q.id AND s.revision_number=1 WHERE s.created_at<r.created_at"),
      outsidersInGroups: count("SELECT p.id FROM expense_payments p JOIN expenses e ON e.id=p.expense_id WHERE p.is_reversed=0 AND NOT EXISTS (SELECT 1 FROM group_memberships m WHERE m.group_id=e.group_id AND m.participant_id=p.payer_participant_id) UNION ALL SELECT c.id FROM contributions c WHERE c.is_reversed=0 AND NOT EXISTS (SELECT 1 FROM group_memberships m WHERE m.group_id=c.group_id AND m.participant_id=c.participant_id) UNION ALL SELECT s.id FROM settlements s WHERE s.status IN ('PENDING','CONFIRMED') AND (NOT EXISTS (SELECT 1 FROM group_memberships m WHERE m.group_id=s.group_id AND m.participant_id=s.from_participant_id) OR NOT EXISTS (SELECT 1 FROM group_memberships m WHERE m.group_id=s.group_id AND m.participant_id=s.to_participant_id))"),
      // Access given under earlier rules that no longer opens anything, or that names everything.
      // Covers from months closed before covers moved the balances: repaying them counts twice.
      coversNotInBalances: count(`SELECT c.id FROM coverage_attributions c JOIN periods p ON p.id=c.period_id WHERE p.status='CLOSED' AND c.id NOT LIKE '%:reversed'
        AND coalesce((SELECT json_extract(r.snapshot_json,'$.coversInBalances') FROM period_revisions r WHERE r.period_id=p.id ORDER BY r.revision_number DESC LIMIT 1),0)<>1
        AND NOT EXISTS (SELECT 1 FROM coverage_attributions x WHERE x.id=c.id||':reversed') AND NOT EXISTS (SELECT 1 FROM balance_adjustments a WHERE a.id='cover:'||c.id||':for')
        AND NOT EXISTS (SELECT 1 FROM idempotency_records d WHERE d.scope_key='review:'||c.household_id||':cover:'||c.id)`),
      grantsToReview: count("SELECT g.id FROM access_grants g WHERE g.revoked_at IS NULL AND (g.module='*' OR g.action='*' OR g.granted_by_user_id=g.user_id OR (g.module IN ('salaries','credit_cards','private_loans') AND g.object_id IS NULL))"),
    };
    const review = {
      // A nonzero opening adjustment or imported balance needs manual interpretation.
      privateOpeningDifferences: count("SELECT l.id FROM private_loans l LEFT JOIN private_loan_payments p ON p.private_loan_id=l.id GROUP BY l.id HAVING l.remaining_principal_minor+coalesce(sum(p.amount_minor),0)<>l.initial_principal_minor"),
      loanEventDifferences: count("SELECT l.id FROM loans l JOIN loan_principal_events e ON e.loan_id=l.id GROUP BY l.id HAVING l.current_actual_balance_minor+sum(e.amount_minor)<>l.original_principal_minor"),
      // Bills from an earlier month without a record of whose rule they were shared by: recorded by an earlier version, or moved by hand.
      lateBillsWithoutBasis: count(`SELECT e.id FROM expenses e WHERE e.is_cancelled=0 AND e.occurrence_key IS NOT NULL ${hasColumn("expenses", "allocation_basis") ? "AND e.allocation_basis IS NULL" : ""}
        AND CASE WHEN e.occurrence_key LIKE 'loan:%' THEN substr(e.occurrence_key,-7) ELSE substr(e.occurrence_key,-10,7) END < e.period_key`),
      missingAllocations: count("SELECT e.id FROM expenses e WHERE is_cancelled=0 AND final_amount_minor>0 AND NOT EXISTS (SELECT 1 FROM expense_allocations a WHERE a.expense_id=e.id)"),
      possiblyMissingLoanInstallments: missing("LOAN", "AMBIGUOUS"),
      possiblyMissingRecurringBills: missing("RECURRING", "AMBIGUOUS"),
    };
    return { ok: Object.values(violations).every(n => n === 0), violations, warnings, review, reviewed, affectedAutoPayments, billing };
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const fileArg = getArg("--file");
  const asJson = args.includes("--json");

  if (!fileArg) {
    process.stderr.write("Usage: cli:verify-db --file <sqlitePath> [--json]\n");
    process.exit(1);
  }

  if (args.includes("--restorable")) {
    const migrations = verifyRestoreDatabase(resolve(fileArg)).length;
    process.stdout.write(`A restore would accept this database (${migrations} migrations).\n`);
    process.exit(0);
  }

  if (args.includes("--financial")) {
    const result = checkFinancialIntegrity(fileArg);
    const { affectedAutoPayments, billing, ...counts } = result;
    process.stdout.write(JSON.stringify(args.includes("--details") ? { ...counts, affectedAutoPayments, billing } : counts,
      (_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value), args.includes("--details") ? 2 : 0) + "\n");
    process.exit(result.ok ? 0 : 1);
  }
  const report = await verifySqliteFile(fileArg);
  if (asJson) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else {
    process.stdout.write(
      `DB verify: ok=${report.ok} integrity=${report.integrityCheck} size=${report.sizeBytes} migrations=${report.appliedMigrations.length} latest=${report.latestMigration ?? "none"} sha256=${report.sha256}\n`,
    );
  }
  process.exit(report.ok ? 0 : 1);
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`DB verify failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
