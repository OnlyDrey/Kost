/**
 * Covers recorded by a third person (PD-IPA-09): nothing moves until both people have confirmed.
 * Synthetic household; no real names or amounts.
 */
import { resolve } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { nextPeriodKey } from "../src/domain/dates";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
type Who = "admin" | "paid" | "owes" | "clerk" | "viewer";

describe("covers proposed by a third person", () => {
  let ctx: TestContext; let period = "2026-12"; let group = "";
  const token = {} as Record<Who, string>; const who = {} as Record<Who, string>; const user = {} as Record<Who, string>;
  const call = (as: Who, method: "get" | "post" | "patch" | "put", path: string, body?: object) =>
    request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  /** Everything a pending proposal must leave alone. */
  const figures = async (month = period) => {
    const { participantBalances, peerDebts, settlementCredits, unmatchedFundingMinor } = (await call("admin", "get", `/groups/${group}/reconciliation?periodKey=${month}`).expect(200)).body;
    return { participantBalances, peerDebts, settlementCredits, unmatchedFundingMinor };
  };
  const balance = async (as: Who) => Number((await figures()).participantBalances.find((b: { participantId: string }) => b.participantId === who[as])?.closingBalanceMinor ?? 0);
  const debt = async () => ((await figures()).peerDebts as Array<{ fromParticipantId: string; toParticipantId: string; amountMinor: string }>)
    .reduce((sum, d) => sum + (d.fromParticipantId === who.owes && d.toParticipantId === who.paid ? Number(d.amountMinor) : 0), 0);
  const propose = (as: Who = "clerk", extra: object = {}, key?: string) => {
    const sent = call(as, "post", "/contributions/coverage");
    if (key) void sent.set("Idempotency-Key", key);
    return sent.send({ groupId: group, periodKey: period, coveredByParticipantId: who.paid, coveredForParticipantId: who.owes, amountMinor: "50000", reason: "Fixture cover", ...extra });
  };
  const confirm = (as: Who, id: string, version = 1) => call(as, "post", `/contributions/coverage/proposals/${id}/confirm`, { version });
  const close = (as: Who, id: string, how: "reject" | "cancel") => call(as, "post", `/contributions/coverage/proposals/${id}/${how}`, {});
  const covers = () => ctx.prisma.coverageAttribution.count();
  const noticesFor = async (as: Who) => (await ctx.prisma.notification.findMany({ where: { userId: user[as] }, orderBy: { createdAt: "asc" } })).map((n) => n.titleKey);

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Cover fixture", adminDisplayName: "Fixture admin", adminUsername: "admin_fixture", adminPassword: PASSWORD, initialPeriodKey: period,
    }).expect(201);
    token.admin = init.body.accessToken; who.admin = init.body.user.participantId; user.admin = init.body.user.id; group = init.body.sharedGroupId;
    for (const name of ["paid", "owes", "clerk", "viewer"] as const) {
      const made = await call("admin", "post", "/users", { displayName: `Fixture ${name}`, username: `${name}_fixture`, roleKeyOrId: name === "viewer" ? "viewer" : "member" }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      who[name] = made.body.participantId; user[name] = made.body.id;
      token[name] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: `${name}_fixture`, password: PASSWORD }).expect(200)).body.accessToken;
    }
    await ctx.prisma.groupMembership.deleteMany({ where: { groupId: group, participantId: { not: who.admin } } });
    for (const name of ["paid", "owes", "clerk", "viewer"] as const) await call("admin", "post", `/groups/${group}/members`, { participantId: who[name] }).expect(201);
  }, 60000);
  afterAll(() => ctx.cleanup());
  beforeEach(() => clearRequestLimit(ctx));

  it("records at once what one of the two records, and only proposes what a third person records", async () => {
    const own = await propose("owes", { amountMinor: "1000" }).expect(201);
    expect(own.body.status).toBe("CONFIRMED");
    expect(await debt()).toBe(1000);
    const before = await figures(); const count = await covers();
    // An administrator is a third person like any other.
    for (const as of ["clerk", "admin"] as const) {
      const { body } = await propose(as).expect(201);
      expect(body).toMatchObject({ status: "PENDING", version: 1, confirmedBy: [], canConfirm: false, canReject: false, canCancel: true });
      expect(await figures()).toEqual(before);
      expect(await covers()).toBe(count);
      for (const other of ["admin", "clerk"] as const) expect((await confirm(other, body.id).expect(403)).body.code).toBe("COVER_CONFIRMATION_REQUIRED");
      await close(as, body.id, "cancel").expect(200);
    }
    expect(await noticesFor("paid")).toEqual(expect.arrayContaining(["notifications.coverProposed", "notifications.coverCancelled"]));
    expect(JSON.stringify(await ctx.prisma.notification.findMany({ where: { type: "APPROVAL_REQUIRED" } }))).not.toContain("50000");
  });

  it.each([["paid", "owes"], ["owes", "paid"]] as const)("posts once when %s confirms before %s", async (first, second) => {
    const before = await figures(); const [paid, owes, owed] = [await balance("paid"), await balance("owes"), await debt()];
    const { id } = (await propose().expect(201)).body;
    const halfway = (await confirm(first, id).expect(200)).body;
    expect(halfway).toMatchObject({ status: "PENDING", confirmedBy: [who[first]], canConfirm: false });
    // The same person again does not count as the other one.
    expect((await confirm(first, id).expect(200)).body.status).toBe("PENDING");
    expect(await figures()).toEqual(before);
    expect((await confirm(second, id).expect(200)).body.status).toBe("CONFIRMED");
    expect(await balance("paid")).toBe(paid - 50000);
    expect(await balance("owes")).toBe(owes + 50000);
    expect(await debt()).toBe(owed + 50000);
    // A repeated answer neither fails nor posts again.
    expect((await confirm(second, id).expect(200)).body.status).toBe("CONFIRMED");
    expect(await ctx.prisma.coverageAttribution.count({ where: { id } })).toBe(1);
    expect(await debt()).toBe(owed + 50000);
    const actions = (await ctx.prisma.auditEvent.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } })).map((e) => `${e.entityType}:${e.action}`);
    expect(actions).toEqual(expect.arrayContaining(["cover_proposal:PROPOSE", "cover_proposal:CONFIRM", "coverage_attribution:CREATE"]));
  });

  it("posts once when both confirm at the same time, several times over", async () => {
    const owed = await debt();
    const { id } = (await propose().expect(201)).body;
    const answers = await Promise.all((["paid", "owes", "paid", "owes"] as const).map((as) => confirm(as, id)));
    expect(answers.every((a) => a.status === 200)).toBe(true);
    expect(await debt()).toBe(owed + 50000);
    expect((await ctx.prisma.coverProposal.findUniqueOrThrow({ where: { id } })).status).toBe("CONFIRMED");
  });

  it("ends with a rejection or a cancellation, by those who may", async () => {
    const before = await figures();
    const rejected = (await propose().expect(201)).body.id;
    await confirm("paid", rejected).expect(200);
    await close("clerk", rejected, "reject").expect(403);
    expect((await close("owes", rejected, "reject").expect(200)).body.status).toBe("REJECTED");
    expect((await confirm("owes", rejected).expect(409)).body.code).toBe("COVER_PROPOSAL_CLOSED");
    const cancelled = (await propose().expect(201)).body.id;
    await close("paid", cancelled, "cancel").expect(403);
    await close("clerk", cancelled, "cancel").expect(200);
    await confirm("paid", cancelled).expect(409);
    await close("owes", cancelled, "reject").expect(409);
    expect(await figures()).toEqual(before);
    expect((await call("paid", "get", `/contributions/coverage/proposals?groupId=${group}`).expect(200)).body.items).toEqual([]);
  });

  it("asks both again after a change, also when the change comes while somebody confirms", async () => {
    const { id } = (await propose().expect(201)).body;
    await confirm("paid", id).expect(200);
    const change = (as: Who, body: object) => call(as, "patch", `/contributions/coverage/proposals/${id}`, body);
    await change("paid", { version: 1, amountMinor: "1" }).expect(403);
    const changed = (await change("clerk", { version: 1, amountMinor: "70000" }).expect(200)).body;
    expect(changed).toMatchObject({ version: 2, amountMinor: "70000", confirmedBy: [] });
    // Whoever still looks at the first version confirms nothing.
    expect((await confirm("owes", id, 1).expect(409)).body.code).toBe("VERSION_CONFLICT");
    const owed = await debt();
    await confirm("owes", id, 2).expect(200);
    expect(await debt()).toBe(owed);
    const [answer, race] = await Promise.all([confirm("paid", id, 2), change("clerk", { version: 2, amountMinor: "90000" })]);
    const posted = answer.status === 200;
    expect(race.status).toBe(posted ? 409 : 200);
    expect(await debt()).toBe(owed + (posted ? 70000 : 0));
    if (!posted) await close("clerk", id, "cancel").expect(200);
    // The proposer cannot make themselves a party and so skip the other's answer.
    const other = (await propose().expect(201)).body.id;
    expect((await call("clerk", "patch", `/contributions/coverage/proposals/${other}`, { version: 1, coveredForParticipantId: who.clerk }).expect(409)).body.code).toBe("COVER_RECORD_DIRECTLY");
    await close("clerk", other, "cancel").expect(200);
  });

  it("records the same request once, and refuses the same key for something else", async () => {
    const first = (await propose("clerk", {}, "fixture-key").expect(201)).body;
    expect((await propose("clerk", {}, "fixture-key").expect(201)).body.id).toBe(first.id);
    await propose("clerk", { amountMinor: "1" }, "fixture-key").expect(409);
    expect(await ctx.prisma.coverProposal.count({ where: { status: "PENDING" } })).toBe(1);
    await close("clerk", first.id, "cancel").expect(200);
  });

  it("checks access again at the end, for both people and for the proposer", async () => {
    // Somebody who can only read could never confirm, so the other person must record it.
    expect((await propose("clerk", { coveredForParticipantId: who.viewer }).expect(409)).body).toMatchObject({ code: "COVER_PARTY_CANNOT_CONFIRM", details: { participantId: who.viewer } });
    const before = await figures();
    const { id } = (await propose().expect(201)).body;
    await confirm("paid", id).expect(200);
    const role = (as: Who, key: string) => call("admin", "put", `/users/${user[as]}/roles`, { roleIdsOrKeys: [key] }).expect(200);
    await role("owes", "viewer");
    await confirm("owes", id).expect(403);
    await role("owes", "member");
    await role("clerk", "viewer");
    expect((await confirm("owes", id).expect(409)).body.code).toBe("COVER_PROPOSER_ACCESS_ENDED");
    await role("clerk", "member");
    await call("admin", "patch", `/users/${user.paid}/status`, { isActive: false }).expect(200);
    expect((await confirm("owes", id).expect(409)).body.code).toBe("COVER_PARTY_CANNOT_CONFIRM");
    await call("admin", "patch", `/users/${user.paid}/status`, { isActive: true }).expect(200);
    token.paid = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: "paid_fixture", password: PASSWORD }).expect(200)).body.accessToken;
    expect(await figures()).toEqual(before);
    await close("admin", id, "cancel").expect(200);
  });

  it("asks again when the bill it is about has changed, and takes no bill from elsewhere", async () => {
    const bill = (await call("clerk", "post", "/expenses", { name: "Fixture bill", groupId: group, dueDate: `${period}-10`, finalAmountMinor: "100000" }).expect(201)).body;
    const own = (await call("clerk", "get", "/groups").expect(200)).body.items.find((g: { type: string }) => g.type === "PRIVATE").id;
    const hidden = (await call("clerk", "post", "/expenses", { name: "Private fixture", groupId: own, dueDate: `${period}-10`, finalAmountMinor: "1000" }).expect(201)).body.id;
    for (const as of ["clerk", "owes"] as const) expect((await propose(as, { expenseId: hidden }).expect(400)).body.code).toBe("COVER_EXPENSE_INVALID");
    const { id } = (await propose("clerk", { expenseId: bill.id }).expect(201)).body;
    await confirm("paid", id).expect(200);
    await call("clerk", "patch", `/expenses/${bill.id}`, { version: bill.version, finalAmountMinor: "200000" }).expect(200);
    const owed = await debt();
    expect((await confirm("owes", id).expect(409)).body.code).toBe("COVER_CHANGED");
    expect((await call("owes", "get", `/contributions/coverage/proposals?groupId=${group}`).expect(200)).body.items[0]).toMatchObject({ id, version: 2, confirmedBy: [] });
    expect(await debt()).toBe(owed);
    await confirm("owes", id, 2).expect(200);
    await confirm("paid", id, 2).expect(200);
    expect(await debt()).toBe(owed + 50000);
  });

  it("repays, takes back and verifies like any other cover", async () => {
    const owed = await debt();
    const { id } = (await propose().expect(201)).body;
    // A repayment meanwhile concerns the earlier debt, not the proposal.
    await call("paid", "post", "/settlements", { groupId: group, periodKey: period, fromParticipantId: who.owes, toParticipantId: who.paid, amountMinor: "20000", settlementDate: `${period}-20` }).expect(201);
    expect(await debt()).toBe(owed - 20000);
    await confirm("owes", id).expect(200);
    await confirm("paid", id).expect(200);
    expect(await debt()).toBe(owed + 30000);
    // Taking it back needs both again. The whole of it is in cover-reversals.spec.ts.
    const back = (await call("owes", "post", `/contributions/coverage/${id}/reverse`, { reason: "Fixture mistake" }).expect(200)).body;
    expect(await debt()).toBe(owed + 30000);
    await confirm("paid", back.id).expect(200);
    expect(await debt()).toBe(owed - 20000);
    const report = checkFinancialIntegrity(resolve(ctx.dbPath));
    expect(report.violations).toMatchObject({ coversWithoutConfirmation: 0 });
    // The verifier notices a cover whose confirmation is missing.
    await ctx.prisma.coverProposal.update({ where: { id }, data: { forConfirmedAt: null } });
    expect(checkFinancialIntegrity(resolve(ctx.dbPath)).violations.coversWithoutConfirmation).toBe(1);
    await ctx.prisma.coverProposal.update({ where: { id }, data: { forConfirmedAt: new Date() } });
  });

  it("never posts in a month that closed meanwhile, and asks both again in the open month", async () => {
    const { id } = (await propose().expect(201)).body;
    await confirm("paid", id).expect(200);
    const closedMonth = period;
    const checklist = (await call("admin", "get", `/periods/${period}/close-checklist`).expect(200)).body;
    expect(checklist.warnings.map((w: { code: string }) => w.code)).toContain("PENDING_COVER");
    await call("admin", "post", `/periods/${period}/close`, { acknowledgeWarnings: true }).expect(200);
    const statement = (await ctx.prisma.periodRevision.findFirstOrThrow({ where: { period: { periodKey: closedMonth } } })).snapshotJson;
    period = nextPeriodKey(period);
    await call("admin", "post", "/periods/open", { periodKey: period }).expect(201);
    const before = await figures();

    expect((await confirm("owes", id).expect(409)).body.code).toBe("COVER_PERIOD_CLOSED");
    expect((await call("owes", "get", `/contributions/coverage/proposals?groupId=${group}`).expect(200)).body.items[0]).toMatchObject({ periodClosed: true, canConfirm: false, canReject: true });
    const move = (body: object) => call("clerk", "patch", `/contributions/coverage/proposals/${id}`, body);
    await move({ version: 1, amountMinor: "50000" }).expect(409);
    const moved = (await move({ version: 1, periodKey: period }).expect(200)).body;
    expect(moved).toMatchObject({ periodKey: period, originalPeriodKey: closedMonth, confirmedBy: [], version: 2 });
    // The earlier confirmation was for the closed month and does not carry over.
    await confirm("owes", id, 2).expect(200);
    expect(await figures()).toEqual(before);
    const owed = await debt();
    await confirm("paid", id, 2).expect(200);
    expect(await debt()).toBe(owed + 50000);
    expect((await ctx.prisma.coverageAttribution.findUniqueOrThrow({ where: { id } })).periodKey).toBe(period);
    expect((await ctx.prisma.periodRevision.findFirstOrThrow({ where: { period: { periodKey: closedMonth } } })).snapshotJson).toBe(statement);
    expect(checkFinancialIntegrity(resolve(ctx.dbPath)).ok).toBe(true);
  }, 30000);
});
