import { describe, it, expect } from "vitest";
import { allocate, anchoredDate, illustrativeDebts, statusOf } from "./index";
import type { Expense, Group, Rule } from "@kost/contracts";
const group: Group = {
  id: "g",
  name: "G",
  members: ["b", "a"],
  private: false,
};
const rule: Rule = { id: "r", name: "Equal", mode: "equal", shares: {} };
describe("economic demo invariants", () => {
  it("allocates each cent and deterministic ties", () =>
    expect(allocate(101, rule, group, [])).toEqual({ a: 51, b: 50 }));
  it("does not infer peer debt from two shortfalls", () =>
    expect(illustrativeDebts({ a: -500, b: -200 })).toEqual([]));
  it("only matches actual surplus against deficit", () =>
    expect(illustrativeDebts({ a: 500, b: -200 })).toEqual([
      { from: "b", to: "a", amount: 200 },
    ]));
  it("preserves calendar anchor", () => {
    expect(anchoredDate("2028-02", 31)).toBe("2028-02-29");
    expect(anchoredDate("2028-03", 31)).toBe("2028-03-31");
  });
  it("distinguishes zero and unknown", () => {
    const e = {
      amount: 0,
      expected: 100,
      payments: [],
      due: "2026-12-01",
    } as unknown as Expense;
    expect(statusOf(e)).toBe("paid");
    expect(statusOf({ ...e, amount: null })).toBe("expected");
  });
});
