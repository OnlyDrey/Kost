/**
 * The read-only integrity check against known defects. A sound synthetic household is copied once per
 * case and damaged the way the earlier versions did; each defect must be named, and nothing else.
 */
import { copyFileSync, readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

/** What the check covered before it knew about loans and recurring bills. */
const EARLIER_CHECKS = ["foreignKeys", "orphanPayments", "duplicateSources", "reversalMismatch", "allocationMismatch",
  "unpostedAutoInstallments", "installmentStatusMismatch", "impossiblePrivateBalances", "privateOpeningDifferences", "loanEventDifferences", "missingAllocations"];

describe("financial integrity check", () => {
  let ctx: TestContext;
  let token = "";
  const id = {} as Record<"loan" | "template" | "group" | "household" | "me" | "janBill" | "febBill" | "febRent" | "jan" | "feb" | "version" | "payment", string>;
  let sound = "";
  let cases = 0;

  const call = (method: "get" | "post", path: string, body?: object) => {
    const req = request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return body ? req.send(body) : req;
  };
  /** Damages a copy and returns every counter that is not zero. */
  const after = (damage: (sql: (query: string, ...values: Array<string | number | null>) => void) => void) => {
    const copy = join(ctx.tempDir, `case-${++cases}.db`);
    copyFileSync(sound, copy);
    const db = new DatabaseSync(copy);
    db.exec("PRAGMA foreign_keys=OFF");
    damage((query, ...values) => { expect(db.prepare(query).run(...values).changes, query).toBeGreaterThan(0); });
    db.close();
    const report = checkFinancialIntegrity(copy);
    const counts = Object.fromEntries(Object.entries({ ...report.violations, ...report.warnings, ...report.review }).filter(([, n]) => n > 0));
    return { counts, report };
  };
  /** A later schedule for the loan: rows of [month, opening, principal, interest]. */
  const addVersion = (sql: (query: string, ...values: Array<string | number | null>) => void, reason: string, rows: Array<[string, number, number, number]>, extra = 0) => {
    const version = randomUUID();
    sql("INSERT INTO loan_schedule_versions (id, loan_id, version_number, reason, created_at) VALUES (?,?,2,?,?)", version, id.loan, reason, Date.now());
    rows.forEach(([month, opening, principal, interest], index) => sql(
      "INSERT INTO loan_installments (id, schedule_version_id, installment_number, period_key, due_date, opening_balance_minor, principal_minor, interest_minor, fee_minor, total_minor, closing_balance_minor, status) VALUES (?,?,?,?,?,?,?,?,0,?,?,'SCHEDULED')",
      randomUUID(), version, index + 1, month, `${month}-15`, opening, principal, interest, principal + interest, opening - principal + extra));
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Check fixture", adminDisplayName: "Synthetic Admin", adminUsername: "admin_fixture",
      adminPassword: "Synthetic-only-passphrase-2026", initialPeriodKey: "2026-12",
    }).expect(201);
    token = init.body.accessToken; id.me = init.body.user.participantId; id.group = init.body.sharedGroupId;
    id.household = (await ctx.prisma.household.findFirstOrThrow()).id;
    const rule = (await call("post", "/allocation-rules", { name: "Alone", method: "EQUAL", groupId: id.group }).expect(201)).body.id;
    id.loan = (await call("post", "/loans", { name: "Fixture loan", loanType: "CONSUMER", repaymentModel: "INTEREST_FREE", groupId: id.group,
      originalPrincipalMinor: "40000", nominalRateBps: 0, remainingMonths: 4, startDate: "2027-01-01", termAllocationRuleId: rule }).expect(201)).body.id;
    id.template = (await call("post", "/recurring-templates", { name: "Fixture rent", groupId: id.group, amountMinor: "9000", amountState: "CONFIRMED",
      recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 5, startDate: "2027-01-01", allocationRuleId: rule }).expect(201)).body.id;
    await call("post", "/periods/2026-12/close", { acknowledgeWarnings: true }).expect(200);
    await call("post", "/periods/open", { periodKey: "2027-01" }).expect(201);
    const bill = await ctx.prisma.expense.findFirstOrThrow({ where: { periodKey: "2027-01", loanInstallmentId: { not: null } } });
    id.janBill = bill.id;
    id.payment = (await call("post", `/expenses/${bill.id}/payments`, { amountMinor: "10000", paymentDate: "2027-01-15" }).expect(201)).body.id;
    await call("post", "/periods/2027-01/close", { acknowledgeWarnings: true }).expect(200);
    await call("post", "/periods/open", { periodKey: "2027-02" }).expect(201);
    id.febBill = (await ctx.prisma.expense.findFirstOrThrow({ where: { periodKey: "2027-02", loanInstallmentId: { not: null } } })).id;
    id.febRent = (await ctx.prisma.expense.findFirstOrThrow({ where: { periodKey: "2027-02", templateId: id.template } })).id;
    id.jan = (await ctx.prisma.period.findFirstOrThrow({ where: { periodKey: "2027-01" } })).id;
    id.feb = (await ctx.prisma.period.findFirstOrThrow({ where: { periodKey: "2027-02" } })).id;
    id.version = (await ctx.prisma.loanScheduleVersion.findFirstOrThrow({ where: { loanId: id.loan } })).id;
    sound = join(ctx.tempDir, "sound.db");
    await ctx.prisma.$executeRawUnsafe(`VACUUM INTO '${sound.replace(/\\/g, "/")}'`);
  }, 60000);
  afterAll(async () => ctx.cleanup());

  it("finds nothing in a sound household and leaves the file untouched", () => {
    const digest = () => createHash("sha256").update(readFileSync(sound)).digest("hex");
    const before = digest();
    const report = checkFinancialIntegrity(sound);
    expect(report).toMatchObject({ ok: true, billing: { missing: [], loanIssues: [], duplicates: [], skippedPeriods: [] } });
    expect(Object.values({ ...report.warnings, ...report.review }).every((n) => n === 0), JSON.stringify(report)).toBe(true);
    expect(digest()).toBe(before);
  });

  const drop = (sql: (query: string, ...values: string[]) => void, expense: string) => {
    sql("DELETE FROM expense_allocations WHERE expense_id=?", expense);
    sql("DELETE FROM expenses WHERE id=?", expense);
  };
  const defects: Array<[string, Record<string, number>, (sql: Parameters<Parameters<typeof after>[0]>[0]) => void]> = [
    ["a loan installment that was never billed", { missingLoanInstallments: 1, loansNotEndingAtZero: 1 }, (sql) => drop(sql, id.febBill)],
    ["interest in a deferred month that was never billed", { missingLoanInstallments: 1, loansNotEndingAtZero: 1 }, (sql) => {
      drop(sql, id.febBill); sql("UPDATE loan_installments SET status='DEFERRED' WHERE schedule_version_id=? AND period_key='2027-02'", id.version);
    }],
    ["a recurring bill that was never made", { missingRecurringBills: 1 }, (sql) => drop(sql, id.febRent)],
    ["a missing bill that may have been entered by hand", { possiblyMissingRecurringBills: 1 }, (sql) => {
      sql("UPDATE expenses SET template_id=NULL, occurrence_key=NULL WHERE id=?", id.febRent);
    }],
    ["a missing bill of an edited template", { possiblyMissingRecurringBills: 1 }, (sql) => {
      drop(sql, id.febRent); sql("UPDATE expense_templates SET version=2 WHERE id=?", id.template);
    }],
    ["a second bill for the same month", { duplicateRecurringBills: 1 }, (sql) => {
      sql("UPDATE expenses SET template_id=?, occurrence_key=?, loan_installment_id=NULL WHERE id=?", id.template, `${id.template}:2027-02-28`, id.febBill);
      // The installment itself stays accounted for, so that only the duplicate is left.
      sql("UPDATE loan_installments SET principal_minor=0, total_minor=0, closing_balance_minor=opening_balance_minor WHERE schedule_version_id=? AND period_key='2027-02'", id.version);
      sql("UPDATE loan_installments SET opening_balance_minor=30000, closing_balance_minor=20000 WHERE schedule_version_id=? AND period_key='2027-03'", id.version);
      sql("UPDATE loan_installments SET opening_balance_minor=20000, principal_minor=20000 WHERE schedule_version_id=? AND period_key='2027-04'", id.version);
    }],
    ["months lost by a later change of terms", { missingLoanInstallments: 1 }, (sql) => {
      drop(sql, id.febBill); addVersion(sql, "Interest rate / terms update", [["2027-03", 30000, 15000, 0], ["2027-04", 15000, 15000, 0]]);
    }],
    ["months ahead that a later change left out", { loansWithMonthsLeftOut: 1 }, (sql) => {
      addVersion(sql, "Interest rate / terms update", [["2027-04", 20000, 20000, 0]]);
    }],
    ["a term that started over", { extendedLoanTerms: 1 }, (sql) => {
      addVersion(sql, "Interest rate / terms update", [["2027-03", 20000, 5000, 0], ["2027-04", 15000, 5000, 0], ["2027-05", 10000, 5000, 0], ["2027-06", 5000, 5000, 0]]);
    }],
    ["a schedule that begins in a month already billed", { loansNotEndingAtZero: 1 }, (sql) => {
      sql("UPDATE loan_installments SET status='PAID' WHERE schedule_version_id=? AND period_key='2027-02'", id.version);
      sql("INSERT INTO expense_payments (id, household_id, expense_id, payer_participant_id, payer_name_snapshot, amount_minor, loan_principal_minor, payment_date, created_at) VALUES (?,?,?,?,'Fixture',10000,10000,'2027-02-15',?)", randomUUID(), id.household, id.febBill, id.me, Date.now());
      sql("UPDATE loans SET current_actual_balance_minor=20000 WHERE id=?", id.loan);
      sql("INSERT INTO loan_principal_events (id, loan_id, event_type, amount_minor, balance_after_minor, effective_date, created_by_name, created_at) VALUES (?,?,'SCHEDULED_PAYMENT',10000,20000,'2027-02-15','Fixture',?)", randomUUID(), id.loan, Date.now());
      addVersion(sql, "Extra principal repayment schedule update", [["2027-02", 20000, 7000, 0], ["2027-03", 13000, 7000, 0], ["2027-04", 6000, 6000, 0]]);
    }],
    ["deferred interest that was never added to the balance", { deferredInterestNotAdded: 1, missingLoanInstallments: 1, loansNotEndingAtZero: 1 }, (sql) => {
      drop(sql, id.febBill);
      sql("UPDATE loan_installments SET status='DEFERRED', principal_minor=0, total_minor=100, fee_minor=100, closing_balance_minor=opening_balance_minor+300 WHERE schedule_version_id=? AND period_key='2027-02'", id.version);
    }],
    ["a loan entered with months from before it was registered", { loansStartedBeforeRegistration: 1, loansNotEndingAtZero: 1 }, (sql) => {
      sql("UPDATE loan_installments SET period_key='2026-11' WHERE schedule_version_id=? AND period_key='2027-03'", id.version);
    }],
    ["principal larger than the payment", { principalAbovePayment: 1 }, (sql) => sql("UPDATE expense_payments SET loan_principal_minor=10001 WHERE id=?", id.payment)],
    ["a cancelled bill with a payment that counts", { cancelledBillsWithPayments: 1, closedStatementsDiffer: 1 }, (sql) => sql("UPDATE expenses SET is_cancelled=1 WHERE id=?", id.janBill)],
    ["a loan with nothing owed that is still billed", { activeLoansWithoutBalance: 1 }, (sql) => {
      sql("UPDATE loans SET current_actual_balance_minor=0 WHERE id=?", id.loan);
      sql("INSERT INTO loan_principal_events (id, loan_id, event_type, amount_minor, balance_after_minor, effective_date, created_by_name, created_at) VALUES (?,?,'RECONCILIATION',30000,0,'2027-02-15','Fixture',?)", randomUUID(), id.loan, Date.now());
    }],
    ["a bill made after the loan ended", { billsAfterLoanEnded: 1 }, (sql) => sql("UPDATE loans SET status='CLOSED', closed_at=(SELECT created_at-1 FROM expenses WHERE id=?) WHERE id=?", id.febBill, id.loan)],
    ["a month that was never opened", { skippedPeriods: 1 }, (sql) => {
      sql("UPDATE expenses SET period_key='2027-03', occurrence_key=replace(occurrence_key,'2027-02','2027-03') WHERE period_id=?", id.feb);
      sql("UPDATE loan_installments SET period_key='2027-05' WHERE schedule_version_id=? AND period_key='2027-04'", id.version);
      sql("UPDATE loan_installments SET period_key='2027-04' WHERE schedule_version_id=? AND period_key='2027-03'", id.version);
      sql("UPDATE loan_installments SET period_key='2027-03' WHERE schedule_version_id=? AND period_key='2027-02'", id.version);
      sql("UPDATE periods SET period_key='2027-03' WHERE id=?", id.feb);
    }],
    ["an older month closed again after a later one", { olderMonthsClosedAgain: 1 }, (sql) => {
      sql("INSERT INTO period_revisions (id, period_id, revision_number, snapshot_json, created_by_name, created_at) SELECT ?, id, 2, '{}', 'Fixture', ? FROM periods WHERE period_key='2026-12'", randomUUID(), Date.now());
    }],
    ["a payer from outside the group", { outsidersInGroups: 1 }, (sql) => {
      sql("UPDATE expense_payments SET payer_participant_id='someone-else' WHERE id=?", id.payment);
      sql("INSERT INTO participants (id, household_id, display_name, updated_at) VALUES ('someone-else',?,'Synthetic outsider',?)", id.household, Date.now());
    }],
    ["access that names everything", { grantsToReview: 1 }, (sql) => {
      sql("INSERT INTO access_grants (id, household_id, user_id, module, action, granted_by_user_id, created_at) SELECT ?, ?, id, '*', '*', id, ? FROM users LIMIT 1", randomUUID(), id.household, Date.now());
    }],
  ];

  it.each(defects)("reports %s", (_name, expected, damage) => {
    const { counts, report } = after(damage);
    expect(counts, JSON.stringify(report, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v))).toEqual(expected);
    // The check as it was before would have said that nothing is wrong.
    expect(EARLIER_CHECKS.filter((name) => counts[name])).toEqual([]);
    expect(report.ok).toBe(Object.keys(expected).every((name) => !(name in report.violations)));
  });

  it("reports an extra repayment that nobody shares, and one that was cancelled", () => {
    const extra = (cancelled: number) => after((sql) => {
      const expense = randomUUID();
      sql("INSERT INTO expenses (id, household_id, period_id, period_key, name, group_id, due_date, final_amount_minor, is_cancelled, created_at, updated_at) VALUES (?,?,?,'2027-02','Fixture extra',?,'2027-02-20',5000,?,?,?)",
        expense, id.household, id.feb, id.group, cancelled, Date.now(), Date.now());
      sql("UPDATE loans SET current_actual_balance_minor=25000 WHERE id=?", id.loan);
      sql("UPDATE loan_installments SET opening_balance_minor=5000, principal_minor=5000 WHERE schedule_version_id=? AND period_key='2027-04'", id.version);
      sql("INSERT INTO loan_principal_events (id, loan_id, event_type, amount_minor, balance_after_minor, effective_date, linked_expense_id, created_by_name, created_at) VALUES (?,?,'EXTRA_REPAYMENT',5000,25000,'2027-02-20',?,'Fixture',?)", randomUUID(), id.loan, expense, Date.now());
    }).counts;
    expect(extra(0)).toEqual({ unsharedExtraRepayments: 1, missingAllocations: 1 });
    expect(extra(1)).toEqual({ cancelledExtraRepayments: 1 });
  });

  it("reads a database from before the upgrade, and leaves the file exactly as it was", () => {
    const copy = join(ctx.tempDir, "before-upgrade.db");
    copyFileSync(sound, copy);
    const db = new DatabaseSync(copy);
    // Back to the layout that ends at 20261223070000.
    db.exec(`PRAGMA foreign_keys=OFF;
      DROP INDEX expense_payments_household_id_accounting_period_key_idx;
      ALTER TABLE expense_payments DROP COLUMN accounting_period_key;
      ALTER TABLE household_settings DROP COLUMN backup_encryption_enabled;
      ALTER TABLE totp_secrets DROP COLUMN last_used_step;`);
    drop((query, ...values) => { db.prepare(query).run(...values); }, id.febRent);
    db.close();
    const hash = () => createHash("sha256").update(readFileSync(copy)).digest("hex");
    const before = hash();
    expect(checkFinancialIntegrity(copy).violations.missingRecurringBills).toBe(1);
    expect(hash()).toBe(before);
  });

  it("shows month, amount and doubts for each missing bill", () => {
    const { report } = after((sql) => { drop(sql, id.febBill); drop(sql, id.febRent); });
    expect(report.billing.missing).toEqual([
      expect.objectContaining({ kind: "RECURRING", periodKey: "2027-02", dueDate: "2027-02-05", expectedMinor: 9000n, certainty: "CONFIRMED", doubts: [], occurrenceKey: `${id.template}:2027-02-05` }),
      expect.objectContaining({ kind: "LOAN", periodKey: "2027-02", dueDate: "2027-02-15", expectedMinor: 10000n, principalMinor: 10000n, certainty: "CONFIRMED", occurrenceKey: `loan:${id.loan}:2027-02` }),
    ].sort((a, b) => (a.sample.occurrenceKey < b.sample.occurrenceKey ? -1 : 1)));
    expect(report.billing.loanIssues).toEqual([expect.objectContaining({ code: "ENDS_WITH_BALANCE", amountMinor: 10000n })]);
  });
});
