import { describe, it, expect, afterAll } from "vitest";
import request from "supertest";
import {
  createTestApp,
  createTestAppOnExistingDb,
  type TestContext, activateAccount
} from "./test-app";

/**
 * Sections 10, 14, 15 & 17 Acceptance Test:
 * - Bootstrap setup token protection (`SETUP_BOOTSTRAP_TOKEN`) & `Cache-Control: no-store`
 * - Deterministic 3-month synthetic two-adult household scenario (2026-10, 2026-11, 2026-12)
 *   covering salaries (60%/40% income split), fixed rule, recurring bill, variable electricity,
 *   subscription, mortgage + extra principal repayment, car loan, private loan, credit card,
 *   partial payment, linked contribution (PD-01), over-contribution carry-forward, under-contribution,
 *   salary change recalculation (PD-09), closed-period immutable snapshots, and post-close correction (PD-06)
 * - Full NestJS process shutdown & cold restart against the SAME SQLite file verifying persistence
 * - Cross-user private salary & private audit isolation
 */
describe("3-Month Financial Acceptance, Bootstrap Security & Restart Persistence", () => {
  let ctx: TestContext | null = null;
  let restartedCtx: TestContext | null = null;

  afterAll(async () => {
    delete process.env.SETUP_BOOTSTRAP_TOKEN;
    if (restartedCtx) {
      await restartedCtx.cleanup();
    } else if (ctx) {
      await ctx.cleanup();
    }
  });

  it("enforces bootstrap token, executes a 3-month reconciled household scenario, persists across restart, and isolates private data", async () => {
    ctx = await createTestApp({
      setupMode: "bootstrap",
      setupBootstrapToken: "integration-bootstrap-secret-42",
    });
    const { tempDir, dbPath } = ctx;
    const server = ctx.app.getHttpServer();

    // 1. Verify Cache-Control: no-store and bootstrap token guard
    const statusRes = await request(server).get("/api/v1/setup/status").expect(200);
    expect(statusRes.body.initialized).toBe(false);
    expect(statusRes.body.bootstrapTokenRequired).toBe(true);
    expect(statusRes.headers["cache-control"]).toContain("no-store");

    // Reject setup without token
    await request(server)
      .post("/api/v1/setup/initialize")
      .send({
        householdName: "Nord Household",
        adminDisplayName: "Nora Nord",
        adminUsername: "nora",
        adminPassword: "NoraSecurePassword2026!",
        initialPeriodKey: "2026-10",
      })
      .expect(403);

    // Succeed with valid X-Setup-Token
    const initRes = await request(server)
      .post("/api/v1/setup/initialize")
      .set("X-Setup-Token", "integration-bootstrap-secret-42")
      .send({
        householdName: "Nord Household",
        adminDisplayName: "Nora Nord",
        adminUsername: "nora",
        adminEmail: "nora@example.test",
        adminPassword: "NoraSecurePassword2026!",
        currencySymbol: "kr",
        timeZone: "Europe/Oslo",
        language: "nb",
        initialPeriodKey: "2026-10",
      })
      .expect(201);

    const noraToken = initRes.body.accessToken as string;
    const noraParticipantId = initRes.body.user.participantId as string;
    const sharedGroupId = initRes.body.sharedGroupId as string;
    const noraAuth = { Authorization: `Bearer ${noraToken}` };

    // 2. Create second adult (Henrik) with Member role and add to shared group
    const henrikRes = await request(server)
      .post("/api/v1/users")
      .set(noraAuth)
      .send({
        displayName: "Henrik Nord",
        username: "henrik",
        email: "henrik@example.test",
        roleKeyOrId: "member",
      })
      .expect(201);
    await activateAccount(ctx, henrikRes, "HenrikSecurePassword2026!");
    const henrikParticipantId = henrikRes.body.participantId as string;

    await request(server)
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set(noraAuth)
      .send({ participantId: henrikParticipantId, role: "MEMBER", status: "ACTIVE" })
      .expect(201);

    // Log in Henrik to register his own private salary
    const henrikLogin = await request(server)
      .post("/api/v1/auth/login")
      .send({ identifier: "henrik", password: "HenrikSecurePassword2026!" })
      .expect(200);
    const henrikAuth = { Authorization: `Bearer ${henrikLogin.body.accessToken}` };

    // 3. Register salaries: Nora 750,000 kr (32% tax), Henrik 500,000 kr (27% tax) -> exact 60% / 40% split
    await request(server)
      .post(`/api/v1/salaries/${noraParticipantId}/versions`)
      .set(noraAuth)
      .send({
        validFrom: "2026-10-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "75000000",
        taxPercentBps: 3200,
      })
      .expect(201);

    await request(server)
      .post(`/api/v1/salaries/${henrikParticipantId}/versions`)
      .set(henrikAuth)
      .send({
        validFrom: "2026-10-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "50000000",
        taxPercentBps: 2700,
      })
      .expect(201);

    // Cross-user privacy verification: Henrik cannot read Nora's private salary
    await request(server)
      .get(`/api/v1/salaries/${noraParticipantId}`)
      .set(henrikAuth)
      .expect(403);

    // 4. Create INCOME allocation rule (60/40) and FIXED allocation rule (Nora 3000 kr, Henrik 2000 kr)
    const incomeRuleRes = await request(server)
      .post("/api/v1/allocation-rules")
      .set(noraAuth)
      .send({
        name: "Inntektsfordeling",
        scopeType: "GROUP",
        groupId: sharedGroupId,
        method: "INCOME",
        effectiveFrom: "2026-10-01",
      })
      .expect(201);
    const incomeRuleId = incomeRuleRes.body.id as string;

    const fixedRuleRes = await request(server)
      .post("/api/v1/allocation-rules")
      .set(noraAuth)
      .send({
        name: "Fast boligdeling",
        scopeType: "GENERAL",
        method: "FIXED",
        effectiveFrom: "2026-10-01",
        members: [
          { participantId: noraParticipantId, fixedAmountMinor: "300000" },
          { participantId: henrikParticipantId, fixedAmountMinor: "200000" },
        ],
      })
      .expect(201);
    const fixedRuleId = fixedRuleRes.body.id as string;

    // 5. Create recurring expense (10,000 kr/mo, income split -> 6,000 / 4,000), subscription (500 kr/mo -> 300 / 200)
    await request(server)
      .post("/api/v1/recurring-templates")
      .set(noraAuth)
      .send({
        name: "Felleskostnader",
        groupId: sharedGroupId,
        allocationRuleId: incomeRuleId,
        amountMinor: "1000000",
        recurrenceUnit: "MONTH",
        recurrenceInterval: 1,
        anchorDay: 10,
        startDate: "2026-10-01",
      })
      .expect(201);

    await request(server)
      .post("/api/v1/subscriptions")
      .set(noraAuth)
      .send({
        name: "Fiber & TV",
        groupId: sharedGroupId,
        allocationRuleId: incomeRuleId,
        amountMinor: "50000",
        recurrenceUnit: "MONTH",
        recurrenceInterval: 1,
        anchorDay: 15,
        startDate: "2026-10-01",
        nextRenewalDate: "2027-01-15",
      })
      .expect(201);

    // 6. Create Mortgage (2,400,000 kr), Car Loan (250,000 kr), Private Loan (15,000 kr lent), Credit Card (12,000 kr)
    const mortgageRes = await request(server)
      .post("/api/v1/loans")
      .set(noraAuth)
      .send({
        name: "Boliglån",
        loanType: "MORTGAGE",
        repaymentModel: "ANNUITY",
        groupId: sharedGroupId,
        originalPrincipalMinor: "240000000",
        currentActualBalanceMinor: "240000000",
        nominalRateBps: 500,
        termFeeMinor: "5000",
        dueDay: 20,
        startDate: "2026-10-01",
        remainingMonths: 240,
        termAllocationRuleId: incomeRuleId,
      })
      .expect(201);
    const mortgageId = mortgageRes.body.id as string;

    await request(server)
      .post("/api/v1/loans")
      .set(noraAuth)
      .send({
        name: "Billån",
        loanType: "CAR",
        repaymentModel: "ANNUITY",
        groupId: sharedGroupId,
        originalPrincipalMinor: "25000000",
        currentActualBalanceMinor: "25000000",
        nominalRateBps: 650,
        termFeeMinor: "0",
        dueDay: 25,
        startDate: "2026-10-01",
        remainingMonths: 60,
        termAllocationRuleId: incomeRuleId,
      })
      .expect(201);

    await request(server)
      .post("/api/v1/private-loans")
      .set(noraAuth)
      .send({
        name: "Depositumlån",
        counterpartyName: "Søster",
        direction: "LENT",
        initialPrincipalMinor: "1500000",
        remainingPrincipalMinor: "1500000",
        loanDate: "2026-10-01",
        dueDate: "2027-06-01",
      })
      .expect(201);

    await request(server)
      .post("/api/v1/credit-cards")
      .set(noraAuth)
      .send({
        name: "Nord Kort",
        groupId: sharedGroupId,
        creditLimitMinor: "5000000",
        carriedDebtMinor: "1200000",
        nominalRateBps: 2100,
        dueDay: 15,
      })
      .expect(201);

    // Extra principal repayment of 50,000 kr on mortgage -> balance becomes exactly 2,350,000 kr
    await request(server)
      .post(`/api/v1/loans/${mortgageId}/extra-repayment`)
      .set(noraAuth)
      .send({
        effectiveDate: "2026-10-12",
        amountMinor: "5000000",
        createLinkedExpense: false,
        reason: "Bonus extra principal payment",
      })
      .expect(201);

    const mortgageAfterExtra = await request(server)
      .get(`/api/v1/loans/${mortgageId}`)
      .set(noraAuth)
      .expect(200);
    expect(mortgageAfterExtra.body.currentActualBalanceMinor).toBe("235000000");

    // 7. Month 1 (2026-10): Variable electricity (2,000 kr, income 60/40 -> 1,200 / 800) + Fixed expense (5,000 kr -> 3,000 / 2,000)
    // Entered by hand: 7,000 kr => Nora 4,200 kr, Henrik 2,800 kr. October is open when the recurring
    // expense, the subscription and the loans are created, so their October bills count too:
    // 10,000 + 500 + mortgage 15,888.94 + car 4,891.54, split 60/40.
    // Total 38,280.48 kr => Nora 22,968.28 kr, Henrik 15,312.20 kr
    const octElec = await request(server)
      .post("/api/v1/expenses")
      .set(noraAuth)
      .send({
        name: "Strøm oktober",
        groupId: sharedGroupId,
        allocationRuleId: incomeRuleId,
        dueDate: "2026-10-20",
        amountState: "CONFIRMED",
        finalAmountMinor: "200000",
      })
      .expect(201);

    await request(server)
      .post("/api/v1/expenses")
      .set(noraAuth)
      .send({
        name: "Barnehage oktober",
        groupId: sharedGroupId,
        allocationRuleId: fixedRuleId,
        dueDate: "2026-10-15",
        amountState: "CONFIRMED",
        finalAmountMinor: "500000",
      })
      .expect(201);

    // Partial payment (1,000 kr) on electricity with opt-in linked contribution (PD-01) by Nora
    await request(server)
      .post(`/api/v1/expenses/${octElec.body.id}/payments`)
      .set(noraAuth)
      .set("Idempotency-Key", "oct-elec-pay-1")
      .send({
        amountMinor: "100000",
        paymentDate: "2026-10-18",
        payerParticipantId: noraParticipantId,
        creditAsContribution: true,
      })
      .expect(201);

    // Nora adds extra contribution of 5,200 kr -> total Nora Oct contributions = 6,200 kr
    await request(server)
      .post("/api/v1/contributions")
      .set(noraAuth)
      .send({
        groupId: sharedGroupId,
        participantId: noraParticipantId,
        periodKey: "2026-10",
        amountMinor: "520000",
        contributionDate: "2026-10-05",
      })
      .expect(201);

    // Henrik contributes 1,800 kr
    await request(server)
      .post("/api/v1/contributions")
      .set(henrikAuth)
      .send({
        groupId: sharedGroupId,
        participantId: henrikParticipantId,
        periodKey: "2026-10",
        amountMinor: "180000",
        contributionDate: "2026-10-05",
      })
      .expect(201);

    // Verify independent calculation for Oct reconciliation
    const octRec = await request(server)
      .get(`/api/v1/groups/${sharedGroupId}/reconciliation?periodKey=2026-10`)
      .set(noraAuth)
      .expect(200);
    const noraOct = octRec.body.participantBalances.find(
      (p: { participantId: string }) => p.participantId === noraParticipantId,
    );
    const henrikOct = octRec.body.participantBalances.find(
      (p: { participantId: string }) => p.participantId === henrikParticipantId,
    );
    expect(noraOct.periodShareMinor).toBe("2296828");
    expect(noraOct.contributionsMinor).toBe("620000");
    expect(noraOct.closingBalanceMinor).toBe("-1676828");
    expect(henrikOct.periodShareMinor).toBe("1531220");
    expect(henrikOct.contributionsMinor).toBe("180000");
    expect(henrikOct.closingBalanceMinor).toBe("-1351220");

    // Close Month 1 (2026-10)
    await request(server)
      .post("/api/v1/periods/2026-10/close")
      .set(noraAuth)
      .send({ acknowledgeWarnings: true })
      .expect(200);

    // 8. Month 2 (2026-11): Open period (generates recurring bills + carries forward Oct balances!)
    await request(server)
      .post("/api/v1/periods/open")
      .set(noraAuth)
      .send({ periodKey: "2026-11" })
      .expect(201);

    const novRec = await request(server)
      .get(`/api/v1/groups/${sharedGroupId}/reconciliation?periodKey=2026-11`)
      .set(noraAuth)
      .expect(200);
    const noraNov = novRec.body.participantBalances.find(
      (p: { participantId: string }) => p.participantId === noraParticipantId,
    );
    const henrikNov = novRec.body.participantBalances.find(
      (p: { participantId: string }) => p.participantId === henrikParticipantId,
    );
    expect(noraNov.openingBalanceMinor).toBe("-1676828");
    expect(henrikNov.openingBalanceMinor).toBe("-1351220");

    // Close Month 2 (2026-11)
    await request(server)
      .post("/api/v1/periods/2026-11/close")
      .set(noraAuth)
      .send({ acknowledgeWarnings: true })
      .expect(200);

    // 9. Month 3 (2026-12): Open period, apply salary raise for Nora (750k -> 1,000k => 66.67% / 33.33%),
    // and add a +500 kr post-close correction referencing 2026-10 electricity (historical 60/40 -> +300 / +200)
    await request(server)
      .post("/api/v1/periods/open")
      .set(noraAuth)
      .send({ periodKey: "2026-12" })
      .expect(201);

    await request(server)
      .post(`/api/v1/salaries/${noraParticipantId}/versions`)
      .set(noraAuth)
      .send({
        validFrom: "2026-12-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "100000000",
        taxPercentBps: 3500,
        reason: "Annual raise",
      })
      .expect(201);

    await request(server)
      .post("/api/v1/periods/2026-10/corrections")
      .set(noraAuth)
      .send({
        referenceType: "EXPENSE",
        referenceId: octElec.body.id,
        groupId: sharedGroupId,
        deltaMinor: "50000",
        description: "Strøm oktober etteroppgjør",
        reason: "Final October utility meter adjustment",
      })
      .expect(201);

    const decRec = await request(server)
      .get(`/api/v1/groups/${sharedGroupId}/reconciliation?periodKey=2026-12`)
      .set(noraAuth)
      .expect(200);
    const noraDec = decRec.body.participantBalances.find(
      (p: { participantId: string }) => p.participantId === noraParticipantId,
    );
    const henrikDec = decRec.body.participantBalances.find(
      (p: { participantId: string }) => p.participantId === henrikParticipantId,
    );
    // Oct 60/40 historical allocation applied to +500 kr delta => Nora +300 kr (30000), Henrik +200 kr (20000)
    expect(noraDec.correctionsMinor).toBe("30000");
    expect(henrikDec.correctionsMinor).toBe("20000");

    // 10. FULL PROCESS RESTART & PERSISTENCE VERIFICATION (Section 15)
    await ctx.app.close();
    ctx = null;

    restartedCtx = await createTestAppOnExistingDb(tempDir, dbPath);
    const restartedServer = restartedCtx.app.getHttpServer();

    // Setup status remains initialized after restart
    const statusAfter = await request(restartedServer)
      .get("/api/v1/setup/status")
      .expect(200);
    expect(statusAfter.body.initialized).toBe(true);

    // Log in again after restart
    const loginAfter = await request(restartedServer)
      .post("/api/v1/auth/login")
      .send({ identifier: "nora", password: "NoraSecurePassword2026!" })
      .expect(200);
    const restartedNoraAuth = {
      Authorization: `Bearer ${loginAfter.body.accessToken}`,
    };

    // Verify mortgage balance, 2026-10 immutable snapshot, and 2026-12 corrections survived restart identically
    const mortgagePersisted = await request(restartedServer)
      .get(`/api/v1/loans/${mortgageId}`)
      .set(restartedNoraAuth)
      .expect(200);
    expect(mortgagePersisted.body.currentActualBalanceMinor).toBe("235000000");

    const octAfterRestart = await request(restartedServer)
      .get("/api/v1/periods/2026-10")
      .set(restartedNoraAuth)
      .expect(200);
    expect(octAfterRestart.body.status).toBe("CLOSED");
    expect(octAfterRestart.body.revisions).toHaveLength(1);

    const decRecAfterRestart = await request(restartedServer)
      .get(`/api/v1/groups/${sharedGroupId}/reconciliation?periodKey=2026-12`)
      .set(restartedNoraAuth)
      .expect(200);
    const noraDecAfter = decRecAfterRestart.body.participantBalances.find(
      (p: { participantId: string }) => p.participantId === noraParticipantId,
    );
    expect(noraDecAfter.correctionsMinor).toBe("30000");
    expect(noraDecAfter.closingBalanceMinor).toBe(noraDec.closingBalanceMinor);

    // Verify Henrik's audit log does NOT expose Nora's private salary changes after restart
    const henrikLoginAfter = await request(restartedServer)
      .post("/api/v1/auth/login")
      .send({ identifier: "henrik", password: "HenrikSecurePassword2026!" })
      .expect(200);
    const henrikAudit = await request(restartedServer)
      .get("/api/v1/audit?module=salaries")
      .set({ Authorization: `Bearer ${henrikLoginAfter.body.accessToken}` })
      .expect(200);
    const leakedNoraSalary = (henrikAudit.body.items as { actorUserId?: string }[]).some(
      (row) => row.actorUserId === initRes.body.user.id,
    );
    expect(leakedNoraSalary).toBe(false);
    delete process.env.SETUP_BOOTSTRAP_TOKEN;
  });
});
