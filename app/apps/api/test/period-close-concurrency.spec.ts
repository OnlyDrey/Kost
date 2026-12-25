import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, createTestAppOnExistingDb, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("period closure against concurrent writes", () => {
  let ctx: TestContext;
  let second: TestContext;
  let auth: { Authorization: string };
  let group: string;
  let owner: string;
  let periodKey = "2026-12";

  const api = (target = ctx) => request(target.app.getHttpServer());
  const post = (url: string, body: object, target = ctx) => api(target).post("/api/v1" + url).set(auth).send(body);
  const close = (target = ctx) => post(`/periods/${periodKey}/close`, { acknowledgeWarnings: true }, target);
  const createExpense = async (name: string) => (await post("/expenses", {
    name, groupId: group, dueDate: periodKey + "-10", finalAmountMinor: "1000",
  }).expect(201)).body as { id: string; version: number };
  const pay = (expenseId: string, amountMinor: string, target = ctx) => post(
    `/expenses/${expenseId}/payments`,
    { amountMinor, paymentDate: periodKey + "-10", payerParticipantId: owner }, target,
  );
  const period = () => ctx.prisma.period.findFirstOrThrow({
    where: { periodKey }, include: { revisions: { orderBy: { revisionNumber: "asc" } } },
  });
  const openNext = async () => {
    const [year, month] = periodKey.split("-").map(Number) as [number, number];
    periodKey = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
    await post("/periods/open", { periodKey }).expect(201);
  };

  /** The frozen revision must describe exactly the rows that were accepted. */
  const assertSnapshotMatchesLedger = async () => {
    const closed = await period();
    expect(closed.status).toBe("CLOSED");
    const snapshot = JSON.parse(closed.revisions.at(-1)!.snapshotJson).groups[group];
    const expenses = await ctx.prisma.expense.findMany({
      where: { periodId: closed.id, groupId: group, isCancelled: false },
      include: { payments: { where: { isReversed: false } }, allocations: true },
    });
    const contributions = await ctx.prisma.contribution.findMany({
      where: { periodId: closed.id, groupId: group, isReversed: false },
    });
    const total = (values: bigint[]) => String(values.reduce((sum, value) => sum + value, 0n));
    expect(snapshot.totalExpensesPaidMinor).toBe(total(expenses.flatMap(e => e.payments.map(p => p.amountMinor))));
    expect(snapshot.totalAllocatedExpensesMinor).toBe(total(expenses.flatMap(e => e.allocations.map(a => a.shareMinor))));
    expect(snapshot.totalContributionsMinor).toBe(total(contributions.map(c => c.amountMinor)));
    expect(expenses.flatMap(e => e.allocations).every(a => a.isFrozen)).toBe(true);
    expect(await ctx.prisma.auditEvent.count({ where: { entityId: closed.id, action: "CLOSE" } }))
      .toBe(closed.revisions.length);
  };

  /** Writes race the close; each is either included in the revision or refused. */
  const race = async (writerTarget: TestContext, closeFirst: boolean) => {
    const paid = await createExpense("Already paid " + periodKey);
    const payment = (await pay(paid.id, "1000").expect(201)).body.id as string;
    const open = await createExpense("Open " + periodKey);
    const edited = await createExpense("Edited " + periodKey);
    const writers = () => [
      pay(open.id, "400", writerTarget),
      post(`/expenses/${paid.id}/payments/${payment}/reverse`, { reason: "Race" }, writerTarget),
      post("/contributions", {
        groupId: group, participantId: owner, periodKey, amountMinor: "700", contributionDate: periodKey + "-11",
      }, writerTarget),
      api(writerTarget).patch("/api/v1/expenses/" + edited.id).set(auth)
        .send({ version: edited.version, finalAmountMinor: "9000" }),
      post("/expenses", { name: "Late " + periodKey, groupId: group, dueDate: periodKey + "-12",
        finalAmountMinor: "50" }, writerTarget),
    ];
    // supertest sends on `then`, so the array order is the arrival order.
    const requests = closeFirst ? [close(), ...writers()] : [...writers(), close()];
    const results = await Promise.all(requests);
    return closeFirst
      ? { closed: results[0]!, writes: results.slice(1) }
      : { closed: results.at(-1)!, writes: results.slice(0, -1) };
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Closure fixture", adminDisplayName: "Fixture Owner", adminUsername: "closure_owner",
        adminPassword: "Synthetic-only-test-password", initialPeriodKey: periodKey,
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    group = init.body.sharedGroupId;
    owner = init.body.user.participantId;
    // A second application instance gives the same file a second connection.
    second = await createTestAppOnExistingDb(ctx.tempDir, ctx.dbPath);
  });
  afterAll(async () => {
    await second?.app.close();
    await ctx?.cleanup();
  });

  it.each([["before", true], ["after", false]])(
    "keeps the revision equal to the ledger when the close arrives %s the writes",
    async (_order, closeFirst) => {
      const { closed, writes } = await race(ctx, closeFirst);
      expect(closed.status).toBe(200);
      for (const result of writes) expect([200, 201, 409]).toContain(result.status);
      await assertSnapshotMatchesLedger();
      await openNext();
    },
  );

  it.each([["before", true], ["after", false]])(
    "leaves no partial state when a second connection writes and the close arrives %s",
    async (_order, closeFirst) => {
      const { closed, writes } = await race(second, closeFirst);
      // A second writer on one file is unsupported: SQLite may refuse a stale or busy transaction.
      for (const result of writes) expect([200, 201, 409, 500, 503]).toContain(result.status);
      if (closed.status !== 200) {
        const untouched = await period();
        expect(untouched.status).toBe("OPEN");
        expect(untouched.revisions).toEqual([]);
        await close().expect(200);
      }
      await assertSnapshotMatchesLedger();
      expect((await ctx.prisma.paymentReversal.count()))
        .toBe(await ctx.prisma.expensePayment.count({ where: { isReversed: true } }));
      await openNext();
    },
  );

  it("does not close, reopen or correct when the required audit write fails", async () => {
    const expense = await createExpense("Audited " + periodKey);
    const failingAudit = async (action: string, attempt: () => Promise<request.Response>) => {
      await ctx.prisma.$executeRawUnsafe(
        `CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events WHEN NEW.action = '${action}' ` +
        "BEGIN SELECT RAISE(ABORT, 'injected'); END",
      );
      try {
        expect((await attempt()).status).toBeGreaterThanOrEqual(400);
      } finally {
        await ctx.prisma.$executeRawUnsafe("DROP TRIGGER fail_audit");
      }
    };
    const everything = async () => ({
      periods: await ctx.prisma.period.findMany({ orderBy: { periodKey: "asc" } }),
      revisions: await ctx.prisma.periodRevision.findMany({ orderBy: { id: "asc" } }),
      corrections: await ctx.prisma.periodCorrection.findMany(),
      allocations: await ctx.prisma.expenseAllocation.findMany({ orderBy: { id: "asc" } }),
      audit: await ctx.prisma.auditEvent.count(),
      security: await ctx.prisma.securityEvent.count({ where: { eventType: "CLOSED_PERIOD_REOPENED" } }),
    });

    let before = await everything();
    await failingAudit("CLOSE", () => close());
    expect(await everything()).toEqual(before);
    await close().expect(200);
    const original = (await period()).revisions[0]!;
    const closedKey = periodKey;
    await openNext();

    before = await everything();
    const reopen = () => post(`/periods/${closedKey}/reopen`, { reason: "Synthetic reopen" });
    await failingAudit("REOPEN", reopen);
    expect(await everything()).toEqual(before);

    const correct = () => post(`/periods/${closedKey}/corrections`, {
      referenceType: "EXPENSE", referenceId: expense.id, deltaMinor: "100", groupId: group,
      participantId: owner, description: "Synthetic correction", reason: "Synthetic",
    });
    await failingAudit("CREATE", correct);
    expect(await everything()).toEqual(before);

    // The original revision stays byte-identical through reopen and a second close.
    const activeKey = periodKey;
    await reopen().expect(200);
    periodKey = closedKey;
    await close().expect(200);
    const revisions = (await period()).revisions;
    expect(revisions.map(r => r.revisionNumber)).toEqual([1, 2]);
    expect(revisions[0]!.snapshotJson).toBe(original.snapshotJson);
    periodKey = activeKey;
    expect((await period()).status).toBe("OPEN");
  });
});
