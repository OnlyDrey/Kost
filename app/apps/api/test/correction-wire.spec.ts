import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

// The web adapter against the real API: a mocked response cannot prove the request is accepted.
interface Client {
  loadWorkspace(period: string): Promise<{ data: { expenses: { id: string; name: string }[] } }>;
  createExpenseCorrection(periodKey: string, input: {
    expenseId: string; deltaMinor: number; description: string; reason: string; idempotencyKey: string;
  }): Promise<{ appliedToPeriod: string | null }>;
}

describe("post-close correction through the web adapter", () => {
  let ctx: TestContext;
  let client: Client;
  let expenseId: string;
  const api = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Correction fixture", adminDisplayName: "Fixture Owner", adminUsername: "correction_owner",
        adminPassword: "Synthetic-only-test-password", initialPeriodKey: "2026-12",
      }).expect(201);
    const auth = { Authorization: "Bearer " + init.body.accessToken };
    expenseId = (await api().post("/api/v1/expenses").set(auth).send({
      name: "Synthetic closed bill", groupId: init.body.sharedGroupId, dueDate: "2026-12-05",
      finalAmountMinor: "20000",
    }).expect(201)).body.id;
    await api().post("/api/v1/periods/2026-12/close").set(auth).send({ acknowledgeWarnings: true }).expect(200);
    await api().post("/api/v1/periods/open").set(auth).send({ periodKey: "2027-01" }).expect(201);

    const url = await ctx.app.getUrl();
    const fetchLocal = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, options: RequestInit) => {
      if (new URL(input).origin !== url) throw new Error("Non-fixture request");
      return fetchLocal(input, { ...options, headers: { ...options.headers, ...auth } });
    });
    const modulePath = join(__dirname, "../../web/src/api/real-adapter.ts");
    const adapter: { RealBackendClient: new (base: string) => Client } = await import(modulePath);
    client = new adapter.RealBackendClient(url + "/api/v1");
  });
  afterAll(async () => { vi.unstubAllGlobals(); await ctx?.cleanup(); });

  it("applies the difference to the open month once and leaves the closed bill as it was", async () => {
    const bill = () => ctx.prisma.expense.findUniqueOrThrow({ where: { id: expenseId } });
    const before = await bill();
    expect((await client.loadWorkspace("2026-12")).data.expenses.map(e => e.id)).toContain(expenseId);
    const input = {
      expenseId, deltaMinor: -5000, description: "Credit note", reason: "Supplier refunded",
      idempotencyKey: "correction-wire-1",
    };
    expect(await client.createExpenseCorrection("2026-12", input)).toEqual({ appliedToPeriod: "2027-01" });
    await client.createExpenseCorrection("2026-12", input);

    const corrections = await ctx.prisma.periodCorrection.findMany({ include: { targetPeriod: true } });
    expect(corrections).toHaveLength(1);
    expect(corrections[0]).toMatchObject({ referenceId: expenseId, deltaMinor: -5000n });
    expect(corrections[0]!.targetPeriod?.periodKey).toBe("2027-01");
    expect(await bill()).toEqual(before);
  });
});
