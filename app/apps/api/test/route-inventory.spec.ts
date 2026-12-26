import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

type Method = "get" | "post" | "put" | "patch" | "delete";

/** Every route that answers without a session. A new one has to be added here on purpose. */
const PUBLIC = [
  "GET /api/v1/health",
  "GET /api/v1/ready",
  "GET /api/v1/setup/status",
  "POST /api/v1/setup/activate",
  "POST /api/v1/setup/initialize",
  "POST /api/v1/auth/login",
  "POST /api/v1/auth/password-reset/confirm",
  "POST /api/v1/auth/activate-account",
  "POST /api/v1/invitations/accept",
];

// The committed description is compared with the running controllers in CI.
const described = JSON.parse(readFileSync(resolve("../../../docs/backend/openapi.json"), "utf8")) as { paths: Record<string, Record<string, unknown>> };
const routes = Object.entries(described.paths).flatMap(([path, operations]) =>
  Object.keys(operations).map((method) => ({
    name: `${method.toUpperCase()} ${path}`,
    method: method as Method,
    url: path.replace(/\{[^}]+\}/g, "synthetic-id"),
  })));

describe("route inventory", () => {
  let ctx: TestContext;
  let cookie: string;
  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Inventory fixture", adminDisplayName: "Synthetic Owner",
        adminUsername: "inventory_fixture", adminPassword: "Synthetic-inventory-password",
        initialPeriodKey: "2026-12",
      }).expect(201);
    cookie = (init.headers["set-cookie"] as unknown as string[]).map((value) => value.split(";")[0]).join("; ");
  });
  afterAll(async () => { await ctx.cleanup(); });

  it("lists only public routes that exist", () => {
    expect(PUBLIC.filter((name) => !routes.some((route) => route.name === name))).toEqual([]);
  });

  it("refuses an anonymous caller on every other route", async () => {
    const open: string[] = [];
    for (const route of routes.filter((entry) => !PUBLIC.includes(entry.name))) {
      const res = await request(ctx.app.getHttpServer())[route.method](route.url).send({});
      if (res.status !== 401) open.push(`${route.name} -> ${res.status}`);
    }
    expect(open).toEqual([]);
  });

  it("refuses every cookie-based change without the anti-forgery token", async () => {
    const accepted: string[] = [];
    for (const route of routes.filter((entry) => entry.method !== "get" && !PUBLIC.includes(entry.name))) {
      const res = await request(ctx.app.getHttpServer())[route.method](route.url).set("Cookie", cookie).send({});
      if (res.status !== 403) accepted.push(`${route.name} -> ${res.status} ${res.body?.code ?? ""}`);
    }
    expect(accepted).toEqual([]);
  });
});
