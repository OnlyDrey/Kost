import { describe, expect, it } from "vitest";
import { incompatibleWith, MIN_API_CONTRACT, WEB_CONTRACT } from "./compatibility";

describe("web and server compatibility", () => {
  it("detects either side being too old and treats an undeclared server as the first contract", () => {
    expect(incompatibleWith({})).toBeNull();
    expect(incompatibleWith({ apiContract: WEB_CONTRACT + 1, minimumWebContract: WEB_CONTRACT })).toBeNull();
    expect(incompatibleWith({ apiContract: WEB_CONTRACT + 1, minimumWebContract: WEB_CONTRACT + 1 })).toBe("web-older");
    expect(incompatibleWith({ apiContract: MIN_API_CONTRACT - 1 })).toBe("server-older");
  });
});
