/**
 * A correction of a closed month concerns only people the records connect to it (IVR-3): to the
 * record that is corrected, to the group's costs that month, or as a member then. Synthetic household.
 */
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextPeriodKey } from "../src/domain/dates";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
type Login = "admin" | "member";
type Name = Login | "former" | "early" | "late" | "outsider" | "neighbour";

describe("who a correction of a closed month can concern", () => {
  let ctx: TestContext; let period = ""; let group = ""; let otherGroup = ""; let bill = ""; let household = "";
  const token = {} as Record<Login, string>; const who = {} as Record<Name | "stranger", string>;
  const call = (as: Login, method: "get" | "post", path: string, body?: object) => {
    clearRequestLimit(ctx);
    return request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  };
  const correct = (people: string[] | null, body: object = {}, as: Login = "admin") => call(as, "post", "/periods/2026-12/corrections", {
    referenceType: "EXPENSE", referenceId: bill, deltaMinor: "700", description: "Fixture correction", reason: "Synthetic correction",
    ...(people === null ? {} : people.length === 1 ? { participantId: people[0] } : { explicitShares: people.map((participantId, i) => ({ participantId, deltaMinor: i ? "0" : "700" })) }), ...body,
  });
  /** A bill that was never recorded: only the group and the month are known. */
  const unrecorded = { referenceId: "never-recorded", groupId: "" };
  const membership = (name: Name, status: "ACTIVE" | "INACTIVE", groupId = group) => call("admin", "post", `/groups/${groupId}/members`, { participantId: who[name], status }).expect(201);
  const next = async () => {
    await call("admin", "post", `/periods/${period}/close`, { acknowledgeWarnings: true }).expect(200);
    period = nextPeriodKey(period);
    await call("admin", "post", "/periods/open", { periodKey: period }).expect(201);
  };
  const state = async () => JSON.stringify([
    await ctx.prisma.periodCorrection.findMany(), await ctx.prisma.auditEvent.count({ where: { entityType: "period_correction" } }),
    await ctx.prisma.periodRevision.findMany(), (await call("admin", "get", `/groups/${group}/reconciliation?periodKey=${period}`).expect(200)).body,
  ], (_, value: unknown) => typeof value === "bigint" ? String(value) : value);
  const refused = async (people: string[], code: string, body: object = {}) => {
    const before = await state();
    const answer = await correct(people, body);
    expect(answer.body.code, JSON.stringify(answer.body)).toBe(code);
    expect(answer.status).toBeGreaterThanOrEqual(400);
    expect(await state()).toBe(before);
  };

  beforeEach(async () => {
    period = "2026-11"; ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Eligibility fixture", adminDisplayName: "Fixture admin", adminUsername: "admin_fixture", adminPassword: PASSWORD, initialPeriodKey: period,
    }).expect(201);
    token.admin = init.body.accessToken; who.admin = init.body.user.participantId; group = init.body.sharedGroupId;
    household = (await ctx.prisma.household.findFirstOrThrow()).id;
    const made = await call("admin", "post", "/users", { displayName: "Fixture member", username: "member_fixture", roleKeyOrId: "member" }).expect(201);
    await activateAccount(ctx, made, PASSWORD);
    who.member = made.body.participantId;
    token.member = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: "member_fixture", password: PASSWORD }).expect(200)).body.accessToken;
    for (const name of ["former", "early", "late", "outsider", "neighbour"] as const) {
      who[name] = (await call("admin", "post", "/participants", { displayName: `Fixture ${name}` }).expect(201)).body.id;
    }
    const elsewhere = await ctx.prisma.household.create({ data: { name: "Other fixture household" } });
    who.stranger = (await ctx.prisma.participant.create({ data: { householdId: elsewhere.id, displayName: "Fixture stranger" } })).id;
    for (const name of ["member", "former", "early"] as const) await membership(name, "ACTIVE");
    otherGroup = (await call("admin", "post", "/groups", { name: "Other group", type: "SHARED", memberParticipantIds: [who.admin, who.neighbour] }).expect(201)).body.id;
    // One left before December, one during it after sharing its bill, and one came after it was closed.
    await membership("early", "INACTIVE");
    await next();
    const rule = (await call("admin", "post", "/allocation-rules", { name: "Two people", method: "PERCENT", groupId: group, members: [who.admin, who.former].map((participantId) => ({ participantId, percentBps: 5000 })) }).expect(201)).body.id;
    bill = (await call("admin", "post", "/expenses", { name: "Fixture bill", groupId: group, allocationRuleId: rule, dueDate: "2026-12-10", finalAmountMinor: "10000" }).expect(201)).body.id;
    await membership("former", "INACTIVE");
    await next();
    await membership("late", "ACTIVE");
    unrecorded.groupId = group;
  }, 60000);
  afterEach(() => ctx.cleanup());

  it("accepts those the records connect to it, also when they have left, and records why", async () => {
    const statements = await ctx.prisma.periodRevision.findMany();
    // Without a choice, the bill's own shares are used, as before.
    expect((await correct(null).expect(201)).body.allocatedShares.filter((s: { deltaMinor: string }) => s.deltaMinor !== "0").map((s: { participantId: string }) => s.participantId).sort()).toEqual([who.admin, who.former].sort());
    const former = (await correct([who.former]).expect(201)).body.correction;
    expect(JSON.parse(former.metadataJson)).toEqual({
      reference: { type: "EXPENSE", id: bill, periodKey: "2026-12" }, allocationBasis: "STATED", associations: [{ participantId: who.former, association: "RECORD" }],
    });
    // A member that month who had no share of this bill.
    const both = (await correct([who.member, who.admin]).expect(201)).body.correction;
    expect(JSON.parse(both.metadataJson).associations).toEqual([{ participantId: who.member, association: "MEMBER" }, { participantId: who.admin, association: "RECORD" }]);
    const missing = (await correct([who.former], unrecorded).expect(201)).body.correction;
    expect(JSON.parse(missing.metadataJson).associations).toEqual([{ participantId: who.former, association: "MONTH" }]);
    const event = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { entityId: missing.id } });
    expect(JSON.parse(event.metadataJson)).toMatchObject({ allocationBasis: "STATED", associations: [{ participantId: who.former, association: "MONTH" }] });
    expect(await ctx.prisma.periodRevision.findMany()).toEqual(statements);
  });

  it("refuses everybody else, whole and without a trace in the figures", async () => {
    for (const reference of [{}, unrecorded]) {
      for (const name of ["late", "early", "outsider", "neighbour"] as const) await refused([who[name]], "CORRECTION_PARTICIPANT_NOT_ELIGIBLE", reference);
      await refused([who.stranger], "PARTICIPANT_NOT_FOUND", reference);
      // One of several is enough to refuse it all, also with nothing on them.
      await refused([who.admin, who.late], "CORRECTION_PARTICIPANT_NOT_ELIGIBLE", reference);
    }
    await refused([who.neighbour], "CORRECTION_GROUP_MISMATCH", { groupId: otherGroup });
    // Somebody without access to the group, and nobody at all.
    const before = await state();
    await correct([who.member], { ...unrecorded, groupId: otherGroup }, "member").expect(403);
    await request(ctx.app.getHttpServer()).post("/api/v1/periods/2026-12/corrections").send({}).expect(401);
    expect(await state()).toBe(before);
  });

  it("does not guess when the history does not show who was a member", async () => {
    // Ended without a trace in the history, as nothing in Kost does.
    await ctx.prisma.groupMembership.updateMany({ where: { groupId: group, participantId: who.member }, data: { status: "INACTIVE" } });
    await refused([who.member], "CORRECTION_PARTICIPANT_HISTORY_UNKNOWN");
    // One person's gap says nothing about the others.
    await correct([who.former]).expect(201);
    // Without a time of closing there is no telling who was a member when.
    await ctx.prisma.groupMembership.updateMany({ where: { groupId: group, participantId: who.member }, data: { status: "ACTIVE" } });
    await correct([who.member]).expect(201);
    const { id } = await ctx.prisma.period.findUniqueOrThrow({ where: { householdId_periodKey: { householdId: household, periodKey: "2026-12" } } });
    await ctx.prisma.periodRevision.deleteMany({ where: { periodId: id } });
    await ctx.prisma.period.update({ where: { id }, data: { closedAt: null } });
    expect((await correct([who.member]).expect(409)).body.code).toBe("CORRECTION_PARTICIPANT_HISTORY_UNKNOWN");
    expect((await correct([who.late]).expect(409)).body.code).toBe("CORRECTION_PARTICIPANT_HISTORY_UNKNOWN");
    await correct([who.former]).expect(201);
  });

  it("connects a person through the record that is corrected, whatever kind it is", async () => {
    // A former member repaid an old debt in December; that alone gives no part in its bills.
    const december = await ctx.prisma.period.findFirstOrThrow({ where: { periodKey: "2026-12" } });
    const settlement = await ctx.prisma.settlement.create({ data: {
      householdId: household, groupId: group, periodId: december.id, periodKey: "2026-12", fromParticipantId: who.early, fromNameSnapshot: "Fixture early", toParticipantId: who.admin,
      toNameSnapshot: "Fixture admin", amountMinor: 100n, settlementDate: "2026-12-10", initiatedByRole: "RECEIVER", status: "CONFIRMED", approvedByUserId: "synthetic",
    } });
    await correct([who.early], { referenceType: "SETTLEMENT", referenceId: settlement.id }).expect(201);
    await refused([who.early], "CORRECTION_PARTICIPANT_NOT_ELIGIBLE");
    const contribution = await ctx.prisma.contribution.create({ data: {
      householdId: household, groupId: group, participantId: who.early, participantNameSnapshot: "Fixture early", periodId: december.id, periodKey: "2026-12", amountMinor: 100n, contributionDate: "2026-12-10",
    } });
    await correct([who.early], { referenceType: "CONTRIBUTION", referenceId: contribution.id }).expect(201);
  });

  it("still lets an earlier correction be taken back, whoever it was for", async () => {
    const december = await ctx.prisma.period.findFirstOrThrow({ where: { periodKey: "2026-12" } });
    const january = await ctx.prisma.period.findFirstOrThrow({ where: { periodKey: "2027-01" } });
    const old = await ctx.prisma.periodCorrection.create({ data: {
      periodId: december.id, targetActivePeriodId: january.id, groupId: group, participantId: who.outsider, referenceType: "EXPENSE", referenceId: bill, deltaMinor: 700n,
      description: "From an earlier version", reason: "Synthetic", allocationSharesJson: JSON.stringify([{ participantId: who.outsider, deltaMinor: "700" }]), createdByName: "Fixture admin",
    } });
    const undone = await correct(null, { reversesCorrectionId: old.id }).expect(201);
    expect(undone.body.allocatedShares).toMatchObject([{ participantId: who.outsider, deltaMinor: "-700" }]);
    expect(JSON.parse(undone.body.correction.metadataJson)).toMatchObject({ allocationBasis: "REVERSAL" });
  });

  it("offers and accepts the same people when the shares of a bill left out are stated", async () => {
    await call("admin", "post", "/recurring-templates", {
      name: "Fixture rent", groupId: group, amountMinor: "9000", amountState: "CONFIRMED", recurrenceUnit: "MONTH", recurrenceInterval: 1, anchorDay: 20, startDate: "2027-01-01",
      allocationRuleId: (await call("admin", "post", "/allocation-rules", { name: "By income", method: "INCOME", groupId: group }).expect(201)).body.id,
    }).expect(201);
    await next();
    await ctx.prisma.expenseAllocation.deleteMany({ where: { expense: { templateId: { not: null }, periodKey: "2027-01" } } });
    await ctx.prisma.expense.deleteMany({ where: { templateId: { not: null }, periodKey: "2027-01" } });
    // Came after January was closed.
    await membership("outsider", "ACTIVE");
    const itemId = (await call("admin", "get", "/record-review").expect(200)).body.items.find((i: { kind: string }) => i.kind === "MISSING_BILL").id;
    const preview = (shares?: Array<{ participantId: string; parts: number }>) => call("admin", "post", "/record-review/preview", { itemId, action: "RECORD", ...(shares ? { shares } : {}) });
    const offered = (await preview().expect(409)).body.details.participants.map((p: { participantId: string }) => p.participantId).sort();
    expect(offered).toEqual([who.admin, who.member, who.late].sort());
    for (const name of ["outsider", "former", "early"] as const) expect((await preview([{ participantId: who[name], parts: 1 }])).body.code, name).toBe("INVALID_SHARES");
    await preview([{ participantId: who.late, parts: 1 }]).expect(200);
    // A person decides when the history cannot tell, as before.
    await ctx.prisma.groupMembership.updateMany({ where: { groupId: group, participantId: who.member }, data: { status: "INACTIVE" } });
    await preview([{ participantId: who.member, parts: 1 }]).expect(200);
  });
});
