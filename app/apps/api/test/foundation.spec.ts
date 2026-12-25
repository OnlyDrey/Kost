import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { loadEnv } from "../src/config/env";
import { redactSensitive } from "../src/common/logger";
import { parseMinorUnits, serializeJsonValue } from "../src/common/money";
import { createTestApp, type TestContext } from "./test-app";

describe("WP-01 Backend foundation", () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it("responds on /api/v1/health with correlation header and version", async () => {
    const res = await request(ctx.app.getHttpServer())
      .get("/api/v1/health")
      .set("X-Request-Id", "req-foundation-01")
      .expect(200);

    expect(res.headers["x-request-id"]).toBe("req-foundation-01");
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("kost-api");
  });

  it("responds on /api/v1/ready with database health and setup state", async () => {
    const res = await request(ctx.app.getHttpServer())
      .get("/api/v1/ready")
      .expect(200);

    expect(res.body.status).toBe("ready");
    expect(res.body.database).toBe("ok");
    expect(res.body.initialized).toBe(false);
  });

  it("enables SQLite foreign keys and WAL journal mode", async () => {
    const fk = await ctx.prisma.$queryRawUnsafe<Array<{ foreign_keys: bigint | number }>>(
      "PRAGMA foreign_keys;",
    );
    const journal = await ctx.prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>(
      "PRAGMA journal_mode;",
    );
    expect(Number(fk[0]?.foreign_keys)).toBe(1);
    expect(journal[0]?.journal_mode?.toLowerCase()).toBe("wal");
  });

  it("exposes OpenAPI specification at /api/openapi.json", async () => {
    const res = await request(ctx.app.getHttpServer())
      .get("/api/openapi.json")
      .expect(200);

    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.info.title).toBe("Kost v3.0.0 API");
    expect(res.body.paths["/api/v1/health"]).toBeDefined();
  });

  it("requires the allowed origins to be configured in production", () => {
    const production = { NODE_ENV: "production", APP_ENCRYPTION_KEY: "ab".repeat(32) };
    expect(() => loadEnv(production)).toThrow(/CORS_ORIGINS/);
    expect(() => loadEnv({ ...production, CORS_ORIGINS: "  " })).toThrow(/CORS_ORIGINS/);
    expect(loadEnv({ ...production, CORS_ORIGINS: "https://kost.example.com" }).CORS_ORIGINS)
      .toBe("https://kost.example.com");
  });

  it("refuses default encryption key in production environment", () => {
    expect(() =>
      loadEnv({
        NODE_ENV: "production",
        DATABASE_URL: "file:./prod.db",
      }),
    ).toThrow(/APP_ENCRYPTION_KEY/);
  });

  it("redacts sensitive credentials and tokens in logs", () => {
    const redacted = redactSensitive({
      username: "emma",
      password: "secret-password",
      nested: { totpSecret: "BASE32SECRET", recoveryCode: "ABCD-EFGH", safe: "ok" },
    }) as Record<string, unknown>;
    expect(redacted["username"]).toBe("emma");
    expect(redacted["password"]).toBe("[REDACTED]");
    expect((redacted["nested"] as Record<string, unknown>)["totpSecret"]).toBe("[REDACTED]");
    expect((redacted["nested"] as Record<string, unknown>)["recoveryCode"]).toBe("[REDACTED]");
    expect((redacted["nested"] as Record<string, unknown>)["safe"]).toBe("ok");
  });

  it("serializes BigInt minor units cleanly and rejects floats", () => {
    expect(serializeJsonValue({ amount: 5000000000n })).toEqual({ amount: "5000000000" });
    expect(parseMinorUnits("125050")).toBe(125050n);
    expect(() => parseMinorUnits(12.5)).toThrow();
    expect(() => parseMinorUnits("-100")).toThrow();
    expect(parseMinorUnits("-100", "delta", { allowNegative: true })).toBe(-100n);
  });
});
