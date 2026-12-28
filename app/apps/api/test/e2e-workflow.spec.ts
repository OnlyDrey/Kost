import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

describe("WP-05..WP-11 End-to-End Household Finance Lifecycle & Security Isolation", () => {
  let ctx: TestContext;
  let emmaToken = "";
  let emmaParticipantId = "";
  let jonToken = "";
  let jonParticipantId = "";
  let sharedGroupId = "";
  let jonPrivateGroupId = "";
  let incomeRuleId = "";
  let homeCategoryId = "";
  let vendorId = "";
  let rentExpenseId = "";
  let electricityExpenseId = "";
  let loanId = "";

  beforeAll(async () => {
    ctx = await createTestApp();

    // 1. Initialize household & admin Emma
    const setupHeaders = await issueTestSetupHeaders(ctx);
    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Solberg Household",
        adminDisplayName: "Emma Solberg",
        adminUsername: "emma",
        adminEmail: "emma@example.test",
        adminPassword: "EmmaStrongPassword!2026",
        currencySymbol: "kr",
        timeZone: "Europe/Oslo",
        language: "nb",
        initialPeriodKey: "2026-12",
      })
      .expect(201);

    emmaToken = init.body.accessToken;
    emmaParticipantId = init.body.user.participantId;
    sharedGroupId = init.body.sharedGroupId;

    // 2. Create member Jon + non-login child Nora; add Jon to shared group
    const jonRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        displayName: "Jon Solberg",
        username: "jon",
        email: "jon@example.test",
        roleKeyOrId: "member",
      })
      .expect(201);
    await activateAccount(ctx, jonRes, "JonStrongPassword!2026");
    jonParticipantId = jonRes.body.participantId;

    await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ displayName: "Nora Solberg" })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ participantId: jonParticipantId, role: "MEMBER", status: "ACTIVE" })
      .expect(201);

    const jonLogin = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "jon", password: "JonStrongPassword!2026" })
      .expect(200);
    jonToken = jonLogin.body.accessToken;

    const jonGroups = await request(ctx.app.getHttpServer())
      .get("/api/v1/groups")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    jonPrivateGroupId = jonGroups.body.items.find(
      (g: { type: string }) => g.type === "PRIVATE",
    ).id;

    // Find income allocation rule & set as shared group default
    const rulesRes = await request(ctx.app.getHttpServer())
      .get("/api/v1/allocation-rules")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    incomeRuleId = rulesRes.body.items.find(
      (r: { versions: Array<{ method: string }> }) => r.versions[0]?.method === "INCOME",
    ).id;

    const groupDetail = await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${sharedGroupId}`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);

    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/groups/${sharedGroupId}`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        defaultAllocationRuleId: incomeRuleId,
        version: groupDetail.body.version,
      })
      .expect(200);
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("manages registers with 5-item default pagination and validated PNG artwork upload", async () => {
    const catRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/registers/categories")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        name: "Bolig",
        description: "Housing expenses",
        artworkKind: "icon",
        artworkValue: "house",
        artworkColor: "#467b65",
      })
      .expect(201);
    homeCategoryId = catRes.body.id;

    const vendorRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/registers/vendors")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        name: "Fjord Energi",
        artworkKind: "text",
        artworkValue: "FE",
        artworkColor: "transparent",
      })
      .expect(201);
    vendorId = vendorRes.body.id;

    // Minimal valid 1x1 PNG upload succeeds; bogus SVG/text rejected
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const artRes = await request(ctx.app.getHttpServer())
      .post(`/api/v1/registers/vendors/${vendorId}/artwork`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ imageBase64: tinyPngBase64, artworkColor: "#254766" })
      .expect(201);
    expect(artRes.body.artworkKind).toBe("image");

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/registers/vendors/${vendorId}/artwork`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ imageBase64: Buffer.from("<svg>evil</svg>").toString("base64") })
      .expect(400);

    const methodsList = await request(ctx.app.getHttpServer())
      .get("/api/v1/registers/methods")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(methodsList.body.pageSize).toBe(5);
    expect(methodsList.body.items.length).toBeLessThanOrEqual(5);
  });

  it("records private salaries, enforces cross-user privacy, and previews income allocation without leaking salaries", async () => {
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${emmaParticipantId}/versions`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        validFrom: "2026-01-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "72000000",
        taxPercentBps: 3100,
        reason: "Annual agreement",
        components: [
          { name: "Union", amountMinor: "50000", kind: "DEDUCTION", taxTreatment: "POST_TAX" },
        ],
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/salaries/${jonParticipantId}/versions`)
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        validFrom: "2026-01-01",
        inputBasis: "ANNUAL",
        inputAmountMinor: "58000000",
        taxPercentBps: 2800,
        reason: "Annual agreement",
      })
      .expect(201);

    // Cross-user privacy: Jon cannot read Emma's salary; Admin Emma cannot read Jon's salary
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${emmaParticipantId}`)
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(403);
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/salaries/${jonParticipantId}`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(403);

    // Allocation preview returns exact shares & percentages without exposing gross salary numbers
    const preview = await request(ctx.app.getHttpServer())
      .post("/api/v1/allocation-rules/preview")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        groupId: sharedGroupId,
        allocationRuleId: incomeRuleId,
        totalMinor: "1300000",
        asOfDate: "2026-12-15",
      })
      .expect(200);

    expect(preview.body.indirectSalaryInferenceNotice).toBe(true);
    expect(JSON.stringify(preview.body)).not.toContain("72000000");
    const emmaShare = preview.body.shares.find(
      (s: { participantId: string }) => s.participantId === emmaParticipantId,
    );
    const jonShare = preview.body.shares.find(
      (s: { participantId: string }) => s.participantId === jonParticipantId,
    );
    expect(emmaShare.shareMinor).toBe("720000");
    expect(jonShare.shareMinor).toBe("580000");
  });

  it("creates expenses (lines, estimated unknown, uncategorized, private), templates, subscriptions, and enforces payment invariants", async () => {
    // 1. Confirmed bill with auto-summing invoice lines
    const rentRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        name: "Felleskostnader",
        groupId: sharedGroupId,
        categoryId: homeCategoryId,
        dueDate: "2026-12-15",
        amountState: "CONFIRMED",
        lines: [
          { name: "Base fee", amountMinor: "1000000" },
          { name: "Cable TV", amountMinor: "300000" },
        ],
      })
      .expect(201);
    rentExpenseId = rentRes.body.id;
    expect(rentRes.body.finalAmountMinor).toBe("1300000");
    expect(rentRes.body.allocations).toHaveLength(2);

    // 2. Estimated variable bill (unknown final amount) + null category
    const elecRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        name: "Strøm og nettleie",
        groupId: sharedGroupId,
        categoryId: null,
        vendorId,
        dueDate: "2026-12-22",
        amountState: "ESTIMATED",
        expectedAmountMinor: "250000",
      })
      .expect(201);
    electricityExpenseId = elecRes.body.id;
    expect(elecRes.body.finalAmountMinor).toBeNull();
    expect(elecRes.body.derivedStatus).toBe("EXPECTED");
    expect(elecRes.body.categoryId).toBeNull();

    // 3. Jon creates a PRIVATE expense — Emma must NOT see it in expenses or global search!
    await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        name: "SecretJonHobbyGear",
        groupId: jonPrivateGroupId,
        dueDate: "2026-12-18",
        amountState: "CONFIRMED",
        finalAmountMinor: "45000",
      })
      .expect(201);

    const emmaSearch = await request(ctx.app.getHttpServer())
      .get("/api/v1/search?q=SecretJonHobbyGear")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(emmaSearch.body.expenses).toHaveLength(0);

    // 4. Recurring template + Subscription
    await request(ctx.app.getHttpServer())
      .post("/api/v1/recurring-templates")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        name: "Barnehage",
        groupId: sharedGroupId,
        categoryId: homeCategoryId,
        amountState: "CONFIRMED",
        amountMinor: "200000",
        recurrenceUnit: "MONTH",
        recurrenceInterval: 1,
        anchorDay: 31,
        startDate: "2026-12-01",
      })
      .expect(201);

    const sub = await request(ctx.app.getHttpServer())
      .post("/api/v1/subscriptions")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        name: "Stream+",
        groupId: sharedGroupId,
        amountMinor: "17900",
        startDate: "2026-12-01",
        nextRenewalDate: "2026-12-25",
      })
      .expect(201);
    expect(sub.body.priceVersions).toHaveLength(1);

    // 5. Idempotent payment + paid bill amount increase preserves payments & transitions to PARTIAL (FR-024)
    const pay1 = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${rentExpenseId}/payments`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .set("Idempotency-Key", "pay-rent-dec-1")
      .send({ amountMinor: "1300000", paymentDate: "2026-12-15" })
      .expect(201);
    const payReplay = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${rentExpenseId}/payments`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .set("Idempotency-Key", "pay-rent-dec-1")
      .send({ amountMinor: "1300000", paymentDate: "2026-12-15" })
      .expect(201);
    expect(payReplay.body.id).toBe(pay1.body.id);

    const editedRent = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/expenses/${rentExpenseId}`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        lines: [
          { name: "Base fee", amountMinor: "1000000" },
          { name: "Cable TV", amountMinor: "300000" },
          { name: "Adjustment", amountMinor: "100000" },
        ],
        version: rentRes.body.version,
      })
      .expect(200);
    expect(editedRent.body.derivedStatus).toBe("PARTIAL");
    expect(editedRent.body.paidMinor).toBe("1300000");
    expect(editedRent.body.remainingMinor).toBe("100000");

    // Pay remaining 100000 so rent is fully paid
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${rentExpenseId}/payments`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ amountMinor: "100000", paymentDate: "2026-12-16" })
      .expect(201);
  });

  it("manages loans, refinancing, credit cards, and private loans without double counting", async () => {
    const loanRes = await request(ctx.app.getHttpServer())
      .post("/api/v1/loans")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        name: "Boliglån",
        loanType: "MORTGAGE",
        repaymentModel: "ANNUITY",
        lenderName: "Nordhavn Bank",
        groupId: sharedGroupId,
        originalPrincipalMinor: "300000000",
        nominalRateBps: 500,
        termFeeMinor: "5000",
        dueDay: 15,
        startDate: "2027-01-01",
        remainingMonths: 240,
        termAllocationRuleId: incomeRuleId,
      })
      .expect(201);
    loanId = loanRes.body.id;

    // Extra repayment reduces balance and generates linked expense
    const afterExtra = await request(ctx.app.getHttpServer())
      .post(`/api/v1/loans/${loanId}/extra-repayment`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        amountMinor: "5000000",
        effectiveDate: "2026-12-19",
        adjustmentMode: "SHORTEN_TERM",
        createLinkedExpense: false,
        reason: "Bonus repayment",
      })
      .expect(201);
    expect(afterExtra.body.currentActualBalanceMinor).toBe("295000000");

    // Refinancing preview & credit card & private loan
    const refiPrev = await request(ctx.app.getHttpServer())
      .post("/api/v1/loans/refinance/preview")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        oldDebts: [
          {
            label: "Shared loan",
            amountMinor: "200000000",
            ownershipBps: { [emmaParticipantId]: 5000, [jonParticipantId]: 5000 },
          },
        ],
        feeMinor: "200000",
      })
      .expect(200);
    expect(refiPrev.body.newLoanPrincipalMinor).toBe("200200000");

    const card = await request(ctx.app.getHttpServer())
      .post("/api/v1/credit-cards")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        name: "Nordkort",
        creditLimitMinor: "5000000",
        carriedDebtMinor: "500000",
        nominalRateBps: 1980,
      })
      .expect(201);

    const cardPaid = await request(ctx.app.getHttpServer())
      .post(`/api/v1/credit-cards/${card.body.id}/debt-repayments`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ amountMinor: "200000", paymentDate: "2026-12-20" })
      .expect(200);
    expect(cardPaid.body.carriedDebtMinor).toBe("300000");

    const privLoan = await request(ctx.app.getHttpServer())
      .post("/api/v1/private-loans")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        name: "Moving help",
        direction: "LENT",
        counterpartyName: "Alex Berg",
        initialPrincipalMinor: "1000000",
        loanDate: "2026-12-01",
      })
      .expect(201);
    const privRepay = await request(ctx.app.getHttpServer())
      .post(`/api/v1/private-loans/${privLoan.body.id}/repayments`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ amountMinor: "250000", paymentDate: "2026-12-18" })
      .expect(201);
    expect(privRepay.body.privateLoan.remainingPrincipalMinor).toBe("750000");
  });

  it("handles contributions, explicit coverage, sender-pending/receiver-approved settlements, dashboard, reports, and period lifecycle", async () => {
    // Contributions: Emma contributes 1,000,000; Jon contributes 500,000
    await request(ctx.app.getHttpServer())
      .post("/api/v1/contributions")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        groupId: sharedGroupId,
        periodKey: "2026-12",
        amountMinor: "1000000",
        contributionDate: "2026-12-01",
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/contributions")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        groupId: sharedGroupId,
        periodKey: "2026-12",
        amountMinor: "500000",
        contributionDate: "2026-12-01",
      })
      .expect(201);

    // Explicit coverage: Emma covered 100,000 for Jon -> genuine peer debt
    await request(ctx.app.getHttpServer())
      .post("/api/v1/contributions/coverage")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        groupId: sharedGroupId,
        periodKey: "2026-12",
        coveredByParticipantId: emmaParticipantId,
        coveredForParticipantId: jonParticipantId,
        amountMinor: "100000",
        reason: "Emma covered part of Jon's share",
      })
      .expect(201);

    // Sender (Jon) creates settlement -> PENDING (cannot self-approve!)
    const settlement = await request(ctx.app.getHttpServer())
      .post("/api/v1/settlements")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        groupId: sharedGroupId,
        periodKey: "2026-12",
        fromParticipantId: jonParticipantId,
        toParticipantId: emmaParticipantId,
        amountMinor: "40000",
        settlementDate: "2026-12-20",
      })
      .expect(201);
    expect(settlement.body.status).toBe("PENDING");

    // Jon cannot approve his own outgoing settlement (must be receiver Emma!)
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/settlements/${settlement.body.id}/approve`)
      .set("Authorization", `Bearer ${jonToken}`)
      .send({})
      .expect(403);

    // Emma approves -> CONFIRMED -> remaining peer debt becomes 60,000
    const approved = await request(ctx.app.getHttpServer())
      .post(`/api/v1/settlements/${settlement.body.id}/approve`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({})
      .expect(200);
    expect(approved.body.status).toBe("CONFIRMED");

    const recon = await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${sharedGroupId}/reconciliation?periodKey=2026-12`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(recon.body.peerDebts).toEqual([
      {
        fromParticipantId: jonParticipantId,
        toParticipantId: emmaParticipantId,
        amountMinor: "60000",
        source: "EXPLICIT_COVERAGE",
      },
    ]);

    // Dashboard, Reports, Forecasts, CSV export
    const dash = await request(ctx.app.getHttpServer())
      .get("/api/v1/dashboard?periodKey=2026-12")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(dash.body.metrics.totalExpensesMinor).toBe("1867900"); // 1,400,000 + 250,000 est + the recurring bills for December (200,000 + 17,900)
    expect(dash.body.categoryBreakdown.some((c: { categoryId: string | null }) => c.categoryId === null)).toBe(true);

    const csv = await request(ctx.app.getHttpServer())
      .get("/api/v1/reports/export.csv?fromPeriod=2026-12&toPeriod=2026-12")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(csv.text).toContain("Felleskostnader");
    expect(csv.text).not.toContain("SecretJonHobbyGear");

    const forecast = await request(ctx.app.getHttpServer())
      .get("/api/v1/forecast/expenses?months=12&startPeriod=2027-01")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(forecast.body.timeline).toHaveLength(12);

    const debtForecast = await request(ctx.app.getHttpServer())
      .get("/api/v1/forecast/debt")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(debtForecast.body.loanCount).toBe(1);

    // Close checklist has warnings (electricity unknown final amount) -> requires acknowledgeWarnings
    const checklist = await request(ctx.app.getHttpServer())
      .get("/api/v1/periods/2026-12/close-checklist")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(checklist.body.warningCount).toBeGreaterThan(0);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-12/close")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ acknowledgeWarnings: false })
      .expect(409);

    const closed = await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-12/close")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ acknowledgeWarnings: true, note: "Closing December with estimate" })
      .expect(200);
    expect(closed.body.period.status).toBe("CLOSED");
    expect(closed.body.revision.revisionNumber).toBe(1);

    // Closed expense cannot be edited even by changing dueDate
    const elecBefore = await request(ctx.app.getHttpServer())
      .get(`/api/v1/expenses/${electricityExpenseId}`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/expenses/${electricityExpenseId}`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ dueDate: "2027-01-15", version: elecBefore.body.version })
      .expect(409);

    // Open 2027-01 -> generates recurring templates + loan installment ONCE
    const opened = await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/open")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ periodKey: "2027-01" })
      .expect(201);
    expect(opened.body.generated.createdFromTemplates).toBe(2); // Barnehage + Stream+
    expect(opened.body.generated.createdFromLoans).toBe(1); // Boliglån term 1

    // Repeated open call is idempotent -> 0 new duplicates
    const openedAgain = await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/open")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ periodKey: "2027-01" })
      .expect(201);
    expect(openedAgain.body.generated.createdFromTemplates).toBe(0);
    expect(openedAgain.body.generated.createdFromLoans).toBe(0);

    // Verify carry-forward opening balances in 2027-01 reflect 2026-12 closed snapshot
    const reconJan = await request(ctx.app.getHttpServer())
      .get(`/api/v1/groups/${sharedGroupId}/reconciliation?periodKey=2027-01`)
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(reconJan.body.participantBalances.some((b: { openingBalanceMinor: string }) => b.openingBalanceMinor !== "0")).toBe(true);

    // Post-close correction on 2026-12 preserves revision #1 and propagates delta to 2027-01
    const correction = await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-12/corrections")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({
        referenceType: "EXPENSE",
        referenceId: electricityExpenseId,
        deltaMinor: "30000",
        description: "Final electricity bill arrived 300 kr higher",
        reason: "Actual utility invoice received in January",
      })
      .expect(201);
    expect(correction.body.propagatedToPeriodKey).toBe("2027-01");

    // Admin reopens 2026-12 -> 2027-01 automatically FROZEN -> re-close 2026-12 -> 2027-01 restored to OPEN
    const reopened = await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-12/reopen")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ reason: "Correcting December audit adjustment" })
      .expect(200);
    expect(reopened.body.frozenPeriodKey).toBe("2027-01");

    const reclosed = await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-12/close")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ acknowledgeWarnings: true, note: "Revision 2" })
      .expect(200);
    expect(reclosed.body.revision.revisionNumber).toBe(2);
    expect(reclosed.body.restoredActivePeriodKey).toBe("2027-01");

    // Trigger background jobs -> verify notifications contain NO sensitive financial amounts
    await request(ctx.app.getHttpServer())
      .post("/api/v1/jobs/run")
      .set("Authorization", `Bearer ${emmaToken}`)
      .send({ referenceDate: "2027-01-12" })
      .expect(200);

    const notifs = await request(ctx.app.getHttpServer())
      .get("/api/v1/notifications")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(notifs.body.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(notifs.body.items)).not.toContain("200000");

    // Audit & Security history populated
    const audit = await request(ctx.app.getHttpServer())
      .get("/api/v1/audit")
      .set("Authorization", `Bearer ${emmaToken}`)
      .expect(200);
    expect(audit.body.total).toBeGreaterThan(10);
  });
});
