import { describe, expect, it } from "vitest";
import { cardAction, loanAction, settlementAction, type ActionContext, type FinancialAction } from "./financialActions";
import templates from "./financial-action-vectors.json";

// The server test fills the same placeholders with real ids.
const vectors = JSON.parse(JSON.stringify(templates).replace(/\{(loan|card|group|me|other)\}/g, "$1-id")) as typeof templates;

const context: ActionContext = {
  t: (_, en) => en,
  minor: (text) => Math.round(Number(text || Number.NaN) * 100),
  asInput: (minor) => String(minor / 100),
  decimal: Number,
  showDecimal: String,
  today: "2026-10-01",
};
const loan = { id: "loan-id", rate: 5, fee: 5000, balance: 8_000_000 } as Parameters<typeof loanAction>[1];
const members = [{ value: "me-id", label: "Me" }, { value: "other-id", label: "Other" }];
const scope = { groupId: "group-id", period: "2026-10", me: "me-id", members };

function action(family: string, kind: string): FinancialAction {
  if (family === "loan") return loanAction(kind as Parameters<typeof loanAction>[0], loan, context);
  if (family === "card") return cardAction(kind as Parameters<typeof cardAction>[0], "card-id", context);
  return settlementAction(kind as Parameters<typeof settlementAction>[0], scope, context);
}

describe("recorded operation forms", () => {
  it.each(vectors)("builds the request for $name", ({ family, kind, form, path, body }) => {
    const built = action(family, kind).build(form as unknown as Record<string, string | boolean>);
    // Absent optional values are dropped on the wire.
    expect(JSON.parse(JSON.stringify(built))).toEqual({ path, body });
  });

  it.each(vectors)("offers a field for every value of $name", ({ family, kind, form }) => {
    const { fields, initial } = action(family, kind);
    expect(fields.map((field) => field.key).sort()).toEqual(Object.keys(form).sort());
    expect(Object.keys(initial).sort()).toEqual(Object.keys(form).sort());
  });

  it.each([
    ["loan", "extraRepayment", { amount: "0" }],
    ["loan", "extraRepayment", { amount: "" }],
    ["loan", "rateChange", { fee: "0", rate: "1001" }],
    ["loan", "reconcile", { amount: "10", reason: "no" }],
    ["loan", "close", { reason: "" }],
    ["card", "invoice", { amount: "-1" }],
    ["settlement", "coverage", { by: "me-id", for: "me-id", amount: "10" }],
    ["settlement", "adjustment", { amount: "10", reason: "" }],
    ["settlement", "plan", { from: "other-id", to: "me-id", total: "10", monthly: "20", start: "2026-10" }],
    ["settlement", "plan", { from: "other-id", to: "me-id", total: "20", monthly: "10", start: "October" }],
  ])("sends nothing for an incomplete %s %s", (family, kind, form) => {
    expect(typeof action(family, kind).build(form as unknown as Record<string, string>)).toBe("string");
  });
});
