/**
 * Bills left out of a closed month are shared as that month would have shared them (PD-IPA-10), or
 * as a person decides when the records cannot tell. Synthetic household.
 */
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { nextPeriodKey } from "../src/domain/dates";
import { activateAccount, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
const REASON = "Checked against the bank";
type Who = "a" | "b" | "c";
type Parts = Array<{ participantId: string; parts: number }>;

describe("the shares of a bill from an earlier month", () => {
  let ctx: TestContext | null = null;
  let period = "2026-12"; let group = ""; let rent = ""; let loan = ""; let equal = "";
  const token = {} as Record<Who, string>; const who = {} as Record<Who, string>;
  const call = (as: Who, method: "get" | "post" | "patch" | "put", path: string, body?: object) =>
    request(ctx!.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  const rule = async (name: string, body: object) => (await call("a", "post", "/allocation-rules", { name, groupId: group, effectiveFrom: "2026-12-01", ...body }).expect(201)).body.id as string;
  const percent = (a: number, b: number) => ({ method: "PERCENT", members: [{ participantId: who.a, percentBps: a }, { participantId: who.b, percentBps: b }] });
  const next = async () => {
    await call("a", "post", `/periods/${period}/close`, { acknowledgeWarnings: true }).expect(200);
    period = nextPeriodKey(period);
    await call("a", "post", "/periods/open", { periodKey: period }).expect(201);
  };
  const template = async (allocationRuleId: string | null, extra: object = {}) => (await call("a", "post", "/recurring-templates", { name: "Fixture rent", groupId: group, amountMinor: "9000", amountState: "CONFIRMED",
    recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 20, startDate: "2026-12-01", ...(allocationRuleId ? { allocationRuleId } : {}), ...extra }).expect(201)).body.id as string;
  const editTemplate = async (body: object) => {
    const { version } = await ctx!.prisma.expenseTemplate.findUniqueOrThrow({ where: { id: rent } });
    await call("a", "patch", `/recurring-templates/${rent}`, { version, ...body }).expect(200);
  };
  const member = (name: Who, status: "ACTIVE" | "INACTIVE") => call("a", "post", `/groups/${group}/members`, { participantId: who[name], status }).expect(201);
  /** As if the month had been opened without making the bill. */
  const lose = async (key: string) => {
    const bill = await ctx!.prisma.expense.findFirstOrThrow({ where: { occurrenceKey: { startsWith: key } } });
    await ctx!.prisma.expenseAllocation.deleteMany({ where: { expenseId: bill.id } });
    await ctx!.prisma.expense.delete({ where: { id: bill.id } });
  };
  const itemOf = async (kind = "MISSING_BILL") => (await call("a", "get", "/record-review").expect(200)).body.items.find((i: { kind: string }) => i.kind === kind)?.id as string;
  const preview = async (itemId: string, shares?: Parts, as: Who = "a") => call(as, "post", "/record-review/preview", { itemId, action: "RECORD", ...(shares ? { shares } : {}) });
  const decide = async (itemId: string, shares?: Parts) => {
    const shown = await preview(itemId, shares);
    expect(shown.status).toBe(200);
    const done = await call("a", "post", "/record-review/decisions", { itemId, action: "RECORD", reason: REASON, fingerprint: shown.body.fingerprint, ...(shares ? { shares } : {}) }).expect(200);
    expect(done.body.outcome).toEqual(shown.body.outcome);
    return done.body.outcome.bill as { originalPeriodKey: string; allocationBasis: string; allocationRuleName: string | null; shares: Array<{ participantId: string; shareMinor: string }> };
  };
  const byPerson = (rows: Array<{ participantId: string; shareMinor: string | bigint }>) =>
    Object.fromEntries(rows.map((row) => [(Object.keys(who) as Who[]).find((name) => who[name] === row.participantId), Number(row.shareMinor)]));
  const recovered = () => ctx!.prisma.expense.findFirstOrThrow({ where: { allocationBasis: { not: null } }, include: { allocations: true } });
  const check = async () => {
    const copy = `${ctx!.tempDir.replace(/\\/g, "/")}/check-${Date.now()}.db`;
    await ctx!.prisma.$executeRawUnsafe(`VACUUM INTO '${copy}'`);
    const { violations, warnings, review } = checkFinancialIntegrity(copy);
    // These tests take bills out of months that are closed, which the statements rightly contradict.
    return Object.fromEntries(Object.entries({ ...violations, ...warnings, ...review }).filter(([name, n]) => n > 0 && name !== "closedStatementsDiffer"));
  };
  const balance = async (name: Who) => Number((await call("a", "get", `/groups/${group}/reconciliation?periodKey=${period}`).expect(200)).body.participantBalances
    .find((b: { participantId: string }) => b.participantId === who[name])?.closingBalanceMinor ?? 0);

  beforeEach(async () => {
    await ctx?.cleanup();
    period = "2026-12";
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Shares fixture", adminDisplayName: "Fixture A", adminUsername: "a_fixture", adminPassword: PASSWORD, initialPeriodKey: period,
    }).expect(201);
    token.a = init.body.accessToken; who.a = init.body.user.participantId; group = init.body.sharedGroupId;
    for (const name of ["b", "c"] as const) {
      const made = await call("a", "post", "/users", { displayName: `Fixture ${name}`, username: `${name}_fixture`, roleKeyOrId: "member" }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      who[name] = made.body.participantId;
      token[name] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: `${name}_fixture`, password: PASSWORD }).expect(200)).body.accessToken;
    }
    await ctx.prisma.groupMembership.deleteMany({ where: { groupId: group, participantId: { not: who.a } } });
    await member("b", "ACTIVE");
    equal = await rule("Equal then", { method: "EQUAL" });
  }, 60000);
  afterAll(() => ctx!.cleanup());

  it("uses the rule of that month although the bill, the category and the rule itself have changed since", async () => {
    const then = await rule("Seventy thirty", percent(7000, 3000));
    rent = await template(then);
    await next();
    await lose(`${rent}:2026-12`);
    // Another version of the same rule, and then another rule altogether.
    await call("a", "post", `/allocation-rules/${then}/versions`, { effectiveFrom: "2027-01-01", ...percent(1000, 9000) }).expect(201);
    await editTemplate({ allocationRuleId: equal });
    const statement = await ctx!.prisma.periodRevision.findMany();
    const id = await itemOf();
    expect((await preview(id, [{ participantId: who.a, parts: 1 }])).body.code).toBe("SHARES_ALREADY_KNOWN");
    const bill = await decide(id);
    expect(bill).toMatchObject({ originalPeriodKey: "2026-12", allocationBasis: "HISTORICAL", allocationRuleName: "Seventy thirty" });
    expect(byPerson(bill.shares)).toEqual({ a: 6300, b: 2700 });
    expect(await recovered()).toMatchObject({ periodKey: "2027-01", originalPeriodKey: "2026-12", templateId: rent });
    expect(await ctx!.prisma.periodRevision.findMany()).toEqual(statement);
    expect((await preview(id)).body.code).toBe("REVIEW_ITEM_DECIDED");
    expect(await check()).toEqual({});

    // An amount that is corrected later is still shared by that month's rule.
    const stored = await recovered();
    const edit = async (body: object) => call("a", "patch", `/expenses/${stored.id}`, { version: (await recovered()).version, ...body }).expect(200);
    await edit({ finalAmountMinor: "10001" });
    expect(byPerson((await recovered()).allocations)).toEqual({ a: 7001, b: 3000 });
    // Choosing another rule is a new decision by a person.
    await edit({ allocationRuleId: equal });
    expect(Object.values(byPerson((await recovered()).allocations)).sort()).toEqual([5000, 5001]);
    expect((await recovered()).allocationBasis).toBe("MANUAL");
    expect(await check()).toEqual({});
  });

  it("follows the group's default rule of that month when the bill had none of its own", async () => {
    const setDefault = async (defaultAllocationRuleId: string) => {
      const { version } = await ctx!.prisma.financialGroup.findUniqueOrThrow({ where: { id: group } });
      await call("a", "patch", `/groups/${group}`, { version, defaultAllocationRuleId }).expect(200);
    };
    await setDefault(await rule("Default then", percent(8000, 2000)));
    rent = await template(null);
    await next();
    await lose(`${rent}:2026-12`);
    await setDefault(equal);
    const bill = await decide(await itemOf());
    expect(bill).toMatchObject({ allocationBasis: "HISTORICAL", allocationRuleName: "Default then" });
    expect(byPerson(bill.shares)).toEqual({ a: 7200, b: 1800 });
  });

  it("uses the salaries known then, not later ones, even if those are dated back", async () => {
    const pay = (name: Who, annual: string, validFrom: string) => call("a", "post", `/salaries/${who[name]}/versions`, { validFrom, inputBasis: "ANNUAL", inputAmountMinor: annual, taxPercentBps: 3000, reason: "Fixture" });
    await pay("a", "30000000", "2026-12-01").expect(201);
    await ctx!.prisma.salaryProfile.create({ data: { householdId: (await ctx!.prisma.household.findFirstOrThrow()).id, participantId: who.b, versions: { create: { validFrom: "2026-12-01", inputAmountMinor: 60000000n, grossAnnualMinor: 60000000n, taxPercentBps: 3000, createdByName: "Fixture" } } } });
    rent = await template(await rule("By income", { method: "INCOME" }));
    await next();
    await lose(`${rent}:2026-12`);
    const profile = await ctx!.prisma.salaryProfile.findFirstOrThrow({ where: { participantId: who.a } });
    for (const validFrom of ["2026-12-01", "2027-01-01"]) {
      await ctx!.prisma.salaryVersion.create({ data: { salaryProfileId: profile.id, validFrom, inputAmountMinor: 90000000n, grossAnnualMinor: 90000000n, taxPercentBps: 3000, createdByName: "Fixture" } });
    }
    const bill = await decide(await itemOf());
    expect(bill.allocationBasis).toBe("HISTORICAL");
    expect(byPerson(bill.shares)).toEqual({ a: 3000, b: 6000 });
    // A new salary reaches the open month's own bills, not this one.
    await pay("a", "60000000", "2027-01-01").expect(201);
    expect(byPerson((await recovered()).allocations)).toEqual({ a: 3000, b: 6000 });
  });

  it("shares with those who were members then: a former member pays, a later one does not", async () => {
    rent = await template(equal);
    await next();
    await lose(`${rent}:2026-12`);
    await member("b", "INACTIVE");
    await member("c", "ACTIVE");
    const before = [await balance("a"), await balance("b"), await balance("c")];
    const bill = await decide(await itemOf());
    expect(byPerson(bill.shares)).toEqual({ a: 4500, b: 4500 });
    expect([await balance("a"), await balance("b"), await balance("c")]).toEqual([before[0]! - 4500, before[1]! - 4500, before[2]]);
    expect(await check()).toEqual({});
    await next();
    expect(await balance("b")).toBe(before[1]! - 4500);
  });

  it("gives an installment the shares of its own month too", async () => {
    const then = await rule("Loan rule", percent(6000, 4000));
    loan = (await call("a", "post", "/loans", { name: "Fixture loan", loanType: "CONSUMER", repaymentModel: "INTEREST_FREE", groupId: group,
      originalPrincipalMinor: "60000", nominalRateBps: 0, remainingMonths: 6, startDate: "2026-12-01", termAllocationRuleId: then }).expect(201)).body.id;
    await next();
    await lose(`loan:${loan}:2026-12`);
    await call("a", "post", `/allocation-rules/${then}/versions`, { effectiveFrom: "2027-01-01", ...percent(5000, 5000) }).expect(201);
    const bill = await decide(await itemOf());
    expect(bill).toMatchObject({ originalPeriodKey: "2026-12", allocationBasis: "HISTORICAL" });
    expect(byPerson(bill.shares)).toEqual({ a: 6000, b: 4000 });
    expect(await check()).toEqual({});
  });

  it("asks a person when the records cannot tell, and marks the answer as theirs", async () => {
    rent = await template(await rule("By income", { method: "INCOME" }));
    await member("c", "ACTIVE");
    await next();
    await ctx!.prisma.expense.deleteMany({ where: { templateId: rent, periodKey: "2026-12" } });
    const id = await itemOf();
    const asked = await preview(id);
    expect(asked.status).toBe(409);
    expect(asked.body).toMatchObject({ code: "SHARES_DECISION_REQUIRED", details: { reason: expect.stringMatching(/^(SALARY_UNKNOWN|CHANGED_THAT_MONTH)$/), originalPeriodKey: "2026-12" } });
    expect(asked.body.details.participants).toHaveLength(3);
    await call("a", "post", "/record-review/decisions", { itemId: id, action: "RECORD", reason: REASON, fingerprint: "0".repeat(64) }).expect(409);

    const thirds: Parts = [{ participantId: who.a, parts: 1 }, { participantId: who.b, parts: 1 }, { participantId: who.c, parts: 1 }];
    for (const wrong of [[thirds[0]!, thirds[0]!], [{ participantId: "somebody", parts: 1 }], [{ participantId: who.a, parts: 0 }]]) expect((await preview(id, wrong)).body.code).toBe("INVALID_SHARES");
    await preview(id, [{ participantId: who.a, parts: -1 }]).then((r) => expect(r.status).toBe(400));
    // Deciding what others pay needs the permission to change how the group shares its costs.
    expect((await preview(id, thirds, "b")).body.code).toBe("ALLOCATION_CHANGE_FORBIDDEN");

    await ctx!.prisma.expenseTemplate.update({ where: { id: rent }, data: { amountMinor: 10000n } });
    const shown = (await preview(id, thirds).then((r) => r.body));
    const send = (shares: Parts) => call("a", "post", "/record-review/decisions", { itemId: id, action: "RECORD", reason: REASON, fingerprint: shown.fingerprint, shares });
    expect((await send([thirds[0]!, thirds[1]!])).body.code).toBe("REVIEW_ITEM_CHANGED");
    const answers = await Promise.all([send(thirds), send(thirds)]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
    const bill = await recovered();
    expect(bill).toMatchObject({ allocationBasis: "MANUAL", originalPeriodKey: "2026-12", allocationRuleId: null });
    // The odd unit always goes to the same person, and nothing is lost.
    expect(bill.allocations.map((row) => Number(row.shareMinor)).sort()).toEqual([3333, 3333, 3334]);
    const event = await ctx!.prisma.auditEvent.findFirstOrThrow({ where: { entityType: "record_review", action: "RECORD" } });
    expect(JSON.parse(event.afterJson!)).toMatchObject({ bill: { originalPeriodKey: "2026-12", allocationBasis: "MANUAL" } });
    // A new name or amount does not bring in today's rule.
    await call("a", "patch", `/expenses/${bill.id}`, { version: bill.version, name: "Fixture rent, late", finalAmountMinor: "30000" }).expect(200);
    expect((await recovered()).allocations.map((row) => Number(row.shareMinor)).reduce((x, y) => x + y)).toBe(30000);
    expect((await recovered()).allocationBasis).toBe("MANUAL");
    // January's own bill still waits for the salaries.
    expect(await check()).toEqual({ missingAllocations: 1 });
  });

  it("does not guess when that month itself changed, disagrees, or its members cannot be read back", async () => {
    rent = await template(equal);
    const other = (await call("a", "post", "/expenses", { name: "Fixture other", groupId: group, dueDate: "2026-12-12", finalAmountMinor: "1000", allocationRuleId: equal }).expect(201)).body.id;
    await next();
    await lose(`${rent}:2026-12`);
    const reason = async () => (await preview(await itemOf())).body.details?.reason;
    expect(await reason()).toBeUndefined();

    const [mine, theirs] = await ctx!.prisma.expenseAllocation.findMany({ where: { expenseId: other } });
    await ctx!.prisma.expenseAllocation.update({ where: { id: mine!.id }, data: { shareMinor: 900n } });
    await ctx!.prisma.expenseAllocation.update({ where: { id: theirs!.id }, data: { shareMinor: 100n } });
    expect(await reason()).toBe("DIFFERS_FROM_STATEMENT");
    for (const row of [mine!, theirs!]) await ctx!.prisma.expenseAllocation.update({ where: { id: row.id }, data: { shareMinor: 500n } });
    expect(await reason()).toBeUndefined();

    // Ended without a trace in the history, as nothing in Kost does.
    await ctx!.prisma.groupMembership.updateMany({ where: { groupId: group, participantId: who.b }, data: { status: "INACTIVE" } });
    expect(await reason()).toBe("MEMBERS_UNKNOWN");
    await ctx!.prisma.groupMembership.updateMany({ where: { groupId: group, participantId: who.b }, data: { status: "ACTIVE" } });

    // The bill's rule was changed while January was open.
    await editTemplate({ allocationRuleId: await rule("Later", percent(9000, 1000)) });
    await next();
    await decide(await itemOf());
    await lose(`${rent}:2027-01`);
    expect(await reason()).toBe("CHANGED_THAT_MONTH");
  });

  it("reports a bill an earlier version shared by today's rule, without changing it", async () => {
    rent = await template(equal);
    await next();
    await lose(`${rent}:2026-12`);
    await decide(await itemOf());
    await ctx!.prisma.expense.updateMany({ where: { allocationBasis: { not: null } }, data: { allocationBasis: null, originalPeriodKey: null } });
    expect(await check()).toEqual({ lateBillsWithoutBasis: 1 });
    await ctx!.prisma.expense.updateMany({ where: { occurrenceKey: { startsWith: `${rent}:2026-12` } }, data: { allocationBasis: "HISTORICAL" } });
    expect(await check()).toEqual({ recoveredBillsIncomplete: 1 });
  });
});
