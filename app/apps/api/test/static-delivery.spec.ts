import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import request from "supertest";
import { expect, it } from "vitest";
import { configureApp } from "../src/app.factory";
import type { AppEnv } from "../src/config/env";

@Module({})
class StaticTestModule {}

it("revalidates the shell, caches only hashed assets immutably and returns real asset 404s", async () => {
  const root = mkdtempSync(join(tmpdir(), "kost-static-test-"));
  const app = await NestFactory.create(StaticTestModule, { logger: false });
  try {
    mkdirSync(join(root, "assets"));
    const inline = "document.documentElement.lang = 'en';";
    writeFileSync(join(root, "index.html"), `<!doctype html><title>Fixture</title><script>${inline}</script>`);
    writeFileSync(join(root, "build.json"), "{}");
    writeFileSync(join(root, "assets", "index-A1B2C3D4.css"), "body {}");
    configureApp(app, { STATIC_WEB_DIR: root, CORS_ORIGINS: "", LOG_LEVEL: "error", JSON_BODY_LIMIT: "2mb",
      NODE_ENV: "production", TRUST_PROXY: false } as AppEnv);
    await app.listen(0, "127.0.0.1");
    const http = request(app.getHttpServer());
    const shell = await http.get("/dashboard").set("Accept", "text/html").expect(200).expect("Cache-Control", "no-cache");
    const hash = createHash("sha256").update(inline).digest("base64");
    expect(shell.headers["content-security-policy"]).toContain(`script-src 'self' 'sha256-${hash}'`);
    expect(shell.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(shell.headers.etag).toBeTruthy();
    await http.get("/dashboard").set("If-None-Match", shell.headers.etag!).expect(304);
    await http.get("/assets/index-A1B2C3D4.css").expect(200).expect("Content-Type", /text\/css/)
      .expect("Cache-Control", "public, max-age=31536000, immutable");
    await http.get("/build.json").expect(200).expect("Cache-Control", "no-store");
    for (const extension of ["css", "js"]) {
      const response = await http.get("/assets/missing." + extension).expect(404).expect("Cache-Control", "no-store");
      expect(response.text).not.toContain("<title>");
    }
    await http.get("/api/v1/missing").expect(404);
  } finally {
    await app.close();
    rmSync(root, { recursive: true });
  }
});
