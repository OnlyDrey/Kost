/** Corrections of closed months follow the stored shares, whatever the number of participants. */
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("corrections of uneven shares", () => {
  let ctx: TestContext;
  let token = "";
  const people: string[] = [];
  const call = (method: "get" | "post", path: string, body?: object) => {
    const req = request(ctx.app.getHttpServer())[method](`/api/v1${path}`).set("Authorization", `Bearer ${token}`);
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Shares fixture", adminDisplayName: "Synthetic Admin", adminUsername: "admin_fixture",
      adminPassword: "Synthetic-only-passphrase-2026", initialPeriodKey: "2026-12",
    }).expect(201);
    token = init.body.accessToken;
    people.push(init.body.user.participantId);
    for (let i = 1; i < 7; i++) people.push((await call("post", "/participants", { displayName: `Synthetic ${i}` }).expect(201)).body.id);
  }, 60000);
  afterAll(async () => ctx.cleanup());

  it.each([[3, "EQUAL", 10000n], [6, "EQUAL", 100001n], [7, "EQUAL", 99999n], [3, "WEIGHT", 123457n], [3, "EQUAL", -10000n]] as const)(
    "splits a correction between %i participants by %s", async (count, method, amount) => {
      const members = people.slice(0, count);
      const group = (await call("post", "/groups", { name: `Group ${count} ${method} ${amount}`, type: "SHARED", memberParticipantIds: members }).expect(201)).body.id;
      const rule = (await call("post", "/allocation-rules", {
        name: `Rule ${count} ${method} ${amount}`, method, groupId: group,
        members: members.map((participantId, index) => ({ participantId, ...(method === "WEIGHT" ? { weight: String(index + 2) } : {}) })),
      }).expect(201)).body.id;
      const bill = await call("post", "/expenses", { name: "Synthetic bill", groupId: group, allocationRuleId: rule, dueDate: "2026-12-10", finalAmountMinor: (amount < 0n ? -amount : amount).toString() }).expect(201);
      if (amount < 0n) {
        // A refund carries negative shares.
        await ctx.prisma.expense.update({ where: { id: bill.body.id }, data: { finalAmountMinor: amount } });
        for (const row of await ctx.prisma.expenseAllocation.findMany({ where: { expenseId: bill.body.id } })) {
          await ctx.prisma.expenseAllocation.update({ where: { id: row.id }, data: { shareMinor: -row.shareMinor } });
        }
      }
      const shares = await ctx.prisma.expenseAllocation.findMany({ where: { expenseId: bill.body.id } });
      expect(shares).toHaveLength(count);
      await ctx.prisma.period.updateMany({ where: { periodKey: "2026-12" }, data: { status: "CLOSED" } });
      const active = await ctx.prisma.period.upsert({
        where: { householdId_periodKey: { householdId: (await ctx.prisma.household.findFirstOrThrow()).id, periodKey: "2027-01" } },
        create: { householdId: (await ctx.prisma.household.findFirstOrThrow()).id, periodKey: "2027-01", status: "OPEN" }, update: {},
      });
      for (const delta of [100n, -100n, 1n, 10007n]) {
        const made = await call("post", "/periods/2026-12/corrections", { referenceType: "EXPENSE", referenceId: bill.body.id, deltaMinor: delta.toString(), description: "Synthetic", reason: "Synthetic correction" });
        expect(made.status, JSON.stringify(made.body)).toBe(201);
        const stored = await ctx.prisma.periodCorrection.findUniqueOrThrow({ where: { id: made.body.correction.id } });
        expect(stored.targetActivePeriodId).toBe(active.id);
        const split = made.body.allocatedShares as Array<{ participantId: string; deltaMinor: string }>;
        expect(split.map((s) => s.participantId).sort()).toEqual([...members].sort());
        expect(split.reduce((sum, s) => sum + BigInt(s.deltaMinor), 0n)).toBe(delta);
        // Nobody is more than one minor unit away from the exact share.
        for (const part of split) {
          const own = shares.find((s) => s.participantId === part.participantId)!.shareMinor;
          const off = BigInt(part.deltaMinor) * amount - delta * own;
          expect((off < 0n ? -off : off) <= (amount < 0n ? -amount : amount), `${part.deltaMinor} of ${delta}`).toBe(true);
        }
      }
      await ctx.prisma.period.updateMany({ where: { periodKey: "2027-01" }, data: { status: "FROZEN" } });
      await ctx.prisma.period.updateMany({ where: { periodKey: "2026-12" }, data: { status: "OPEN" } });
      await ctx.prisma.periodCorrection.deleteMany({});
      await ctx.prisma.period.delete({ where: { id: active.id } });
    });
});
