import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { API_CONTRACT, APP_VERSION, MIN_WEB_CONTRACT } from "../src/common/version";
import { createTestApp, type TestContext } from "./test-app";

describe("version and compatibility surface", () => {
  let ctx: TestContext;
  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await ctx?.cleanup(); });

  it("matches every package manifest", () => {
    for (const manifest of ["../package.json", "../../web/package.json", "../../../package.json"]) {
      expect(JSON.parse(readFileSync(join(__dirname, manifest), "utf8")).version, manifest).toBe(APP_VERSION);
    }
  });

  it("is reported before sign-in, and the web build shipped with this server accepts it", async () => {
    const declared = { version: APP_VERSION, apiContract: API_CONTRACT, minimumWebContract: MIN_WEB_CONTRACT };
    for (const path of ["/api/v1/setup/status", "/api/v1/health"]) {
      const response = await request(ctx.app.getHttpServer()).get(path).expect(200);
      expect(response.body, path).toMatchObject(declared);
    }
    const modulePath = join(__dirname, "../../web/src/api/compatibility.ts");
    const web: { incompatibleWith(server: object): string | null; WEB_CONTRACT: number; WEB_VERSION: string } = await import(modulePath);
    expect(web.WEB_VERSION).toBe(APP_VERSION);
    expect(web.incompatibleWith(declared)).toBeNull();
    expect(web.WEB_CONTRACT).toBeGreaterThanOrEqual(MIN_WEB_CONTRACT);
  });
});
