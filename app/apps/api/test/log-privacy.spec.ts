import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { RegistersService } from "../src/modules/registers/registers.service";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

/** OPS-09-05: household data must not reach technical logs through failures. */
describe("log privacy", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };

  const api = () => request(ctx.app.getHttpServer());
  /** Everything written to the process streams or console while `work` runs. */
  async function captured(work: () => Promise<unknown>): Promise<string> {
    const lines: string[] = [];
    const keep = (...parts: unknown[]) => { lines.push(parts.map(String).join(" ")); return true; };
    const spies = [
      vi.spyOn(process.stdout, "write").mockImplementation(keep),
      vi.spyOn(process.stderr, "write").mockImplementation(keep),
      ...(["log", "info", "warn", "error"] as const).map(m => vi.spyOn(console, m).mockImplementation(keep)),
    ];
    try { await work(); }
    finally { for (const spy of spies) spy.mockRestore(); }
    return lines.join("\n");
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Log fixture", adminDisplayName: "Fixture Owner", adminUsername: "log_owner",
        adminPassword: "Synthetic-only-test-password", initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
  });
  afterAll(async () => { await ctx?.cleanup(); });

  it("records an unexpected failure without its message or the query string", async () => {
    const failure = new Error("Row for CANARY-person holds 987654321\n    at CANARY-forged-frame");
    const spy = vi.spyOn(ctx.app.get(RegistersService), "list").mockRejectedValueOnce(failure);
    let requestId = "";
    const output = await captured(async () => {
      const response = await api().get("/api/v1/registers/vendors?search=CANARY-query").set(auth).expect(500);
      requestId = response.body.requestId;
      expect(JSON.stringify(response.body)).not.toContain("CANARY");
    });
    spy.mockRestore();
    expect(output).not.toContain("CANARY");
    expect(output).not.toContain("987654321");
    // Still diagnosable: correlation ID, route, error type and code location.
    expect(output).toContain(requestId);
    expect(output).toContain('"path":"/api/v1/registers/vendors"');
    expect(output).toContain("log-privacy.spec.ts");
  });

  it("keeps rejected database arguments out of the client library's own output", async () => {
    const output = await captured(async () => {
      await expect(ctx.prisma.vendor.create({
        data: { householdId: "CANARY-household", name: "CANARY-vendor", unknownField: 1 } as never,
      })).rejects.toThrow();
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    expect(output).not.toContain("CANARY");
  });
});
