/**
 * The read-only check of covers, repayments, corrections and closed statements (IVR-4). A sound
 * synthetic household with a full history is copied once per case and damaged directly in the file;
 * each defect must be named, and nothing else. The sound copy must pass.
 */
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { nextPeriodKey } from "../src/domain/dates";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
const NEW_CHECKS = ["paidInstallmentsWithoutPayment", "coversRecordedForOthers", "oppositeCoversWithoutConfirmation", "coversNotAsConfirmed", "recordsOutsideTheirMonth", "conflictingOpenMonths",
  "settlementsWithoutApprover", "closedStatementsDiffer", "paidInstallmentsUnderpaid", "settlementsConfirmedByPayer", "correctionsForOutsiders", "olderStatementsDiffer"];
type Who = "admin" | "mate" | "clerk";
type Sql = (query: string, ...values: Array<string | number | null>) => void;

describe("the check of covers, repayments, corrections and statements", () => {
  let ctx: TestContext; let period = "2026-12"; let group = ""; let paper = ""; let outsider = ""; let household = ""; let sound = ""; let cases = 0;
  const token = {} as Record<Who, string>; const who = {} as Record<Who, string>; const user = {} as Record<Who, string>;
  const id = {} as Record<"proposed" | "reversed" | "settlement" | "bill" | "loanBill" | "proxied" | "correction", string>;
  const call = (as: Who, method: "get" | "post" | "patch", path: string, body?: object) => {
    clearRequestLimit(ctx);
    return request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  };
  const made = async (as: Who, path: string, body: object, status = 201) => {
    const answer = await call(as, "post", path, body);
    expect(answer.status, `${path} ${JSON.stringify(answer.body)}`).toBe(status);
    return answer.body;
  };
  const cover = async (as: Who, by: string, covered: string, amount: number, month = period) => (await made(as, "/contributions/coverage", {
    groupId: group, periodKey: month, coveredByParticipantId: by, coveredForParticipantId: covered, amountMinor: String(amount), reason: "Fixture cover" })).id as string;
  const repay = async (as: Who, from: string, to: string, amount: number) => (await made(as, "/settlements", {
    groupId: group, periodKey: period, fromParticipantId: from, toParticipantId: to, amountMinor: String(amount), settlementDate: `${period}-20` })).id as string;
  const confirm = (as: Who, proposal: string, version = 1) => made(as, `/contributions/coverage/proposals/${proposal}/confirm`, { version }, 200);
  const close = (month: string) => made("admin", `/periods/${month}/close`, { acknowledgeWarnings: true }, 200);
  const next = async () => { await close(period); period = nextPeriodKey(period); await made("admin", "/periods/open", { periodKey: period }); };
  const contribute = (as: Who, amount: number) => made(as, "/contributions", { groupId: group, participantId: who[as], periodKey: period, amountMinor: String(amount), contributionDate: `${period}-05` });
  const bill = async (amount: number) => (await made("admin", "/expenses", { name: "Fixture bill", groupId: group, allocationRuleId: rule, dueDate: `${period}-10`, finalAmountMinor: String(amount) })).id as string;
  let rule = "";

  const damaged = (damage: (sql: Sql) => void) => {
    const copy = join(ctx.tempDir, `records-${++cases}.db`);
    copyFileSync(sound, copy);
    const db = new DatabaseSync(copy);
    db.exec("PRAGMA foreign_keys=OFF");
    damage((query, ...values) => { expect(db.prepare(query).run(...values).changes, query).toBeGreaterThan(0); });
    db.close();
    return copy;
  };
  const countsOf = (file: string) => {
    const digest = () => createHash("sha256").update(readFileSync(file)).digest("hex");
    const before = digest();
    const report = checkFinancialIntegrity(file);
    expect(digest()).toBe(before);
    return { report, counts: Object.fromEntries(Object.entries({ ...report.violations, ...report.warnings, ...report.review }).filter(([, n]) => n > 0)) };
  };
  const insertCover = (sql: Sql, cover: { month: string; by: string; covered: string; amount: number; recorder: string; at?: number; name?: string }) => sql(
    "INSERT INTO coverage_attributions (id, household_id, group_id, period_id, period_key, covered_by_participant_id, covered_for_participant_id, amount_minor, reason, created_by_user_id, created_at) SELECT ?,household_id,?,id,period_key,?,?,?,'',?,? FROM periods WHERE period_key=?",
    cover.name ?? randomUUID(), group, cover.by, cover.covered, cover.amount, cover.recorder, cover.at ?? Date.now(), cover.month);

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Records fixture", adminDisplayName: "Fixture admin", adminUsername: "admin_fixture", adminPassword: PASSWORD, initialPeriodKey: period,
    }).expect(201);
    token.admin = init.body.accessToken; who.admin = init.body.user.participantId; user.admin = init.body.user.id; group = init.body.sharedGroupId;
    household = (await ctx.prisma.household.findFirstOrThrow()).id;
    for (const name of ["mate", "clerk"] as const) {
      const account = await call("admin", "post", "/users", { displayName: `Fixture ${name}`, username: `${name}_fixture`, roleKeyOrId: "member" }).expect(201);
      await activateAccount(ctx, account, PASSWORD);
      who[name] = account.body.participantId; user[name] = account.body.id;
      token[name] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: `${name}_fixture`, password: PASSWORD }).expect(200)).body.accessToken;
      await made("admin", `/groups/${group}/members`, { participantId: who[name] });
    }
    paper = (await made("admin", "/participants", { displayName: "Fixture without login" })).id;
    outsider = (await made("admin", "/participants", { displayName: "Fixture outsider" })).id;
    await made("admin", `/groups/${group}/members`, { participantId: paper });
    rule = (await made("admin", "/allocation-rules", { name: "Equal", method: "EQUAL", groupId: group })).id;

    // December: a bill, contributions, one cover by a person in it and one proposed by somebody else.
    id.bill = await bill(40000);
    await contribute("admin", 30000); await contribute("mate", 5000);
    id.reversed = await cover("admin", who.admin, who.mate, 5000);
    await cover("clerk", who.admin, who.clerk, 700);
    id.proposed = await cover("clerk", who.admin, who.mate, 300);
    await confirm("admin", id.proposed); await confirm("mate", id.proposed);
    id.settlement = await repay("admin", who.mate, who.admin, 2000);
    await next();

    // January: a former member, an overpayment that becomes a credit, a cover against it, a loan.
    await contribute("mate", 1000);
    await repay("admin", who.mate, who.admin, 5300);
    await cover("admin", who.admin, who.mate, 1000);
    id.proxied = await repay("clerk", who.clerk, paper, 100);
    await made("admin", `/settlements/${id.proxied}/approve`, { reason: "Handed over in cash" }, 200);
    await made("admin", "/loans", { name: "Fixture loan", loanType: "CONSUMER", repaymentModel: "INTEREST_FREE", groupId: group, originalPrincipalMinor: "30000", nominalRateBps: 0, remainingMonths: 3, startDate: "2027-02-01", termAllocationRuleId: rule });
    await made("admin", "/balance-adjustments", { groupId: group, participantId: who.clerk, periodKey: period, adjustmentMinor: "250", reason: "Synthetic adjustment" });
    id.correction = (await made("admin", "/periods/2026-12/corrections", { referenceType: "EXPENSE", referenceId: id.bill, deltaMinor: "900", description: "Synthetic", reason: "Synthetic correction" })).correction.id;
    await made("admin", "/periods/2026-12/corrections", { referenceType: "EXPENSE", referenceId: id.bill, deltaMinor: "80", participantId: who.mate, description: "Synthetic", reason: "Synthetic correction" });
    // December is opened again, gets one more bill, and is closed again.
    await made("admin", "/periods/2026-12/reopen", { reason: "Synthetic reopening" }, 200);
    await made("admin", "/expenses", { name: "Late bill", groupId: group, allocationRuleId: rule, dueDate: "2026-12-15", finalAmountMinor: "1200" });
    await close("2026-12");
    await next();

    // February: the first cover is taken back by both, a payment with a contribution, and the loan bill.
    const loanBill = await ctx.prisma.expense.findFirstOrThrow({ where: { periodKey: "2027-02", loanInstallmentId: { not: null } } });
    id.loanBill = loanBill.id;
    await made("admin", `/expenses/${id.loanBill}/payments`, { amountMinor: "10000", paymentDate: "2027-02-15" });
    const back = await made("mate", `/contributions/coverage/${id.reversed}/reverse`, { reason: "Recorded twice" }, 200);
    await confirm("admin", back.id);
    await made("admin", "/transaction-corrections", { type: "SETTLEMENT", transactionId: id.settlement, correctedAmountMinor: "1500", expectedCurrentAmountMinor: "2000", reason: "Synthetic correction", idempotencyKey: "synthetic-correction" });
    await next();
    // March stays open. Mate owes the administrator here, so a cover the other way needs both.
    await cover("admin", who.admin, who.mate, 50000);
    const opposite = await cover("mate", who.mate, who.admin, 200);
    await confirm("admin", opposite);
    sound = join(ctx.tempDir, "records.db");
    await ctx.prisma.$executeRawUnsafe(`VACUUM INTO '${sound.replace(/\\/g, "/")}'`);
  }, 120000);
  afterAll(() => ctx.cleanup());

  it("passes a sound household with covers, reversals, credits, corrections and a reopened month", () => {
    const { report, counts } = countsOf(sound);
    expect(counts, JSON.stringify(report.records)).toEqual({});
    expect([report.ok, report.records]).toEqual([true, {}]);
    // The fixture is worth something only if it has what the checks look at.
    const db = new DatabaseSync(sound, { readOnly: true });
    const n = (query: string) => Number(db.prepare(`SELECT count(*) AS n FROM (${query})`).get()!.n);
    expect([n("SELECT 1 FROM cover_proposals WHERE status='CONFIRMED'"), n("SELECT 1 FROM coverage_attributions WHERE id LIKE '%:reversed'"), n("SELECT 1 FROM periods WHERE status='CLOSED'"),
      n("SELECT 1 FROM period_revisions WHERE revision_number=2"), n("SELECT 1 FROM loan_installments WHERE status='PAID'"), n("SELECT 1 FROM period_corrections"), n("SELECT 1 FROM settlements WHERE status='CONFIRMED'")])
      .toEqual([3, 1, 3, 1, 1, 3, 3]);
    db.close();
  });

  const snapshot = (sql: Sql, month: string, path: string, value: string) => sql(
    "UPDATE period_revisions SET snapshot_json=json_set(snapshot_json,?,?) WHERE period_id=(SELECT id FROM periods WHERE period_key=?) AND revision_number=(SELECT max(r.revision_number) FROM period_revisions r WHERE r.period_id=period_revisions.period_id)", path, value, month);
  const defects: Array<[string, Record<string, number>, (sql: Sql) => void]> = [
    ["a paid installment whose bill is gone", { paidInstallmentsWithoutPayment: 1 }, (sql) => {
      sql("DELETE FROM expense_payments WHERE expense_id=?", id.loanBill); sql("DELETE FROM expense_allocations WHERE expense_id=?", id.loanBill); sql("DELETE FROM expenses WHERE id=?", id.loanBill);
      // The statement agrees with what is left, as if the bill had been removed before the month was closed.
      for (const field of ["shares", "closingBalances"]) sql(`UPDATE period_revisions SET snapshot_json=json_remove(snapshot_json,'$.coversInBalances','$.groups."${group}".${field}') WHERE period_id=(SELECT id FROM periods WHERE period_key='2027-02')`);
    }],
    ["a paid installment whose payment is gone", { paidInstallmentsWithoutPayment: 1 }, (sql) => sql("DELETE FROM expense_payments WHERE expense_id=?", id.loanBill)],
    ["a paid installment with too little paid", { paidInstallmentsUnderpaid: 1 }, (sql) => sql("UPDATE expense_payments SET amount_minor=amount_minor-1, loan_principal_minor=amount_minor-1 WHERE expense_id=?", id.loanBill)],
    ["a cover between two others that neither confirmed", { coversRecordedForOthers: 1 }, (sql) => insertCover(sql, { month: "2027-03", by: who.admin, covered: who.mate, amount: 10, recorder: user.clerk })],
    ["an opposite cover recorded alone in the month of the debt", { oppositeCoversWithoutConfirmation: 1 }, (sql) => insertCover(sql, { month: "2027-03", by: who.mate, covered: who.admin, amount: 100, recorder: user.mate })],
    ["an opposite cover recorded alone in a reopened month, before the debt", { oppositeCoversWithoutConfirmation: 1 }, (sql) => {
      sql("UPDATE periods SET status='FROZEN' WHERE period_key='2027-03'"); sql("UPDATE periods SET status='OPEN' WHERE period_key='2027-02'");
      // In February itself mate has a credit: only March shows what the cover takes away.
      insertCover(sql, { month: "2027-02", by: who.mate, covered: who.admin, amount: 100, recorder: user.mate });
    }],
    ["a confirmed cover moved to another month", { coversNotAsConfirmed: 1, recordsOutsideTheirMonth: 1, closedStatementsDiffer: 1 }, (sql) => sql("UPDATE coverage_attributions SET period_key='2027-03' WHERE id=?", id.proposed)],
    ["a confirmed reversal moved to another month", { coversNotAsConfirmed: 1, closedStatementsDiffer: 1 }, (sql) =>
      sql("UPDATE coverage_attributions SET period_key='2027-03', period_id=(SELECT id FROM periods WHERE period_key='2027-03') WHERE id=?", `${id.reversed}:reversed`)],
    ["two open months", { conflictingOpenMonths: 1 }, (sql) => sql("UPDATE periods SET status='OPEN' WHERE period_key='2027-02'")],
    ["a waiting month without a reopened one", { conflictingOpenMonths: 1 }, (sql) => sql("UPDATE periods SET status='FROZEN' WHERE period_key='2027-03'")],
    ["a confirmed repayment that nobody confirmed", { settlementsWithoutApprover: 1 }, (sql) => sql("UPDATE settlements SET approved_by_user_id=NULL WHERE id=?", id.settlement)],
    ["a repayment confirmed by whoever paid", { settlementsConfirmedByPayer: 1 }, (sql) => sql("UPDATE settlements SET approved_by_user_id=? WHERE id=?", user.clerk, id.proxied)],
    ["shares moved between two people in a closed month", { closedStatementsDiffer: 1 }, (sql) => {
      sql("UPDATE expense_allocations SET share_minor=share_minor+500 WHERE expense_id=? AND participant_id=?", id.bill, who.admin);
      sql("UPDATE expense_allocations SET share_minor=share_minor-500 WHERE expense_id=? AND participant_id=?", id.bill, who.mate);
    }],
    ["a contribution changed in a closed month", { closedStatementsDiffer: 1 }, (sql) => sql("UPDATE contributions SET amount_minor=amount_minor+1 WHERE period_key='2026-12' AND participant_id=?", who.mate)],
    ["a closed statement with another balance", { closedStatementsDiffer: 1 }, (sql) => snapshot(sql, "2027-02", `$.groups."${group}".closingBalances."${who.mate}"`, "12345")],
    ["a closed statement that cannot be read", { closedStatementsDiffer: 1 }, (sql) => sql("UPDATE period_revisions SET snapshot_json=json_remove(snapshot_json,'$.groups') WHERE period_id=(SELECT id FROM periods WHERE period_key='2027-02')")],
    ["an adjustment removed after the month was closed", { closedStatementsDiffer: 1 }, (sql) => sql("DELETE FROM balance_adjustments WHERE period_key='2027-01'")],
    ["a correction for somebody outside the group", { correctionsForOutsiders: 1 }, (sql) => {
      sql("INSERT INTO period_corrections (id, period_id, target_active_period_id, group_id, participant_id, reference_type, reference_id, delta_minor, description, reason, allocation_shares_json, created_by_name, created_at) SELECT ?, id, (SELECT id FROM periods WHERE period_key='2027-03'), ?, ?, 'EXPENSE', ?, 700, 'Synthetic', 'Synthetic', ?, 'Fixture', ? FROM periods WHERE period_key='2026-12'",
        randomUUID(), group, outsider, id.bill, JSON.stringify([{ participantId: outsider, deltaMinor: "700" }]), Date.now());
    }],
  ];

  it.each(defects)("reports %s", (_name, expected, damage) => {
    const file = damaged(damage);
    const { counts, report } = countsOf(file);
    expect(counts, JSON.stringify(report.records)).toEqual(expected);
    // None of what was checked before says that anything is wrong.
    expect(Object.keys(counts).filter((name) => !NEW_CHECKS.includes(name))).toEqual([]);
    expect(Object.keys(report.records).sort()).toEqual(Object.keys(expected).sort());
    expect(report.ok).toBe(Object.keys(expected).every((name) => !(name in report.violations)));
  });

  it("does not call what earlier versions allowed a violation", () => {
    // Covers from before each rule was installed.
    const before = damaged((sql) => {
      insertCover(sql, { month: "2027-03", by: who.admin, covered: who.mate, amount: 10, recorder: user.clerk });
      insertCover(sql, { month: "2027-03", by: who.mate, covered: who.admin, amount: 100, recorder: user.mate });
      sql("UPDATE _prisma_migrations SET finished_at=? WHERE migration_name IN ('20261228130000_cover_proposals','20261228160000_cover_reversals')", Date.now() + 3600_000);
    });
    expect(countsOf(before).counts).toEqual({});
    // Statements from before covers moved the balances say nothing about them, but still hold the shares.
    const older = (extra?: (sql: Sql) => void) => damaged((sql) => {
      sql("UPDATE period_revisions SET snapshot_json=json_remove(snapshot_json,'$.coversInBalances')");
      sql("DELETE FROM coverage_attributions"); sql("DELETE FROM cover_proposals");
      extra?.(sql);
    });
    expect(countsOf(older()).counts).toEqual({});
    expect(countsOf(older((sql) => sql("UPDATE contributions SET amount_minor=1 WHERE period_key='2026-12'"))).counts).toEqual({});
    const moved = countsOf(older((sql) => {
      sql("UPDATE expense_allocations SET share_minor=share_minor+500 WHERE expense_id=? AND participant_id=?", id.bill, who.admin);
      sql("UPDATE expense_allocations SET share_minor=share_minor-500 WHERE expense_id=? AND participant_id=?", id.bill, who.mate);
    }));
    expect([moved.counts, moved.report.ok]).toEqual([{ olderStatementsDiffer: 1 }, true]);
  });

  it("does not report a correction for an outsider that has been taken back", () => {
    const wrong = randomUUID();
    const insert = (sql: Sql, name: string, delta: number, reverses: string | null) => sql(
      "INSERT INTO period_corrections (id, period_id, target_active_period_id, group_id, participant_id, reference_type, reference_id, delta_minor, description, reason, reverses_correction_id, created_by_name, created_at) SELECT ?, id, (SELECT id FROM periods WHERE period_key='2027-03'), ?, ?, 'EXPENSE', ?, ?, 'Synthetic', 'Synthetic', ?, 'Fixture', ? FROM periods WHERE period_key='2026-12'",
      name, group, outsider, id.bill, delta, reverses, Date.now());
    expect(countsOf(damaged((sql) => { insert(sql, wrong, 700, null); insert(sql, randomUUID(), -700, wrong); })).counts).toEqual({});
  });

  it("reads the layout from before covers could be proposed", () => {
    const copy = damaged((sql) => sql("DELETE FROM _prisma_migrations WHERE migration_name>='20261228'"));
    const db = new DatabaseSync(copy);
    db.exec("PRAGMA foreign_keys=OFF; DROP TABLE cover_proposals");
    db.close();
    expect(countsOf(copy).counts).toEqual({});
  });

  it("prints counts alone unless details are asked for", () => {
    const file = damaged((sql) => sql("UPDATE settlements SET approved_by_user_id=NULL WHERE id=?", id.settlement));
    const run = (...extra: string[]) => {
      try {
        return execFileSync(process.execPath, ["--import", "tsx", resolve("src/cli/verify-db.ts"), "--file", file, "--financial", ...extra], { encoding: "utf8", stdio: "pipe" });
      } catch (error) {
        return (error as { stdout: string }).stdout;
      }
    };
    const plain = run();
    expect(JSON.parse(plain).violations.settlementsWithoutApprover).toBe(1);
    for (const secret of [id.settlement, household, who.admin, "Fixture"]) expect(plain).not.toContain(secret);
    expect(JSON.parse(run("--details")).records).toEqual({ settlementsWithoutApprover: [id.settlement] });
  });
});
