// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRecordedRoute, PendingOperations, PENDING_STORAGE_KEY } from "./pending-operations";

const stored = () => (JSON.parse(localStorage.getItem(PENDING_STORAGE_KEY) ?? "[]") as Array<{ key: string }>).map((row) => row.key);
const signedIn = (owner = "u-1") => Object.assign(new PendingOperations(), { owner });

describe("pending operation references (PD-21)", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("tracks only writes the server keeps a receipt for", () => {
    for (const path of ["/expenses", "/expenses/e-1/payments", "/loans/l-1/reconcile", "/periods/2026-10/corrections"]) {
      expect(isRecordedRoute(path), path).toBe(true);
    }
    // No receipt is kept for these, so "not recorded" could be untrue.
    for (const path of ["/loans/l-1/close", "/settlements/s-1/approve", "/expenses/e-1/payments/p-1/reverse", "/periods/open", "/operations/resolve"]) {
      expect(isRecordedRoute(path), path).toBe(false);
    }
    const operations = signedIn();
    expect(operations.begin("/loans/l-1/close", "k-1")).toBeUndefined();
    expect(new PendingOperations().begin("/expenses", "k-2")).toBeUndefined();
    expect(stored()).toEqual([]);
  });

  it("keeps an unanswered write through later refusals until it is confirmed", () => {
    const operations = signedIn();
    operations.begin("/expenses", "refused-first")!.refused();
    expect(stored()).toEqual([]);
    operations.begin("/expenses", "lost-first")!.unanswered();
    operations.begin("/expenses", "lost-first")!.refused();
    expect(stored()).toEqual(["lost-first"]);
    operations.begin("/expenses", "lost-first")!.confirmed();
    expect(stored()).toEqual([]);
  });

  it("looks up nothing this page or another open page is still handling", async () => {
    const held = new Set<string>();
    vi.stubGlobal("navigator", { locks: {
      request: (name: string, work: () => Promise<void>) => { held.add(name); return work().then(() => { held.delete(name); }); },
      query: async () => ({ held: [...held].map((name) => ({ name })) }),
    } });
    const first = signedIn();
    first.begin("/expenses", "k-1")!.unanswered();
    const second = signedIn();
    expect(await first.unresolved()).toEqual([]);
    expect(await second.unresolved()).toEqual([]);
    first.release("k-1");
    expect((await first.unresolved()).map((row) => row.key)).toEqual(["k-1"]);
    await vi.waitFor(async () => expect((await second.unresolved()).map((row) => row.key)).toEqual(["k-1"]));
    expect(await signedIn("u-2").unresolved()).toEqual([]);
  });

  it("keeps at most fifty, and works without usable storage", async () => {
    const operations = signedIn();
    for (let i = 0; i < 60; i++) operations.begin("/contributions", `k-${i}`);
    expect(stored()).toHaveLength(50);
    expect(stored()[0]).toBe("k-10");
    localStorage.setItem(PENDING_STORAGE_KEY, "not json");
    expect(await signedIn().unresolved()).toEqual([]);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(() => signedIn().begin("/expenses", "k")).not.toThrow();
  });
});
