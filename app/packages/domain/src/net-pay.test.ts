import { describe, expect, it } from "vitest";
import { calculateExpectedMonthlyNetPreview } from "./index";
import vectors from "./net-pay-vectors.json";

/** The same vectors the server is held to, so the preview cannot drift from the persisted figure. */
describe("expected net pay, shared vectors", () => {
  it.each(vectors)("browser: $name", ({ grossAnnualMinor, taxPercentBps, components, expected }) => {
    expect(calculateExpectedMonthlyNetPreview({
      grossAnnualMinor,
      taxPercent: taxPercentBps / 100,
      components: components.map((row) => ({
        name: row.name, amount: row.amountMinor,
        kind: row.kind as "ADDITION" | "DEDUCTION", taxTreatment: row.taxTreatment as "PRE_TAX" | "POST_TAX",
      })),
    })).toEqual(expected);
  });
});
