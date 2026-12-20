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
});
