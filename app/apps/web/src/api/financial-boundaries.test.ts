import { afterEach, describe, expect, it, vi } from "vitest";
import { householdDate, RealBackendClient } from "./real-adapter";

afterEach(() => vi.unstubAllGlobals());

describe("financial transport boundaries", () => {
  it.each([
    ["2027-01-01T00:30:00Z", "America/Los_Angeles", "2026-12-31"],
    ["2026-12-31T23:30:00Z", "Europe/Oslo", "2027-01-01"],
    ["2028-02-28T23:30:00Z", "Europe/Oslo", "2028-02-29"],
    ["2026-03-29T21:59:59Z", "Europe/Oslo", "2026-03-29"],
    ["2026-03-29T22:00:00Z", "Europe/Oslo", "2026-03-30"],
  ])("uses the household calendar for %s in %s", (instant, zone, date) => {
    expect(householdDate(zone, new Date(instant))).toBe(date);
  });

  it.each(["9007199254740993", undefined, "12.5"])("rejects an unsafe or missing schedule amount: %s", async principalMinor => {
    const client = new RealBackendClient("/api/v1");
    vi.spyOn(client.http, "request").mockResolvedValue({
      scheduleVersions: [{ installments: [{
        installmentNumber: 1, dueDate: "2026-12-01", principalMinor,
        interestMinor: "0", feeMinor: "0", closingBalanceMinor: "0",
      }] }],
    });
    await expect(client.getLoanInstallments("fixture-loan")).rejects.toMatchObject({ status: 422 });
  });

  it.each([
    ["denied later page", 403, {}, "PAGE_LOAD_FAILED"],
    ["duplicate record after an intervening write", 200, { items: [{ id: "first" }], page: 2, total: 2, totalPages: 2 }, "COLLECTION_CHANGED"],
    ["changed row count", 200, { items: [{ id: "second" }], page: 2, total: 3, totalPages: 2 }, "COLLECTION_CHANGED"],
  ] as const)("rejects incomplete workspace reads: %s", async (_, status, body, code) => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input, "https://fixture.invalid");
      if (url.pathname === "/api/v1/auth/me") {
        return Response.json({ id: "fixture", participantId: "fixture-participant" });
      }
      if (url.pathname === "/api/v1/registers/vendors") {
        return url.searchParams.get("page") === "1"
          ? Response.json({ items: [{ id: "first" }], page: 1, total: 2, totalPages: 2 })
          : Response.json(body, { status });
      }
      return Response.json([]);
    }));
    await expect(new RealBackendClient("/api/v1").loadWorkspace("2026-12")).rejects.toMatchObject({ code });
  });
});
