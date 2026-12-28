import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

// Exercise the actual TypeScript web adapter through HTTP, not a mocked response.
// Dynamic loading keeps the browser workspace out of the API build's rootDir.
interface Item { id: string; name: string; [field: string]: unknown }
interface Workspace {
  data: Record<string, Item[]>;
  meta: { versions: Record<string, number> };
}
interface Client {
  loadWorkspace(period: string): Promise<Workspace>;
  getLoanInstallments(loanId: string): Promise<{ i: number; date: string; principal: number; balance: number }[]>;
  executeCommand(command: object, data: Workspace["data"], meta: Workspace["meta"], period: string, intentKey?: string): Promise<void>;
}
describe("financial wire contracts", () => {
  let ctx: TestContext;
  let client: Client;
  let auth: { Authorization: string };
  let group: string;
  let person: string;
  const period = "2026-12";
  const reload = () => client.loadWorkspace(period);
  const save = (w: Workspace, collection: string, item: Item, intent: "create" | "update" = "update", intentKey?: string) =>
    client.executeCommand({ type: "save", collection, item, intent }, w.data, w.meta, period, intentKey);

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Wire fixture", adminDisplayName: "Test Owner", adminUsername: "fixture_owner",
        adminPassword: "Synthetic-only-test-password", initialPeriodKey: period,
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
    group = init.body.sharedGroupId;
    person = init.body.user.participantId;
    const url = await ctx.app.getUrl();
    const fetchLocal = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, options: RequestInit) => {
      if (new URL(input).origin !== url) throw new Error("Non-fixture request");
      return fetchLocal(input, { ...options, headers: { ...options.headers, ...auth } });
    });
    // Absolute, and held in a variable so the API typecheck does not pull in web sources.
    const modulePath = join(__dirname, "../../web/src/api/real-adapter.ts");
    const adapter: { RealBackendClient: new (base: string) => Client } = await import(modulePath);
    client = new adapter.RealBackendClient(url + "/api/v1");
  });
  afterAll(async () => { vi.unstubAllGlobals(); await ctx?.cleanup(); });

  it("creates and updates a vendor through the register DTO without losing artwork", async () => {
    const initial = await reload();
    const item = { id: "vendor-draft", name: "Synthetic vendor", description: "Fixture",
      artwork: { kind: "text", value: "SV", color: "#336699" } };
    await save(initial, "vendors", item, "create");
    const current = await reload();
    const vendor = current.data.vendors!.find(row => row.name === item.name)!;
    expect(vendor.artwork).toEqual(item.artwork);
    await save(current, "vendors", { ...vendor, name: "Edited synthetic vendor",
      artwork: { ...item.artwork, color: "transparent" } });
    expect((await reload()).data.vendors!.find(row => row.id === vendor.id)).toMatchObject({
      name: "Edited synthetic vendor", artwork: { kind: "text", value: "SV", color: "transparent" },
    });
    const list = await request(ctx.app.getHttpServer()).get("/api/v1/registers/vendors").set(auth).expect(200);
    expect(list.body.canWrite).toBe(true);
    const householdId = (await ctx.prisma.participant.findUniqueOrThrow({ where: { id: person } })).householdId;
    const fixtures = Array.from({ length: 101 }, (_, i) => ({
      id: "wire-vendor-" + i, name: "Paged fixture vendor " + i, householdId,
    }));
    await ctx.prisma.vendor.createMany({ data: fixtures });
    const ids = (await reload()).data.vendors!.map(row => row.id);
    expect(ids).toEqual(expect.arrayContaining(fixtures.map(row => row.id)));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(["loans", "cards"])("updates %s by ID, rejects stale and missing edits, never duplicates", async (collection) => {
    const item = {
      id: "new-ui-id", name: "Original", group, person, balance: 10000, principal: 10000, limit: 20000,
      day: 10, rate: 3, term: 0, fee: 0, months: 12, type: "annuity", lender: "", vendor: "",
    };
    const empty = await reload();
    const key = "fixture-create-" + collection;
    await Promise.all([
      save(empty, collection, item, "create", key),
      save(empty, collection, item, "create", key),
    ]);
    await expect(save(empty, collection, { ...item, name: "Different payload" }, "create", key))
      .rejects.toMatchObject({ status: 409 });
    const w = await reload();
    expect(w.data[collection]).toHaveLength(1);
    const existing = w.data[collection]![0]!;
    if (collection === "loans") {
      const rows = await client.getLoanInstallments(existing.id);
      expect(rows).toHaveLength(12);
      expect(rows[0]).toMatchObject({ i: 1, date: "2026-12-10" });
      expect(rows.at(-1)?.balance).toBe(0);
      expect(rows.reduce((principal, row) => principal + row.principal, 0)).toBe(10000);
    }
    await save(w, collection, { ...existing, name: "Edited" });
    const after = await reload();
    expect(after.data[collection]).toEqual([{ ...existing, name: "Edited" }]);
    await expect(save(w, collection, { ...existing, name: "Stale" })).rejects.toMatchObject({ status: 409 });
    await expect(save(after, collection, { ...existing, id: "missing" })).rejects.toBeTruthy();
    expect((await reload()).data[collection]).toHaveLength(1);
  });

  it.each(["loans", "credit-cards"])("rolls back failed keyed %s creation and permits distinct intents", async (resource) => {
    const isLoan = resource === "loans";
    const body = isLoan ? {
      name: "Intent fixture", groupId: group, originalPrincipalMinor: "10000",
      loanType: "OTHER", repaymentModel: "ANNUITY", nominalRateBps: 300,
      remainingMonths: 12, startDate: "2026-12-01",
    } : { name: "Intent fixture", creditLimitMinor: "10000", dueDay: 10 };
    const key = "fixture-rollback-" + resource;
    const post = (intentKey: string) => request(ctx.app.getHttpServer()).post("/api/v1/" + resource)
      .set(auth).set("Idempotency-Key", intentKey).send(body);
    const count = () => isLoan ? ctx.prisma.loan.count() : ctx.prisma.creditCard.count();
    const prior = await count();
    await ctx.prisma.$executeRaw`CREATE TRIGGER reject_create_audit BEFORE INSERT ON audit_events
      WHEN NEW.action = 'CREATE' BEGIN SELECT RAISE(ABORT, 'test failure'); END`;
    try {
      const failed = await post(key);
      expect(failed.status).toBeGreaterThanOrEqual(400);
      expect(await count()).toBe(prior);
    } finally {
      await ctx.prisma.$executeRaw`DROP TRIGGER reject_create_audit`;
    }
    const original = await post(key).expect(201);
    const replay = await post(key).expect(201);
    const distinct = await post(key + "-distinct").expect(201);
    expect(replay.body.id).toBe(original.body.id);
    expect(distinct.body.id).not.toBe(original.body.id);
    expect(await count()).toBe(prior + 2);
    expect(await ctx.prisma.auditEvent.count({
      where: { entityId: { in: [original.body.id, distinct.body.id] }, action: "CREATE" },
    })).toBe(2);
  });

  it("round-trips expense cancellation, reversals and allocated shares", async () => {
    const server = ctx.app.getHttpServer();
    const body = {
      groupId: group, name: "Wire expense", dueDate: "2026-12-20", finalAmountMinor: "5000",
      allocationRuleId: (await ctx.prisma.financialGroup.findUniqueOrThrow({ where: { id: group } })).defaultAllocationRuleId,
    };
    const createExpense = () => request(server).post("/api/v1/expenses").set(auth)
      .set("Idempotency-Key", "wire-expense-create").send(body).expect(201);
    const [expense, replay] = await Promise.all([createExpense(), createExpense()]);
    expect(replay.body.id).toBe(expense.body.id);
    expect(expense.status, JSON.stringify(expense.body)).toBe(201);
    const id = expense.body.id;
    const beforePayment = await reload();
    const original = beforePayment.data.expenses!.find(row => row.id === id)!;
    await save(beforePayment, "expenses", { ...original, payments: [{
      id: "new-wire-payment", amount: 500, date: "2026-12-19", payer: person, creditAsContribution: true,
    }] }, "update", "wire-linked-payment");
    const payment = await ctx.prisma.expensePayment.findFirstOrThrow({
      where: { expenseId: id }, include: { linkedContribution: true },
    });
    expect(payment.linkedContribution?.amountMinor).toBe(500n);
    await request(server).post("/api/v1/expenses/" + id + "/payments/" + payment.id + "/reverse")
      .set(auth).send({ reason: "Fixture correction" }).expect(200);
    expect((await ctx.prisma.contribution.findUniqueOrThrow({ where: { id: payment.linkedContribution!.id } })).isReversed).toBe(true);
    const w = await reload();
    const found = w.data.expenses!.find(row => row.id === id)!;
    expect(found).toMatchObject({ cancelled: false, payments: [{ reversed: true }], frozenShares: { [person]: 5000 } });
    await save(w, "expenses", { ...found, cancelled: true });
    expect((await reload()).data.expenses!.find(row => row.id === id)?.cancelled).toBe(true);
    const stored = await ctx.prisma.expense.findUniqueOrThrow({ where: { id } });
    const before = await ctx.prisma.expense.count();
    await ctx.prisma.expense.createMany({ data: Array.from({ length: 201 }, (_, index) => ({
      householdId: stored.householdId, groupId: group, periodId: stored.periodId, periodKey: period,
      dueDate: "2026-12-20", name: "Pagination fixture " + index, finalAmountMinor: 0n,
    })) });
    expect((await reload()).data.expenses).toHaveLength(before + 201);
  });

  it("appends an effective-dated allocation revision without changing existing expense allocations", async () => {
    const server = ctx.app.getHttpServer();
    const existingExpense = await ctx.prisma.expense.findFirstOrThrow({
      where: { name: "Wire expense" }, include: { allocations: true },
    });
    const rule = await request(server).post("/api/v1/allocation-rules").set(auth).send({
      name: "Wire allocation fixture", scopeType: "GENERAL", method: "EQUAL", effectiveFrom: "2026-12-01",
    }).expect(201);
    const w = await reload();
    const original = w.data.rules!.find(row => row.id === rule.body.id)!;
    await save(w, "rules", { ...original, effectiveFrom: "2027-01-01" });
    const versions = await ctx.prisma.allocationRuleVersion.findMany({
      where: { allocationRuleId: original.id }, orderBy: { versionNumber: "asc" },
    });
    expect(versions.map(version => version.effectiveFrom)).toEqual(["2026-12-01", "2027-01-01"]);
    expect(await ctx.prisma.expenseAllocation.findMany({ where: { expenseId: existingExpense.id } }))
      .toEqual(existingExpense.allocations);
  });

  it("requires renewed review when the period close checklist changes", async () => {
    const server = ctx.app.getHttpServer();
    const url = "/api/v1/periods/" + period;
    const reviewed = await request(server).get(url + "/close-checklist").set(auth).expect(200);
    expect(reviewed.body.checklistVersion).toMatch(/^[a-f0-9]{64}$/);
    await request(server).post("/api/v1/expenses").set(auth).send({
      groupId: group, name: "Unreviewed expense", dueDate: "2026-12-22", finalAmountMinor: "1500",
    }).expect(201);
    const close = await request(server).post(url + "/close").set(auth).send({
      acknowledgeWarnings: true, checklistVersion: reviewed.body.checklistVersion,
    }).expect(409);
    expect(close.body.code).toBe("CHECKLIST_CHANGED");
  });

  it("preserves a designated payer during unrelated edits and validates explicit transfers", async () => {
    const server = ctx.app.getHttpServer();
    const participant = await request(server).post("/api/v1/participants").set(auth)
      .send({ displayName: "Designated payer fixture" }).expect(201);
    await request(server).post("/api/v1/groups/" + group + "/members").set(auth)
      .send({ participantId: participant.body.id }).expect(201);
    const created = await request(server).post("/api/v1/expenses").set(auth).send({
      name: "Payer fixture expense", groupId: group, dueDate: period + "-20",
      finalAmountMinor: "1200", autoMarkPaid: true, responsiblePayerId: participant.body.id,
    }).expect(201);
    const id = created.body.id;
    const w = await reload();
    const fixture = w.data.expenses!.find(row => row.id === id)!;
    expect(fixture.responsiblePayerId).toBe(participant.body.id);
    await save(w, "expenses", { ...fixture, name: "Renamed payer fixture" });
    const updated = await reload();
    const renamed = updated.data.expenses!.find(row => row.id === id)!;
    expect(renamed.responsiblePayerId).toBe(participant.body.id);
    await expect(save(updated, "expenses", { ...renamed, responsiblePayerId: null })).rejects.toMatchObject({ status: 400 });
    const invite = await request(server).post("/api/v1/invitations").set(auth)
      .send({ displayName: "Second fixture editor", roleKeyOrId: "member" }).expect(201);
    const editor = await request(server).post("/api/v1/invitations/accept").send({
      token: invite.body.inviteToken, username: "second_fixture_editor",
      password: "Synthetic-second-editor-password",
    }).expect(201);
    await request(server).post("/api/v1/groups/" + group + "/members").set(auth)
      .send({ participantId: editor.body.user.participantId, role: "MEMBER" }).expect(201);
    const owner = auth;
    try {
      auth = { Authorization: "Bearer " + editor.body.accessToken };
      const current = await reload();
      const target = current.data.expenses!.find(row => row.id === id)!;
      expect(target.responsiblePayerId).toBe(participant.body.id);
      await save(current, "expenses", { ...target, responsiblePayerId: person });
    } finally {
      auth = owner;
    }
    expect((await ctx.prisma.expense.findUniqueOrThrow({ where: { id } })).responsiblePayerId).toBe(person);
    expect(await ctx.prisma.auditEvent.count({
      where: { entityId: id, actorUserId: editor.body.user.id, action: "UPDATE" },
    })).toBe(1);
    const settings = await request(server).get("/api/v1/household/settings").set(auth).expect(200);
    await request(server).patch("/api/v1/household/settings").set(auth)
      .send({ autoPaymentEnabled: true, version: settings.body.version }).expect(200);
    const runJobs = (referenceDate: string) => request(server).post("/api/v1/jobs/run").set(auth)
      .send({ referenceDate }).expect(200);
    await runJobs(period + "-19");
    expect(await ctx.prisma.expensePayment.count({ where: { expenseId: id } })).toBe(0);
    await runJobs(period + "-20");
    await runJobs(period + "-20");
    expect(await ctx.prisma.expensePayment.findMany({
      where: { expenseId: id }, select: { payerParticipantId: true, amountMinor: true },
    })).toEqual([{ payerParticipantId: person, amountMinor: 1200n }]);
  });

  it("pages only the expenses a member may access", async () => {
    const server = ctx.app.getHttpServer();
    const invite = await request(server).post("/api/v1/invitations").set(auth)
      .send({ displayName: "Paging fixture member", roleKeyOrId: "member" }).expect(201);
    const member = await request(server).post("/api/v1/invitations/accept").send({
      token: invite.body.inviteToken, username: "paging_fixture_member",
      password: "Synthetic-paging-member-password",
    }).expect(201);
    await request(server).post("/api/v1/groups/" + group + "/members").set(auth)
      .send({ participantId: member.body.user.participantId, role: "MEMBER" }).expect(201);
    const privateGroup = await ctx.prisma.financialGroup.findFirstOrThrow({
      where: { type: "PRIVATE", ownerParticipantId: person },
    });
    const hidden = await request(server).post("/api/v1/expenses").set(auth).send({
      name: "Owner private fixture", groupId: privateGroup.id, dueDate: period + "-01", finalAmountMinor: "100",
    }).expect(201);
    const shared = (await ctx.prisma.expense.findMany({
      where: { groupId: group, periodKey: period }, select: { id: true },
    })).map(row => row.id).sort();
    expect(shared.length).toBeGreaterThan(200);
    const owner = auth;
    try {
      auth = { Authorization: "Bearer " + member.body.accessToken };
      const seen = (await reload()).data.expenses!.map(row => row.id).sort();
      expect(seen).toEqual(shared);
      const page = await request(server).get("/api/v1/expenses?periodKey=" + period + "&pageSize=200&page=2")
        .set(auth).expect(200);
      expect(page.body.total).toBe(shared.length);
      expect(page.body.items.map((row: { id: string }) => row.id)).not.toContain(hidden.body.id);
    } finally {
      auth = owner;
    }
  });

  it("saves group membership changes with the group version", async () => {
    const original = await reload();
    const shared = original.data.groups!.find(row => row.id === group)!;
    const householdId = (await ctx.prisma.participant.findUniqueOrThrow({ where: { id: person } })).householdId;
    const newcomer = await ctx.prisma.participant.create({ data: { householdId, displayName: "New fixture member" } });
    await save(original, "groups", { ...shared, members: [person, newcomer.id] });
    expect((await reload()).data.groups!.find(row => row.id === group)?.members).toEqual(expect.arrayContaining([person, newcomer.id]));
    await expect(save(original, "groups", { ...shared, members: [person] })).rejects.toMatchObject({ status: 409 });
    const current = await reload();
    await save(current, "groups", { ...shared, members: [person] });
    const membership = await ctx.prisma.groupMembership.findUniqueOrThrow({
      where: { groupId_participantId: { groupId: group, participantId: newcomer.id } },
    });
    expect(membership.status).toBe("INACTIVE");
    expect(membership.validTo).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("tests the offline restore CLI against a disposable copy only", async () => {
    const snapshot = join(ctx.tempDir, "restore-source.sqlite");
    const target = join(ctx.tempDir, "restore-target.sqlite");
    await ctx.prisma.$executeRawUnsafe("VACUUM INTO '" + snapshot.replace(/'/g, "''") + "'");
    copyFileSync(snapshot, target);
    const before = readFileSync(target);
    const run = (file: string) => execFileSync(process.execPath,
      ["--import", "tsx", "src/cli/restore.ts", "--confirm-stopped", "--file", file],
      { env: { ...process.env, DATABASE_URL: "file:" + target.replace(/\\/g, "/") }, stdio: "pipe" });
    expect(() => run(join(ctx.tempDir, "nonexistent.sqlite"))).toThrow();
    expect(readFileSync(target)).toEqual(before);
    expect(run(snapshot).toString()).toContain("Restore verified");
    expect(checkFinancialIntegrity(target).ok).toBe(true);
    // The replaced database is kept beside the new one for the operator.
    const kept = readdirSync(ctx.tempDir).filter(name => /^\.kost-restore-\w+$/.test(name))
      .flatMap(name => readdirSync(join(ctx.tempDir, name)));
    expect(kept).toEqual(["previous-restore-target.sqlite"]);
  });

  it("serializes two private repayments, deduplicates retries and rolls back failures", async () => {
    const server = ctx.app.getHttpServer();
    const created = await request(server).post("/api/v1/private-loans").set(auth).send({
      name: "Fixture", direction: "BORROWED", counterpartyName: "Test",
      initialPrincipalMinor: "10000", loanDate: "2026-12-01",
    }).expect(201);
    const id = created.body.id as string;
    const pay = (amountMinor: string, key: string) => request(server)
      .post("/api/v1/private-loans/" + id + "/repayments").set(auth).set("Idempotency-Key", key)
      .send({ amountMinor, paymentDate: "2026-12-03" });
    const results = await Promise.all([pay("1000","wire-payment-a"), pay("2000","wire-payment-b")]);
    expect(results.map(r => r.status)).toEqual([201,201]);
    const loan = () => ctx.prisma.privateLoan.findUniqueOrThrow({ where: { id } });
    expect((await loan()).remainingPrincipalMinor).toBe(7000n);
    await pay("1000","wire-payment-a").expect(201);
    await pay("999","wire-payment-a").expect(409);
    await pay("7001","wire-payment-c").expect(400);
    expect(await loan()).toMatchObject({ remainingPrincipalMinor: 7000n, version: 3 });
    expect(await ctx.prisma.privateLoanPayment.count({ where: { privateLoanId: id } })).toBe(2);
    const payments = await ctx.prisma.privateLoanPayment.findMany({ where: { privateLoanId: id } });
    const eventIds = payments.map(p => p.id);
    expect(await ctx.prisma.auditEvent.count({ where: { entityId: { in: eventIds }, action: "REPAYMENT" } })).toBe(2);
    await ctx.prisma.$executeRaw`CREATE TRIGGER fail_repayment_audit BEFORE INSERT ON audit_events
      WHEN NEW.action = 'REPAYMENT' BEGIN SELECT RAISE(ABORT, 'test failure'); END`;
    try {
      await pay("1000","wire-payment-d").expect(400);
      expect((await loan()).remainingPrincipalMinor).toBe(7000n);
      expect(await ctx.prisma.privateLoanPayment.count({ where: { privateLoanId: id } })).toBe(2);
    } finally {
      await ctx.prisma.$executeRaw`DROP TRIGGER fail_repayment_audit`;
    }
    await Promise.all([pay("1000","wire-payment-d").expect(201), pay("1000","wire-payment-d").expect(201)]);
    expect((await loan()).remainingPrincipalMinor).toBe(6000n);
    expect(checkFinancialIntegrity(ctx.dbPath).ok).toBe(true);
    await ctx.prisma.privateLoan.update({ where: { id }, data: { remainingPrincipalMinor: 8000n } });
    expect(checkFinancialIntegrity(ctx.dbPath).violations.impossiblePrivateBalances).toBe(1);
    expect((await loan()).remainingPrincipalMinor).toBe(8000n);
    await ctx.prisma.privateLoan.update({ where: { id }, data: { remainingPrincipalMinor: 6000n } });
  });

  it("refuses a corrupt prior carry-forward without changing the closed revision", async () => {
    const server = ctx.app.getHttpServer();
    const future = "2027-01";
    const reviewed = await request(server).get("/api/v1/periods/" + period + "/close-checklist")
      .set(auth).expect(200);
    await request(server).post("/api/v1/periods/" + period + "/close").set(auth)
      .send({ acknowledgeWarnings: true, checklistVersion: reviewed.body.checklistVersion }).expect(200);
    await request(server).post("/api/v1/periods/open").set(auth)
      .send({ periodKey: future }).expect(201);
    const reconcile = () => request(server).get("/api/v1/groups/" + group + "/reconciliation")
      .set(auth).query({ periodKey: future });
    await reconcile().expect(200);
    const revision = await ctx.prisma.periodRevision.findFirstOrThrow({ where: { period: { periodKey: period } } });
    const invalid = JSON.stringify({ periodKey: period, groups: { [group]: { closingBalances: { [person]: "not-money" } } } });
    await ctx.prisma.periodRevision.update({ where: { id: revision.id }, data: { snapshotJson: invalid } });
    try {
      const failed = await reconcile().expect(409);
      expect(failed.body.code).toBe("HISTORICAL_BALANCE_UNAVAILABLE");
      await request(server).post("/api/v1/periods/" + future + "/close").set(auth)
        .send({ acknowledgeWarnings: true }).expect(409);
      expect((await ctx.prisma.periodRevision.findUniqueOrThrow({ where: { id: revision.id } })).snapshotJson).toBe(invalid);
    } finally {
      await ctx.prisma.periodRevision.update({ where: { id: revision.id }, data: { snapshotJson: revision.snapshotJson } });
    }
  });
});
