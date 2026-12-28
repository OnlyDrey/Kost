import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ThrottlerStorage } from "@nestjs/throttler";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.factory";
import { loadEnv, resetEnvCache } from "../src/config/env";
import { ActivationService } from "../src/modules/auth/activation.service";
import { recoveryCodeHash } from "../src/modules/auth/crypto.util";
import { PrismaService } from "../src/prisma/prisma.service";

export interface TestContext {
  app: INestApplication;
  prisma: PrismaService;
  tempDir: string;
  dbPath: string;
  cleanup: () => Promise<void>;
}

const API_ROOT = resolve(__dirname, "..");

/**
 * An empty database with every migration applied. Applying them takes seconds, so the result is
 * kept beside the temporary files, named after the migrations' contents, and copied for each test.
 */
function migratedTemplate(): string {
  const migrations = join(API_ROOT, "prisma", "migrations");
  const digest = createHash("sha256");
  for (const name of readdirSync(migrations).sort()) {
    const file = join(migrations, name, "migration.sql");
    if (existsSync(file)) digest.update(name).update(readFileSync(file));
  }
  const template = join(tmpdir(), `kost-api-template-${digest.digest("hex").slice(0, 16)}.db`);
  if (existsSync(template)) return template;

  const buildDir = mkdtempSync(join(tmpdir(), "kost-api-template-"));
  const built = join(buildDir, "template.db");
  const prismaBin = join(API_ROOT, "node_modules", ".bin", process.platform === "win32" ? "prisma.cmd" : "prisma");
  execFileSync(prismaBin, ["migrate", "deploy"], {
    cwd: API_ROOT,
    env: { ...process.env, DATABASE_URL: `file:${built.replace(/\\/g, "/")}` },
    stdio: "pipe",
    shell: process.platform === "win32",
  });
  // Another test process may have finished first; its copy is just as good.
  try { renameSync(built, template); } catch { if (!existsSync(template)) throw new Error("The test database template could not be saved."); }
  rmSync(buildDir, { recursive: true, force: true });
  return template;
}

export function createTestDatabase(): { tempDir: string; dbPath: string; dbUrl: string } {
  const tempDir = mkdtempSync(join(tmpdir(), "kost-api-test-"));
  const dbPath = join(tempDir, "test.db");
  copyFileSync(migratedTemplate(), dbPath);
  return { tempDir, dbPath, dbUrl: `file:${dbPath.replace(/\\/g, "/")}` };
}

export async function createTestApp(opts?: {
  setupMode?: "interactive" | "bootstrap";
  setupBootstrapToken?: string;
  trustProxy?: boolean;
  listenPort?: number;
}): Promise<TestContext> {
  const { tempDir, dbPath, dbUrl } = createTestDatabase();

  // Isolate automated tests from any local apps/api/.env loaded by @prisma/client at import time
  process.env["NODE_ENV"] = "test";
  process.env["DATABASE_URL"] = dbUrl;
  process.env["DATA_DIR"] = tempDir;
  process.env["BACKUP_DIR"] = join(tempDir, "backups");
  process.env["UPLOAD_DIR"] = join(tempDir, "uploads");
  process.env["SCHEDULER_ENABLED"] = "false";
  process.env["COOKIE_SECURE"] = "false";
  process.env["TRUST_PROXY"] = opts?.trustProxy ? "true" : "false";
  process.env["KOST_SETUP_MODE"] = opts?.setupMode ?? "interactive";
  process.env["SETUP_BOOTSTRAP_TOKEN"] = opts?.setupBootstrapToken ?? "";
  process.env["APP_ENCRYPTION_KEY"] =
    "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
  process.env["BACKUP_ENCRYPTION_KEY"] = "7c".repeat(32);
  process.env["BACKUP_ENCRYPTION_PREVIOUS_KEYS"] = "";
  process.env["APP_ENCRYPTION_PREVIOUS_KEYS"] = "";
  resetEnvCache();

  const env = loadEnv(process.env);
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app, env);
  // Bind to an ephemeral loopback port so concurrent supertest requests never
  // race on supertest's implicit listen(0)/close() lifecycle.
  await app.listen(opts?.listenPort ?? 0, "127.0.0.1");

  const prisma = app.get(PrismaService);

  return {
    app,
    prisma,
    tempDir,
    dbPath,
    cleanup: async () => {
      await app.close();
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignore transient Windows file handle release timing in tmpdir
      }
    },
  };
}

export async function createTestAppOnExistingDb(
  tempDir: string,
  dbPath: string,
  opts?: { setupMode?: "interactive" | "bootstrap"; setupBootstrapToken?: string },
): Promise<TestContext> {
  const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
  process.env["NODE_ENV"] = "test";
  process.env["DATABASE_URL"] = dbUrl;
  process.env["DATA_DIR"] = tempDir;
  process.env["BACKUP_DIR"] = join(tempDir, "backups");
  process.env["UPLOAD_DIR"] = join(tempDir, "uploads");
  process.env["SCHEDULER_ENABLED"] = "false";
  process.env["COOKIE_SECURE"] = "false";
  process.env["TRUST_PROXY"] = "false";
  process.env["KOST_SETUP_MODE"] = opts?.setupMode ?? "interactive";
  process.env["SETUP_BOOTSTRAP_TOKEN"] = opts?.setupBootstrapToken ?? "";
  process.env["APP_ENCRYPTION_KEY"] =
    "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
  process.env["BACKUP_ENCRYPTION_KEY"] = "7c".repeat(32);
  process.env["BACKUP_ENCRYPTION_PREVIOUS_KEYS"] = "";
  process.env["APP_ENCRYPTION_PREVIOUS_KEYS"] = "";
  resetEnvCache();

  const env = loadEnv(process.env);
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app, env);
  // Bind to an ephemeral loopback port so concurrent supertest requests never
  // race on supertest's implicit listen(0)/close() lifecycle.
  await app.listen(0, "127.0.0.1");

  const prisma = app.get(PrismaService);
  return {
    app,
    prisma,
    tempDir,
    dbPath,
    cleanup: async () => {
      await app.close();
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignore transient Windows file handle release timing in tmpdir
      }
    },
  };
}

/**
 * Generates a real 6-digit activation code via ActivationService and exchanges it through
 * POST /api/v1/setup/activate, returning the Cookie + X-CSRF-Token headers required for
 * POST /api/v1/setup/initialize in default interactive mode.
 */
export async function issueTestSetupHeaders(
  ctx: TestContext,
): Promise<Record<string, string>> {
  const activation = ctx.app.get(ActivationService);
  const generated = await activation.generateCode();
  const res = await request(ctx.app.getHttpServer())
    .post("/api/v1/setup/activate")
    .send({ code: generated.rawCode })
    .expect(200);
  const rawCookies = res.headers["set-cookie"];
  const cookies = Array.isArray(rawCookies)
    ? rawCookies.map((c: string) => c.split(";")[0]!).join("; ")
    : typeof rawCookies === "string"
      ? rawCookies.split(";")[0]!
      : "";
  return {
    Cookie: cookies,
    "X-CSRF-Token": String(res.body.csrfToken ?? ""),
  };
}

/** The person's own part of a new account: opens the activation link and chooses the password. */
export async function activateAccount(ctx: TestContext, created: { body: { activationToken: string } }, password: string): Promise<void> {
  await request(ctx.app.getHttpServer()).post("/api/v1/auth/activate-account").send({ token: created.body.activationToken, newPassword: password }).expect(200);
}

/** Gives somebody a personal recovery code, as they would make it themselves on the profile. */
export async function giveRecoveryCode(ctx: TestContext, userId: string, code = "TEST-CODE-ONLY-2345"): Promise<string> {
  await ctx.prisma.recoveryCode.create({ data: { userId, codeHash: await recoveryCodeHash(userId, code) } });
  return code;
}

/** An administrator opens the finances of somebody who never had an account: with a reason and an end. */
export async function openFinances(ctx: TestContext, token: string, targetParticipantId: string, scopeModules = ["salaries"]): Promise<string> {
  await ctx.prisma.session.updateMany({ data: { reauthenticatedAt: new Date() } });
  const opened = await request(ctx.app.getHttpServer()).post("/api/v1/access/temporary-admin").set("Authorization", `Bearer ${token}`)
    .send({ targetParticipantId, reason: "Synthetic household administration", accessLevel: "WRITE", scopeModules, durationMinutes: 60 }).expect(201);
  return opened.body.id;
}

/** Empties the separate limit on requests per minute, with its timers, for tests of something else. */
export function clearRequestLimit(ctx: TestContext): void {
  const limit = ctx.app.get(ThrottlerStorage) as unknown as { storage: Map<string, unknown>; onApplicationShutdown(): void };
  limit.onApplicationShutdown();
  limit.storage.clear();
}
