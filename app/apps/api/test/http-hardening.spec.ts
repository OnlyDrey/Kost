import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.factory";
import { loadEnv } from "../src/config/env";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

describe("HTTP hardening", () => {
  let ctx: TestContext;
  let auth: { Authorization: string };
  const api = () => request(ctx.app.getHttpServer());
  const json = (body: string) => api().post("/api/v1/auth/login").set("Content-Type", "application/json").send(body);

  beforeAll(async () => {
    ctx = await createTestApp();
    const init = await api().post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Hardening fixture", adminDisplayName: "Fixture Owner", adminUsername: "hardening_owner",
        adminPassword: "Synthetic-only-test-password", initialPeriodKey: "2026-12",
      }).expect(201);
    auth = { Authorization: "Bearer " + init.body.accessToken };
  });
  afterAll(async () => { await ctx?.cleanup(); });

  it("never quotes an unreadable request body back", async () => {
    const response = await json('{"identifier":"x","password":CANARY-secret}').expect(400);
    expect(response.body.code).toBe("INVALID_REQUEST_BODY");
    expect(response.text).not.toContain("CANARY");
    expect(response.body.requestId).toBe(response.headers["x-request-id"]);
  });

  it("reports an oversized body as too large", async () => {
    const response = await json('{"password":"' + "x".repeat(3_000_000) + '"}').expect(413);
    expect(response.body.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("refuses a foreign origin before the request can change anything", async () => {
    const before = await ctx.prisma.category.count();
    const response = await api().post("/api/v1/registers/categories").set(auth)
      .set("Origin", "https://evil.example").send({ name: "Foreign origin" }).expect(403);
    expect(response.body.code).toBe("ORIGIN_NOT_ALLOWED");
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    expect(await ctx.prisma.category.count()).toBe(before);
    const allowed = await api().get("/api/v1/household").set(auth).set("Origin", "http://localhost:5173").expect(200);
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });

  it("does not publish the API description in production", async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication();
    configureApp(app, loadEnv({ ...process.env, NODE_ENV: "production", CORS_ORIGINS: "https://kost.example.com" }));
    await app.init();
    try {
      for (const path of ["/api/openapi.json", "/api/docs"]) {
        await request(app.getHttpServer()).get(path).expect(404);
      }
    } finally {
      await app.close();
    }
    await api().get("/api/openapi.json").expect(200);
  });
});
