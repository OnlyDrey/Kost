import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { loadEnv } from "../src/config/env";
import {
  ACTIVATION_MAX_ATTEMPTS,
  ActivationService,
  computeActivationCodeHmac,
  formatActivationCode,
  generateSixDigitCode,
  normalizeActivationCodeInput,
} from "../src/modules/auth/activation.service";
import {
  createTestApp,
  createTestAppOnExistingDb,
  type TestContext,
} from "./test-app";

function extractCookieHeader(setCookie: string | string[] | undefined): string {
  if (!setCookie) return "";
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  return list.map((c) => c.split(";")[0]!).join("; ");
}

describe("Unified First-Run Activation Lifecycle & Security Suite", () => {
  let ctx: TestContext | null = null;
  let restartedCtx: TestContext | null = null;

  afterEach(async () => {
    if (restartedCtx) {
      await restartedCtx.cleanup();
      restartedCtx = null;
      ctx = null;
    } else if (ctx) {
      await ctx.cleanup();
      ctx = null;
    }
  });

  it("generates uniform 6-digit codes preserving leading zeros, keyed HMACs, and rejects unsafe bootstrap env config", () => {
    const sample = Array.from({ length: 50 }, () => generateSixDigitCode());
    for (const c of sample) {
      expect(c).toMatch(/^\d{6}$/);
    }
    expect(formatActivationCode("004812")).toBe("004 812");
    expect(normalizeActivationCodeInput("004 812")).toBe("004812");
    expect(normalizeActivationCodeInput("004-812")).toBe("004812");
    expect(normalizeActivationCodeInput("12345")).toBeNull();
    expect(normalizeActivationCodeInput("abcdef")).toBeNull();

    const keyA = "a".repeat(64);
    const keyB = "b".repeat(64);
    const hmacA = computeActivationCodeHmac("004812", "0123456789abcdef0123456789abcdef", keyA);
    const hmacB = computeActivationCodeHmac("004812", "0123456789abcdef0123456789abcdef", keyB);
    expect(hmacA).not.toBe(hmacB);
    expect(hmacA).not.toContain("004812");

    // Legacy SETUP_BOOTSTRAP_TOKEN alone MUST NOT silently switch away from interactive mode
    const legacyEnv = loadEnv({
      NODE_ENV: "development",
      SETUP_BOOTSTRAP_TOKEN: "legacy-token-1234567890",
    });
    expect(legacyEnv.KOST_SETUP_MODE).toBe("interactive");

    // Explicit bootstrap mode without valid token MUST fail safely
    expect(() =>
      loadEnv({
        NODE_ENV: "development",
        KOST_SETUP_MODE: "bootstrap",
        SETUP_BOOTSTRAP_TOKEN: "",
      }),
    ).toThrow(/KOST_SETUP_MODE=bootstrap/);
  });

  it("enforces leading-zero codes, global 5-attempt lockout, expiration, replacement, and restart persistence", async () => {
    ctx = await createTestApp({ setupMode: "interactive" });
    const server = ctx.app.getHttpServer();
    const activation = ctx.app.get(ActivationService);

    // Public status starts in ACTIVATION_REQUIRED; no anonymous code-generation route exists
    const status0 = await request(server).get("/api/v1/setup/status").expect(200);
    expect(status0.body.state).toBe("ACTIVATION_REQUIRED");
    expect(status0.body.setupMode).toBe("interactive");
    expect(status0.body.bootstrapTokenRequired).toBe(false);
    await request(server).post("/api/v1/setup/code").send({}).expect(404);

    // Anonymous initialization is strictly blocked in interactive mode
    await request(server)
      .post("/api/v1/setup/initialize")
      .send({
        householdName: "Blocked",
        adminDisplayName: "Admin",
        adminUsername: "admin",
        adminPassword: "ValidPassword12345!",
      })
      .expect(403);

    // Generate code and verify plaintext is NEVER stored in DB
    const first = await activation.generateCode();
    const storedRows = await ctx.prisma.setupActivationCode.findMany();
    expect(storedRows).toHaveLength(1);
    expect(JSON.stringify(storedRows)).not.toContain(first.rawCode);

    // Test 5 wrong attempts across different forwarded headers -> global lockout on 5th
    const wrongCode = first.rawCode === "000000" ? "999999" : "000000";
    for (let i = 1; i < ACTIVATION_MAX_ATTEMPTS; i++) {
      const failRes = await request(server)
        .post("/api/v1/setup/activate")
        .set("X-Forwarded-For", `203.0.113.${i}`)
        .send({ code: wrongCode })
        .expect(400);
      expect(failRes.body.code).toBe("ACTIVATION_CODE_INVALID");
      expect(failRes.body.details.remainingAttempts).toBe(ACTIVATION_MAX_ATTEMPTS - i);
    }

    // Restart backend before 5th attempt -> verify attempt counter persisted across restart!
    const { tempDir, dbPath } = ctx;
    await ctx.app.close();
    ctx = null;
    restartedCtx = await createTestAppOnExistingDb(tempDir, dbPath, {
      setupMode: "interactive",
    });
    const restartedServer = restartedCtx.app.getHttpServer();

    const lockRes = await request(restartedServer)
      .post("/api/v1/setup/activate")
      .send({ code: wrongCode })
      .expect(423);
    expect(lockRes.body.code).toBe("ACTIVATION_CODE_LOCKED");

    // Even the previously valid code is now locked
    await request(restartedServer)
      .post("/api/v1/setup/activate")
      .send({ code: first.rawCode })
      .expect(423);

    // Generate a replacement code with an explicit leading-zero code via DB HMAC check
    const restartedActivation = restartedCtx.app.get(ActivationService);
    const second = await restartedActivation.generateCode();

    // Force expiration in DB and verify 410 ACTIVATION_CODE_EXPIRED
    await restartedCtx.prisma.setupActivationCode.updateMany({
      where: { consumedAt: null, invalidatedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expiredRes = await request(restartedServer)
      .post("/api/v1/setup/activate")
      .send({ code: second.rawCode })
      .expect(410);
    expect(expiredRes.body.code).toBe("ACTIVATION_CODE_EXPIRED");

    // Verify leading-zero code works cleanly when stored via HMAC
    const leadingZeroCode = "004812";
    const salt = "0123456789abcdef0123456789abcdef";
    const hmac = computeActivationCodeHmac(
      leadingZeroCode,
      salt,
      process.env["APP_ENCRYPTION_KEY"]!,
    );
    await restartedCtx.prisma.setupActivationCode.create({
      data: {
        codeHmac: hmac,
        saltHex: salt,
        failedAttempts: 0,
        maxAttempts: 5,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
    const lzRes = await request(restartedServer)
      .post("/api/v1/setup/activate")
      .send({ code: "004 812" })
      .expect(200);
    expect(lzRes.body.activated).toBe(true);
    expect(lzRes.body.state).toBe("ACTIVATION_VERIFIED");
  });

  it("prevents concurrent redemption, enforces restricted setup-session isolation, CSRF, validation preservation, and concurrent initialization", async () => {
    ctx = await createTestApp({ setupMode: "interactive", trustProxy: true });
    const server = ctx.app.getHttpServer();
    const activation = ctx.app.get(ActivationService);

    const code = await activation.generateCode();

    // 1. Concurrent verification race: 6 simultaneous requests with valid code -> EXACTLY 1 succeeds
    const raceResults = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(server)
          .post("/api/v1/setup/activate")
          .set("X-Forwarded-Proto", "https")
          .send({ code: code.rawCode }),
      ),
    );
    const successes = raceResults.filter((r) => r.status === 200);
    const conflicts = raceResults.filter((r) => r.status === 409);
    expect(successes).toHaveLength(1);
    expect(conflicts.length).toBeGreaterThanOrEqual(1);

    const winner = successes[0]!;
    const rawSetCookies = winner.headers["set-cookie"] as unknown as string[];
    expect(rawSetCookies.some((c) => c.startsWith("kost_setup_session=") && c.includes("HttpOnly") && c.includes("Secure"))).toBe(true);

    const setupCookie = extractCookieHeader(rawSetCookies);
    const setupCsrf = String(winner.body.csrfToken);

    // 2. Replay of consumed code fails with 409 ACTIVATION_CODE_CONSUMED
    const replay = await request(server)
      .post("/api/v1/setup/activate")
      .send({ code: code.rawCode })
      .expect(409);
    expect(replay.body.code).toBe("ACTIVATION_CODE_CONSUMED");

    // 3. Status shows ACTIVATION_VERIFIED for holder of setup cookie, ACTIVATION_REQUIRED for others
    const verifiedStatus = await request(server)
      .get("/api/v1/setup/status")
      .set("Cookie", setupCookie)
      .expect(200);
    expect(verifiedStatus.body.state).toBe("ACTIVATION_VERIFIED");
    expect(verifiedStatus.body.activationVerified).toBe(true);

    const otherStatus = await request(server).get("/api/v1/setup/status").expect(200);
    expect(otherStatus.body.state).toBe("ACTIVATION_REQUIRED");

    // 4. Restricted setup session MUST NOT grant access to any normal authenticated endpoint
    for (const path of ["/api/v1/auth/me", "/api/v1/household", "/api/v1/expenses", "/api/v1/system/status"]) {
      await request(server).get(path).set("Cookie", setupCookie).expect(401);
    }

    // 5. Missing CSRF header on cookie-authenticated setup/initialize -> 403 CSRF_TOKEN_INVALID
    const noCsrf = await request(server)
      .post("/api/v1/setup/initialize")
      .set("Cookie", setupCookie)
      .send({
        householdName: "Solberg",
        adminDisplayName: "Nora Solberg",
        adminUsername: "nora",
        adminPassword: "ValidPassword12345!",
      })
      .expect(403);
    expect(noCsrf.body.code).toBe("CSRF_TOKEN_INVALID");

    // 6. Correctable validation error (password < 15 chars) MUST NOT invalidate the setup session
    await request(server)
      .post("/api/v1/setup/initialize")
      .set("Cookie", setupCookie)
      .set("X-CSRF-Token", setupCsrf)
      .send({
        householdName: "Solberg",
        adminDisplayName: "Nora Solberg",
        adminUsername: "nora",
        adminPassword: "short",
      })
      .expect(400);

    const stillValid = await request(server)
      .get("/api/v1/setup/status")
      .set("Cookie", setupCookie)
      .expect(200);
    expect(stillValid.body.state).toBe("ACTIVATION_VERIFIED");

    // 7. Generating a new activation code MUST immediately invalidate the existing setup session
    const replacement = await activation.generateCode();
    const invalidatedInit = await request(server)
      .post("/api/v1/setup/initialize")
      .set("Cookie", setupCookie)
      .set("X-CSRF-Token", setupCsrf)
      .send({
        householdName: "Solberg",
        adminDisplayName: "Nora Solberg",
        adminUsername: "nora",
        adminPassword: "ValidPassword12345!",
      })
      .expect(401);
    expect(invalidatedInit.body.code).toBe("SETUP_SESSION_EXPIRED");

    // 8. Activate replacement, expire its setup session -> verify 401 SETUP_SESSION_EXPIRED
    const act2 = await request(server)
      .post("/api/v1/setup/activate")
      .send({ code: replacement.rawCode })
      .expect(200);
    const cookie2 = extractCookieHeader(act2.headers["set-cookie"]);
    const csrf2 = String(act2.body.csrfToken);

    await ctx.prisma.setupSession.updateMany({
      where: { revokedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expSessionRes = await request(server)
      .post("/api/v1/setup/initialize")
      .set("Cookie", cookie2)
      .set("X-CSRF-Token", csrf2)
      .send({
        householdName: "Solberg",
        adminDisplayName: "Nora Solberg",
        adminUsername: "nora",
        adminPassword: "ValidPassword12345!",
      })
      .expect(401);
    expect(expSessionRes.body.code).toBe("SETUP_SESSION_EXPIRED");

    // 9. Generate third code, activate, and race 4 concurrent POST /setup/initialize -> EXACTLY 1 wins!
    const third = await activation.generateCode();
    const act3 = await request(server)
      .post("/api/v1/setup/activate")
      .send({ code: third.rawCode })
      .expect(200);
    const cookie3 = extractCookieHeader(act3.headers["set-cookie"]);
    const csrf3 = String(act3.body.csrfToken);

    const initRace = await Promise.all(
      Array.from({ length: 4 }, (_, idx) =>
        request(server)
          .post("/api/v1/setup/initialize")
          .set("Cookie", cookie3)
          .set("X-CSRF-Token", csrf3)
          .send({
            householdName: `Solberg ${idx}`,
            adminDisplayName: "Nora Solberg",
            adminUsername: `nora${idx}`,
            adminPassword: "ValidPassword12345!",
            initialPeriodKey: "2026-12",
          }),
      ),
    );
    const initWins = initRace.filter((r) => r.status === 201);
    expect(initWins).toHaveLength(1);
    expect(initRace.filter((r) => r.status === 409 || r.status === 401)).toHaveLength(3);

    // 10. Normal authenticated session works after setup, and generating a new code is now permanently refused
    const adminCookie = extractCookieHeader(initWins[0]!.headers["set-cookie"]);
    await request(server).get("/api/v1/auth/me").set("Cookie", adminCookie).expect(200);
    await expect(activation.generateCode()).rejects.toMatchObject({
      code: "ALREADY_INITIALIZED",
    });
  });

  it("ignores legacy SETUP_BOOTSTRAP_TOKEN when KOST_SETUP_MODE is interactive, and enforces bootstrap mode only when explicitly enabled", async () => {
    // Legacy token present, default interactive mode -> bootstrap token does NOT bypass activation!
    ctx = await createTestApp({
      setupMode: "interactive",
      setupBootstrapToken: "legacy-unused-token-123456",
    });
    const server = ctx.app.getHttpServer();

    const status = await request(server).get("/api/v1/setup/status").expect(200);
    expect(status.body.state).toBe("ACTIVATION_REQUIRED");
    expect(status.body.bootstrapTokenRequired).toBe(false);

    const bypassAttempt = await request(server)
      .post("/api/v1/setup/initialize")
      .set("X-Setup-Token", "legacy-unused-token-123456")
      .send({
        householdName: "Legacy Bypass",
        adminDisplayName: "Admin",
        adminUsername: "admin",
        adminPassword: "ValidPassword12345!",
      })
      .expect(403);
    expect(bypassAttempt.body.code).toBe("SETUP_ACTIVATION_REQUIRED");
  });
});
