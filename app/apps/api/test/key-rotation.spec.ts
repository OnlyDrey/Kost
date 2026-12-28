/** Changing the application key and the backup key after a possible disclosure (PD-IPA-01), on made-up data. */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as OTPAuth from "otpauth";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getEnv, resetEnvCache } from "../src/config/env";
import { decryptSecret, encryptSecret } from "../src/modules/auth/crypto.util";
import { resealSecrets } from "../src/modules/auth/reseal-secrets";
import { signManifest, verifyManifest } from "../src/modules/data/backup-bundle";
import { configuredBackupKeys, decryptBackup, encryptBackup } from "../src/modules/data/backup-crypto";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

const PASSWORD = "Synthetic-only-passphrase-2026";
const NEW_KEY = "5d".repeat(32);

describe("key rotation", () => {
  let ctx: TestContext;
  let userId = "";
  let oldKey = "";
  const secret = new OTPAuth.Secret({ size: 20 }).base32;
  const http = () => request(ctx.app.getHttpServer());
  const code = (offset = 0) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate({ timestamp: Date.now() + offset });
  const signIn = (offset?: number) => http().post("/api/v1/auth/login").send({ identifier: "a_fixture", password: PASSWORD, totpCode: code(offset) });
  const useKeys = (active: string, previous = "") => {
    process.env["APP_ENCRYPTION_KEY"] = active;
    process.env["APP_ENCRYPTION_PREVIOUS_KEYS"] = previous;
    resetEnvCache();
  };
  const stored = async () => (await ctx.prisma.totpSecret.findUniqueOrThrow({ where: { userId } })).encryptedSecret;
  const reseal = () => resealSecrets(ctx.prisma, getEnv());
  const allowNextCode = () => ctx.prisma.totpSecret.updateMany({ data: { lastUsedStep: null } });

  beforeAll(async () => {
    ctx = await createTestApp();
    oldKey = process.env["APP_ENCRYPTION_KEY"]!;
    const init = await http().post("/api/v1/setup/initialize").set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Key fixture", adminDisplayName: "Fixture A", adminUsername: "a_fixture", adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
    userId = init.body.user.id;
    await ctx.prisma.totpSecret.create({ data: { userId, encryptedSecret: encryptSecret(secret, oldKey), isEnabled: true, verifiedAt: new Date() } });
  }, 60_000);
  afterAll(async () => {
    useKeys(oldKey);
    await ctx.cleanup();
  });

  it("changes nothing when a secret fits none of the keys", async () => {
    const before = await stored();
    useKeys(NEW_KEY);
    await expect(reseal()).rejects.toThrow(/Nothing was changed/);
    expect(await stored()).toBe(before);
    expect(await ctx.prisma.session.count({ where: { revokedAt: null } })).toBeGreaterThan(0);
  });

  it("signs in with the old key as a previous one, then seals with the new key, ends sessions and may run again", async () => {
    useKeys(NEW_KEY, oldKey);
    await signIn().expect(200);
    await ctx.prisma.passwordResetToken.create({ data: { userId, tokenHash: "synthetic", expiresAt: new Date(Date.now() + 60_000) } });

    expect(await reseal()).toMatchObject({ resealed: 1, alreadyCurrent: 0, endedLinks: 1 });
    expect(decryptSecret(await stored(), NEW_KEY)).toBe(secret);
    expect(await ctx.prisma.session.count({ where: { revokedAt: null } })).toBe(0);
    expect(await ctx.prisma.securityEvent.count({ where: { eventType: "APP_KEY_ROTATED" } })).toBe(1);
    expect(await reseal()).toMatchObject({ resealed: 0, alreadyCurrent: 1 });

    // The old key is no longer needed to sign in.
    useKeys(NEW_KEY);
    await allowNextCode();
    await signIn().expect(200);
  });

  it("proves backups signed before the change, and only while the old key is kept", () => {
    const parts = { database: { size: 1, sha256: "a".repeat(64) }, files: [] };
    const backupKey = process.env["BACKUP_ENCRYPTION_KEY"];
    delete process.env["BACKUP_ENCRYPTION_KEY"];
    try {
      useKeys(oldKey);
      const signed = signManifest(parts);
      useKeys(NEW_KEY, oldKey);
      expect(verifyManifest(signed).database).toEqual(parts.database);
      expect(JSON.parse(signManifest(parts).manifest).key.id).not.toBe(JSON.parse(signed.manifest).key.id);
      useKeys(NEW_KEY);
      expect(() => verifyManifest(signed)).toThrow(/cannot be proven/);
    } finally {
      process.env["BACKUP_ENCRYPTION_KEY"] = backupKey;
      resetEnvCache();
    }
  });

  it.runIf(process.platform === "win32")("rotate-keys replaces both keys on Windows, keeps old files readable and leaves other settings alone", async () => {
    await ctx.prisma.totpSecret.updateMany({ data: { encryptedSecret: encryptSecret(secret, oldKey) } });
    const dir = join(ctx.tempDir, "rotation");
    mkdirSync(dir);
    const envFile = join(dir, "api.env");
    const oldBackupKey = "3e".repeat(32);
    const database = process.env["DATABASE_URL"]!;
    const settings = ["# kept comment", `DATABASE_URL="${database}"`, `APP_ENCRYPTION_KEY="${oldKey}"`, `BACKUP_ENCRYPTION_KEY="${oldBackupKey}"`, 'CORS_ORIGINS="https://kost.example.com"', ""].join("\r\n");
    writeFileSync(envFile, settings);
    const rotate = (...extra: string[]) => spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resolve(__dirname, "../../../../scripts/kost-local.ps1"),
      "rotate-keys", "-ApiEnvOverride", envFile, "-RuntimeDirPath", join(dir, "runtime"), "-ApiPort", "3197", "-WebPort", "5197", ...extra], { encoding: "utf8" });
    const read = () => Object.fromEntries([...readFileSync(envFile, "utf8").matchAll(/^(\w+)="?([^"\r\n]*)"?\r?$/gm)].map((line) => [line[1]!, line[2]!]));

    expect(rotate("-DryRun").status).toBe(0);
    expect(readFileSync(envFile, "utf8")).toBe(settings);

    const run = rotate();
    expect(run.stderr + run.stdout).toContain("Keys replaced");
    expect(run.status).toBe(0);
    const after = read();
    expect(after).toMatchObject({ DATABASE_URL: database, CORS_ORIGINS: "https://kost.example.com", APP_ENCRYPTION_PREVIOUS_KEYS: oldKey, BACKUP_ENCRYPTION_PREVIOUS_KEYS: oldBackupKey });
    expect(readFileSync(envFile, "utf8")).toContain("# kept comment");
    for (const key of [after.APP_ENCRYPTION_KEY!, after.BACKUP_ENCRYPTION_KEY!, oldKey, oldBackupKey]) {
      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(run.stdout + run.stderr).not.toContain(key);
    }
    expect(new Set([after.APP_ENCRYPTION_KEY, after.BACKUP_ENCRYPTION_KEY, oldKey, oldBackupKey]).size).toBe(4);
    expect(decryptSecret(await stored(), after.APP_ENCRYPTION_KEY!)).toBe(secret);
    expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);

    // A backup sealed before the change opens with the settings after it.
    const sealed = encryptBackup(Buffer.from("synthetic"), Buffer.from(oldBackupKey, "hex"));
    expect(decryptBackup(sealed, configuredBackupKeys(after).all).toString()).toBe("synthetic");

    // A second change keeps every earlier key.
    expect(rotate().status).toBe(0);
    expect(read().APP_ENCRYPTION_PREVIOUS_KEYS!.split(",")).toEqual([after.APP_ENCRYPTION_KEY, oldKey]);
  }, 180_000);
});
