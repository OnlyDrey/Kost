/** History is read a part at a time, and its pages stay complete and private however long it is. */
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mayReadAuditEvent, SCAN_BATCH } from "../src/modules/audit/audit.controller";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
const EVENTS = 6_000;

describe("history pages", () => {
  let ctx: TestContext;
  let token = "";
  let scope: Parameters<typeof mayReadAuditEvent>[1];
  const page = async (query: string) => (await request(ctx.app.getHttpServer()).get(`/api/v1/audit?${query}`).set("Authorization", `Bearer ${token}`).expect(200)).body;

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "History fixture", adminDisplayName: "Fixture A", adminUsername: "a_fixture", adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
    token = init.body.accessToken;
    const { householdId, id: participantId } = await ctx.prisma.participant.findFirstOrThrow();
    scope = { userId: init.body.user.id, isAdmin: true, groups: new Set(), participants: new Set([participantId]) };
    // Every third event is another person's private one, and many share a moment.
    const start = Date.UTC(2026, 10, 1);
    await ctx.prisma.auditEvent.createMany({
      data: Array.from({ length: EVENTS }, (_, n) => ({
        householdId, actorName: "Fixture B", module: n % 3 === 0 ? "salaries" : "settings", entityType: "fixture", entityId: `e${n}`, action: "UPDATE", subject: `Event ${n}`,
        afterJson: JSON.stringify({ note: "x".repeat(400) }), metadataJson: JSON.stringify(n % 3 === 0 ? { participantId: "somebody-else" } : {}),
        createdAt: new Date(start + Math.floor(n / 7) * 1000),
      })),
    });
  }, 60_000);
  afterAll(() => ctx.cleanup());

  it("gives the same pages and total as reading everything at once, without private events", async () => {
    const all = await ctx.prisma.auditEvent.findMany({ orderBy: [{ createdAt: "desc" }, { id: "asc" }] });
    const visible = all.filter((event) => mayReadAuditEvent(event, scope, new Map())).map((event) => event.id);
    expect(visible.length).toBeGreaterThan(SCAN_BATCH * 7);
    const pages = Math.ceil(visible.length / 200);
    const seen: string[] = [];
    for (let n = 1; n <= pages; n += 1) {
      const result = await page(`page=${n}&pageSize=200`);
      expect(result.total).toBe(visible.length);
      expect(result.items.length).toBeLessThanOrEqual(200);
      seen.push(...result.items.map((item: { id: string }) => item.id));
    }
    expect(seen).toEqual(visible);
    expect((await page(`page=${pages + 1}&pageSize=200`)).items).toEqual([]);
    expect(await page("module=salaries")).toMatchObject({ total: 0, items: [] });
  }, 60_000);

  it("never asks the database for more than one part of the history", async () => {
    const asked: string[] = [];
    const { prisma } = ctx;
    const original = prisma.auditEvent.findMany.bind(prisma.auditEvent);
    const rows: number[] = [];
    Object.defineProperty(prisma.auditEvent, "findMany", { configurable: true, value: async (args: Parameters<typeof original>[0]) => {
      const found = await original(args);
      asked.push(String(args?.take));
      rows.push(found.length);
      return found;
    } });
    try {
      await page("page=1");
    } finally {
      Object.defineProperty(prisma.auditEvent, "findMany", { configurable: true, value: original });
    }
    expect(asked.length).toBeGreaterThan(EVENTS / SCAN_BATCH);
    expect(new Set(asked)).toEqual(new Set([String(SCAN_BATCH)]));
    expect(Math.max(...rows)).toBeLessThanOrEqual(SCAN_BATCH);
  });
});
