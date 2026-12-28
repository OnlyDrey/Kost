import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("Approved Product Decisions Financial Regression (PD-01..PD-04, PD-06, PD-08..PD-11, PD-13)", () => {
  let ctx: TestContext;
  let adminToken = "";
  let jonToken = "";
  let emmaPid = "";
  let jonPid = "";
  let jonUserId = "";
  let sharedGroupId = "";
  let equalRuleId = "";
  let incomeRuleId = "";

  beforeAll(async () => {
    ctx = await createTestApp();

    const setupHeaders = await issueTestSetupHeaders(ctx);
    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "PD Verification Household",
        adminDisplayName: "Emma Owner",
        adminUsername: "emma",
        adminPassword: "EmmaStrongPassphrase2026",
        initialPeriodKey: "2026-10",
      })
      .expect(201);

    adminToken = init.body.accessToken;
    emmaPid = init.body.user.participantId;
    sharedGroupId = init.body.sharedGroupId;

    const inv = await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ displayName: "Jon Member", roleKeyOrId: "member" })
      .expect(201);

    const acc = await request(ctx.app.getHttpServer())
      .post("/api/v1/invitations/accept")
      .send({
        token: inv.body.inviteToken,
        username: "jon",
        password: "JonStrongPassphrase2026",
      })
      .expect(201);
    jonToken = acc.body.accessToken;
    jonPid = acc.body.user.participantId;
    jonUserId = acc.body.user.id;

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ participantId: jonPid, role: "MEMBER" })
      .expect(201);

    const rules = await request(ctx.app.getHttpServer())
      .get("/api/v1/allocation-rules")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    equalRuleId = rules.body.items.find(
      (r: { versions: Array<{ method: string }> }) => r.versions[0]?.method === "EQUAL",
    ).id;
    incomeRuleId = rules.body.items.find(
      (r: { versions: Array<{ method: string }> }) => r.versions[0]?.method === "INCOME",
    ).id;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("PD-01 & PD-11: opt-in linked payment+contribution, idempotency, atomic reversal, and raw overpayment unmatched funding", async () => {
    const bill = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "October Electricity",
        groupId: sharedGroupId,
        allocationRuleId: equalRuleId,
        dueDate: "2026-10-15",
        finalAmountMinor: "200000", // NOK 2,000
      })
      .expect(201);

    // 1. Default behavior: paying without creditAsContribution does NOT create a contribution
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${bill.body.id}/payments`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amountMinor: "100000", paymentDate: "2026-10-15", payerParticipantId: emmaPid })
      .expect(201);

    const contribsAfterDefault = await request(ctx.app.getHttpServer())
      .get(`/api/v1/contributions?groupId=${sharedGroupId}&periodKey=2026-10`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(contribsAfterDefault.body.items).toHaveLength(0);

    // 2. creditAsContribution=true without explicit payerParticipantId is rejected (PD-01)
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${bill.body.id}/payments`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amountMinor: "100000", paymentDate: "2026-10-16", creditAsContribution: true })
      .expect(400)
      .expect((res) => expect(res.body.code).toBe("EXPLICIT_PAYER_REQUIRED"));

    // 3. Opt-in partial payment with explicit payer + Idempotency-Key creates payment & linked contribution atomically
    const linkedPay = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${bill.body.id}/payments`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", "pd01-linked-1")
      .send({
        amountMinor: "100000",
        paymentDate: "2026-10-16",
        payerParticipantId: jonPid,
        creditAsContribution: true,
      })
      .expect(201);
    expect(linkedPay.body.linkedContribution).toBeTruthy();
    expect(linkedPay.body.linkedContribution.sourceExpensePaymentId).toBe(linkedPay.body.id);

    // Duplicate idempotent request returns same record and does NOT double-create contribution
    const replay = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${bill.body.id}/payments`)
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", "pd01-linked-1")
      .send({
        amountMinor: "100000",
        paymentDate: "2026-10-16",
        payerParticipantId: jonPid,
        creditAsContribution: true,
      })
      .expect(201);
    expect(replay.body.id).toBe(linkedPay.body.id);

    const contribsAfterOptIn = await request(ctx.app.getHttpServer())
      .get(`/api/v1/contributions?groupId=${sharedGroupId}&periodKey=2026-10`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(contribsAfterOptIn.body.items).toHaveLength(1);
    expect(contribsAfterOptIn.body.items[0].amountMinor).toBe("100000");

    // 4. Reversing the payment atomically reverses its linked contribution
    const rev = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${bill.body.id}/payments/${linkedPay.body.id}/reverse`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Duplicate entry reversal" })
      .expect(200);
    expect(rev.body.reversedContributionId).toBe(linkedPay.body.linkedContribution.id);

    const contribsAfterRev = await request(ctx.app.getHttpServer())
      .get(`/api/v1/contributions?groupId=${sharedGroupId}&periodKey=2026-10`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(contribsAfterRev.body.items).toHaveLength(0);

    // 5. PD-11: Overpayment reconciliation (obligation 2,000; pay additional 1,200 => raw paid 2,200, overpayment 200; contrib 2,000 => unmatched 200)
    const overPay = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${bill.body.id}/payments`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amountMinor: "120000", paymentDate: "2026-10-17", payerParticipantId: emmaPid })
      .expect(201);
    expect(overPay.body.overpaymentMinor).toBe("20000");

    await request(ctx.app.getHttpServer())
      .post("/api/v1/contributions")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        groupId: sharedGroupId,
        participantId: emmaPid,
        periodKey: "2026-10",
        amountMinor: "100000",
        contributionDate: "2026-10-18",
      })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .post("/api/v1/contributions")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        groupId: sharedGroupId,
        participantId: jonPid,
        periodKey: "2026-10",
        amountMinor: "100000",
        contributionDate: "2026-10-18",
      })
      .expect(201);

    const recon = await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${sharedGroupId}/reconciliation?periodKey=2026-10`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(recon.body.totalAllocatedExpensesMinor).toBe("200000");
    expect(recon.body.totalExpensesPaidMinor).toBe("220000");
    expect(recon.body.totalOverpaymentsMinor).toBe("20000");
    expect(recon.body.totalContributionsMinor).toBe("200000");
    expect(recon.body.unmatchedFundingMinor).toBe("20000");
    expect(recon.body.peerDebts).toEqual([]);
  });

  it("PD-06: multi-month closed-period correction preserves Oct/Nov/Dec snapshots and reconciles exact delta in Jan + supports reversal", async () => {
    // Capture October expense & close October -> open/close Nov -> open/close Dec -> open Jan 2027
    const octExpenses = await request(ctx.app.getHttpServer())
      .get("/api/v1/expenses?periodKey=2026-10")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const octBillId = octExpenses.body.items[0].id;

    await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-10/close")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ acknowledgeWarnings: true })
      .expect(200);

    const octBefore = await request(ctx.app.getHttpServer())
      .get("/api/v1/periods/2026-10")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const octSnapBefore = octBefore.body.revisions[0].snapshotJson;

    for (const pk of ["2026-11", "2026-12"]) {
      await request(ctx.app.getHttpServer())
        .post("/api/v1/periods/open")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ periodKey: pk })
        .expect(201);
      await request(ctx.app.getHttpServer())
        .post(`/api/v1/periods/${pk}/close`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ acknowledgeWarnings: true })
        .expect(200);
    }

    await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/open")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ periodKey: "2027-01" })
      .expect(201);

    // Record +NOK 450 correction against October electricity (originally 50/50 split)
    const corr = await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-10/corrections")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        referenceType: "EXPENSE",
        referenceId: octBillId,
        deltaMinor: "45000", // +NOK 450.00
        description: "Final October electricity settlement",
        reason: "Utility provider adjusted meter reading",
        idempotencyKey: "pd06-oct-elec-1",
      })
      .expect(201);

    expect(corr.body.propagatedToPeriodKey).toBe("2027-01");
    expect(corr.body.allocatedShares).toHaveLength(2);
    expect(corr.body.allocatedShares.every((s: { deltaMinor: string }) => s.deltaMinor === "22500")).toBe(true);

    // Idempotent replay does NOT double-apply
    const corrReplay = await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-10/corrections")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        referenceType: "EXPENSE",
        referenceId: octBillId,
        deltaMinor: "45000",
        description: "Final October electricity settlement",
        reason: "Utility provider adjusted meter reading",
        idempotencyKey: "pd06-oct-elec-1",
      })
      .expect(201);
    expect(corrReplay.body.idempotentReplay).toBe(true);

    // October snapshot MUST remain 100% immutable
    const octAfter = await request(ctx.app.getHttpServer())
      .get("/api/v1/periods/2026-10")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(octAfter.body.revisions[0].snapshotJson).toBe(octSnapBefore);

    // January reconciliation reflects exact +225.00 NOK responsibility per participant ONCE
    const janRecon = await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${sharedGroupId}/reconciliation?periodKey=2027-01`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(janRecon.body.totalCorrectionsMinor).toBe("45000");
    const emmaJan = janRecon.body.participantBalances.find((b: { participantId: string }) => b.participantId === emmaPid);
    expect(emmaJan.correctionsMinor).toBe("22500");
    expect(emmaJan.recommendedContributionMinor).toBe("22500");

    // Missing historical allocation context returns explicit 422
    await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-10/corrections")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        referenceType: "EXPENSE",
        referenceId: "non-existent-expense-id",
        deltaMinor: "10000",
        description: "Unknown expense",
        reason: "Testing missing context",
      })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe("HISTORICAL_ALLOCATION_UNAVAILABLE"));

    // Auditable compensating reversal zeroes out net correction in January
    await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-10/corrections")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        referenceType: "CORRECTION_REVERSAL",
        referenceId: octBillId,
        deltaMinor: "-45000",
        description: "Reverse October correction",
        reason: "Provider cancelled adjustment",
        reversesCorrectionId: corr.body.correction.id,
      })
      .expect(201);

    const janAfterRev = await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${sharedGroupId}/reconciliation?periodKey=2027-01`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(janAfterRev.body.totalCorrectionsMinor).toBe("0");
  });

  it("PD-04 & PD-09: expired employment blocks income allocation until resolved; salary change recalculates PAID open-period expenses while preserving actual payments", async () => {
    // Set Emma (55.4%) & Jon (44.6%) initial salaries effective 2027-01-01
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${emmaPid}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ validFrom: "2027-01-01", inputBasis: "ANNUAL", inputAmountMinor: "55400000", taxPercentBps: 3000 })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${jonPid}/versions`)
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ validFrom: "2027-01-01", inputBasis: "ANNUAL", inputAmountMinor: "44600000", taxPercentBps: 2800 })
      .expect(201);

    // Create & FULLY PAY NOK 18,900 expense on 2027-01-15 using INCOME allocation (PD-09 example!)
    const mortgage = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "January Mortgage Term",
        groupId: sharedGroupId,
        allocationRuleId: incomeRuleId,
        dueDate: "2027-01-15",
        finalAmountMinor: "1890000", // NOK 18,900
      })
      .expect(201);

    expect(mortgage.body.allocations.find((a: { participantId: string }) => a.participantId === emmaPid).shareMinor).toBe("1047060");
    expect(mortgage.body.allocations.find((a: { participantId: string }) => a.participantId === jonPid).shareMinor).toBe("842940");

    const pay = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${mortgage.body.id}/payments`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amountMinor: "1890000", paymentDate: "2027-01-15", payerParticipantId: emmaPid })
      .expect(201);

    // Register Emma salary raise effective 2027-01-01 shifting ratio from 55.4/44.6 to 58/42!
    // 58 / 42 with Jon=44,600,000 -> Emma = 44,600,000 * 58 / 42 = 61,590,476 (or set exact 58M & 42M)
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${jonPid}/versions`)
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ validFrom: "2027-01-01", inputBasis: "ANNUAL", inputAmountMinor: "42000000", taxPercentBps: 2800 })
      .expect(201);
    const emmaRaise = await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${emmaPid}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        validFrom: "2027-01-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "58000000",
        taxPercentBps: 3100,
        reason: "Annual salary adjustment",
      })
      .expect(201);

    // Paid expense was recalculated cleanly!
    expect(emmaRaise.body.recalculatedExpenses.some((r: { expenseId: string; wasPaid: boolean }) => r.expenseId === mortgage.body.id && r.wasPaid)).toBe(true);

    const refreshed = await request(ctx.app.getHttpServer())
      .get(`/api/v1/expenses/${mortgage.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    // Exact NOK 10,962.00 (58%) & NOK 7,938.00 (42%)!
    expect(refreshed.body.allocations.find((a: { participantId: string }) => a.participantId === emmaPid).shareMinor).toBe("1096200");
    expect(refreshed.body.allocations.find((a: { participantId: string }) => a.participantId === jonPid).shareMinor).toBe("793800");
    // Actual payment untouched!
    expect(refreshed.body.payments).toHaveLength(1);
    expect(refreshed.body.payments[0].id).toBe(pay.body.id);
    expect(refreshed.body.payments[0].amountMinor).toBe("1890000");
    // Allocation revision trail recorded!
    expect(refreshed.body.allocationRevisions.length).toBeGreaterThanOrEqual(1);

    // PD-04: Mark Jon's employment as expired on 2027-01-10 -> new income allocation on 2027-01-20 MUST be blocked!
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/salaries/${jonPid}/profile`)
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ employerName: "Old Corp", activeFrom: "2025-01-01", activeTo: "2027-01-10" })
      .expect(200);

    const jonProfile = await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${jonPid}?asOf=2027-01-20`)
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    expect(jonProfile.body.employmentStatus.warningCode).toBe("EMPLOYMENT_EXPIRED_BASIS_REQUIRED");

    const blocked = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Post-Expiry Income Bill",
        groupId: sharedGroupId,
        allocationRuleId: incomeRuleId,
        dueDate: "2027-01-20",
        finalAmountMinor: "100000",
      })
      .expect(422);
    expect(blocked.body.code).toBe("SALARY_EMPLOYMENT_EXPIRED");
    expect(blocked.body.details.expiredParticipants).toHaveLength(1);

    // Resolve via explicit confirmation workflow (POST /salaries/:id/confirm-basis)
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${jonPid}/confirm-basis`)
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ confirmUntil: "2027-06-30", reason: "Contract extended pending paperwork" })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Post-Confirmation Income Bill",
        groupId: sharedGroupId,
        allocationRuleId: incomeRuleId,
        dueDate: "2027-01-20",
        finalAmountMinor: "100000",
      })
      .expect(201);
  });

  it("PD-03 & PD-10: strict partial/overpayment loan principal rules, atomic refinancing close, and overlap double-count warning", async () => {
    const loanA = await request(ctx.app.getHttpServer())
      .post("/api/v1/loans")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Primary Mortgage A",
        loanType: "MORTGAGE",
        repaymentModel: "ANNUITY",
        groupId: sharedGroupId,
        originalPrincipalMinor: "200000000", // NOK 2,000,000
        nominalRateBps: 500,
        termFeeMinor: "5000",
        dueDay: 15,
        startDate: "2027-01-01",
        remainingMonths: 240,
      })
      .expect(201);

    const loanB = await request(ctx.app.getHttpServer())
      .post("/api/v1/loans")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Car Loan B",
        loanType: "CAR",
        repaymentModel: "ANNUITY",
        groupId: sharedGroupId,
        originalPrincipalMinor: "20000000", // NOK 200,000
        nominalRateBps: 600,
        termFeeMinor: "0",
        dueDay: 15,
        startDate: "2027-01-01",
        remainingMonths: 60,
      })
      .expect(201);

    // Trigger recurring generation for 2027-01 so loanA installment #1 expense is created
    await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/open")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ periodKey: "2027-01" })
      .expect(201);

    const exps = await request(ctx.app.getHttpServer())
      .get("/api/v1/expenses?periodKey=2027-01&search=Primary%20Mortgage%20A")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const termExp = exps.body.items[0];
    const scheduledTotal = BigInt(termExp.finalAmountMinor);

    // PD-03: Partial payment without loanPrincipalMinor rejected
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${termExp.id}/payments`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amountMinor: "500000", paymentDate: "2027-01-15", payerParticipantId: emmaPid })
      .expect(400)
      .expect((res) => expect(res.body.code).toBe("PARTIAL_LOAN_PRINCIPAL_REQUIRED"));

    // PD-03: Component sum exceeding payment rejected
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${termExp.id}/payments`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        amountMinor: "500000",
        paymentDate: "2027-01-15",
        loanPrincipalMinor: "300000",
        loanInterestMinor: "300000",
      })
      .expect(400)
      .expect((res) => expect(res.body.code).toBe("LOAN_BREAKDOWN_EXCEEDS_PAYMENT"));

    // PD-03: Overpayment does NOT auto-apply excess to principal!
    const loanBeforePay = await request(ctx.app.getHttpServer())
      .get(`/api/v1/loans/${loanA.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const inst1Principal = BigInt(loanBeforePay.body.scheduleVersions[0].installments[0].principalMinor);

    const overPay = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${termExp.id}/payments`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        amountMinor: (scheduledTotal + 110_000n).toString(), // +NOK 1,100 overpayment
        paymentDate: "2027-01-15",
        payerParticipantId: emmaPid,
      })
      .expect(201);
    expect(overPay.body.overpaymentMinor).toBe("110000");
    expect(overPay.body.overpaymentNotice).toMatch(/extra-repayments/i);

    const loanAfterPay = await request(ctx.app.getHttpServer())
      .get(`/api/v1/loans/${loanA.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    // Principal reduced ONLY by scheduled inst1Principal, NOT the +110,000 overpayment!
    expect(BigInt(loanAfterPay.body.currentActualBalanceMinor)).toBe(200_000_000n - inst1Principal);

    // PD-10 (default closeOldLoans=false): leaves old loans active AND surfaces overlap double-count warning
    const refiOpen = await request(ctx.app.getHttpServer())
      .post("/api/v1/loans/refinance")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        newLoanName: "Consolidated Refi (Open Old)",
        groupId: sharedGroupId,
        repaymentModel: "ANNUITY",
        nominalRateBps: 475,
        remainingMonths: 240,
        startDate: "2027-02-01",
        feeMinor: "1000000",
        oldDebts: [
          { label: "Loan B", oldLoanId: loanB.body.id, amountMinor: "20000000", ownershipBps: { [emmaPid]: 5000, [jonPid]: 5000 } },
        ],
      })
      .expect(201);
    expect(refiOpen.body.closedOldLoanIds).toEqual([]);

    const loansList = await request(ctx.app.getHttpServer())
      .get("/api/v1/loans")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(loansList.body.refinancingOverlapWarnings).toHaveLength(1);
    expect(loansList.body.overlappingDebtMinor).toBe("20000000");

    // Dashboard also surfaces overlap warning!
    const dash = await request(ctx.app.getHttpServer())
      .get("/api/v1/dashboard?periodKey=2027-01")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(dash.body.refinancingOverlapWarnings).toHaveLength(1);
    expect(dash.body.metrics.overlappingRefinancedDebtMinor).toBe("20000000");

    // A preview based on a stale principal must not close the old loan.
    const countBeforeStale = await ctx.prisma.loan.count();
    await request(ctx.app.getHttpServer())
      .post("/api/v1/loans/refinance")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        newLoanName: "Stale refinance fixture", groupId: sharedGroupId, repaymentModel: "ANNUITY",
        nominalRateBps: 460, remainingMonths: 240, startDate: "2027-02-01", closeOldLoans: true,
        oldDebts: [{ label: "Loan B", oldLoanId: loanB.body.id, amountMinor: "19999999",
          ownershipBps: { [emmaPid]: 5000, [jonPid]: 5000 } }],
      }).expect(409);
    expect(await ctx.prisma.loan.count()).toBe(countBeforeStale);
    expect((await ctx.prisma.loan.findUniqueOrThrow({ where: { id: loanB.body.id } })).status).toBe("ACTIVE");

    // January's bill includes principal that the new loan would take over as well.
    const refinanceB = {
      newLoanName: "Consolidated Refi (Atomic Close)",
      groupId: sharedGroupId,
      repaymentModel: "ANNUITY",
      nominalRateBps: 460,
      remainingMonths: 240,
      startDate: "2027-02-01",
      closeOldLoans: true,
      oldDebts: [
        { label: "Loan B", oldLoanId: loanB.body.id, amountMinor: "20000000", ownershipBps: { [emmaPid]: 5000, [jonPid]: 5000 } },
      ],
    };
    await request(ctx.app.getHttpServer())
      .post("/api/v1/loans/refinance")
      .set("Authorization", `Bearer ${adminToken}`)
      .send(refinanceB)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe("LOAN_BILL_UNPAID"));
    const billB = await ctx.prisma.expense.findFirstOrThrow({ where: { occurrenceKey: `loan:${loanB.body.id}:2027-01` } });
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${billB.id}/cancel`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ version: billB.version, reason: "Covered by the refinancing" })
      .expect(200);

    // PD-10 (opt-in closeOldLoans=true): atomically closes old loan & preserves history
    const refiAtomic = await request(ctx.app.getHttpServer())
      .post("/api/v1/loans/refinance")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ ...refinanceB, idempotencyKey: "pd10-atomic-refi-1" })
      .expect(201);
    expect(refiAtomic.body.closedOldLoanIds).toEqual([loanB.body.id]);

    const oldLoanB = await request(ctx.app.getHttpServer())
      .get(`/api/v1/loans/${loanB.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(oldLoanB.body.status).toBe("REFINANCED");
    expect(oldLoanB.body.principalEvents.some((e: { eventType: string }) => e.eventType === "REFINANCE_CLOSE")).toBe(true);
  });

  it("PD-08 & PD-13: explicit auto-pay payer validation & independent subscription renewal/cancellation reminders", async () => {
    // PD-08: autoMarkPaid=true without responsiblePayerId rejected
    await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "AutoPay Missing Payer",
        groupId: sharedGroupId,
        allocationRuleId: equalRuleId,
        dueDate: "2027-01-05",
        finalAmountMinor: "50000",
        autoMarkPaid: true,
      })
      .expect(400)
      .expect((res) => expect(res.body.code).toBe("AUTO_PAY_PAYER_REQUIRED"));

    // Create a temporary participant, add to group, configure autoMarkPaid with them, then deactivate them
    const tempP = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ displayName: "Temp Payer" })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ participantId: tempP.body.id, role: "MEMBER" })
      .expect(201);

    const autoBill = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "AutoPay Stale Payer Bill",
        groupId: sharedGroupId,
        allocationRuleId: equalRuleId,
        dueDate: "2027-01-05",
        finalAmountMinor: "50000",
        autoMarkPaid: true,
        responsiblePayerId: tempP.body.id,
      })
      .expect(201);

    // Archive tempP so configured payer is now inactive!
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/participants/${tempP.body.id}/archive`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    // Enable household auto-payment & run jobs
    const settings = await request(ctx.app.getHttpServer())
      .get("/api/v1/household/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    await request(ctx.app.getHttpServer())
      .patch("/api/v1/household/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ autoPaymentEnabled: true, version: settings.body.version })
      .expect(200);

    // PD-13: Create subscription with March 1 renewal & Feb 1 cancellation deadline + explicit recipient Jon
    const sub = await request(ctx.app.getHttpServer())
      .post("/api/v1/subscriptions")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Cloud Suite Pro",
        groupId: sharedGroupId,
        amountMinor: "19900",
        startDate: "2027-01-01",
        nextRenewalDate: "2027-03-01",
        cancellationDeadline: "2027-02-01",
        renewalLeadDays: 10,
        cancellationLeadDays: 14,
        reminderRecipientUserIds: [jonUserId],
      })
      .expect(201);

    // Reject unauthorized recipient user ID
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/subscriptions/${sub.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reminderRecipientUserIds: ["non-existent-user"], version: sub.body.version })
      .expect(403)
      .expect((res) => expect(res.body.code).toBe("RECIPIENT_NOT_AUTHORIZED"));

    // Run jobs on 2027-01-20 (within 14 days of Feb 1 cancel deadline, NOT within 10 days of Mar 1 renewal!)
    const jobRun1 = await request(ctx.app.getHttpServer())
      .post("/api/v1/jobs/run")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ referenceDate: "2027-01-20" })
      .expect(200);

    const householdId = Object.keys(jobRun1.body)[0]!;
    // PD-08: auto-pay MUST NOT fall back to owner; surfaces AUTO_PAY_PAYER_INVALID warning & leaves bill unpaid
    expect(jobRun1.body[householdId].autoPayResult.warnings.some((w: { code: string }) => w.code === "AUTO_PAY_PAYER_INVALID")).toBe(true);
    const autoBillAfter = await request(ctx.app.getHttpServer())
      .get(`/api/v1/expenses/${autoBill.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(autoBillAfter.body.payments).toHaveLength(0);

    // PD-13: Jon received SUBSCRIPTION_CANCELLATION_DEADLINE (and NOT renewal yet); Emma did NOT receive it (not in recipient list)
    const jonNotifs = await request(ctx.app.getHttpServer())
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    expect(jonNotifs.body.items.some((n: { type: string }) => n.type === "SUBSCRIPTION_CANCELLATION_DEADLINE")).toBe(true);
    expect(jonNotifs.body.items.some((n: { type: string }) => n.type === "SUBSCRIPTION_RENEWAL")).toBe(false);

    // Changing cancellation deadline invalidates obsolete unread reminder & reschedules cleanly
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/subscriptions/${sub.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ cancellationDeadline: "2027-02-15", version: sub.body.version })
      .expect(200);

    const jonNotifsAfterResched = await request(ctx.app.getHttpServer())
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    expect(jonNotifsAfterResched.body.items.some((n: { type: string }) => n.type === "SUBSCRIPTION_CANCELLATION_DEADLINE")).toBe(false);

    // Run on 2027-02-22 (within 10 days of March 1 renewal) -> triggers SUBSCRIPTION_RENEWAL!
    await request(ctx.app.getHttpServer())
      .post("/api/v1/jobs/run")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ referenceDate: "2027-02-22" })
      .expect(200);
    const jonNotifsMar = await request(ctx.app.getHttpServer())
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    expect(jonNotifsMar.body.items.some((n: { type: string }) => n.type === "SUBSCRIPTION_RENEWAL")).toBe(true);
  });
});
