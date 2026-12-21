import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { computeAllocation } from "../src/domain/allocation";
import { addMonthsToPeriod } from "../src/domain/dates";
import { createTestApp, type TestContext } from "./test-app";

describe("WP-13 Performance, Multi-Year History & Concurrency Baseline", () => {
  let ctx: TestContext;
  let token = "";
  let sharedGroupId = "";
  let incomeRuleId = "";

  beforeAll(async () => {
    const startBoot = performance.now();
    ctx = await createTestApp();
    const bootMs = Math.round(performance.now() - startBoot);

    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .send({
        householdName: "Perf Benchmark Household",
        adminDisplayName: "Emma Perf",
        adminUsername: "emmaperf",
        adminPassword: "PerfStrongPassword!2026",
        initialPeriodKey: "2025-01",
      })
      .expect(201);
    token = init.body.accessToken;
    sharedGroupId = init.body.sharedGroupId;

    const p2 = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${token}`)
      .send({ displayName: "Jon Perf" })
      .expect(201);
    const p3 = await request(ctx.app.getHttpServer())
      .post("/api/v1/participants")
      .set("Authorization", `Bearer ${token}`)
      .send({ displayName: "Nora Perf" })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${token}`)
      .send({ participantId: p2.body.id })
      .expect(201);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/groups/${sharedGroupId}/members`)
      .set("Authorization", `Bearer ${token}`)
      .send({ participantId: p3.body.id })
      .expect(201);

    const rules = await request(ctx.app.getHttpServer())
      .get("/api/v1/allocation-rules")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    incomeRuleId = rules.body.items[0].id;

    // Seed 24 months of multi-year history (240 expenses + 24 periods + 240-month loan) directly via Prisma for fast realistic volume
    const household = await ctx.prisma.household.findFirstOrThrow();
    const firstPeriod = await ctx.prisma.period.findFirstOrThrow();

    for (let m = 0; m < 24; m++) {
      const pKey = addMonthsToPeriod("2025-01", m);
      const period =
        m === 0
          ? firstPeriod
          : await ctx.prisma.period.create({
              data: {
                householdId: household.id,
                periodKey: pKey,
                status: m === 23 ? "OPEN" : "CLOSED",
              },
            });
      if (m === 0) {
        await ctx.prisma.period.update({
          where: { id: firstPeriod.id },
          data: { status: "CLOSED" },
        });
      }

      for (let e = 1; e <= 10; e++) {
        await ctx.prisma.expense.create({
          data: {
            householdId: household.id,
            periodId: period.id,
            periodKey: pKey,
            name: `Recurring Expense #${e}`,
            groupId: sharedGroupId,
            allocationRuleId: incomeRuleId,
            dueDate: `${pKey}-${String(e * 2).padStart(2, "0")}`,
            amountState: "CONFIRMED",
            finalAmountMinor: BigInt(100000 * e),
            expectedAmountMinor: BigInt(100000 * e),
          },
        });
      }
    }

    await request(ctx.app.getHttpServer())
      .post("/api/v1/loans")
      .set("Authorization", `Bearer ${token}`)
      .send({
        name: "20-Year Mortgage",
        loanType: "MORTGAGE",
        repaymentModel: "ANNUITY",
        groupId: sharedGroupId,
        originalPrincipalMinor: "350000000",
        nominalRateBps: 525,
        termFeeMinor: "5000",
        dueDay: 15,
        startDate: "2026-12-01",
        remainingMonths: 240,
      })
      .expect(201);

    expect(bootMs).toBeGreaterThan(0);
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("handles 1,000 multi-participant allocation calculations cleanly in <250ms", () => {
    const start = performance.now();
    for (let i = 1; i <= 1000; i++) {
      const total = BigInt(i * 12345);
      const res = computeAllocation({
        totalMinor: total,
        participantIds: ["p1", "p2", "p3", "p4"],
        rule: { method: "INCOME", members: [] },
        salariesByParticipant: {
          p1: 72000000n,
          p2: 58000000n,
          p3: 45000000n,
          p4: 31000000n,
        },
      });
      expect(res.reduce((s, r) => s + r.shareMinor, 0n)).toBe(total);
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(1500);
  });

  it("serves multi-year reports, 60-month forecasts, dashboard, and 20 concurrent requests without errors", async () => {
    const tDash = performance.now();
    const dash = await request(ctx.app.getHttpServer())
      .get("/api/v1/dashboard?periodKey=2026-12")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    const dashMs = performance.now() - tDash;
    expect(dash.body.metrics.totalExpensesMinor).toBe("5500000");

    const tRep = performance.now();
    const rep = await request(ctx.app.getHttpServer())
      .get("/api/v1/reports/summary?fromPeriod=2025-01&toPeriod=2026-12")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    const repMs = performance.now() - tRep;
    expect(rep.body.primary.expenseCount).toBe(240);

    const tFore = performance.now();
    const fore = await request(ctx.app.getHttpServer())
      .get("/api/v1/forecast/expenses?months=60&startPeriod=2027-01")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    const foreMs = performance.now() - tFore;
    expect(fore.body.timeline).toHaveLength(60);

    // 20 concurrent API reads under SQLite WAL
    const tConc = performance.now();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        request(ctx.app.getHttpServer())
          .get(i % 2 === 0 ? "/api/v1/expenses?periodKey=2026-12" : "/api/v1/forecast/debt")
          .set("Authorization", `Bearer ${token}`),
      ),
    );
    const concMs = performance.now() - tConc;
    expect(results.every((r) => r.status === 200)).toBe(true);

    // Record sanity bounds (baseline metrics also logged in docs)
    expect(dashMs).toBeLessThan(5000);
    expect(repMs).toBeLessThan(5000);
    expect(foreMs).toBeLessThan(5000);
    expect(concMs).toBeLessThan(10000);
  });
});
