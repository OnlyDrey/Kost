import { describe, expect, it } from "vitest";
import request from "supertest";
import {
  AVATAR_IMAGE_LIMITS,
  extractImageDimensions,
  validateImageBase64,
} from "../src/common/image-validation";
import { createTestApp, issueTestSetupHeaders } from "./test-app";

function buildMinimalPng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR length = 13
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 6; // RGBA
  return buf;
}

function buildMinimalJpeg(width: number, height: number): Buffer {
  // SOI + SOF0 segment + EOI
  const buf = Buffer.alloc(21);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(15, 4); // length
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[19] = 0xff;
  buf[20] = 0xd9;
  return buf;
}

function buildMinimalWebpVp8x(width: number, height: number): Buffer {
  const buf = Buffer.alloc(32);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(24, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[24] = wMinus1 & 0xff;
  buf[25] = (wMinus1 >> 8) & 0xff;
  buf[26] = (wMinus1 >> 16) & 0xff;
  buf[27] = hMinus1 & 0xff;
  buf[28] = (hMinus1 >> 8) & 0xff;
  buf[29] = (hMinus1 >> 16) & 0xff;
  return buf;
}

describe("UI-008 Secure Profile Avatar Upload & Binary Validation", () => {
  it("validates PNG, JPEG, WebP magic bytes + dimensions and rejects oversized/corrupted/bomb payloads", () => {
    const png = buildMinimalPng(512, 512);
    const jpeg = buildMinimalJpeg(256, 256);
    const webp = buildMinimalWebpVp8x(512, 512);

    expect(extractImageDimensions(png, "png")).toEqual({ width: 512, height: 512 });
    expect(extractImageDimensions(jpeg, "jpg")).toEqual({ width: 256, height: 256 });
    expect(extractImageDimensions(webp, "webp")).toEqual({ width: 512, height: 512 });

    const okWebp = validateImageBase64(`data:image/webp;base64,${webp.toString("base64")}`);
    expect(okWebp.ext).toBe("webp");
    expect(okWebp.width).toBe(512);
    expect(okWebp.height).toBe(512);

    // Rejects spoofed MIME (SVG claiming to be PNG)
    const svgBase64 = `data:image/png;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>").toString("base64")}`;
    expect(() => validateImageBase64(svgBase64)).toThrow(/PNG, JPEG, and WebP/i);

    // Rejects decompression-bomb dimensions (> 2048x2048)
    const bombPng = buildMinimalPng(4096, 4096);
    expect(() =>
      validateImageBase64(`data:image/png;base64,${bombPng.toString("base64")}`),
    ).toThrow(/dimensions exceed/i);

    // Rejects oversized payloads (> 500 kB)
    const bigBuf = Buffer.concat([buildMinimalPng(512, 512), Buffer.alloc(AVATAR_IMAGE_LIMITS.maxBytes + 1024)]);
    expect(() =>
      validateImageBase64(`data:image/png;base64,${bigBuf.toString("base64")}`),
    ).toThrow(/at most 500 kB/i);
  });

  it("enforces auth, uploads/serves/deletes avatar, rejects invalid payloads, and preserves existing avatar on failure", async () => {
    const ctx = await createTestApp();
    try {
      const setupHeaders = await issueTestSetupHeaders(ctx);
      const initRes = await request(ctx.app.getHttpServer())
        .post("/api/v1/setup/initialize")
        .set(setupHeaders)
        .send({
          householdName: "Avatar Test House",
          adminDisplayName: "Ada Avatar",
          adminUsername: "adaavatar",
          adminPassword: "AvatarSecurityPassphrase2026",
          initialPeriodKey: "2026-12",
        })
        .expect(201);

      const token = initRes.body.accessToken as string;

      // Unauthenticated upload/read rejected
      await request(ctx.app.getHttpServer())
        .put("/api/v1/me/avatar")
        .send({ imageBase64: `data:image/webp;base64,${buildMinimalWebpVp8x(256, 256).toString("base64")}` })
        .expect(401);
      await request(ctx.app.getHttpServer()).get("/api/v1/me/avatar").expect(401);

      // Upload valid WebP avatar
      const webpBuf = buildMinimalWebpVp8x(512, 512);
      const upRes = await request(ctx.app.getHttpServer())
        .put("/api/v1/me/avatar")
        .set("Authorization", `Bearer ${token}`)
        .send({ imageBase64: `data:image/webp;base64,${webpBuf.toString("base64")}` })
        .expect(200);
      expect(upRes.body.contentType).toBe("image/webp");
      expect(upRes.body.width).toBe(512);
      expect(upRes.body.height).toBe(512);
      expect(upRes.body.avatarUrl).toMatch(/^\/api\/v1\/me\/avatar\?v=\d+$/);

      // Serve avatar with strict security headers
      const getRes = await request(ctx.app.getHttpServer())
        .get("/api/v1/me/avatar")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(getRes.headers["content-type"]).toContain("image/webp");
      expect(getRes.headers["x-content-type-options"]).toBe("nosniff");
      expect(Buffer.compare(getRes.body as Buffer, webpBuf)).toBe(0);

      // Subsequent invalid upload (spoofed SVG, bomb PNG, >500 kB) rejected AND preserves existing avatar!
      await request(ctx.app.getHttpServer())
        .put("/api/v1/me/avatar")
        .set("Authorization", `Bearer ${token}`)
        .send({ imageBase64: `data:image/png;base64,${Buffer.from("<svg>bad</svg>").toString("base64")}` })
        .expect(400);

      await request(ctx.app.getHttpServer())
        .put("/api/v1/me/avatar")
        .set("Authorization", `Bearer ${token}`)
        .send({ imageBase64: `data:image/png;base64,${buildMinimalPng(5000, 5000).toString("base64")}` })
        .expect(400);

      const oversized = Buffer.concat([buildMinimalPng(512, 512), Buffer.alloc(520_000)]);
      await request(ctx.app.getHttpServer())
        .put("/api/v1/me/avatar")
        .set("Authorization", `Bearer ${token}`)
        .send({ imageBase64: `data:image/png;base64,${oversized.toString("base64")}` })
        .expect(400);

      // Previous avatar still intact!
      const preservedRes = await request(ctx.app.getHttpServer())
        .get("/api/v1/me/avatar")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(Buffer.compare(preservedRes.body as Buffer, webpBuf)).toBe(0);

      // Delete avatar cleanly
      await request(ctx.app.getHttpServer())
        .delete("/api/v1/me/avatar")
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      await request(ctx.app.getHttpServer())
        .get("/api/v1/me/avatar")
        .set("Authorization", `Bearer ${token}`)
        .expect(404);
    } finally {
      await ctx.cleanup();
    }
  });
});
