import { describe, it, expect } from "vitest";
import { createMockApi } from "./index";
import { periodSummary, illustrativeDebts } from "@kost/domain";
describe("mock boundary", () => {
  it("has coherent fictional debt and clear contribution separation", () => {
    const d = createMockApi().read();
    const s = periodSummary(d, "2026-12", "house");
    expect(illustrativeDebts(s.balances)).toEqual([
      expect.objectContaining({ from: "jon", to: "emma" }),
    ]);
    expect(s.paid).not.toBe(Object.values(s.funded).reduce((a, b) => a + b, 0));
  });
  it("prevents editing a closed expense and generating a second open month", () => {
    const api = createMockApi();
    expect(() => api.execute({ type: "open", period: "2027-01" })).toThrow();
    api.execute({ type: "close", period: "2026-12" });
    const e = api.read().expenses[0]!;
    expect(() =>
      api.execute({ type: "save", collection: "expenses", item: e }),
    ).toThrow();
    const d = api.execute({ type: "open", period: "2027-01" });
    expect(d.periods.filter((p) => p.status === "open")).toHaveLength(1);
    expect(d.expenses.filter((e) => e.period === "2027-01")).toHaveLength(9);
  });
  it("normalizes legacy artwork choices and display preferences without losing demo data", () => {
    const original = createMockApi().read();
    const legacy = {
      ...original,
      preferences: { ...original.preferences, display: { vendors: "text" } },
      vendors: original.vendors.map((v, i) =>
        i === 0
          ? { ...v, artwork: { ...v.artwork, kind: "none" as const } }
          : v,
      ),
    };
    const api = createMockApi({
      getItem: () => JSON.stringify(legacy),
      setItem: () => {},
    });
    const loaded = api.read();
    expect(loaded.preferences).not.toHaveProperty("display");
    expect(loaded.vendors[0]!.artwork.kind).toBe("auto");
    expect(loaded.expenses).toEqual(original.expenses);
    expect(loaded.vendors[1]).toEqual(original.vendors[1]);
    const restored = api.execute({
      type: "restore",
      data: JSON.parse(JSON.stringify(legacy)),
    });
    expect(restored.preferences).not.toHaveProperty("display");
    expect(restored.vendors[0]!.artwork.kind).toBe("auto");
    expect(restored.expenses).toEqual(original.expenses);
  });
});
