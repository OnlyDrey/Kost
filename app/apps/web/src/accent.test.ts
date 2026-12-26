import { describe, expect, it } from "vitest";
import { contrast, readableAccent } from "./accent";

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

describe("readable accent colours", () => {
  it("keeps the default accent exactly as chosen", () => {
    expect(readableAccent("#356953")).toBe("#356953");
  });

  it.each(["#356953", "#42698f", "#7662a6", "#a65d46", "#a58036", "#596c78", "#a54e68", "#367b83", "#ffee00"])(
    "gives %s at least AA contrast behind white text and on the muted surface",
    (chosen) => {
      const shown = rgb(readableAccent(chosen));
      expect(contrast(shown, [255, 255, 255])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(shown, rgb("#edf1ee"))).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("leaves a value that is not a six-digit colour alone", () => {
    expect(readableAccent("var(--accent)")).toBe("var(--accent)");
  });
});
