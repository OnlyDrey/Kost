import { describe, expect, it } from "vitest";
import { parseMinorUnits } from "../src/common/money";

describe("money boundaries", () => {
  it("keeps exact amounts and refuses what a client could not hold exactly", () => {
    expect(parseMinorUnits("9007199254740991")).toBe(9007199254740991n);
    expect(parseMinorUnits("-9007199254740991", "amountMinor", { allowNegative: true })).toBe(-9007199254740991n);
    for (const input of ["9007199254740992", "99999999999999999999", 9007199254740991n + 2n]) {
      expect(() => parseMinorUnits(input)).toThrow(/outside the supported range/);
    }
    expect(() => parseMinorUnits("-9007199254740992", "amountMinor", { allowNegative: true })).toThrow(/range/);
    for (const input of ["1e3", "12.5", " ", "0x10"]) expect(() => parseMinorUnits(input)).toThrow();
  });
});
