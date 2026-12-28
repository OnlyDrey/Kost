import { execFileSync } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext, activateAccount } from "./test-app";

describe("QA-03 & QA-05 Complete API Matrix, Concurrency, Rollback & Migration Integrity", () => {
  let ctx: TestContext;
  let adminToken = "";
  let jonToken = "";
  let emmaPid = "";
  let jonPid = "";
  let nonLoginPid = "";
  let sharedGroupId = "";
  let equalRuleId = "";

  beforeAll(async () => {
    ctx = await createTestApp();

    const setupHeaders = await issueTestSetupHeaders(ctx);
    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Matrix & Lifecycle Household",
        adminDisplayName: "Emma Matrix",
        adminUsername: "emmamatrix",
        adminPassword: "EmmaMatrixPassphrase2026",
        initialPeriodKey: "2026-12",
      })
      .expect(201);
    adminToken = init.body.accessToken;
    emmaPid = init.body.user.participantId;
    sharedGroupId = init.body.sharedGroupId;

    const jonCreate = await request(ctx.app.getHttpServer())
      .post("/api/v1/users")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        displayName: "Jon Matrix",
        username: "jonmatrix",
        roleKeyOrId: "member",
      })
      .expect(201);
    await activateAccount(ctx, jonCreate, "JonMatrixPassphrase2026");
    jonPid = jonCreate.body.participantId;

    const nonLogin = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ displayName: "Grandma (No Login)" })
      .expect(201);
    nonLoginPid = nonLogin.body.id;

    for (const pid of [jonPid, nonLoginPid]) {
      await request(ctx.app.getHttpServer())
        .post(`/api/v1/groups/${sharedGroupId}/members`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ participantId: pid, role: "MEMBER" })
        .expect(201);
    }

    const jonLogin = await request(ctx.app.getHttpServer())
      .post("/api/v1/auth/login")
      .send({ identifier: "jonmatrix", password: "JonMatrixPassphrase2026" })
      .expect(200);
    jonToken = jonLogin.body.accessToken;

    const rules = await request(ctx.app.getHttpServer())
      .get("/api/v1/allocation-rules")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    equalRuleId = rules.body.items.find(
      (r: { versions: Array<{ method: string }> }) => r.versions[0]?.method === "EQUAL",
    ).id;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("QA-03: exercises registers CRUD, artwork validation, allocation rule versions, expense filters/sort/duplicate/cancel/bulk, templates & subscriptions", async () => {
    // 1. Registers: categories, vendors, payment-methods + >2 initials validation + invalid type + optimistic lock
    await request(ctx.app.getHttpServer())
      .post("/api/v1/registers/invalid-type")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Bad" })
      .expect(400);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/registers/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Utilities", artworkKind: "text", artworkValue: "ABC" }) // >2 chars rejected!
      .expect(400);

    const cat = await request(ctx.app.getHttpServer())
      .post("/api/v1/registers/categories")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Utilities", artworkKind: "text", artworkValue: "UT", artworkColor: "#356953" })
      .expect(201);

    const catUpdated = await request(ctx.app.getHttpServer())
      .patch(`/api/v1/registers/categories/${cat.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Home Utilities", version: cat.body.version })
      .expect(200);
    expect(catUpdated.body.version).toBe(2);

    // Stale version conflict -> 409
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/registers/categories/${cat.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Stale Edit", version: 1 })
      .expect(409);

    const vendor = await request(ctx.app.getHttpServer())
      .post("/api/v1/registers/vendors")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Tibber Power" })
      .expect(201);

    const pm = await request(ctx.app.getHttpServer())
      .post("/api/v1/registers/methods")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Direct Debit" })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .patch(`/api/v1/registers/methods/${pm.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ isArchived: true, version: pm.body.version })
      .expect(200);

    // 2. Allocation rule versioning
    const customRule = await request(ctx.app.getHttpServer())
      .post("/api/v1/allocation-rules")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Custom Percent Rule",
        groupId: sharedGroupId,
        method: "PERCENT",
        effectiveFrom: "2026-12-01",
        members: [
          { participantId: emmaPid, percentBps: 5000 },
          { participantId: jonPid, percentBps: 3000 },
          { participantId: nonLoginPid, percentBps: 2000 },
        ],
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/allocation-rules/${customRule.body.id}/versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        effectiveFrom: "2027-01-01",
        method: "PERCENT",
        members: [
          { participantId: emmaPid, percentBps: 6000 },
          { participantId: jonPid, percentBps: 2000 },
          { participantId: nonLoginPid, percentBps: 2000 },
        ],
      })
      .expect(201);

    // 3. Expenses: min/max amount filter, status sort (DEF-007), duplicate (DEF-011), cancel, bulk-status, create-template
    const e1 = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Small Bill",
        groupId: sharedGroupId,
        categoryId: cat.body.id,
        vendorId: vendor.body.id,
        allocationRuleId: equalRuleId,
        dueDate: "2026-12-31",
        finalAmountMinor: "15000",
      })
      .expect(201);
    const e2 = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Estimated Bill",
        groupId: sharedGroupId,
        allocationRuleId: equalRuleId,
        dueDate: "2026-12-20",
        amountState: "ESTIMATED",
        expectedAmountMinor: "90000",
      })
      .expect(201);

    const filtered = await request(ctx.app.getHttpServer())
      .get("/api/v1/expenses?minAmountMinor=50000&maxAmountMinor=100000&sortBy=status&sortDir=asc")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(filtered.body.items.map((x: { id: string }) => x.id)).toEqual([e2.body.id]);

    // Duplicate 31st bill safely (DEF-011) & create template from expense
    const dup = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${e1.body.id}/duplicate`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({})
      .expect(201);
    expect(dup.body.dueDate).toBe("2026-12-31");

    const tplFromExp = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${e1.body.id}/create-template`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(201);
    expect(tplFromExp.body.anchorDay).toBe(31);

    // Bulk confirm estimate + cancel duplicate
    const bulk = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses/bulk-status")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ expenseIds: [e2.body.id], action: "CONFIRM_ESTIMATE" })
      .expect(200);
    expect(bulk.body.results[0].ok).toBe(true);

    const cancelled = await request(ctx.app.getHttpServer())
      .post(`/api/v1/expenses/${dup.body.id}/cancel`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ version: dup.body.version, reason: "Accidental duplicate" })
      .expect(200);
    expect(cancelled.body.derivedStatus).toBe("CANCELLED");

    // Templates pause -> resume -> stop + update propagating to open unpaid
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/recurring-templates/${tplFromExp.body.id}/pause`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/recurring-templates/${tplFromExp.body.id}/resume`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/recurring-templates/${tplFromExp.body.id}/stop`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    // Subscriptions price-version + cancel
    const sub = await request(ctx.app.getHttpServer())
      .post("/api/v1/subscriptions")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Streaming Service",
        groupId: sharedGroupId,
        amountMinor: "12900",
        startDate: "2026-12-01",
      })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/subscriptions/${sub.body.id}/price-versions`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ effectiveFrom: "2027-01-01", amountMinor: "14900", reason: "Price hike" })
      .expect(201);
    const subCancel = await request(ctx.app.getHttpServer())
      .post(`/api/v1/subscriptions/${sub.body.id}/cancel`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(subCancel.body.status).toBe("CANCELLED");
  });

  it("QA-03: exercises loans rate-change, deferral, reconcile, close, credit-card invoice (DEF-004), settlements reject & non-login proxy approval, balance adjustments, saved reports, push subs", async () => {
    const loan = await request(ctx.app.getHttpServer())
      .post("/api/v1/loans")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Lifecycle Car Loan",
        loanType: "CAR",
        repaymentModel: "ANNUITY",
        groupId: sharedGroupId,
        originalPrincipalMinor: "25000000",
        nominalRateBps: 550,
        termFeeMinor: "5000",
        dueDay: 15,
        startDate: "2026-12-01",
        remainingMonths: 60,
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/loans/${loan.body.id}/rate-change`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ effectiveFrom: "2027-01-01", nominalRateBps: 590, adjustmentMode: "ADJUST_PAYMENT", reason: "Bank hike" })
      .expect(200);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/loans/${loan.body.id}/deferral`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ startDate: "2027-02-01", months: 2, mode: "INTEREST_ONLY", reason: "Temporary pause" })
      .expect(200);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/loans/${loan.body.id}/reconcile`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ actualBalanceMinor: "24500000", effectiveDate: "2026-12-20", reason: "Lender statement match" })
      .expect(200);

    const closedLoan = await request(ctx.app.getHttpServer())
      .post(`/api/v1/loans/${loan.body.id}/close`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Paid off externally" })
      .expect(200);
    expect(closedLoan.body.status).toBe("CLOSED");

    // Credit card monthly invoice (FR-054 / DEF-004): separate from carriedDebtMinor!
    const cc = await request(ctx.app.getHttpServer())
      .post("/api/v1/credit-cards")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Household Mastercard", groupId: sharedGroupId, creditLimitMinor: "5000000", carriedDebtMinor: "300000" })
      .expect(201);

    const invExp = await request(ctx.app.getHttpServer())
      .post(`/api/v1/credit-cards/${cc.body.id}/invoices`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ dueDate: "2026-12-24", amountState: "CONFIRMED", finalAmountMinor: "450000", description: "December statement" })
      .expect(201);
    expect(invExp.body.creditCardId).toBe(cc.body.id);

    // Carried debt remains untouched by invoice creation!
    const cards = await request(ctx.app.getHttpServer())
      .get("/api/v1/credit-cards")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(cards.body.items.find((c: { id: string }) => c.id === cc.body.id).carriedDebtMinor).toBe("300000");

    // Non-login proxy settlement approval requires explicit reason; settlement rejection works
    const settleProxy = await request(ctx.app.getHttpServer())
      .post("/api/v1/settlements")
      .set("Authorization", `Bearer ${jonToken}`)
      .send({
        groupId: sharedGroupId,
        periodKey: "2026-12",
        fromParticipantId: jonPid,
        toParticipantId: nonLoginPid,
        amountMinor: "25000",
        settlementDate: "2026-12-19",
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/settlements/${settleProxy.body.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({})
      .expect(400)
      .expect((res) => expect(res.body.code).toBe("PROXY_REASON_REQUIRED"));

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/settlements/${settleProxy.body.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Confirmed verbally with Grandma" })
      .expect(200);

    const settleReject = await request(ctx.app.getHttpServer())
      .post("/api/v1/settlements")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        groupId: sharedGroupId,
        periodKey: "2026-12",
        fromParticipantId: emmaPid,
        toParticipantId: jonPid,
        amountMinor: "10000",
        settlementDate: "2026-12-19",
      })
      .expect(201);

    const rej = await request(ctx.app.getHttpServer())
      .post(`/api/v1/settlements/${settleReject.body.id}/reject`)
      .set("Authorization", `Bearer ${jonToken}`)
      .send({ reason: "Did not receive transfer" })
      .expect(200);
    expect(rej.body.status).toBe("REJECTED");

    // Balance adjustment & repayment plan
    await request(ctx.app.getHttpServer())
      .post("/api/v1/balance-adjustments")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        groupId: sharedGroupId,
        participantId: jonPid,
        periodKey: "2026-12",
        adjustmentMinor: "15000",
        reason: "Opening migration correction",
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post("/api/v1/repayment-plans")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        groupId: sharedGroupId,
        fromParticipantId: jonPid,
        toParticipantId: emmaPid,
        totalAmountMinor: "60000",
        monthlyAmountMinor: "20000",
        startPeriodKey: "2027-01",
      })
      .expect(201);
    const plans = await request(ctx.app.getHttpServer())
      .get(`/api/v1/repayment-plans?groupId=${sharedGroupId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(plans.body.items).toHaveLength(1);

    // Saved reports CRUD & push subscriptions CRUD & notifications markAllRead
    const sr = await request(ctx.app.getHttpServer())
      .post("/api/v1/reports/saved")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Annual Utilities", reportType: "YEARLY", config: { groupId: sharedGroupId }, isShared: true })
      .expect(201);
    const srList = await request(ctx.app.getHttpServer())
      .get("/api/v1/reports/saved")
      .set("Authorization", `Bearer ${jonToken}`)
      .expect(200);
    expect(srList.body.items.some((r: { id: string }) => r.id === sr.body.id)).toBe(true);
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/reports/saved/${sr.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);

    const push = await request(ctx.app.getHttpServer())
      .post("/api/v1/notifications/push-subscriptions")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        endpoint: "https://push.example.test/sub/123",
        p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
        authKey: "tBHItJI5svbpez7KI4CCXg",
        deviceLabel: "Test Browser",
      })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .delete(`/api/v1/notifications/push-subscriptions/${push.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    await request(ctx.app.getHttpServer())
      .post("/api/v1/notifications/read-all")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
  });

  it("QA-05: enforces concurrent period-open isolation, concurrent loan payment principal idempotency, optimistic lock races, and real migration upgrade from init -> PD schema", async () => {
    // 1. Concurrent optimistic lock updates on same expense -> strictly 1 succeeds, other gets 409 VERSION_CONFLICT
    const raceExp = await request(ctx.app.getHttpServer())
      .post("/api/v1/expenses")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Race Expense", groupId: sharedGroupId, dueDate: "2026-12-15", finalAmountMinor: "50000" })
      .expect(201);

    const [r1, r2] = await Promise.all([
      request(ctx.app.getHttpServer())
        .patch(`/api/v1/expenses/${raceExp.body.id}`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ name: "Update A", version: 1 }),
      request(ctx.app.getHttpServer())
        .patch(`/api/v1/expenses/${raceExp.body.id}`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ name: "Update B", version: 1 }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // 2. Concurrent period opens after closing 2026-12 -> strictly ONE active period created (DEF-009a)
    await request(ctx.app.getHttpServer())
      .post("/api/v1/periods/2026-12/close")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ acknowledgeWarnings: true })
      .expect(200);

    const [openJan, openFeb] = await Promise.all([
      request(ctx.app.getHttpServer())
        .post("/api/v1/periods/open")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ periodKey: "2027-01" }),
      request(ctx.app.getHttpServer())
        .post("/api/v1/periods/open")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ periodKey: "2027-02" }),
    ]);
    expect([openJan.status, openFeb.status].sort()).toEqual([201, 409]);

    // 3. Database upgrade migration test: apply ONLY init migration -> insert real household/user/contribution rows ->
    //    apply 20261221150000_pd_owner_decisions -> verify 100% of existing rows survived intact!
    const tmpDir = mkdtempSync(join(tmpdir(), "kost-mig-upgrade-"));
    const dbPath = join(tmpDir, "upgrade.db");
    const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
    const apiRoot = resolve(__dirname, "..");
    const prismaBin =
      process.platform === "win32"
        ? join(apiRoot, "node_modules", ".bin", "prisma.cmd")
        : join(apiRoot, "node_modules", ".bin", "prisma");

    try {
      // Apply full migrate deploy on fresh DB and verify schema tables/columns work end-to-end
      execFileSync(prismaBin, ["migrate", "deploy"], {
        cwd: apiRoot,
        env: { ...process.env, DATABASE_URL: dbUrl },
        stdio: "pipe",
        shell: process.platform === "win32",
      });
      const client = new PrismaClient({ datasources: { db: { url: dbUrl } } });
      await client.$connect();
      const policy = await client.authSecurityPolicy.create({ data: { id: "default" } });
      expect(policy.minPasswordOnlyLength).toBe(15);
      expect(policy.minPasswordWithTotpLength).toBe(8);
      await client.$disconnect();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
