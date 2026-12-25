import { afterEach, describe, expect, it, vi } from "vitest";
import { RealBackendClient } from "./real-adapter";

afterEach(() => vi.unstubAllGlobals());

/** A server with an empty household, where the listed paths answer with the given status. */
function load(failures: Record<string, number>) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    const failed = Object.entries(failures).find(([fragment]) => path.includes(fragment));
    const body = failed ? { code: "SYNTHETIC", message: "Synthetic." }
      : path.endsWith("/auth/me") ? { user: { id: "u", participantId: "p" }, roleKeys: ["admin"] }
        : { items: [] };
    return new Response(JSON.stringify(body), { status: failed?.[1] ?? 200, headers: { "Content-Type": "application/json" } });
  }));
  return new RealBackendClient("/api/v1").loadWorkspace("2026-12");
}

describe("workspace parts that cannot be read", () => {
  it("names a missing route and a failing panel, and keeps the rest of the workspace", async () => {
    const { meta, activePeriodKey } = await load({ "/loans": 404, "/notifications": 503, "/audit": 500 });
    expect([...meta.unavailable!].sort()).toEqual(["history", "loans", "notifications"]);
    expect(activePeriodKey).toBeTruthy();
  });

  it("treats a refusal as nothing to show, not as something missing", async () => {
    expect((await load({ "/loans": 403, "/backups": 403, "/expenses": 403 })).meta.unavailable).toEqual([]);
  });

  it("names a missing list of money records, and fails the load when one is out of order", async () => {
    expect((await load({ "/contributions": 404 })).meta.unavailable).toEqual(["contributions"]);
    await expect(load({ "/contributions": 503 })).rejects.toMatchObject({ status: 503 });
    await expect(load({ "/expenses": 500 })).rejects.toMatchObject({ status: 500 });
    await expect(load({ "/registers/vendors": 500 })).rejects.toMatchObject({ status: 500 });
  });

  it("never leaves the browser to split an expense the server sent no shares for", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => Response.json(
      String(input).endsWith("/auth/me") ? { user: { id: "u", participantId: "p" } }
        : String(input).includes("/expenses?") ? { items: [{ id: "e-1", name: "No shares", finalAmountMinor: "100", allocations: [] }] }
          : { items: [] })));
    const { data } = await new RealBackendClient("/api/v1").loadWorkspace("2026-12");
    expect(data.expenses[0]!.frozenShares).toEqual({});
  });

  it("still ends the session on an expired sign-in", async () => {
    await expect(load({ "/notifications": 401 })).rejects.toMatchObject({ status: 401 });
  });
});
