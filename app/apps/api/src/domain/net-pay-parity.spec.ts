import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { calculateExpectedMonthlyNet, type SalaryComponentInput } from "./salary";

interface Vector {
  name: string; grossAnnualMinor: number; taxPercentBps: number;
  components: Array<Omit<SalaryComponentInput, "amountMinor"> & { amountMinor: number }>;
  expected: Record<string, number>;
}

/** The browser previews expected net pay with its own copy of the formula; both are held to these vectors. */
const vectors = JSON.parse(readFileSync(join(__dirname, "../../../../packages/domain/src/net-pay-vectors.json"), "utf8")) as Vector[];

describe("expected net pay, shared vectors", () => {
  it.each(vectors)("server: $name", ({ grossAnnualMinor, taxPercentBps, components, expected }) => {
    const result = calculateExpectedMonthlyNet({
      grossAnnualMinor: BigInt(grossAnnualMinor), taxPercentBps,
      components: components.map((row) => ({ ...row, amountMinor: BigInt(row.amountMinor) })),
    });
    expect(Object.fromEntries(Object.entries(result).map(([key, value]) => [key, Number(value)]))).toEqual(expected);
  });
});
