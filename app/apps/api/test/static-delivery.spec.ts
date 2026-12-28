import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import request from "supertest";
import { expect, it } from "vitest";
import { configureApp } from "../src/app.factory";
import { listWebFiles } from "../src/common/static-web";
import { loadEnv, type AppEnv } from "../src/config/env";

@Module({})
class StaticTestModule {}

const productionEnv = (root: string, storage = root + "-storage") => ({ STATIC_WEB_DIR: root, CORS_ORIGINS: "", LOG_LEVEL: "error",
  JSON_BODY_LIMIT: "2mb", NODE_ENV: "production", TRUST_PROXY: false, DATABASE_URL: `file:${join(storage, "kost.db")}`,
  DATA_DIR: storage, BACKUP_DIR: join(storage, "backups"), UPLOAD_DIR: join(storage, "uploads") }) as AppEnv;

/** Sends the path exactly as written; an HTTP client library would tidy it up first. */
function rawGet(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((done, fail) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, headers: { Accept: "text/html,*/*" } }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (part: string) => { body += part; }).on("end", () => done({ status: res.statusCode!, body }));
    });
    req.on("error", fail).end();
  });
}

it("revalidates the shell, caches only hashed assets immutably and returns real asset 404s", async () => {
  const root = mkdtempSync(join(tmpdir(), "kost-static-test-"));
  const app = await NestFactory.create(StaticTestModule, { logger: false });
  try {
    mkdirSync(join(root, "assets"));
    const inline = "document.documentElement.lang = 'en';";
    writeFileSync(join(root, "index.html"), `<!doctype html><title>Fixture</title><script>${inline}</script>`);
    writeFileSync(join(root, "build.json"), "{}");
    writeFileSync(join(root, "assets", "index-A1B2C3D4.css"), "body {}");
    configureApp(app, productionEnv(root));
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

it("never hands out a file that is not part of the web build", async () => {
  // A small installation: the build beside a database, settings and a recovery set, all with a marker.
  const install = mkdtempSync(join(tmpdir(), "kost-canary-"));
  const root = join(install, "web");
  const canary = "SYNTHETIC-CANARY";
  const secrets = ["kost.db", ".env", "data/kost.db", "data/backups/upgrade-1/config/api.env", "data/backups/upgrade-1/manifest.json",
    "data/uploads/avatar.png", "src/main.ts", "package.json", "web-old/index.html"];
  const app = await NestFactory.create(StaticTestModule, { logger: false });
  try {
    mkdirSync(join(root, "assets"), { recursive: true });
    writeFileSync(join(root, "index.html"), "<!doctype html><title>Fixture</title>");
    writeFileSync(join(root, "assets", "index-A1B2C3D4.js"), "export {}");
    for (const file of secrets) {
      mkdirSync(join(install, file, ".."), { recursive: true });
      writeFileSync(join(install, file), canary);
    }
    configureApp(app, productionEnv(root, join(install, "data")));
    await app.listen(0, "127.0.0.1");
    const { port } = app.getHttpServer().address() as AddressInfo;
    // Files that appear later, such as a stray copy, are not served either.
    writeFileSync(join(root, "kost-copy.db"), canary);
    writeFileSync(join(root, "stray.json"), canary);

    const absolute = install.replace(/\\/g, "/");
    const addresses = ["/kost-copy.db", "/stray.json", "/index.html::$DATA", "/index.html.", "/index.html%20", "/assets", "/assets/", "/C:/", "/%00", "/%zz", "/%252e%252e/kost.db"];
    for (const file of secrets) {
      for (const prefix of ["/", "/../", "/assets/../../", "/..%2f", "/%2e%2e/", "/..%5c", "/%2e%2e%5c", "//../", "/....//", `/@fs/${absolute}/`, `/@fs/${absolute}/web/../`, "/@fs/", "/@id/", `/${absolute}/`, `/${encodeURIComponent(absolute + "/")}`]) {
        for (const suffix of ["", "?raw", "?import&raw", "?url", "%00.html", "::$DATA"]) addresses.push(prefix + file + suffix);
      }
    }
    for (const address of addresses) {
      const answer = await rawGet(port, address);
      expect(answer.body, address).not.toContain(canary);
      expect(answer.status, address).toBe(404);
    }
    expect((await rawGet(port, "/")).body).toContain("Fixture");
    expect((await rawGet(port, "/expenses/list")).body).toContain("Fixture");
  } finally {
    await app.close();
    rmSync(install, { recursive: true });
  }
});

it("refuses to start on a web folder that is missing, linked, mixed with data or not a build", () => {
  const install = mkdtempSync(join(tmpdir(), "kost-webdir-"));
  const root = join(install, "web");
  const data = join(install, "data");
  const start = (dir = root, storage = data) => () => listWebFiles(dir, productionEnv(dir, storage));
  try {
    mkdirSync(root);
    mkdirSync(data);
    writeFileSync(join(data, "kost.db"), "x");
    expect(start()).toThrow(/no index\.html/);
    writeFileSync(join(root, "index.html"), "<!doctype html>");
    expect([...start()().keys()]).toEqual(["/index.html"]);
    expect(start(root, root)).toThrow(/separate/);
    expect(start(root, join(root, "data"))).toThrow(/separate/);
    expect(start(root, install)).toThrow(/separate/);
    symlinkSync(data, join(root, "linked"), "junction");
    expect(start()).toThrow(/not part of a web build: \/linked/);
    rmSync(join(root, "linked"));
    for (const name of [".env", "kost.db", "backup.kostbackup", "notes.log"]) {
      writeFileSync(join(root, name), "x");
      expect(start(), name).toThrow(/not part of a web build/);
      rmSync(join(root, name));
    }
    expect(start()).not.toThrow();
  } finally {
    rmSync(install, { recursive: true });
  }
});

it("counts forwarded addresses only from the proxies it is told to trust", () => {
  const trust = (TRUST_PROXY: string) => loadEnv({ TRUST_PROXY }).TRUST_PROXY;
  expect(trust("true")).toBe(true);
  expect(trust("false")).toBe(false);
  expect(trust("")).toBe(false);
  expect(trust("192.0.2.10, 2001:db8::/32,loopback")).toEqual(["192.0.2.10", "2001:db8::/32", "loopback"]);
  for (const wrong of ["yes", "192.0.2.10/0", "192.0.2.10/33", "192.0.2.10/8/8", "proxy.example.com"]) expect(() => trust(wrong), wrong).toThrow();
});
