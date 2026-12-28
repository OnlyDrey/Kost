import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import request from "supertest";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { loadEnv, startupWarnings } from "../src/config/env";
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

  it("warns at start about settings that weaken a real installation", () => {
    const base = { NODE_ENV: "production", APP_ENCRYPTION_KEY: "ab".repeat(32) };
    const warnings = (extra: Record<string, string>) => startupWarnings(loadEnv({ ...base, ...extra })).map((text) => text.split(/[ :]/)[0]);
    expect(warnings({ CORS_ORIGINS: "https://kost.example.com", COOKIE_SECURE: "true" })).toEqual([]);
    expect(warnings({ CORS_ORIGINS: "https://kost.example.com" })).toEqual(["COOKIE_SECURE"]);
    expect(warnings({ CORS_ORIGINS: "http://localhost:3001,http://127.0.0.1:5173", COOKIE_SECURE: "true" })).toEqual([]);
    expect(warnings({ CORS_ORIGINS: "https://kost.example.com, http://kost.example.com", COOKIE_SECURE: "true" })).toEqual(["CORS_ORIGINS"]);
    expect(startupWarnings(loadEnv({ NODE_ENV: "development" }))).toEqual([]);
  });

  it("reads the settings file it is given and no other installation's", () => {
    const folder = mkdtempSync(join(tmpdir(), "kost-env-"));
    try {
      writeFileSync(join(folder, ".env"), "BACKUP_DIR=./folder-default\nUPLOAD_DIR=./folder-default\n");
      writeFileSync(join(folder, "named.env"), "BACKUP_DIR=./named\n");
      const read = (named?: string) => {
        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !["NODE_ENV", "BACKUP_DIR", "UPLOAD_DIR"].includes(name)));
        return execFileSync(process.execPath, ["--import", pathToFileURL(createRequire(__filename).resolve("tsx")).href, "-e", `import(${JSON.stringify("file:///" + join(__dirname, "../src/config/env.ts").replace(/\\/g, "/"))}).then((m) => { const e = (m.loadEnv ?? m.default.loadEnv)(); console.log(e.BACKUP_DIR, e.UPLOAD_DIR); })`],
          { cwd: folder, env: { ...env, ...(named ? { KOST_ENV_FILE: join(folder, named) } : {}), TSX_TSCONFIG_PATH: join(__dirname, "../tsconfig.json") }, encoding: "utf8" }).trim();
      };
      expect(read()).toBe("./folder-default ./folder-default");
      expect(read("named.env")).toBe("./named ./data/uploads");
      expect(read("missing.env")).toBe("./data/backups ./data/uploads");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("publishes no deployment template's port beyond the machine unless asked to", () => {
    for (const file of ["docker-compose.yml", "docker-compose.backend.yml", "portainer-stack.yml", "portainer-stack.backend.yml"]) {
      const text = readFileSync(join(__dirname, "../../../../deploy", file), "utf8");
      const ports = /\n {4}ports:\n([\s\S]*?)\n {4}\w/.exec(text.replace(/\r/g, ""))![1]!.match(/- ".*"/g);
      expect(ports, file).toHaveLength(1);
      expect(ports![0], file).toContain('"${KOST_BIND_ADDRESS:-127.0.0.1}:');
    }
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
