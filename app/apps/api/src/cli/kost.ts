#!/usr/bin/env node
/**
 * Deployment-independent Kost v3.0.0 Administration CLI.
 * Invoked identically across:
 *   - Docker Compose : docker compose exec kost kost setup-code
 *   - Portainer      : kost setup-code
 *   - Windows        : .\scripts\kost-local.ps1 setup-code
 *
 * Uses the exact same database configuration, environment loader, and ActivationService
 * domain logic as the running NestJS server. Never writes plaintext codes to logs or disk.
 */
import "../config/preload-env";
import { PrismaClient } from "@prisma/client";
import { DomainException } from "../common/errors";
import { getEnv } from "../config/env";
import {
  generateActivationCode,
  isInstallationInitialized,
} from "../modules/auth/activation.service";
import { resealSecrets } from "../modules/auth/reseal-secrets";

function printHelp(): void {
  process.stdout.write(
    [
      "Kost v3.0.0 — Administration CLI",
      "",
      "Usage:",
      "  kost setup-code     Generate a temporary single-use 6-digit activation code",
      "  kost setup-status   Display non-sensitive initialization and setup mode status",
      "  kost reseal-secrets After a change of APP_ENCRYPTION_KEY: seal two-factor secrets with the new",
      "                      key (the old one in APP_ENCRYPTION_PREVIOUS_KEYS) and end all sessions",
      "  kost --help         Show this help message",
      "",
    ].join("\n"),
  );
}

async function runSetupCode(): Promise<void> {
  const env = getEnv();
  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    await prisma.$queryRawUnsafe("PRAGMA foreign_keys = ON;");
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 5000;");

    const result = await generateActivationCode(prisma, env);
    process.stdout.write(
      [
        "",
        "Kost — First-time setup",
        "",
        `Activation code: ${result.formattedCode}`,
        "",
        `Valid for ${result.ttlMinutes} minutes.`,
        "Enter this code in your browser to continue.",
        "",
      ].join("\n"),
    );
  } finally {
    await prisma.$disconnect();
  }
}

async function runSetupStatus(): Promise<void> {
  const env = getEnv();
  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    const initialized = await isInstallationInitialized(prisma);
    process.stdout.write(
      [
        "Kost — Setup status",
        `  Initialized : ${initialized ? "Yes" : "No"}`,
        `  Setup mode  : ${env.KOST_SETUP_MODE}`,
      ].join("\n") + "\n",
    );
  } finally {
    await prisma.$disconnect();
  }
}

async function runResealSecrets(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await prisma.$connect();
    await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 5000;");
    const result = await resealSecrets(prisma, getEnv());
    process.stdout.write(
      [
        `Two-factor secrets sealed with the new key: ${result.resealed} (already done: ${result.alreadyCurrent})`,
        `Sessions ended: ${result.endedSessions}. Unused invitation and password links ended: ${result.endedLinks}.`,
      ].join("\n") + "\n",
    );
  } finally {
    await prisma.$disconnect();
  }
}

async function main(): Promise<void> {
  const [command] = process.argv.slice(2);
  if (!command || command === "--help" || command === "-h" || command === "help") {
    printHelp();
    return;
  }

  if (command === "setup-code") {
    await runSetupCode();
    return;
  }

  if (command === "setup-status") {
    await runSetupStatus();
    return;
  }

  if (command === "reseal-secrets") {
    await runResealSecrets();
    return;
  }

  process.stderr.write(`Unknown command: ${command}\n\n`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err: unknown) => {
  if (err instanceof DomainException) {
    process.stderr.write(`Error [${err.code}]: ${err.message}\n`);
    process.exit(1);
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("no such table") || msg.includes("setup_activation_codes")) {
    process.stderr.write(
      "Error: Database schema is not migrated yet. Apply Prisma migrations first (prisma migrate deploy).\n",
    );
    process.exit(1);
  }
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
});
