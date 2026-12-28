/**
 * Covers against a debt the other way, whichever month it lies in (IVR-1, PD-IPA-16): one person can
 * never remove what they owe, also not through a reopened month. Synthetic household.
 */
import { resolve } from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkFinancialIntegrity } from "../src/cli/verify-db";
import { nextPeriodKey } from "../src/domain/dates";
import { activateAccount, clearRequestLimit, createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
type Who = "admin" | "mate" | "clerk";
type Row = Record<string, string>;

describe("covers against a debt in any month", () => {
  let ctx: TestContext; let period = ""; let group = "";
  const token = {} as Record<Who, string>; const who = {} as Record<Who, string>;
  const call = (as: Who, method: "get" | "post" | "patch", path: string, body?: object) => {
    clearRequestLimit(ctx);
    return request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token[as]}`).send(body);
  };
  const figures = async (month = period) => {
    const { participantBalances, peerDebts, settlementCredits } = (await call("admin", "get", `/groups/${group}/reconciliation?periodKey=${month}`).expect(200)).body;
    return { participantBalances, peerDebts, settlementCredits };
  };
  const debts = async () => (await figures()).peerDebts.map((d: Row) => [d.fromParticipantId, d.toParticipantId, Number(d.amountMinor)]);
  const balances = async (month = period) => Object.fromEntries((await figures(month)).participantBalances.map((b: Row) => [b.participantId, Number(b.closingBalanceMinor)]));
  const cover = async (as: Who, by: Who, covered: Who, amount: number, month = period) => (await call(as, "post", "/contributions/coverage", {
    groupId: group, periodKey: month, coveredByParticipantId: who[by], coveredForParticipantId: who[covered], amountMinor: String(amount), reason: "Fixture cover",
  }).expect(201)).body as { id: string; status: string; version: number; confirmedBy: string[] };
  const confirm = (as: Who, id: string, version = 1) => call(as, "post", `/contributions/coverage/proposals/${id}/confirm`, { version });
  /** The receiver records it, so it counts at once. */
  const repay = (from: Who, to: Who, amount: number, month = period) => call(to, "post", "/settlements", {
    groupId: group, periodKey: month, fromParticipantId: who[from], toParticipantId: who[to], amountMinor: String(amount), settlementDate: `${month}-20`,
  }).expect(201);
  const reopen = (month: string) => call("admin", "post", `/periods/${month}/reopen`, { reason: "Synthetic reopening" }).expect(200);
  const close = (month: string) => call("admin", "post", `/periods/${month}/close`, { acknowledgeWarnings: true }).expect(200);
  const next = async () => { await close(period); period = nextPeriodKey(period); await call("admin", "post", "/periods/open", { periodKey: period }).expect(201); };
  const statements = async () => (await ctx.prisma.periodRevision.findMany({ orderBy: [{ createdAt: "asc" }] })).map((r) => [r.id, r.snapshotJson]);
  const covers = () => ctx.prisma.coverageAttribution.count();

  beforeEach(async () => {
    period = "2026-12"; ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Obligation fixture", adminDisplayName: "Fixture admin", adminUsername: "admin_fixture", adminPassword: PASSWORD, initialPeriodKey: period,
    }).expect(201);
    token.admin = init.body.accessToken; who.admin = init.body.user.participantId; group = init.body.sharedGroupId;
    for (const name of ["mate", "clerk"] as const) {
      const made = await call("admin", "post", "/users", { displayName: `Fixture ${name}`, username: `${name}_fixture`, roleKeyOrId: "member" }).expect(201);
      await activateAccount(ctx, made, PASSWORD);
      who[name] = made.body.participantId;
      token[name] = (await request(ctx.app.getHttpServer()).post("/api/v1/auth/login").send({ identifier: `${name}_fixture`, password: PASSWORD }).expect(200)).body.accessToken;
      await call("admin", "post", `/groups/${group}/members`, { participantId: who[name] });
    }
    await next();
  }, 60000);
  afterEach(() => ctx.cleanup());

  // The administrator owes and reopens the month alone; then a member who uses the time it is open.
  it.each([["admin", "mate"], ["mate", "admin"]] as const)("does not let %s remove a later debt to %s through the reopened month", async (debtor, creditor) => {
    await cover(creditor, creditor, debtor, 50000);
    const [before, count] = [await figures(), await covers()];
    await reopen("2026-12");
    const december = await figures("2026-12");
    const opposite = await cover(debtor, debtor, creditor, 50000, "2026-12");
    expect(opposite).toMatchObject({ status: "PENDING", confirmedBy: [who[debtor]] });
    // One small piece at a time is the same thing.
    expect((await cover(debtor, debtor, creditor, 1, "2026-12")).status).toBe("PENDING");
    await confirm(debtor, opposite.id).expect(200);
    await confirm("clerk", opposite.id).expect(403);
    expect([await figures("2026-12"), await covers()]).toEqual([december, count]);
    // The month closes without it, and it is not booked later either.
    await close("2026-12");
    expect([await figures(), await covers()]).toEqual([before, count]);
    expect((await confirm(creditor, opposite.id).expect(409)).body.code).toBe("COVER_PERIOD_CLOSED");
    expect([await figures(), await covers()]).toEqual([before, count]);
    // Moved to the open month it is a new question to both.
    expect((await call(debtor, "patch", `/contributions/coverage/proposals/${opposite.id}`, { version: 1, periodKey: period }).expect(200)).body).toMatchObject({ status: "PENDING", confirmedBy: [who[debtor]] });
    expect(await figures()).toEqual(before);
    await confirm(creditor, opposite.id, 2).expect(200);
    expect(await debts()).toEqual([]);
  });

  it("keeps the reopened month's own debt, also when it was repaid in the later month", async () => {
    await reopen("2026-12"); await cover("mate", "mate", "admin", 30000, "2026-12"); await close("2026-12");
    await repay("admin", "mate", 30000);
    expect(await debts()).toEqual([]);
    await reopen("2026-12");
    expect((await cover("admin", "admin", "mate", 30000, "2026-12")).status).toBe("PENDING");
  });

  it("posts it in the reopened month once both have confirmed, and leaves earlier statements alone", async () => {
    await cover("mate", "mate", "admin", 50000);
    await repay("admin", "mate", 20000);
    const kept = await statements(); const before = await balances();
    await reopen("2026-12");
    const { id } = await cover("admin", "admin", "mate", 50000, "2026-12");
    const answers = await Promise.all([1, 2, 3].map(() => confirm("mate", id)));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await covers()).toBe(2);
    await close("2026-12");
    // What was repaid is a credit; the two balances have moved by the cover and nothing else has.
    expect(await figures()).toMatchObject({ peerDebts: [], settlementCredits: [{ participantId: who.admin, withParticipantId: who.mate, amountMinor: "20000" }] });
    const after = await balances();
    expect([after[who.admin]! - before[who.admin]!, after[who.mate]! - before[who.mate]!]).toEqual([-50000, 50000]);
    expect((await statements()).slice(0, kept.length)).toEqual(kept);
    expect(checkFinancialIntegrity(resolve(ctx.dbPath)).ok).toBe(true);
  });

  it("asks both again when what they owe each other changes in between", async () => {
    await cover("mate", "mate", "admin", 50000);
    const { id } = await cover("admin", "admin", "mate", 50000);
    await repay("admin", "mate", 10000);
    const before = await figures();
    expect((await confirm("mate", id).expect(409)).body.code).toBe("COVER_POSITION_CHANGED");
    expect(await ctx.prisma.coverProposal.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "PENDING", version: 2, byConfirmedAt: null, forConfirmedAt: null });
    expect(await figures()).toEqual(before);
    await confirm("mate", id, 1).expect(409);
    await confirm("mate", id, 2).expect(200);
    expect(await covers()).toBe(1);
    await confirm("admin", id, 2).expect(200);
    expect(await covers()).toBe(2);
  });

  it("asks both again when a debt the other way arises after a third person's proposal", async () => {
    const { id } = await cover("clerk", "admin", "mate", 5000);
    await confirm("admin", id).expect(200);
    await cover("mate", "mate", "admin", 5000);
    expect((await confirm("mate", id).expect(409)).body.code).toBe("COVER_POSITION_CHANGED");
    expect(await covers()).toBe(1);
  });

  it("still records at once what takes nothing from anybody, in the open and in a reopened month", async () => {
    expect((await cover("admin", "admin", "mate", 1000)).status).toBe("CONFIRMED");
    // The same direction adds to the debt, whoever of the two records it.
    expect((await cover("mate", "admin", "mate", 1000)).status).toBe("CONFIRMED");
    await reopen("2026-12");
    expect((await cover("mate", "admin", "mate", 1000, "2026-12")).status).toBe("CONFIRMED");
    // Neither of these two owes the other anything in any month.
    expect((await cover("clerk", "clerk", "mate", 1000, "2026-12")).status).toBe("CONFIRMED");
    await close("2026-12");
    expect((await debts()).sort()).toEqual([[who.mate, who.admin, 3000], [who.mate, who.clerk, 1000]].sort());
  });
});
