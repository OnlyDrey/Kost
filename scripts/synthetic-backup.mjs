#!/usr/bin/env node
/**
 * Makes an encrypted backup of a made-up household, for rehearsing a restore on another
 * installation (docs/testing/restore-acceptance.md).
 *
 *   node scripts/synthetic-backup.mjs <new-directory>
 *   node scripts/synthetic-backup.mjs verify <directory> <origin>
 *
 * The second form signs in to an installation where that backup has been restored, for
 * example http://127.0.0.1:33201 through an SSH tunnel, and compares it.
 *
 * Run the first on Windows to get what a Windows installation makes. It starts the built API
 * (pnpm api:build) on a free loopback port with a new database in a temporary folder, and
 * uses no setting of an installation. The directory then holds:
 *
 *   server/          the backup as it lies in the backup folder, with its images beside it
 *   downloaded.kostset   the same backup as one downloaded file
 *   restore.env      the throwaway keys it was made with
 *   state.json       throwaway sign-in details and what the restored household must show
 *
 * scripts/test-container.mjs --restore-set=<directory> restores both forms in a container.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const api = join(dirname(fileURLToPath(import.meta.url)), "../app/apps/api");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
// A 1x1 transparent PNG.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const CLOSED = "2026-11";
const OPEN = "2026-12";

export function totpCode(base32, step) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...base32.replace(/=+$/, "")].map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

let usedStep = 0;
/** A code is accepted once, so each sign-in waits for the next half minute when it must. */
async function freshCode(secret) {
  let step = Math.floor(Date.now() / 30_000);
  while (step <= usedStep) {
    await sleep(500);
    step = Math.floor(Date.now() / 30_000);
  }
  usedStep = step;
  return totpCode(secret, step);
}

function client(origin) {
  const call = (method, path, { token, body, headers = {} } = {}) => fetch(`${origin}/api/v1/${path}`, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ok = async (method, path, options) => {
    const response = await call(method, path, options);
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  return { call, ok };
}

/** What must be the same before the backup and after the restore. */
async function figures({ call, ok }, token) {
  const list = async (path) => {
    const found = await ok("GET", path, { token });
    return Array.isArray(found) ? found : found.items;
  };
  const image = await call("GET", "me/avatar", { token });
  return {
    closedMonth: await ok("GET", `periods/${CLOSED}`, { token }),
    closedReport: await ok("GET", `reports/summary?fromPeriod=${CLOSED}&toPeriod=${CLOSED}`, { token }),
    closedExpenses: await list(`expenses?periodKey=${CLOSED}&pageSize=200`),
    openExpenses: await list(`expenses?periodKey=${OPEN}&pageSize=200`),
    imageSha256: image.ok ? createHash("sha256").update(Buffer.from(await image.arrayBuffer())).digest("hex") : `answered ${image.status}`,
  };
}

/** Checks a restored household against the state of the one that was backed up. */
export async function verifyRestored(origin, state, check) {
  const { call, ok } = client(origin);
  const { username, password, totpSecret, sessionToken } = state;
  check("the session from before the backup is refused", (await call("GET", "auth/me", { token: sessionToken })).status === 401);
  const wrong = await call("POST", "auth/login", { body: { identifier: username, password: "Not-The-Password-2026" } });
  check("a wrong password is refused", wrong.status === 401, `${wrong.status}`);
  const half = await call("POST", "auth/login", { body: { identifier: username, password } });
  check("the password without a two-factor code gives no session", !(await half.text()).includes('"accessToken":"'), `${half.status}`);
  const { accessToken: token } = await ok("POST", "auth/login", { body: { identifier: username, password, totpCode: await freshCode(totpSecret) } });
  check("password and two-factor code sign in", Boolean(token));
  const now = await figures({ call, ok }, token);
  check("the closed month is still closed", now.closedMonth.status === "CLOSED", now.closedMonth.status);
  for (const [key, label] of [["closedMonth", "the closed month"], ["closedReport", "the report of the closed month"], ["closedExpenses", "the expenses of the closed month"],
    ["openExpenses", "the expenses of the open month"], ["imageSha256", "the uploaded image"]]) {
    check(`${label}: as before the backup`, JSON.stringify(now[key]) === JSON.stringify(state.figures[key]));
  }
}

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

async function fill(origin, environment) {
  const { call, ok } = client(origin);
  const printed = spawnSync(process.execPath, ["dist/cli/kost.js", "setup-code"], { cwd: api, env: environment, encoding: "utf8" });
  const code = printed.stdout.match(/Activation code:\s*([\d ]+)/)?.[1]?.replace(/\s/g, "");
  if (!code) throw new Error(`no activation code was printed: ${printed.stderr.slice(-300)}`);
  const activation = await call("POST", "setup/activate", { body: { code } });
  if (!activation.ok) throw new Error(`activation answered ${activation.status}`);
  const username = "restore_fixture";
  const password = `Synthetic-${randomBytes(12).toString("hex")}`;
  const { sharedGroupId: groupId } = await ok("POST", "setup/initialize", {
    headers: { Cookie: activation.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; "), "X-CSRF-Token": (await activation.json()).csrfToken },
    body: { householdName: "Restore fixture", adminDisplayName: "Synthetic Restore Owner", adminUsername: username, adminPassword: password, initialPeriodKey: CLOSED },
  });
  const { accessToken: token } = await ok("POST", "auth/login", { body: { identifier: username, password } });
  const add = (name, dueDate, finalAmountMinor) => ok("POST", "expenses", { token, body: { name, groupId, dueDate, finalAmountMinor } });
  await add("Strøm for november", `${CLOSED}-05`, "123450");
  await add("Internett", `${CLOSED}-20`, "59900");
  await ok("PUT", "me/avatar", { token, body: { imageBase64: PNG } });
  await ok("POST", `periods/${CLOSED}/close`, { token, body: { acknowledgeWarnings: true } });
  await ok("POST", "periods/open", { token, body: { periodKey: OPEN } });
  await add("Barnehage", `${OPEN}-15`, "331500");

  await ok("POST", "auth/reauthenticate", { token, body: { password } });
  const { secret: totpSecret } = await ok("POST", "auth/totp/setup", { token });
  await ok("POST", "auth/totp/enable", { token, body: { code: await freshCode(totpSecret) } });
  const backup = await ok("POST", "backups", { token, body: {} });
  if (!backup.isEncrypted) throw new Error("the backup is not encrypted");
  const download = await call("GET", `backups/${backup.id}/download`, { token });
  if (!download.ok) throw new Error(`the download answered ${download.status}`);
  return {
    file: Buffer.from(await download.arrayBuffer()),
    state: { madeOn: process.platform, backup: backup.fileName, username, password, totpSecret, sessionToken: token, figures: await figures({ call, ok }, token) },
  };
}

async function make(out) {
  if (existsSync(out)) throw new Error(`${out} exists already`);
  if (!existsSync(join(api, "dist/main.js"))) throw new Error("the API is not built: run pnpm api:build in app/");
  const work = mkdtempSync(join(tmpdir(), "kost-synthetic-"));
  const backups = join(work, "backups");
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const keys = { APP_ENCRYPTION_KEY: randomBytes(32).toString("hex"), BACKUP_ENCRYPTION_KEY: randomBytes(32).toString("hex") };
  const environment = {
    ...Object.fromEntries(["PATH", "Path", "SystemRoot", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE"].filter((name) => process.env[name]).map((name) => [name, process.env[name]])),
    ...keys, NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port), CORS_ORIGINS: origin, COOKIE_SECURE: "false", TRUST_PROXY: "false",
    DATABASE_URL: `file:${join(work, "kost.db").replace(/\\/g, "/")}`, DATA_DIR: work, UPLOAD_DIR: join(work, "uploads"), BACKUP_DIR: backups,
    // A named file is the only one read; this one does not exist, so no installation's settings are used.
    KOST_ENV_FILE: join(work, "no-settings.env"),
    KOST_SETUP_MODE: "interactive", SCHEDULER_ENABLED: "false", RECOVERY_RETENTION_DAYS: "0", RATE_LIMIT_MAX: "5000", LOG_LEVEL: "warn",
  };
  let server;
  let output = "";
  try {
    const migrated = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { cwd: api, env: environment, encoding: "utf8" });
    if (migrated.status !== 0) throw new Error(`the migrations failed: ${migrated.stderr.slice(-400)}`);
    server = spawn(process.execPath, ["dist/main.js"], { cwd: api, env: environment, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => { output = (output + chunk).slice(-4000); });
    for (let waited = 0; ; waited++) {
      if (server.exitCode !== null || waited > 240) throw new Error("the server did not become ready");
      if (await fetch(`${origin}/api/v1/ready`).then((response) => response.ok, () => false)) break;
      await sleep(250);
    }
    const { file, state } = await fill(origin, environment);
    mkdirSync(out, { recursive: true });
    cpSync(backups, join(out, "server"), { recursive: true });
    writeFileSync(join(out, "downloaded.kostset"), file);
    writeFileSync(join(out, "restore.env"), Object.entries(keys).map(([name, value]) => `${name}=${value}\n`).join(""));
    writeFileSync(join(out, "state.json"), `${JSON.stringify({ ...state, keys }, null, 2)}\n`);
    console.log(`made on ${process.platform}: ${readdirSync(join(out, "server")).join(", ")}, downloaded.kostset`);
  } catch (error) {
    if (output) console.error(output);
    throw error;
  } finally {
    if (server && server.exitCode === null) {
      const ended = new Promise((done) => server.once("exit", done));
      server.kill();
      await ended;
    }
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args[0] === "verify" && args.length === 3) {
    let failed = 0;
    await verifyRestored(new URL(args[2]).origin, JSON.parse(readFileSync(join(args[1], "state.json"), "utf8")), (label, passes, detail = "") => {
      if (!passes) failed++;
      console.log(`${passes ? "PASS" : "FAIL"} ${label}${passes || !detail ? "" : `: ${detail}`}`);
    });
    process.exit(failed ? 1 : 0);
  }
  if (args.length !== 1 || args[0] === "verify") {
    console.error("Usage: synthetic-backup.mjs <new-directory> | verify <directory> <origin>");
    process.exit(2);
  }
  await make(resolve(args[0]));
}
