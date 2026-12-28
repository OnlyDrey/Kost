/**
 * Taking a cover back (PD-IPA-16): it stands until both people have confirmed, and is taken back once.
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
type Proposal = { id: string; version: number; status: string; confirmedBy: string[]; problem: string | null; effect: Record<string, unknown> | null };

describe("taking a cover back", () => {
  let ctx: TestContext; let period = "2026-12"; let group = "";
  const token = {} as Record<Who, string>; const who = {} as Record<Who, string>; const user = {} as Record<Who, string>;
  const call = (as: Who, method: "get" | "post" | "patch" | "put" | "delete", path: string, body?: object) =>
    request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  /** Everything a pending reversal must leave alone. */
  const figures = async (month = period) => {
    const { participantBalances, peerDebts, settlementCredits, settlementSuggestions, unmatchedFundingMinor } = (await call("admin", "get", `/groups/${group}/reconciliation?periodKey=${month}`).expect(200)).body;
    return { participantBalances, peerDebts, settlementCredits, settlementSuggestions, unmatchedFundingMinor };
  };
  /** What "owes" owes "paid", and has to their credit there. Negative amounts go the other way. */
  const position = async () => {
    const { peerDebts, settlementCredits } = await figures() as { peerDebts: Array<Record<string, string>>; settlementCredits: Array<Record<string, string>> };
    const sum = (rows: Array<Record<string, string>>, a: string, b: string) => rows.reduce((n, row) => n + (row[a] === who.owes && row[b] === who.paid ? 1 : row[a] === who.paid && row[b] === who.owes ? -1 : 0) * Number(row.amountMinor), 0);
    return { debt: sum(peerDebts, "fromParticipantId", "toParticipantId"), credit: sum(settlementCredits, "participantId", "withParticipantId") };
  };
  const balance = async (as: Who) => Number((await figures()).participantBalances.find((b: { participantId: string }) => b.participantId === who[as])?.closingBalanceMinor ?? 0);
  /** A cover recorded at once by the one who paid. */
  const cover = async (amount = 50000, extra: object = {}) => (await call("paid", "post", "/contributions/coverage", {
    groupId: group, periodKey: period, coveredByParticipantId: who.paid, coveredForParticipantId: who.owes, amountMinor: String(amount), reason: "Fixture cover", ...extra,
  }).expect(201)).body as { id: string; status: string };
  const reverse = (as: Who, id: string) => call(as, "post", `/contributions/coverage/${id}/reverse`, { reason: "Fixture mistake" });
  const propose = async (as: Who, id: string) => (await reverse(as, id).expect(200)).body as Proposal;
  const confirm = (as: Who, id: string, version = 1) => call(as, "post", `/contributions/coverage/proposals/${id}/confirm`, { version });
  const close = (as: Who, id: string, how: "reject" | "cancel") => call(as, "post", `/contributions/coverage/proposals/${id}/${how}`, {});
  const change = (as: Who, id: string, body: object) => call(as, "patch", `/contributions/coverage/proposals/${id}`, body);
  const list = async (as: Who = "paid") => (await call(as, "get", `/contributions/coverage/proposals?groupId=${group}`).expect(200)).body as { items: Proposal[]; closedReversals: Proposal[] };
  const reversals = (id: string) => ctx.prisma.coverageAttribution.count({ where: { id: { startsWith: `${id}:` } } });
  const settle = async (from: Who, to: Who, amount: number) => (await call(from, "post", "/settlements", { groupId: group, periodKey: period, fromParticipantId: who[from], toParticipantId: who[to], amountMinor: String(amount), settlementDate: `${period}-20` }).expect(201)).body.id as string;
  /** The receiver records it, so it counts at once. */
  const repay = (from: Who, to: Who, amount: number) => call(to, "post", "/settlements", { groupId: group, periodKey: period, fromParticipantId: who[from], toParticipantId: who[to], amountMinor: String(amount), settlementDate: `${period}-20` }).expect(201);
  const role = (as: Who, key: string) => call("admin", "put", `/users/${user[as]}/roles`, { roleIdsOrKeys: [key] }).expect(200);
  const integrity = () => checkFinancialIntegrity(resolve(ctx.dbPath));
  const signIn = async (as: Who) => { token[as] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: `${as}_fixture`, password: PASSWORD }).expect(200)).body.accessToken; };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Reversal fixture", adminDisplayName: "Fixture admin", adminUsername: "admin_fixture", adminPassword: PASSWORD, initialPeriodKey: period,
    }).expect(201);
    token.admin = init.body.accessToken; who.admin = init.body.user.participantId; user.admin = init.body.user.id; group = init.body.sharedGroupId;
    for (const name of ["paid", "owes", "clerk", "viewer"] as const) {
      const made = await call("admin", "post", "/users", { displayName: `Fixture ${name}`, username: `${name}_fixture`, roleKeyOrId: name === "viewer" ? "viewer" : "member" }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      who[name] = made.body.participantId; user[name] = made.body.id;
      await signIn(name);
    }
    await ctx.prisma.groupMembership.deleteMany({ where: { groupId: group, participantId: { not: who.admin } } });
    for (const name of ["paid", "owes", "clerk", "viewer"] as const) await call("admin", "post", `/groups/${group}/members`, { participantId: who[name] }).expect(201);
  }, 60000);
  afterAll(() => ctx.cleanup());
  beforeEach(() => clearRequestLimit(ctx));

  it("changes nothing while it waits, and says what it would do and for whom", async () => {
    const { id } = await cover();
    const before = await figures(); const count = await ctx.prisma.coverageAttribution.count();
    // One of the two asks, which is their own yes and nobody else's.
    const asked = await propose("owes", id);
    expect(asked).toMatchObject({
      status: "PENDING", confirmedBy: [who.owes], canConfirm: false, canCancel: true, problem: null,
      reverses: { coverId: id, periodKey: period, coveredByParticipantId: who.paid, coveredForParticipantId: who.owes, amountMinor: "50000" },
      effect: { debtBeforeMinor: "50000", debtAfterMinor: "0", creditBeforeMinor: "0", creditAfterMinor: "0", movesBalances: true },
    });
    expect((await confirm("owes", asked.id).expect(200)).body.status).toBe("PENDING");
    expect(await figures()).toEqual(before);
    expect(await ctx.prisma.coverageAttribution.count()).toBe(count);
    const listed = (await call("paid", "get", `/contributions/coverage?groupId=${group}`).expect(200)).body.items;
    expect(listed.find((row: { id: string }) => row.id === id).isReversed).toBe(false);
    // Asking again, whoever does, gives the same question and no answer to it.
    for (const as of ["owes", "paid", "clerk"] as const) expect(await propose(as, id)).toMatchObject({ id: asked.id, confirmedBy: [who.owes] });
    expect(await ctx.prisma.notification.count({ where: { userId: user.paid, titleKey: "notifications.coverReversalProposed" } })).toBe(1);
    expect((await confirm("paid", asked.id).expect(200)).body.status).toBe("CONFIRMED");
    expect(await position()).toEqual({ debt: 0, credit: 0 });
  });

  it.each([["paid", "owes"], ["owes", "paid"]] as const)("takes it back once when %s confirms before %s", async (first, second) => {
    const { id } = await cover();
    const before = await figures(); const [paid, owes] = [await balance("paid"), await balance("owes")];
    // Neither a third person nor an administrator says yes for anybody.
    const asked = await propose(first === "paid" ? "clerk" : "admin", id);
    expect(asked.confirmedBy).toEqual([]);
    for (const other of ["clerk", "admin"] as const) {
      expect((await confirm(other, asked.id).expect(403)).body.code).toBe("COVER_CONFIRMATION_REQUIRED");
      expect((await close(other, asked.id, "reject").expect(403)).body.code).toBe("COVER_CONFIRMATION_REQUIRED");
    }
    await confirm("viewer", asked.id).expect(403);
    expect((await confirm(first, asked.id).expect(200)).body).toMatchObject({ status: "PENDING", confirmedBy: [who[first]] });
    expect((await confirm(first, asked.id).expect(200)).body.status).toBe("PENDING");
    expect(await figures()).toEqual(before);
    expect((await confirm(second, asked.id).expect(200)).body.status).toBe("CONFIRMED");
    expect([await balance("paid"), await balance("owes"), await position()]).toEqual([paid + 50000, owes - 50000, { debt: 0, credit: 0 }]);
    // Repeated answers, and a new request, do nothing more.
    expect((await confirm(second, asked.id).expect(200)).body.status).toBe("CONFIRMED");
    expect((await reverse(first, id).expect(409)).body.code).toBe("COVER_ALREADY_REVERSED");
    expect(await reversals(id)).toBe(1);
    // The cover stands in the records, linked to what took it back.
    const [original, taken] = [await ctx.prisma.coverageAttribution.findUniqueOrThrow({ where: { id } }), await ctx.prisma.coverageAttribution.findUniqueOrThrow({ where: { id: `${id}:reversed` } })];
    expect([original.amountMinor, taken.amountMinor, taken.coveredByParticipantId, taken.coveredForParticipantId]).toEqual([50000n, 50000n, who.owes, who.paid]);
    const trail = (await ctx.prisma.auditEvent.findMany({ where: { entityId: { in: [id, asked.id] } } })).map((e) => `${e.entityType}:${e.action}`);
    expect(trail).toEqual(expect.arrayContaining(["coverage_attribution:CREATE", "cover_proposal:PROPOSE_REVERSAL", "cover_proposal:CONFIRM", "coverage_attribution:REVERSE"]));
    expect((await list()).closedReversals[0]).toMatchObject({ id: asked.id, status: "CONFIRMED", effect: null });
  });

  it("takes it back once however many ask and answer at the same time", async () => {
    const { id } = await cover();
    const asked = await Promise.all((["paid", "owes", "clerk", "paid"] as const).map((as) => reverse(as, id)));
    expect(asked.map((a) => a.status)).toEqual([200, 200, 200, 200]);
    expect(new Set(asked.map((a) => a.body.id)).size).toBe(1);
    const answers = await Promise.all((["paid", "owes", "paid", "owes"] as const).map((as) => confirm(as, asked[0]!.body.id)));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);
    expect(await reversals(id)).toBe(1);
    expect(await position()).toEqual({ debt: 0, credit: 0 });
  });

  it("ends with a rejection or a withdrawal, and can be asked again", async () => {
    const { id } = await cover();
    const before = await figures();
    const rejected = await propose("owes", id);
    expect((await close("paid", rejected.id, "reject").expect(200)).body.status).toBe("REJECTED");
    expect((await confirm("paid", rejected.id).expect(409)).body.code).toBe("COVER_PROPOSAL_CLOSED");
    const cancelled = await propose("owes", id);
    expect(cancelled.id).not.toBe(rejected.id);
    await close("clerk", cancelled.id, "cancel").expect(403);
    expect((await close("owes", cancelled.id, "cancel").expect(200)).body.status).toBe("CANCELLED");
    await confirm("paid", cancelled.id).expect(409);
    expect(await figures()).toEqual(before);
    expect((await list()).items).toEqual([]);
    expect((await list()).closedReversals.slice(0, 2).map((p) => p.status).sort()).toEqual(["CANCELLED", "REJECTED"]);
    const done = await propose("owes", id);
    await confirm("paid", done.id).expect(200);
    expect(integrity().violations.reversalsWithoutConfirmation).toBe(0);
  });

  it("takes back the whole cover or nothing, and asks both again after a change", async () => {
    const { id } = await cover();
    const asked = await propose("clerk", id);
    await confirm("paid", asked.id).expect(200);
    for (const body of [{ amountMinor: "1" }, { coveredByParticipantId: who.clerk }, { coveredForParticipantId: who.clerk }, { expenseId: "x" }]) {
      expect((await change("clerk", asked.id, { version: 1, ...body }).expect(409)).body.code).toBe("COVER_REVERSAL_FIXED");
    }
    await change("paid", asked.id, { version: 1, reason: "Not mine to change" }).expect(403);
    expect((await change("clerk", asked.id, { version: 1, reason: "Another reason" }).expect(200)).body).toMatchObject({ version: 2, confirmedBy: [], reason: "Another reason" });
    expect((await confirm("owes", asked.id, 1).expect(409)).body.code).toBe("VERSION_CONFLICT");
    await confirm("owes", asked.id, 2).expect(200);
    expect(await position()).toEqual({ debt: 50000, credit: 0 });
    await confirm("paid", asked.id, 2).expect(200);
    expect(await position()).toEqual({ debt: 0, credit: 0 });
  });

  it.each([["in part", 20000], ["in full", 50000]] as const)("turns what was repaid %s into a credit that both have seen first", async (_, repaid) => {
    const { id } = await cover();
    await repay("owes", "paid", repaid);
    const asked = await propose("paid", id);
    expect(asked.effect).toMatchObject({ debtBeforeMinor: String(50000 - repaid), debtAfterMinor: "0", creditBeforeMinor: "0", creditAfterMinor: String(repaid) });
    await confirm("owes", asked.id).expect(200);
    expect(await position()).toEqual({ debt: 0, credit: repaid });
    // Paid back, nothing is left.
    await repay("paid", "owes", repaid);
    expect(await position()).toEqual({ debt: 0, credit: 0 });
  });

  it("asks both again when a repayment, a credit or another cover changes what is between them", async () => {
    const { id } = await cover();
    let asked = await propose("paid", id);
    const events: Array<[() => Promise<unknown>, object]> = [
      [() => repay("owes", "paid", 60000), { debtBeforeMinor: "0", creditBeforeMinor: "10000", creditAfterMinor: "60000" }],
      [() => cover(15000), { debtBeforeMinor: "5000", creditBeforeMinor: "0", debtAfterMinor: "0", creditAfterMinor: "45000" }],
    ];
    for (const [happen, effect] of events) {
      await happen();
      const now = await figures();
      expect((await confirm("owes", asked.id, asked.version).expect(409)).body.code).toBe("COVER_REVERSAL_CHANGED");
      expect(await figures()).toEqual(now);
      asked = (await list()).items[0]!;
      expect(asked).toMatchObject({ confirmedBy: [], effect });
      await confirm("paid", asked.id, asked.version).expect(200);
    }
    await confirm("owes", asked.id, asked.version).expect(200);
    expect(await position()).toEqual({ debt: 0, credit: 45000 });
    await repay("paid", "owes", 45000);
    expect(await position()).toEqual({ debt: 0, credit: 0 });
  });

  it("waits for a repayment that its receiver has not answered", async () => {
    const { id } = await cover();
    const asked = await propose("paid", id);
    const pending = await settle("owes", "paid", 50000);
    expect((await confirm("owes", asked.id).expect(409)).body.code).toBe("COVER_SETTLEMENT_PENDING");
    expect((await list()).items[0]).toMatchObject({ id: asked.id, problem: "COVER_SETTLEMENT_PENDING", canConfirm: false, canReject: true, effect: null });
    await close("paid", asked.id, "cancel").expect(200);
    expect((await reverse("paid", id).expect(409)).body.code).toBe("COVER_SETTLEMENT_PENDING");
    await call("paid", "post", `/settlements/${pending}/reject`, { reason: "Never arrived" }).expect((r) => expect(r.status).toBeLessThan(300));
    const again = await propose("paid", id);
    await confirm("owes", again.id).expect(200);
    expect(await position()).toEqual({ debt: 0, credit: 0 });
  });

  it("offers no way around: not through another cover, another endpoint or the reversal itself", async () => {
    const { id } = await cover();
    const before = await figures();
    // The same thing as an opposite cover, by either of the two, in one piece or in small ones.
    for (const [as, amount] of [["owes", "50000"], ["owes", "1"], ["paid", "50000"]] as const) {
      const opposite = (await call(as, "post", "/contributions/coverage", { groupId: group, periodKey: period, coveredByParticipantId: who.owes, coveredForParticipantId: who.paid, amountMinor: amount }).expect(201)).body as Proposal;
      expect(opposite).toMatchObject({ status: "PENDING", confirmedBy: [who[as]] });
      await confirm(as, opposite.id).expect(200);
      expect(await figures()).toEqual(before);
      await close(as, opposite.id, "cancel").expect(200);
    }
    for (const as of ["owes", "paid", "clerk", "admin"] as const) {
      await call(as, "post", `/contributions/${id}/reverse`, { reason: "Wrong endpoint" }).expect(404);
      await call(as, "delete", `/contributions/coverage/${id}`).expect(404);
      await call(as, "patch", `/contributions/coverage/${id}`, { amountMinor: "1" }).expect(404);
      await confirm(as, id).expect(404);
      await call(as, "post", "/transaction-corrections", { type: "SETTLEMENT", transactionId: id, correctedAmountMinor: "1", expectedCurrentAmountMinor: "50000", reason: "Bypass", idempotencyKey: `bypass-${as}` })
        .expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    }
    // The one who owes cannot confirm their own repayment either.
    const claimed = await settle("owes", "paid", 50000);
    await call("owes", "post", `/settlements/${claimed}/confirm`, {}).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    expect(await figures()).toEqual(before);
    await call("paid", "post", `/settlements/${claimed}/reject`, { reason: "Not paid" }).expect((r) => expect(r.status).toBeLessThan(300));
    const asked = await propose("owes", id);
    await confirm("paid", asked.id).expect(200);
    await reverse("paid", `${id}:reversed`).expect(404);
    // With no debt between them a cover the other way is an ordinary one.
    const ordinary = (await call("owes", "post", "/contributions/coverage", { groupId: group, periodKey: period, coveredByParticipantId: who.owes, coveredForParticipantId: who.paid, amountMinor: "100" }).expect(201)).body;
    expect(ordinary.status).toBe("CONFIRMED");
    await confirm("owes", (await propose("paid", ordinary.id)).id).expect(200);
    expect(await position()).toEqual({ debt: 0, credit: 0 });
  });

  it("gives a repeated request its first answer, also when the debt has changed since", async () => {
    const sent = () => call("owes", "post", "/contributions/coverage").set("Idempotency-Key", "opposite-key")
      .send({ groupId: group, periodKey: period, coveredByParticipantId: who.owes, coveredForParticipantId: who.paid, amountMinor: "100" }).expect(201);
    const first = (await sent()).body;
    expect(first.status).toBe("CONFIRMED");
    const { id } = await cover(50000).catch(() => ({ id: "" }));
    // The other's cover against this small debt waits; with it confirmed the debt turns around.
    if ((await ctx.prisma.coverProposal.count({ where: { id } }))) await confirm("owes", id).expect(200);
    expect((await sent()).body).toMatchObject({ id: first.id, status: "CONFIRMED" });
    for (const coverId of [id, first.id]) {
      const asked = await propose("paid", coverId);
      await confirm("owes", asked.id).expect(200);
    }
    expect(await position()).toEqual({ debt: 0, credit: 0 });
  });

  it("is no longer valid when somebody it depends on has lost access, also a former member", async () => {
    const { id } = await cover();
    const before = await figures();
    let asked = await propose("clerk", id);
    await confirm("paid", asked.id).expect(200);
    await role("clerk", "viewer");
    expect((await list()).items[0]).toMatchObject({ problem: "COVER_PROPOSER_ACCESS_ENDED", canConfirm: false });
    expect((await confirm("owes", asked.id).expect(409)).body.code).toBe("COVER_PROPOSER_ACCESS_ENDED");
    expect((await list()).closedReversals[0]).toMatchObject({ id: asked.id, status: "INVALID", closedReason: "COVER_PROPOSER_ACCESS_ENDED" });
    await role("clerk", "member");
    // Access given back does not revive it.
    expect((await confirm("owes", asked.id).expect(409)).body.code).toBe("COVER_PROPOSAL_CLOSED");

    asked = await propose("paid", id);
    await role("owes", "viewer");
    await confirm("owes", asked.id).expect(403);
    await role("owes", "member");
    await call("admin", "post", `/groups/${group}/members`, { participantId: who.owes, status: "INACTIVE" }).expect(201);
    // Somebody who has left can neither answer nor be answered for.
    await confirm("owes", asked.id).expect(404);
    expect((await list()).items[0]).toMatchObject({ problem: "COVER_PARTY_CANNOT_CONFIRM" });
    await close("paid", asked.id, "cancel").expect(200);
    for (const as of ["paid", "admin"] as const) expect((await reverse(as, id).expect(409)).body.code).toBe("COVER_PARTY_CANNOT_CONFIRM");
    await reverse("owes", id).expect((r) => expect(r.status).toBeGreaterThanOrEqual(403));
    await call("admin", "post", `/groups/${group}/members`, { participantId: who.owes, status: "ACTIVE" }).expect(201);
    expect(await figures()).toEqual(before);
    expect(await reversals(id)).toBe(0);
  });

  it("corrects a closed month in the open one, by those who may, and leaves the closed statement alone", async () => {
    const closing = await cover(30000);
    const waiting = await propose("admin", closing.id);
    await confirm("paid", waiting.id).expect(200);
    const month = period;
    const checklist = (await call("admin", "get", `/periods/${month}/close-checklist`).expect(200)).body;
    expect(checklist.warnings.find((w: { entityId: string }) => w.entityId === waiting.id)?.message).toMatch(/Taking back the cover by Fixture paid for Fixture owes/);
    await call("admin", "post", `/periods/${month}/close`, { acknowledgeWarnings: true }).expect(200);
    const statement = async () => (await ctx.prisma.periodRevision.findFirstOrThrow({ where: { period: { periodKey: month } } })).snapshotJson;
    const report = async () => (await call("admin", "get", `/groups/${group}/reconciliation?periodKey=${month}`).expect(200)).body;
    const [closedStatement, closedReport] = [await statement(), await report()];
    period = nextPeriodKey(period);
    await call("admin", "post", "/periods/open", { periodKey: period }).expect(201);

    // The confirmation given in the closed month does not count in the next one.
    expect((await confirm("owes", waiting.id).expect(409)).body.code).toBe("COVER_PERIOD_CLOSED");
    // Correcting a closed month needs the right to it, also for the two themselves.
    const denied = (await call("admin", "post", "/access/grants", { userId: user.paid, module: "periods", action: "write", effect: "DENY" }).expect(201)).body.id as string;
    await reverse("paid", closing.id).expect(403);
    await call("admin", "delete", `/access/grants/${denied}`).expect((r) => expect(r.status).toBeLessThan(300));
    const moved = (await change("admin", waiting.id, { version: 1, periodKey: period }).expect(200)).body;
    expect(moved).toMatchObject({ version: 2, periodKey: period, originalPeriodKey: month, confirmedBy: [] });
    const before = await position();
    await confirm("owes", waiting.id, 2).expect(200);
    expect(await position()).toEqual(before);
    await confirm("paid", waiting.id, 2).expect(200);
    expect(await position()).toEqual({ ...before, debt: before.debt - 30000 });
    expect((await ctx.prisma.coverageAttribution.findUniqueOrThrow({ where: { id: `${closing.id}:reversed` } })).periodKey).toBe(period);
    expect([await statement(), await report()]).toEqual([closedStatement, closedReport]);
    // The groups' totals agree with the sum of the people in them.
    const sum = (rows: Array<{ closingBalanceMinor: string }>) => rows.reduce((n, row) => n + BigInt(row.closingBalanceMinor), 0n);
    expect(sum((await figures()).participantBalances)).toBe(sum(closedReport.participantBalances));
    expect(integrity()).toMatchObject({ ok: true, violations: { reversalsWithoutConfirmation: 0, coversWithoutConfirmation: 0 } });
  }, 30000);

  it("shows the verifier a reversal that somebody made without the other, or that takes back something else", async () => {
    const found = () => integrity().violations.reversalsWithoutConfirmation;
    const { id } = await cover(700);
    const original = await ctx.prisma.coverageAttribution.findUniqueOrThrow({ where: { id } });
    const planted = await ctx.prisma.coverageAttribution.create({ data: { ...original, id: `${id}:reversed`, coveredByParticipantId: who.owes!, coveredForParticipantId: who.paid!, createdAt: new Date() } });
    expect(found()).toBe(1);
    // One from before both had to confirm is left as it is.
    await ctx.prisma.coverageAttribution.update({ where: { id: planted.id }, data: { createdAt: new Date("2026-01-01T00:00:00Z") } });
    expect(found()).toBe(0);
    await ctx.prisma.coverageAttribution.update({ where: { id: planted.id }, data: { amountMinor: 699n } });
    expect(found()).toBe(1);
    await ctx.prisma.coverageAttribution.delete({ where: { id: planted.id } });
    const asked = await propose("paid", id);
    await confirm("owes", asked.id).expect(200);
    expect(found()).toBe(0);
    await ctx.prisma.coverProposal.update({ where: { id: asked.id }, data: { byConfirmedAt: null } });
    expect(found()).toBe(1);
  });
});
