import { readFileSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

interface Vector { name: string; path: string; body: Record<string, unknown> }
const vectors = JSON.parse(readFileSync(join(__dirname, "../../web/src/components/financial-action-vectors.json"), "utf8")) as Vector[];

/** The exact requests the web forms build are accepted by the server, once each. */
describe("web operation forms against the server", () => {
  let ctx: TestContext;
  let token = "";
  const ids: Record<string, string> = {};
  const http = () => request(ctx.app.getHttpServer());
  const post = (path: string, body: object, key?: string) => {
    const call = http().post(`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return (key ? call.set("Idempotency-Key", key) : call).send(body);
  };
  const fill = (text: string) => text.replace(/\{(\w+)\}/g, (_, name: string) => ids[name]!);

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Action fixture", adminDisplayName: "Admin One", adminUsername: "adminone",
      adminPassword: "AdminPassword!2026", initialPeriodKey: "2026-10",
    }).expect(201);
    token = init.body.accessToken;
    ids.me = init.body.user.participantId;
    ids.group = init.body.sharedGroupId;
    ids.other = (await post("/participants", { displayName: "Second" }).expect(201)).body.id;
    await http().patch(`/api/v1/groups/${ids.group}`).set("Authorization", `Bearer ${token}`)
      .send({ version: 1, memberParticipantIds: [ids.me, ids.other] }).expect(200);
    ids.loan = (await post("/loans", {
      name: "Loan", loanType: "OTHER", repaymentModel: "ANNUITY", groupId: ids.group, originalPrincipalMinor: "10000000",
      currentActualBalanceMinor: "10000000", nominalRateBps: 500, startDate: "2026-10-01", remainingMonths: 60, dueDay: 15,
    }).expect(201)).body.id;
    ids.card = (await post("/credit-cards", {
      name: "Card", groupId: ids.group, creditLimitMinor: "500000", carriedDebtMinor: "50000", nominalRateBps: 1500, dueDay: 10,
    }).expect(201)).body.id;
  }, 90_000);
  afterAll(async () => { await ctx?.cleanup(); });

  it.each(vectors)("accepts $name", async ({ name, path, body }) => {
    const res = await post(fill(path), JSON.parse(fill(JSON.stringify(body))) as object, `form-${name}`);
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  });

  it("names only people of the group, and records who created a plan", async () => {
    const outsider = (await post("/participants", { displayName: "Outsider" }).expect(201)).body.id as string;
    const counts = () => Promise.all([
      ctx.prisma.coverageAttribution.count(), ctx.prisma.balanceAdjustment.count(), ctx.prisma.repaymentPlan.count(),
    ]);
    const before = await counts();
    for (const stranger of [outsider, "no-such-participant"]) {
      for (const vector of vectors.filter((row) => ["/contributions/coverage", "/balance-adjustments", "/repayment-plans"].includes(row.path))) {
        ids.stranger = stranger;
        const body = JSON.parse(fill(JSON.stringify(vector.body).replace("{other}", "{stranger}"))) as object;
        const res = await post(vector.path, body);
        expect([res.status, res.body.code], vector.name).toEqual([400, "PARTICIPANT_NOT_IN_GROUP"]);
      }
    }
    expect(await counts()).toEqual(before);
    const plan = await ctx.prisma.repaymentPlan.findFirstOrThrow();
    expect(await ctx.prisma.auditEvent.count({ where: { entityId: plan.id, action: "CREATE" } })).toBe(1);
  });

  it("serves the created plan back to the group", async () => {
    const res = await http().get(`/api/v1/repayment-plans?groupId=${ids.group}`).set("Authorization", `Bearer ${token}`).expect(200);
    expect(res.body.items).toEqual([expect.objectContaining({
      fromParticipantId: ids.other, toParticipantId: ids.me, totalAmountMinor: "90000", monthlyAmountMinor: "30000", startPeriodKey: "2026-10",
    })]);
  });
});
