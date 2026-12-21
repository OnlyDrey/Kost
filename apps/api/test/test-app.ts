import { execFileSync } from "child_process";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.factory";
import { loadEnv, resetEnvCache } from "../src/config/env";
import { PrismaService } from "../src/prisma/prisma.service";

export interface TestContext {
  app: INestApplication;
  prisma: PrismaService;
  tempDir: string;
  dbPath: string;
  cleanup: () => Promise<void>;
}

const API_ROOT = resolve(__dirname, "..");

export function createTestDatabase(): { tempDir: string; dbPath: string; dbUrl: string } {
  const tempDir = mkdtempSync(join(tmpdir(), "kost-api-test-"));
  const dbPath = join(tempDir, "test.db");
  const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;

  const prismaBin =
    process.platform === "win32"
      ? join(API_ROOT, "node_modules", ".bin", "prisma.cmd")
      : join(API_ROOT, "node_modules", ".bin", "prisma");

  execFileSync(prismaBin, ["migrate", "deploy"], {
    cwd: API_ROOT,
    env: {
      ...process.env,
      DATABASE_URL: dbUrl,
    },
    stdio: "pipe",
    shell: process.platform === "win32",
  });

  return { tempDir, dbPath, dbUrl };
}

export async function createTestApp(opts?: {
  setupBootstrapToken?: string;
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
  process.env["TRUST_PROXY"] = "false";
  process.env["SETUP_BOOTSTRAP_TOKEN"] = opts?.setupBootstrapToken ?? "";
  process.env["APP_ENCRYPTION_KEY"] =
    "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
  resetEnvCache();

  const env = loadEnv(process.env);
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app, env);
  await app.init();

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
  opts?: { setupBootstrapToken?: string },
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
  process.env["SETUP_BOOTSTRAP_TOKEN"] = opts?.setupBootstrapToken ?? "";
  process.env["APP_ENCRYPTION_KEY"] =
    "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
  resetEnvCache();

  const env = loadEnv(process.env);
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app, env);
  await app.init();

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
