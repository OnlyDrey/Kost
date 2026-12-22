import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url));

describe("installed app branding", () => {
  it("links the approved Apple touch icon at the conventional root path", () => {
    const html = read("../index.html").toString();
    expect(html).toMatch(
      /rel="apple-touch-icon"\s+sizes="180x180"\s+href="\/apple-touch-icon\.png"/,
    );
    const appleIcon = read("../public/apple-touch-icon.png");
    expect(
      appleIcon.equals(read("../../../../docs/assets/branding/apple-touch-180.png")),
    ).toBe(true);
    expect(appleIcon.readUInt32BE(16)).toBe(180);
    expect(appleIcon.readUInt32BE(20)).toBe(180);
  });

  it("keeps the manifest icon URLs and PNG dimensions valid", () => {
    const manifest = JSON.parse(
      read("../public/manifest.webmanifest").toString(),
    ) as {
      icons: { src: string; sizes: string; type: string }[];
    };
    for (const icon of manifest.icons) {
      const png = read("../public" + icon.src);
      expect(icon.type).toBe("image/png");
      expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(icon.sizes).toBe(
        png.readUInt32BE(16) + "x" + png.readUInt32BE(20),
      );
    }
  });
});
