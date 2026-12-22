import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadEnv } from "../src/config/env";

const API_DIR = resolve(__dirname, "..");

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Could not acquire free port")));
        return;
      }
      const { port } = addr;
      srv.close(() => resolvePort(port));
    });
  });
}

async function waitForHttp(
  url: string,
  child: ChildProcess,
  getLogs: () => string,
  timeoutMs = 20000,
): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Real backend exited early with code ${child.exitCode}\n${getLogs()}`,
      );
    }
    try {
      return await fetch(url);
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`Timed out waiting for ${url}: ${String(lastErr)}\n${getLogs()}`);
}

describe("Real compiled application bootstrap regression (dist/main.js)", () => {
  let child: ChildProcess | null = null;
  let tempDir: string | null = null;

  afterEach(async () => {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 400));
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    child = null;
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("boots the real tsc-compiled dist/main.js entrypoint with intact DI metadata, UTF-8 BOM .env, and healthy public/auth routes", async () => {
    // 1. Build actual production/dev entrypoint via tsc (full emitDecoratorMetadata)
    const tscBin = require.resolve("typescript/bin/tsc", { paths: [API_DIR] });
    execFileSync(process.execPath, [tscBin, "-p", "tsconfig.build.json"], {
      cwd: API_DIR,
      stdio: "pipe",
    });

    // 2. Prepare isolated temp workspace with a UTF-8 BOM .env (reproducing PowerShell 5.1 Set-Content -Encoding UTF8)
    tempDir = mkdtempSync(join(tmpdir(), "kost-real-bootstrap-"));
    const dbPath = join(tempDir, "bootstrap.db");
    const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
    const prismaBin = require.resolve("prisma/build/index.js", { paths: [API_DIR] });
    execFileSync(process.execPath, [prismaBin, "migrate", "deploy"], {
      cwd: API_DIR,
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: "pipe",
    });

    const port = await getFreePort();
    const envFilePath = join(tempDir, ".env");
    const bomDotenv =
      "\uFEFF" +
      [
        "NODE_ENV=development",
        `PORT=${port}`,
        "HOST=127.0.0.1",
        `DATABASE_URL="${dbUrl}"`,
        `DATA_DIR="${tempDir.replace(/\\/g, "/")}"`,
        `BACKUP_DIR="${join(tempDir, "backups").replace(/\\/g, "/")}"`,
        `UPLOAD_DIR="${join(tempDir, "uploads").replace(/\\/g, "/")}"`,
        'APP_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"',
        // Legacy token present WITHOUT KOST_SETUP_MODE=bootstrap -> MUST stay interactive!
        'SETUP_BOOTSTRAP_TOKEN="legacy-ignored-bootstrap-token-99"',
        "TRUST_PROXY=true",
        "SCHEDULER_ENABLED=false",
      ].join("\r\n") +
      "\r\n";
    writeFileSync(envFilePath, bomDotenv, "utf8");

    // 3. Spawn real compiled entrypoint (dist/main.js) from tempDir so it loads the BOM .env directly
    const cleanEnv: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (
        !/^(NODE_ENV|PORT|HOST|DATABASE_URL|SETUP_BOOTSTRAP_TOKEN|APP_ENCRYPTION_KEY|SCHEDULER_ENABLED|DATA_DIR|BACKUP_DIR|UPLOAD_DIR|TRUST_PROXY|CORS_ORIGINS|LOG_LEVEL)$/i.test(
          k,
        )
      ) {
        cleanEnv[k] = v;
      }
    }

    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    child = spawn(process.execPath, [join(API_DIR, "dist/main.js")], {
      cwd: tempDir,
      env: cleanEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", (d: Buffer) => stdoutChunks.push(d.toString("utf8")));
    child.stderr?.on("data", (d: Buffer) => stderrChunks.push(d.toString("utf8")));

    const base = `http://127.0.0.1:${port}/api/v1`;
    const healthRes = await waitForHttp(
      `${base}/health`,
      child,
      () => `STDOUT:\n${stdoutChunks.join("")}\nSTDERR:\n${stderrChunks.join("")}`,
      25000,
    );
    const healthJson = (await healthRes.json()) as { status: string; service: string };
    expect(healthRes.status).toBe(200);
    expect(healthJson.status).toBe("ok");
    expect(healthJson.service).toBe("kost-api");
    expect(healthRes.headers.get("cache-control")).toContain("no-store");
    expect(healthRes.headers.get("x-request-id")).toBeTruthy();

    const readyRes = await fetch(`${base}/ready`);
    const readyJson = (await readyRes.json()) as {
      status: string;
      database: string;
      initialized: boolean;
    };
    expect(readyRes.status).toBe(200);
    expect(readyJson.status).toBe("ready");
    expect(readyJson.database).toBe("ok");
    expect(readyJson.initialized).toBe(false);

    const setupStatusRes = await fetch(`${base}/setup/status`);
    const setupStatusJson = (await setupStatusRes.json()) as {
      initialized: boolean;
      setupMode: string;
      state: string;
      bootstrapTokenRequired: boolean;
    };
    expect(setupStatusRes.status).toBe(200);
    expect(setupStatusJson.initialized).toBe(false);
    expect(setupStatusJson.setupMode).toBe("interactive");
    expect(setupStatusJson.state).toBe("ACTIVATION_REQUIRED");
    expect(setupStatusJson.bootstrapTokenRequired).toBe(false);

    // Interactive mode rejects anonymous / legacy bootstrap-token setup initialization
    const badInitRes = await fetch(`${base}/setup/initialize`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Setup-Token": "legacy-ignored-bootstrap-token-99",
      },
      body: JSON.stringify({
        householdName: "Test",
        adminDisplayName: "Admin",
        adminUsername: "admin",
        adminPassword: "LongSecurePassword2026!",
      }),
    });
    expect(badInitRes.status).toBe(403);
    const badInitJson = (await badInitRes.json()) as { code: string };
    expect(badInitJson.code).toBe("SETUP_ACTIVATION_REQUIRED");

    // Generate a real activation code via the compiled shared `kost setup-code` CLI
    const cliOut = execFileSync(
      process.execPath,
      [join(API_DIR, "dist/cli/kost.js"), "setup-code"],
      {
        cwd: tempDir,
        env: cleanEnv,
        encoding: "utf8",
      },
    );
    const codeMatch = cliOut.match(/Activation code:\s*(\d{3}\s\d{3})/);
    expect(codeMatch).toBeTruthy();
    const formattedCode = codeMatch![1]!;

    // Verify activation code against running compiled backend -> issues restricted setup session
    const actRes = await fetch(`${base}/setup/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: formattedCode }),
    });
    expect(actRes.status).toBe(200);
    const actJson = (await actRes.json()) as { activated: boolean; state: string };
    expect(actJson.activated).toBe(true);
    expect(actJson.state).toBe("ACTIVATION_VERIFIED");

    // Protected route returns 401 UNAUTHENTICATED (not 500 from broken DI metadata)
    const meRes = await fetch(`${base}/auth/me`);
    expect(meRes.status).toBe(401);
    const meJson = (await meRes.json()) as { code: string };
    expect(meJson.code).toBe("UNAUTHENTICATED");

    // Verify startup logs NEVER contain the plaintext activation code
    expect(stdoutChunks.join("")).not.toContain(formattedCode.replace(/\s+/g, ""));
    expect(stderrChunks.join("")).not.toContain("Cannot read properties of undefined");
  }, 60000);

  it("validates loadEnv accepts explicit raw objects cleanly", () => {
    const parsed = loadEnv({
      NODE_ENV: "development",
      PORT: "3001",
      HOST: "127.0.0.1",
      DATABASE_URL: "file:../data/test.db",
    });
    expect(parsed.PORT).toBe(3001);
    expect(parsed.NODE_ENV).toBe("development");
  });
});
