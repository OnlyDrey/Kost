import { statSync } from "fs";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { computeAllocation } from "../src/domain/allocation";
import { addMonthsToPeriod } from "../src/domain/dates";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round((sorted[idx] ?? 0) * 100) / 100;
}

describe("QA-08 Performance, 36-Month Multi-Year History, Concurrency & Stability Benchmarks", () => {
  let ctx: TestContext;
  let token = "";
  let sharedGroupId = "";
  let secondGroupId = "";
  let equalRuleId = "";
  let bootMs = 0;

  beforeAll(async () => {
    const startBoot = performance.now();
    ctx = await createTestApp();
    bootMs = Math.round(performance.now() - startBoot);

    const setupHeaders = await issueTestSetupHeaders(ctx);
    const init = await request(ctx.app.getHttpServer())
      .post("/api/v1/setup/initialize")
      .set(setupHeaders)
      .send({
        householdName: "Perf Benchmark Household",
        adminDisplayName: "Emma Perf",
        adminUsername: "emmaperf",
        adminPassword: "PerfStrongPassword!2026",
        initialPeriodKey: "2024-01",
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

    for (const pid of [p2.body.id, p3.body.id]) {
      await request(ctx.app.getHttpServer())
        .post(`/api/v1/groups/${sharedGroupId}/members`)
        .set("Authorization", `Bearer ${token}`)
        .send({ participantId: pid })
        .expect(201);
    }

    const g2 = await request(ctx.app.getHttpServer())
      .post("/api/v1/groups")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Cabin Shared Group", type: "SHARED", memberParticipantIds: [p2.body.id] })
      .expect(201);
    secondGroupId = g2.body.id;

    const rules = await request(ctx.app.getHttpServer())
      .get("/api/v1/allocation-rules")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    equalRuleId = rules.body.items.find(
      (r: { versions: Array<{ method: string }> }) => r.versions[0]?.method === "EQUAL",
    ).id;

    // Seed 36 months (3 full years) of history: 360 expenses across 2 shared groups + 240-month mortgage
    const household = await ctx.prisma.household.findFirstOrThrow();
    const firstPeriod = await ctx.prisma.period.findFirstOrThrow();

    for (let m = 0; m < 36; m++) {
      const pKey = addMonthsToPeriod("2024-01", m);
      const period =
        m === 0
          ? firstPeriod
          : await ctx.prisma.period.create({
              data: {
                householdId: household.id,
                periodKey: pKey,
                status: "OPEN",
              },
            });
      for (let e = 1; e <= 10; e++) {
        await ctx.prisma.expense.create({
          data: {
            householdId: household.id,
            periodId: period.id,
            periodKey: pKey,
            name: `Recurring Expense #${e}`,
            groupId: e <= 8 ? sharedGroupId : secondGroupId,
            allocationRuleId: equalRuleId,
            dueDate: `${pKey}-${String(e * 2).padStart(2, "0")}`,
            amountState: "CONFIRMED",
            finalAmountMinor: BigInt(100000 * e),
            expectedAmountMinor: BigInt(100000 * e),
          },
        });
      }
      if (m < 35) {
        // The historical fixture must include the same immutable closing
        // revision that an actual installation records, not a bare CLOSED flag.
        await request(ctx.app.getHttpServer()).post(`/api/v1/periods/${pKey}/close`)
          .set("Authorization", `Bearer ${token}`).send({ acknowledgeWarnings: true }).expect(200);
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

  it("handles 1,000 multi-participant allocation calculations cleanly in <1500ms", () => {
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
    const elapsedMs = Math.round((performance.now() - start) * 100) / 100;
    process.stdout.write(`[BENCH] 1000x 4-participant INCOME allocations: ${elapsedMs}ms\n`);
    expect(elapsedMs).toBeLessThan(1500);
  });

  it("benchmarks 36-month reports, repeated dashboards, 60-month forecasts, mixed concurrent read+write WAL requests, repeated job runs, memory & DB size", async () => {
    const rssBeforeMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
    const dbSizeBeforeKb = Math.round(statSync(ctx.dbPath).size / 1024);

    // 10 repeated dashboard queries (p50 / p95)
    const dashLatencies: number[] = [];
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      const dash = await request(ctx.app.getHttpServer())
        .get("/api/v1/dashboard?periodKey=2026-12")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      dashLatencies.push(performance.now() - t0);
      // Ten bills and the first installment of the mortgage (23,584.55 + fee 50.00).
      expect(dash.body.metrics.totalExpensesMinor).toBe("7863455");
    }

    // 36-month multi-year summary report (360 expenses)
    const tRep = performance.now();
    const rep = await request(ctx.app.getHttpServer())
      .get("/api/v1/reports/summary?fromPeriod=2024-01&toPeriod=2026-12")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    const repMs = Math.round((performance.now() - tRep) * 100) / 100;
    expect(rep.body.primary.expenseCount).toBe(361);

    // 60-month expense forecast + 240-month debt forecast
    const tFore = performance.now();
    const fore = await request(ctx.app.getHttpServer())
      .get("/api/v1/forecast/expenses?months=60&startPeriod=2027-01")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    const foreMs = Math.round((performance.now() - tFore) * 100) / 100;
    expect(fore.body.timeline).toHaveLength(60);

    const tDebt = performance.now();
    const debt = await request(ctx.app.getHttpServer())
      .get("/api/v1/forecast/debt")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    const debtMs = Math.round((performance.now() - tDebt) * 100) / 100;
    expect(debt.body.monthly).toHaveLength(240);

    // 30 concurrent mixed read + write requests under SQLite WAL (24 reads + 6 writes)
    const tConc = performance.now();
    const settledResults = await Promise.allSettled(
      Array.from({ length: 30 }, (_, i) => {
        if (i % 5 === 0) {
          return request(ctx.app.getHttpServer())
            .post("/api/v1/expenses")
            .set("Authorization", `Bearer ${token}`)
            .send({
              name: `Concurrent Write #${i}`,
              groupId: sharedGroupId,
              allocationRuleId: equalRuleId,
              dueDate: "2026-12-22",
              finalAmountMinor: "12300",
            });
        }
        return request(ctx.app.getHttpServer())
          .get(i % 2 === 0 ? "/api/v1/expenses?periodKey=2026-12" : "/api/v1/forecast/debt")
          .set("Authorization", `Bearer ${token}`);
      }),
    );
    const concMs = Math.round((performance.now() - tConc) * 100) / 100;
    const rejectedErrors = settledResults
      .filter((r): r is PromiseRejectedResult => r.status === "rejected")
      .map((r) => String(r.reason));
    expect(rejectedErrors).toEqual([]);
    const mixedResults = settledResults
      .filter((r): r is PromiseFulfilledResult<request.Response> => r.status === "fulfilled")
      .map((r) => r.value);
    expect(mixedResults).toHaveLength(30);
    const failedResponses = mixedResults
      .filter((r) => r.status >= 400)
      .map((r) => ({ status: r.status, body: r.body }));
    const errorCount = failedResponses.length;
    expect(failedResponses).toEqual([]);

    // Repeated background job execution (idempotency & stability)
    const tJob = performance.now();
    for (let j = 0; j < 3; j++) {
      await request(ctx.app.getHttpServer())
        .post("/api/v1/jobs/run")
        .set("Authorization", `Bearer ${token}`)
        .send({ referenceDate: "2026-12-20" })
        .expect(200);
    }
    const jobMs = Math.round((performance.now() - tJob) * 100) / 100;

    const rssAfterMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
    const dbSizeAfterKb = Math.round(statSync(ctx.dbPath).size / 1024);

    process.stdout.write(
      `[BENCH] boot=${bootMs}ms | dash(p50=${percentile(dashLatencies, 50)}ms, p95=${percentile(dashLatencies, 95)}ms) | 36mReport=${repMs}ms | 60mForecast=${foreMs}ms | 240mDebt=${debtMs}ms | 30MixedConc=${concMs}ms(err=${errorCount}) | 3xJobs=${jobMs}ms | rss=${rssBeforeMb}->${rssAfterMb}MB | db=${dbSizeBeforeKb}->${dbSizeAfterKb}KB\n`,
    );

    expect(percentile(dashLatencies, 95)).toBeLessThan(5000);
    expect(repMs).toBeLessThan(5000);
    expect(foreMs).toBeLessThan(5000);
    expect(concMs).toBeLessThan(15000);
  });
});
