#!/usr/bin/env node
/**
 * Acceptance checks for the integrated container image, on disposable volumes with
 * synthetic data only. Publishes nothing and touches no other container or volume.
 *
 *   node scripts/test-container.mjs <image> [<earlier-image>] [--isolated-compose] [--deployments]
 *                                  [--restore-set=<directory>]
 *
 * With an earlier image the upgrade and rollback checks run too. Every container
 * and volume it creates is named kost-acceptance-* and removed again.
 *
 * --isolated-compose also runs deploy/validation/compose.yml, a Compose stack of its
 * own (kost-validation, port 33101) that is safe beside other installations.
 *
 * --restore-set also restores a synthetic backup made on another machine, normally Windows
 * (scripts/synthetic-backup.mjs), into the stack of acceptance item A4,
 * deploy/acceptance/compose.yml, under a project name and port of its own (kost-a4-check,
 * 33211) so that it cannot touch a real run of A4.
 *
 * --deployments also runs the Compose file and the Portainer stack template as
 * written. They use the real container name and port 3001 and give Portainer the
 * Docker socket, so it is only for a disposable host such as a CI runner.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { totpCode, verifyRestored } from "./synthetic-backup.mjs";

const deployments = process.argv.includes("--deployments");
const isolatedStack = process.argv.includes("--isolated-compose");
const restoreSet = process.argv.find((argument) => argument.startsWith("--restore-set="))?.split("=").slice(1).join("=");
const [image, earlierImage] = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
if (!image) {
  console.error("Usage: node scripts/test-container.mjs <image> [<earlier-image>]");
  process.exit(2);
}

const PREFIX = "kost-acceptance";
const PORT = 33001;
const ORIGIN = `http://127.0.0.1:${PORT}`;
let BASE = `${ORIGIN}/api/v1`;
const APP_KEY = randomBytes(32).toString("hex");
const BACKUP_KEY = randomBytes(32).toString("hex");
const PASSWORD = `Synthetic-${randomBytes(12).toString("hex")}`;
const USERNAME = "container_fixture";
// A 1x1 transparent PNG.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const passed = [];
const failed = [];
const measured = [];
const logs = [];
const secrets = [APP_KEY, BACKUP_KEY, PASSWORD];
const containers = new Set();
const volumes = new Set();

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function docker(args, { allowFailure = false } = {}) {
  const run = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
  if (run.error) throw run.error;
  if (run.status !== 0 && !allowFailure) {
    throw new Error(`docker ${args[0]} failed with ${run.status}: ${run.stderr.trim().slice(-600)}`);
  }
  return { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr.trim() };
}

function check(label, condition, detail = "") {
  if (condition) passed.push(label);
  else failed.push(detail ? `${label} (${detail})` : label);
  console.log(`${condition ? "PASS" : "FAIL"} ${label}${condition || !detail ? "" : `: ${detail}`}`);
  return Boolean(condition);
}

function volume(name) {
  const full = `${PREFIX}-${name}`;
  docker(["volume", "rm", "-f", full], { allowFailure: true });
  docker(["volume", "create", full]);
  volumes.add(full);
  return full;
}

/** A container run the way the Compose files run it. */
function start(name, { run = image, data, backups, env = {}, args = [] }) {
  const full = `${PREFIX}-${name}`;
  remove(full);
  const environment = {
    APP_ENCRYPTION_KEY: APP_KEY,
    BACKUP_ENCRYPTION_KEY: BACKUP_KEY,
    CORS_ORIGINS: ORIGIN,
    COOKIE_SECURE: "false",
    // The write burst below would otherwise hit the request limit.
    RATE_LIMIT_MAX: "5000",
    ...env,
  };
  const result = docker([
    "run", "-d", "--name", full, "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
    "-p", `127.0.0.1:${PORT}:3001`,
    ...(data ? ["-v", `${data}:/data`] : []),
    ...(backups ? ["-v", `${backups}:/backups`] : []),
    ...Object.entries(environment).filter(([, value]) => value !== undefined).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
    ...args, run,
  ], { allowFailure: true });
  containers.add(full);
  return { name: full, started: result.status === 0, stderr: result.stderr };
}

function output(name) {
  const run = docker(["logs", name], { allowFailure: true });
  return `${run.stdout}\n${run.stderr}`;
}

function remove(name) {
  if (containers.has(name)) logs.push(output(name));
  docker(["rm", "-f", name], { allowFailure: true });
  containers.delete(name);
}

const state = (name) => JSON.parse(docker(["inspect", "-f", "{{json .State}}", name]).stdout);

/** True once the API is ready; false if the container stops or never gets there. */
async function ready(name, seconds = 90) {
  for (let waited = 0; waited < seconds; waited++) {
    try {
      if ((await fetch(`${BASE}/ready`)).ok) return true;
    } catch {
      // Not listening yet.
    }
    if (!state(name).Running) return false;
    await sleep(1000);
  }
  return false;
}

/** The exit code of a container that should refuse to start, or null if it kept running. */
async function exitCode(name, seconds = 60) {
  for (let waited = 0; waited < seconds; waited++) {
    const current = state(name);
    if (!current.Running) return current.ExitCode;
    await sleep(1000);
  }
  return null;
}

async function api(method, path, { token, body, headers = {} } = {}) {
  const response = await fetch(`${BASE}/${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed, cookies: response.headers.getSetCookie() };
}

async function expectOk(method, path, options) {
  const response = await api(method, path, options);
  if (response.status >= 300) throw new Error(`${method} ${path} answered ${response.status} ${response.body?.code ?? ""}`);
  return response.body;
}

/** Runs a script with Node inside the image, against mounted volumes, with no server. */
function inVolume(script, mounts, run = image) {
  return docker(["run", "--rm", ...mounts.flatMap((mount) => ["-v", mount]), "--entrypoint", "node", run, "-e", script]).stdout;
}

const hashOf = (data, path) => inVolume(
  `const {createHash}=require("node:crypto"),{readFileSync}=require("node:fs");console.log(createHash("sha256").update(readFileSync(${JSON.stringify(path)})).digest("hex"))`,
  [`${data}:/data`],
);

let usedStep = 0;
/** A code not used before, waiting for the next 30-second step when needed. */
async function freshCode(secret) {
  let step = Math.floor(Date.now() / 30_000);
  while (step <= usedStep) {
    await sleep(1000);
    step = Math.floor(Date.now() / 30_000);
  }
  usedStep = step;
  return totpCode(secret, step);
}

/** First-run setup through the activation code, as an operator does it. */
async function setUp(container, household = "Container fixture") {
  const printed = docker(["exec", container, "kost", "setup-code"]).stdout;
  const code = printed.match(/Activation code:\s*([\d ]+)/)?.[1]?.replace(/\s/g, "");
  if (!code) throw new Error("No activation code was printed.");
  secrets.push(code);
  const activation = await api("POST", "setup/activate", { body: { code } });
  if (activation.status !== 200) throw new Error(`Activation answered ${activation.status}`);
  return expectOk("POST", "setup/initialize", {
    headers: {
      Cookie: activation.cookies.map((cookie) => cookie.split(";")[0]).join("; "),
      "X-CSRF-Token": activation.body.csrfToken,
    },
    body: {
      householdName: household, adminDisplayName: "Synthetic Container Owner",
      adminUsername: USERNAME, adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    },
  });
}

async function signIn(secret) {
  const body = { identifier: USERNAME, password: PASSWORD, ...(secret ? { totpCode: await freshCode(secret) } : {}) };
  const result = await expectOk("POST", "auth/login", { body });
  secrets.push(result.accessToken);
  return result.accessToken;
}

const reauthenticate = async (token, secret) => expectOk("POST", "auth/reauthenticate", {
  token, body: { password: PASSWORD, ...(secret ? { totpCode: await freshCode(secret) } : {}) },
});

const addExpense = (token, groupId, name) => api("POST", "expenses", {
  token, body: { name, groupId, dueDate: "2026-12-05", finalAmountMinor: "12300" },
});

async function expenseNames(token) {
  const list = await expectOk("GET", "expenses?periodKey=2026-12&pageSize=200", { token });
  return (Array.isArray(list) ? list : list.items).map((expense) => expense.name);
}

const backupFiles = (backups) => inVolume(
  `console.log(JSON.stringify(require("node:fs").readdirSync("/backups").sort()))`, [`${backups}:/backups`],
);

/** Setup, persistent volumes, restart, recreation, encrypted backup and restore. */
async function lifecycle() {
  const data = volume("data");
  const backups = volume("backups");
  let { name } = start("app", { data, backups });
  if (!check("a new installation becomes ready", await ready(name))) return;

  await sleep(5000);
  measured.push(`memory idle after first start: ${docker(["stats", "--no-stream", "--format", "{{.MemUsage}}", name]).stdout}`);
  measured.push(`layers over 1 MB: ${docker(["history", "--format", "{{.Size}}", image]).stdout.split("\n").filter((size) => /[MG]B$/.test(size) && !/^0|^[0-9]\.[0-9]+MB$/.test(size)).join(", ")}`);
  check("the server runs as the unprivileged user", docker(["exec", name, "id", "-u"]).stdout === "1001");
  check("the built web app is served", (await fetch(`${ORIGIN}/build.json`)).ok);
  check("an unknown hashed asset is not answered with the app shell", (await fetch(`${ORIGIN}/assets/obsolete.css`)).status === 404);
  const shell = await fetch(`${ORIGIN}/`);
  check("the shell carries a content security policy and no-sniff", Boolean(shell.headers.get("content-security-policy")) && shell.headers.get("x-content-type-options") === "nosniff");
  check("the database is readable only by its owner", docker(["exec", name, "stat", "-c", "%a", "/data/kost.db"]).stdout === "600");

  const initialized = await setUp(name);
  const groupId = initialized.sharedGroupId;
  check("setup through the activation code creates the household", Boolean(initialized.accessToken && groupId));
  let token = await signIn();
  check("a first expense is stored", (await addExpense(token, groupId, "Before backup")).status === 201);
  check("a profile image is stored on the data volume", (await api("PUT", "me/avatar", { token, body: { imageBase64: PNG } })).status < 300);

  await reauthenticate(token);
  const enrolment = await expectOk("POST", "auth/totp/setup", { token });
  const secret = enrolment.secret;
  secrets.push(secret);
  await expectOk("POST", "auth/totp/enable", { token, body: { code: await freshCode(secret) } });
  token = await signIn(secret);
  check("two-factor sign-in works", Boolean(token));

  await reauthenticate(token, secret);
  await expectOk("PUT", "backups/encryption", { token, body: { enabled: true } });
  const backup = await expectOk("POST", "backups", { token, body: {} });
  check("a backup is encrypted", backup.isEncrypted === true && backup.fileName.endsWith(".kostenc"));
  const header = inVolume(`console.log(require("node:fs").readFileSync("/backups/${backup.fileName}").subarray(0,16).toString("latin1"))`, [`${backups}:/backups`]);
  check("the backup file is not a readable database", !header.startsWith("SQLite format"));
  const download = await fetch(`${BASE}/backups/${backup.id}/download`, { headers: { Authorization: `Bearer ${token}` } });
  const bundle = Buffer.from(await download.arrayBuffer());
  check("a download is one file holding the backup and its images", download.ok && bundle.subarray(0, 8).toString("latin1") === "KOSTSET2", `${download.status}`);
  check("the downloaded images are sealed", !bundle.includes(Buffer.from(PNG.split(",").at(-1), "base64")));

  docker(["exec", name, "node", "/app/apps/api/dist/cli/decrypt-backup.js", "--in", `/backups/${backup.fileName}`, "--out", "/tmp/readable.sqlite"]);
  const readable = docker(["exec", name, "node", "-e", `console.log(require("node:fs").readFileSync("/tmp/readable.sqlite").subarray(0,15).toString("latin1"))`]).stdout;
  check("an encrypted backup can be decrypted inside the container for a rollback", readable === "SQLite format 3");

  // The operator commands must work in the image with only production packages.
  check("the database check command works", docker(["exec", name, "node", "/app/apps/api/dist/cli/verify-db.js", "--file", "/data/kost.db"], { allowFailure: true }).status === 0);
  const recovery = docker(["exec", name, "node", "/app/apps/api/dist/cli/recover-admin.js"], { allowFailure: true });
  check("the administrator recovery command is available", recovery.stderr.includes("Usage:"), recovery.stderr.slice(-200));
  check("no test or build tooling is in the image", docker(["exec", name, "sh", "-c", "ls /app/node_modules/.pnpm | grep -cE '^(vitest|eslint|playwright|vite)@' || true"]).stdout === "0");

  const restarted = Date.now();
  docker(["restart", name]);
  if (!check("the server is ready again after a restart", await ready(name))) return;
  measured.push(`restart to ready: ${((Date.now() - restarted) / 1000).toFixed(1)} s`);

  const stopping = Date.now();
  docker(["stop", "-t", "30", name]);
  const seconds = (Date.now() - stopping) / 1000;
  measured.push(`stop: ${seconds.toFixed(1)} s, exit code ${state(name).ExitCode}`);
  check("the server stops on SIGTERM without being killed", seconds < 10 && state(name).ExitCode !== 137, `${seconds.toFixed(1)} s, exit ${state(name).ExitCode}`);

  remove(name);
  ({ name } = start("app", { data, backups }));
  if (!check("a recreated container starts on the same volumes", await ready(name))) return;
  token = await signIn(secret);
  check("data survives recreating the container", (await expenseNames(token)).includes("Before backup"));
  check("the profile image survives recreating the container", (await fetch(`${BASE}/me/avatar`, { headers: { Authorization: `Bearer ${token}` } })).ok);

  check("an expense is added after the backup", (await addExpense(token, groupId, "After backup")).status === 201);
  await reauthenticate(token, secret);
  const restore = await api("POST", "backups/restore", { token, body: { backupId: backup.id, confirmRestore: true } });
  check("the encrypted backup restores", restore.status === 200, `${restore.status} ${restore.body?.code ?? ""}`);
  if (!check("the server is ready after the restore", await ready(name))) return;
  token = await signIn(secret);
  const names = await expenseNames(token);
  check("the restore returns the data of the backup", names.includes("Before backup") && !names.includes("After backup"), names.join(", "));

  // What the running server has loaded, for judging image findings that have no fix.
  const maps = docker(["exec", name, "cat", "/proc/1/maps"]).stdout;
  const loaded = [...new Set((maps.match(/\/\S+\.so[\w.]*(?:\.node)?/g) ?? []).map((path) => path.split("/").at(-1)))].sort();
  measured.push(`libraries loaded by the server: ${loaded.join(" ")}`);
  const unused = loaded.filter((library) => /^lib(acl|mount|blkid|uuid|smartcols|lastlog2|sqlite3|tinfo|ncurses|perl)/.test(library));
  check("the server loads none of the unused system libraries", loaded.some((library) => library.startsWith("libquery_engine")) && unused.length === 0, unused.join(" ") || "database engine not found");
  // Also for judging findings: what could gain rights, and what every program Kost starts
  // (server, operator commands, migration engine) is linked against.
  const privileged = docker(["exec", name, "sh", "-c", "find / -xdev -type f -perm /6000 2>/dev/null | sort"]).stdout;
  check("no program in the image can gain rights", privileged === "", privileged.split("\n").join(" "));
  const tools = docker(["exec", name, "sh", "-c", "for tool in apt apt-get mount umount useradd adduser deluser passwd perl; do command -v $tool || true; done"]).stdout;
  check("no package, mount or account tools are in the image", tools === "", tools.split("\n").join(" "));
  const linked = docker(["exec", name, "sh", "-c",
    "for f in /usr/local/bin/node /usr/bin/openssl $(find /app/node_modules -type f \\( -name 'schema-engine-*' -o -name 'libquery_engine-*' \\)); do ldd \"$f\"; done | awk '{print $1}' | sed 's|.*/||' | sort -u"]).stdout;
  measured.push(`libraries linked by node, openssl and the database engines: ${linked.split("\n").join(" ")}`);

  const sealed = inVolume(`console.log(require("node:fs").readFileSync("/backups/${backup.fileName}").toString("base64"))`, [`${backups}:/backups`]);
  await reauthenticate(token, secret);
  const broken = Buffer.from(sealed, "base64");
  broken[broken.length - 20] ^= 1;
  const damaged = await api("POST", "backups/restore", { token, body: { archiveBase64: broken.toString("base64"), confirmRestore: true } });
  check("a damaged backup is refused", damaged.status === 400, `${damaged.status}`);
  check("a refused restore leaves the data as it was", (await expenseNames(token)).includes("Before backup"));

  // A small hard kill while writes are running: everything confirmed must still be there.
  const confirmed = [];
  let killed = false;
  const writing = (async () => {
    for (let n = 0; n < 150 && !killed; n++) {
      try {
        if ((await addExpense(token, groupId, `Load ${n}`)).status === 201) confirmed.push(`Load ${n}`);
        else await sleep(500);
      } catch {
        return;
      }
    }
  })();
  await sleep(1500);
  docker(["kill", name]);
  killed = true;
  await writing;
  docker(["start", name]);
  if (!check("the server is ready after being killed during writes", await ready(name))) return;
  token = await signIn(secret);
  const after = await expenseNames(token);
  const lost = confirmed.filter((expense) => !after.includes(expense));
  measured.push(`writes confirmed before the kill: ${confirmed.length}`);
  check("no confirmed write is lost when the server is killed", confirmed.length > 0 && lost.length === 0, `${confirmed.length} confirmed, ${lost.length} lost`);

  // Asked to stop while writes are running.
  const accepted = [];
  let stopped = false;
  const busy = (async () => {
    for (let n = 0; n < 30 && !stopped; n++) {
      try {
        if ((await addExpense(token, groupId, `Stopping ${n}`)).status === 201) accepted.push(`Stopping ${n}`);
      } catch {
        return;
      }
    }
  })();
  await sleep(300);
  docker(["stop", "-t", "30", name]);
  stopped = true;
  await busy;
  check("SIGTERM during writes ends the server cleanly", state(name).ExitCode !== 137, `exit ${state(name).ExitCode}`);
  docker(["start", name]);
  if (!check("the server is ready after being stopped during writes", await ready(name))) return;
  token = await signIn(secret);
  const kept = await expenseNames(token);
  check("no confirmed write is lost when the server is stopped", accepted.every((expense) => kept.includes(expense)), `${accepted.length} confirmed`);

  // Killed during a restore: the old data or the restored data, never a mixture or a dead end.
  for (const delay of [15, 250, 1500, 4000]) {
    token = await signIn(secret);
    const latest = (await addExpense(token, groupId, `Before kill ${delay}`)).status === 201;
    await reauthenticate(token, secret);
    const pending = api("POST", "backups/restore", { token, body: { backupId: backup.id, confirmRestore: true } }).catch(() => null);
    await sleep(delay);
    docker(["kill", name]);
    await pending;
    docker(["start", name]);
    if (!check(`the server is ready after being killed ${delay} ms into a restore`, await ready(name))) return;
    token = await signIn(secret);
    const found = await expenseNames(token);
    const restored = !found.includes(`Before kill ${delay}`);
    const whole = restored ? !found.some((expense) => expense.startsWith("Load ")) : latest && found.includes(confirmed[0]);
    measured.push(`restore killed after ${delay} ms left the ${restored ? "restored" : "previous"} data`);
    check(`data is whole after a restore interrupted at ${delay} ms`, found.includes("Before backup") && whole, `${found.length} expenses`);
    check(`the database passes verification after ${delay} ms`, docker(["exec", name, "node", "/app/apps/api/dist/cli/verify-db.js", "--file", "/data/kost.db"], { allowFailure: true }).status === 0);
    if (restored) {
      for (const expense of confirmed.slice(0, 3)) await addExpense(token, groupId, expense);
    }
  }

  // Encryption stays on when its key goes missing: fail, never write in the clear.
  remove(name);
  ({ name } = start("app", { data, backups, env: { BACKUP_ENCRYPTION_KEY: undefined } }));
  if (!check("the server starts without the backup key", await ready(name))) return;
  token = await signIn(secret);
  const before = backupFiles(backups);
  const unsealed = await api("POST", "backups", { token, body: {} });
  check("a backup is refused when its key is missing", unsealed.status >= 400, `${unsealed.status}`);
  check("no unencrypted backup is written instead", backupFiles(backups) === before);
  remove(name);

  // A backup volume with no room: the request fails and the server stays up.
  ({ name } = start("app", { data, args: ["--tmpfs", "/backups:size=64k,uid=1001,gid=1001,mode=700"] }));
  if (check("the server starts with a nearly full backup volume", await ready(name))) {
    token = await signIn(secret);
    const full = await api("POST", "backups", { token, body: {} });
    check("a backup onto a full disk fails", full.status >= 400, `${full.status}`);
    check("the server stays ready after that failure", (await fetch(`${BASE}/ready`)).ok);
    check("no partial backup is left on the full volume", docker(["exec", name, "sh", "-c", "ls -A /backups | wc -l"]).stdout === "0");
  }
  remove(name);

  // A second installation restores the first one's backup, as after losing the host's data.
  const fresh = volume("restore-data");
  const freshBackups = volume("restore-backups");
  ({ name } = start("restore", { data: fresh, backups: freshBackups }));
  if (!check("a second new installation becomes ready", await ready(name))) return;
  let other = (await setUp(name, "Replacement fixture")).accessToken;
  await reauthenticate(other);
  const recovered = await api("POST", "backups/restore", { token: other, body: { archiveBase64: bundle.toString("base64"), confirmRestore: true } });
  check("a downloaded backup restores onto a new installation with the same keys", recovered.status === 200, `${recovered.status} ${recovered.body?.code ?? ""}`);
  if (await ready(name)) {
    other = await signIn(secret);
    check("sign-in, two-factor secret and data come back with it", (await expenseNames(other)).includes("Before backup"));
    check("the profile image comes back with a downloaded backup", (await fetch(`${BASE}/me/avatar`, { headers: { Authorization: `Bearer ${other}` } })).ok);
  }
  remove(name);

  const stranger = volume("wrong-key-data");
  ({ name } = start("wrong-key", { data: stranger, env: { BACKUP_ENCRYPTION_KEY: randomBytes(32).toString("hex") } }));
  if (check("an installation with another backup key becomes ready", await ready(name))) {
    const token2 = (await setUp(name, "Other key fixture")).accessToken;
    await reauthenticate(token2);
    const refused = await api("POST", "backups/restore", { token: token2, body: { archiveBase64: sealed, confirmRestore: true } });
    check("a backup sealed with another key is refused", refused.status >= 400, `${refused.status}`);
  }
  remove(name);

  // Only the volumes and a temporary directory need to be writable.
  ({ name } = start("app", { data, backups, args: ["--read-only", "--tmpfs", "/tmp"] }));
  if (check("the server is ready with a read-only root filesystem", await ready(name))) {
    token = await signIn(secret);
    check("a backup works with a read-only root filesystem", (await api("POST", "backups", { token, body: {} })).status === 201);
  }
  remove(name);

  // Constrained memory, as on a small home server.
  ({ name } = start("app", { data, backups, args: ["--memory", "256m"] }));
  if (check("the server is ready within 256 MB of memory", await ready(name))) {
    token = await signIn(secret);
    check("a backup works within 256 MB of memory", (await api("POST", "backups", { token, body: {} })).status === 201);
    measured.push(`memory in use: ${docker(["stats", "--no-stream", "--format", "{{.MemUsage}}", name]).stdout}`);
    // The kernel's high-water mark covers the start, the sign-in and the backup.
    const peak = Number(docker(["exec", name, "cat", "/sys/fs/cgroup/memory.peak"], { allowFailure: true }).stdout);
    measured.push(peak ? `peak memory with a backup: ${(peak / 1024 / 1024).toFixed(0)} MiB of 256` : "peak memory: not reported by this host");
  }
  remove(name);
}

/** Host directories instead of named volumes, owned by the container user. */
async function bindMounts() {
  const folder = mkdtempSync(join(tmpdir(), "kost-bind-"));
  const [data, backups] = [join(folder, "data"), join(folder, "backups")];
  mkdirSync(data);
  mkdirSync(backups);
  const own = (owner) => docker(["run", "--rm", "--user", "0", "-v", `${folder}:/folder`, "--entrypoint", "chown", image, "-R", owner, "/folder"]);
  own("1001:1001");
  try {
    let { name } = start("bind", { data, backups });
    if (!check("the server starts on bind-mounted directories", await ready(name))) return;
    const token = (await setUp(name, "Bind fixture")).accessToken;
    await reauthenticate(token);
    check("a backup works on a bind mount", (await api("POST", "backups", { token, body: {} })).status === 201);
    const modes = docker(["exec", name, "sh", "-c", "stat -c '%a %u' /data/kost.db /backups/*"]).stdout.split("\n");
    check("the database and backups on a bind mount are owner-only", modes.every((mode) => mode === "600 1001"), modes.join(", "));
    remove(name);
  } finally {
    for (const name of [...containers]) remove(name);
    own(`${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`);
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Behind one TLS reverse proxy, as deployed: a reference for the checks on the real one. */
async function behindProxy() {
  const PROXY = "caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0";
  const folder = mkdtempSync(join(tmpdir(), "kost-proxy-"));
  writeFileSync(join(folder, "Caddyfile"), "{\n\tauto_https disable_redirects\n}\nlocalhost {\n\ttls internal\n\treverse_proxy kost:3001\n}\n");
  const network = `${PREFIX}-net`;
  const app = `${PREFIX}-proxied`;
  const proxy = `${PREFIX}-proxy`;
  const origin = "https://localhost:33443";
  docker(["network", "create", network]);
  // The proxy's certificate is from its own disposable authority.
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  BASE = `${origin}/api/v1`;
  try {
    docker(["run", "-d", "--name", app, "--network", network, "--network-alias", "kost",
      "-e", `APP_ENCRYPTION_KEY=${APP_KEY}`, "-e", `CORS_ORIGINS=${origin}`, "-e", "TRUST_PROXY=true", "-e", "COOKIE_SECURE=true", image]);
    containers.add(app);
    docker(["run", "-d", "--name", proxy, "--network", network, "-p", "127.0.0.1:33443:443", "-v", `${join(folder, "Caddyfile")}:/etc/caddy/Caddyfile:ro`, PROXY]);
    containers.add(proxy);
    let up = false;
    for (let waited = 0; waited < 90 && !up; waited++) {
      up = await fetch(`${BASE}/ready`).then((res) => res.ok, () => false);
      if (!up) await sleep(1000);
    }
    if (!check("proxy: the app is ready over HTTPS", up)) return;
    await setUp(app, "Proxy fixture");
    const login = await api("POST", "auth/login", { body: { identifier: USERNAME, password: PASSWORD }, headers: { Origin: origin } });
    secrets.push(login.body?.accessToken ?? "");
    const session = login.cookies.find((cookie) => cookie.startsWith("kost_session=")) ?? "";
    check("proxy: the session cookie is Secure, HttpOnly and SameSite=Lax", /;\s*Secure/i.test(session) && /;\s*HttpOnly/i.test(session) && /SameSite=Lax/i.test(session));
    const page = await fetch(`${origin}/`);
    check("proxy: the page is revalidated, carries a content policy and HSTS", page.headers.get("cache-control") === "no-cache" && Boolean(page.headers.get("content-security-policy")) && Boolean(page.headers.get("strict-transport-security")));
    const asset = (await page.text()).match(/\/assets\/[^"]+\.js/)?.[0];
    check("proxy: a hashed asset may be cached and keeps its type", Boolean(asset) && await fetch(`${origin}${asset}`).then((res) => (res.headers.get("cache-control") ?? "").includes("immutable") && (res.headers.get("content-type") ?? "").includes("javascript")));
    check("proxy: build metadata is never cached", (await fetch(`${origin}/build.json`)).headers.get("cache-control") === "no-store");
    check("proxy: API responses are never cached", ((await fetch(`${BASE}/health`)).headers.get("cache-control") ?? "").includes("no-store"));
    const foreign = await fetch(`${BASE}/health`, { headers: { Origin: "https://elsewhere.example.test" } });
    check("proxy: another origin is not allowed", !foreign.headers.get("access-control-allow-origin"));
    // A new claimed address on every attempt must not reset the sign-in limit.
    let refused = false;
    for (let attempt = 0; attempt < 16 && !refused; attempt++) {
      const answer = await api("POST", "auth/login", { body: { identifier: "nobody_here", password: PASSWORD }, headers: { "X-Forwarded-For": `203.0.113.${attempt}` } });
      refused = answer.status === 429;
    }
    check("proxy: forged forwarded addresses do not reset the sign-in limit", refused);
  } finally {
    for (const name of [app, proxy]) remove(name);
    docker(["network", "rm", network], { allowFailure: true });
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    BASE = `${ORIGIN}/api/v1`;
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Configurations that must not serve requests. */
async function refusals() {
  let { name } = start("no-key", { env: { APP_ENCRYPTION_KEY: undefined } });
  check("starting without an application key is refused", (await exitCode(name)) > 0);
  remove(name);

  ({ name } = start("no-origin", { env: { CORS_ORIGINS: undefined } }));
  check("starting without the allowed origin is refused", (await exitCode(name)) > 0);
  remove(name);

  ({ name } = start("read-only-data", { args: ["--tmpfs", "/data:ro"] }));
  check("starting with a data volume that cannot be written is refused", (await exitCode(name)) > 0);
  remove(name);

  // A mistyped or absent bind path: Docker creates it for root, and the server must not start on it.
  ({ name } = start("missing-bind", { args: ["-v", `/tmp/${PREFIX}-no-such-directory-${process.pid}:/data`] }));
  check("starting with a bind path that did not exist is refused", (await exitCode(name)) > 0);
  remove(name);

  const entry = start("broken-entrypoint", { args: ["--entrypoint", "/app/no-such-entrypoint"] });
  check("a broken entrypoint does not come up", !entry.started || (await exitCode(entry.name)) > 0);
  remove(entry.name);

  ({ name } = start("no-shell", { args: ["--tmpfs", "/app/public"] }));
  check("a container without the web app is alive but not ready", !(await ready(name, 30)) && (await fetch(`${BASE}/health`)).ok);
  remove(name);

  const corrupt = volume("corrupt-data");
  inVolume(`require("node:fs").writeFileSync("/data/kost.db","not a database ".repeat(500))`, [`${corrupt}:/data`]);
  const original = hashOf(corrupt, "/data/kost.db");
  ({ name } = start("corrupt", { data: corrupt }));
  check("a damaged database stops the start", (await exitCode(name)) > 0);
  check("the refusal is stated in the log", output(name).includes("No migration was started"));
  check("the damaged database is left untouched", hashOf(corrupt, "/data/kost.db") === original);
  remove(name);

  const newer = volume("newer-data");
  ({ name } = start("newer", { data: newer }));
  if (!check("an installation for the newer-schema case becomes ready", await ready(name))) return;
  docker(["stop", name]);
  remove(name);
  inVolume(
    `const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("/data/kost.db");` +
    `db.exec("INSERT INTO _prisma_migrations (id,checksum,migration_name,started_at,finished_at,applied_steps_count) VALUES ('x','x','29990101000000_from_the_future',datetime('now'),datetime('now'),1)");db.close()`,
    [`${newer}:/data`],
  );
  ({ name } = start("newer", { data: newer }));
  check("a database from a newer release stops the start", (await exitCode(name)) > 0);
  remove(name);
}

/** Upgrade from an earlier image, a migration that fails, and the way back. */
async function upgrade() {
  const data = volume("upgrade-data");
  const backups = volume("upgrade-backups");
  let { name } = start("earlier", { run: earlierImage, data, backups });
  if (!check("the earlier release becomes ready", await ready(name))) return;
  const initialized = await setUp(name, "Upgrade fixture");
  check("the earlier release holds data", (await addExpense(initialized.accessToken, initialized.sharedGroupId, "From the earlier release")).status === 201);
  docker(["stop", name]);
  remove(name);

  inVolume(`const fs=require("node:fs");fs.mkdirSync("/data/uploads/avatars",{recursive:true});fs.writeFileSync("/data/uploads/avatars/synthetic.png",Buffer.from("${PNG}","base64"))`, [`${data}:/data`]);
  const uploaded = hashOf(data, "/data/uploads/avatars/synthetic.png");

  // Keep an untouched copy of the earlier database for the failing-migration case.
  const failing = volume("failing-data");
  const failingBackups = volume("failing-backups");
  inVolume(`require("node:fs").cpSync("/from","/data",{recursive:true})`, [`${data}:/from`, `${failing}:/data`]);

  ({ name } = start("upgraded", { data, backups }));
  if (!check("the current release starts on the earlier volumes", await ready(name))) return;
  let token = await signIn();
  check("data is intact after the upgrade", (await expenseNames(token)).includes("From the earlier release"));
  const sets = JSON.parse(backupFiles(backups)).filter((entry) => entry.startsWith("pre-migration-"));
  check("the upgrade recorded one verified pre-migration set", sets.length === 1, `${sets.length}`);
  docker(["stop", name]);
  remove(name);
  if (sets[0]) {
    inVolume(
      `const fs=require("node:fs");fs.rmSync("/data/uploads/avatars/synthetic.png");fs.cpSync("/backups/${sets[0]}/uploads","/data/uploads",{recursive:true})`,
      [`${data}:/data`, `${backups}:/backups`],
    );
    check("an uploaded file comes back from the recovery set", hashOf(data, "/data/uploads/avatars/synthetic.png") === uploaded);
  }

  // Roll back: put the recorded database in place of the migrated one, then run the earlier image.
  const rollBack = (volumeName, backupVolume, set) => inVolume(
    `const fs=require("node:fs");for(const f of ["/data/kost.db","/data/kost.db-wal","/data/kost.db-shm"])if(fs.existsSync(f))fs.renameSync(f,f+".failed");` +
    `fs.copyFileSync("/backups/${set}/database.sqlite","/data/kost.db")`,
    [`${volumeName}:/data`, `${backupVolume}:/backups`],
  );
  if (sets[0]) {
    rollBack(data, backups, sets[0]);
    ({ name } = start("rolled-back", { run: earlierImage, data, backups }));
    if (check("the earlier release starts on the restored database", await ready(name))) {
      token = await signIn();
      check("data is intact after rolling back", (await expenseNames(token)).includes("From the earlier release"));
    }
    remove(name);
  }

  // A migration that fails part-way: a column the next migration adds is already there.
  inVolume(
    `const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("/data/kost.db");db.exec("ALTER TABLE participants ADD COLUMN first_name TEXT");db.close()`,
    [`${failing}:/data`],
  );
  ({ name } = start("failing", { data: failing, backups: failingBackups }));
  check("a failing migration stops the start", (await exitCode(name)) > 0);
  remove(name);
  const kept = JSON.parse(backupFiles(failingBackups)).filter((entry) => entry.startsWith("pre-migration-"));
  if (!check("the set recorded before the failed migration is kept", kept.length === 1, `${kept.length}`)) return;
  ({ name } = start("failing", { data: failing, backups: failingBackups }));
  check("restarting after a failed migration still does not serve", (await exitCode(name)) > 0);
  remove(name);
  rollBack(failing, failingBackups, kept[0]);
  ({ name } = start("recovered", { run: earlierImage, data: failing, backups: failingBackups }));
  if (check("the earlier release starts after the failed migration is rolled back", await ready(name))) {
    token = await signIn();
    check("data is intact after the failed migration", (await expenseNames(token)).includes("From the earlier release"));
  }
  remove(name);
}

const deploymentEnvironment = () => ({
  APP_ENCRYPTION_KEY: APP_KEY, BACKUP_ENCRYPTION_KEY: BACKUP_KEY, CORS_ORIGINS: BASE.replace("/api/v1", ""), COOKIE_SECURE: "false",
});

/** Waits for a healthy container, which a manager may still be creating or replacing. */
async function healthy(name, { replaces, seconds = 180 } = {}) {
  for (let waited = 0; waited < seconds; waited++) {
    const found = docker(["inspect", "-f", "{{.Id}} {{json .State}}", name], { allowFailure: true });
    if (found.status === 0) {
      const id = found.stdout.slice(0, found.stdout.indexOf(" "));
      const current = JSON.parse(found.stdout.slice(id.length + 1));
      if (id !== replaces && current.Health?.Status === "healthy") return true;
    }
    await sleep(1000);
  }
  return false;
}

/** What the deployment files promise about the running container. */
function checkHardening(label, name) {
  const config = JSON.parse(docker(["inspect", "-f", "{{json .HostConfig}}", name]).stdout);
  check(`${label}: all capabilities are dropped`, config.CapDrop?.includes("ALL"));
  check(`${label}: no new privileges`, config.SecurityOpt?.some((option) => option.startsWith("no-new-privileges")));
  const published = Object.values(config.PortBindings ?? {}).flat();
  check(`${label}: the port is published on this machine only`, published.length > 0 && published.every((port) => port.HostIp === "127.0.0.1"), JSON.stringify(published));
  check(`${label}: logs are rotated`, config.LogConfig?.Config?.["max-size"] === "10m" && config.LogConfig?.Config?.["max-file"] === "3", JSON.stringify(config.LogConfig));
}

/** The documented Compose quick start, then stop and start again. */
async function compose() {
  const folder = mkdtempSync(join(tmpdir(), "kost-compose-"));
  const override = join(folder, "image.yml");
  writeFileSync(override, `services:\n  kost:\n    image: ${image}\n`);
  const environment = { ...deploymentEnvironment(), KOST_PORT: String(PORT) };
  Object.assign(process.env, environment);
  const project = `${PREFIX}-compose`;
  const run = (...args) => docker(["compose", "-p", project, "-f", "deploy/docker-compose.yml", "-f", override, ...args]);
  try {
    run("up", "-d", "--no-build");
    containers.add("kost-app");
    if (!check("Compose: the container becomes healthy", await healthy("kost-app"))) return;
    checkHardening("Compose", "kost-app");
    const mounted = JSON.parse(docker(["inspect", "-f", "{{json .Mounts}}", "kost-app"]).stdout).map((mount) => `${mount.Name}:${mount.Destination}`).sort().join();
    check("Compose: data and backups are on named volumes", mounted === `${project}_kost_backups:/backups,${project}_kost_data:/data`, mounted);
    const printed = run("exec", "-T", "kost", "kost", "setup-status").stdout;
    check("Compose: the documented CLI command works", printed.includes("Initialized : No"));
    const initialized = await setUp("kost-app", "Compose fixture");
    check("Compose: a signed-in change is stored", (await addExpense(initialized.accessToken, initialized.sharedGroupId, "Through Compose")).status === 201);
    logs.push(output("kost-app"));
    run("down");
    run("up", "-d", "--no-build");
    if (!check("Compose: healthy again after down and up", await healthy("kost-app"))) return;
    check("Compose: data survives down and up", (await expenseNames(await signIn())).includes("Through Compose"));
    logs.push(output("kost-app"));
    // Write more than the files may hold: three of 10 MB, the oldest dropped.
    docker(["exec", "kost-app", "sh", "-c", "yes synthetic-log-line | head -c 45000000 > /proc/1/fd/1"]);
    await sleep(3000);
    const retained = docker(["logs", "kost-app"]).stdout.length;
    measured.push(`log retained after 45 MB written: ${(retained / 1e6).toFixed(1)} MB`);
    check("Compose: logs rotate and stay within their limit", retained > 0 && retained <= 31_000_000, `${retained} bytes`);
  } finally {
    run("down", "-v", "--remove-orphans");
    containers.delete("kost-app");
    for (const key of Object.keys(environment)) delete process.env[key];
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The isolated stack: setup, restart, recreation, an encrypted backup and its upload. */
async function isolatedCompose() {
  const port = 33101;
  const name = "kost-validation-app";
  const environment = {
    APP_ENCRYPTION_KEY: APP_KEY, BACKUP_ENCRYPTION_KEY: BACKUP_KEY,
    KOST_VALIDATION_IMAGE: image, KOST_VALIDATION_PORT: String(port),
  };
  Object.assign(process.env, environment);
  BASE = `http://127.0.0.1:${port}/api/v1`;
  const run = (...args) => docker(["compose", "-f", "deploy/validation/compose.yml", ...args]);
  try {
    // A run that was cut off may have left this stack behind; nothing else has its name.
    run("down", "-v", "--remove-orphans");
    run("up", "-d", "--no-build");
    containers.add(name);
    if (!check("isolated stack: the container becomes healthy", await healthy(name))) return;
    checkHardening("isolated stack", name);
    const initialized = await setUp(name, "Isolated fixture");
    check("isolated stack: an expense is stored", (await addExpense(initialized.accessToken, initialized.sharedGroupId, "Before backup")).status === 201);
    let token = await signIn();
    await reauthenticate(token);
    const backup = await expectOk("POST", "backups", { token, body: {} });
    check("isolated stack: a new installation encrypts its backup", backup.isEncrypted === true && backup.fileName.endsWith(".kostenc"));
    const download = await fetch(`${BASE}/backups/${backup.id}/download`, { headers: { Authorization: `Bearer ${token}` } });
    const file = Buffer.from(await download.arrayBuffer());
    check("isolated stack: the backup downloads", download.ok && file.length === Number(download.headers.get("content-length")), `${download.status}`);
    check("isolated stack: an expense is added after the backup", (await addExpense(token, initialized.sharedGroupId, "After backup")).status === 201);

    logs.push(output(name));
    run("restart");
    if (!check("isolated stack: ready after a restart", await ready(name))) return;
    check("isolated stack: data survives a restart", (await expenseNames(await signIn())).includes("After backup"));
    logs.push(output(name));
    run("down");
    run("up", "-d", "--no-build");
    if (!check("isolated stack: healthy after down and up", await healthy(name))) return;
    token = await signIn();
    check("isolated stack: data survives recreating the stack", (await expenseNames(token)).includes("After backup"));

    await reauthenticate(token);
    const form = new FormData();
    form.set("confirmRestore", "true");
    form.set("backup", new Blob([file]), "backup.kostset");
    const restored = await fetch(`${BASE}/backups/restore/upload`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    check("isolated stack: the encrypted backup restores from an uploaded file", restored.status === 200, `${restored.status} ${restored.status === 200 ? "" : await restored.text()}`);
    if (!check("isolated stack: ready after the restore", await ready(name))) return;
    const names = await expenseNames(await signIn());
    check("isolated stack: the restore returns the data of the backup", names.includes("Before backup") && !names.includes("After backup"), names.join(", "));
    check("isolated stack: the upload leaves no temporary files", docker(["exec", name, "sh", "-c", "ls -A /data | grep -c '^.kost-restore-' || true"]).stdout === "0");
    logs.push(output(name));
  } finally {
    run("down", "-v", "--remove-orphans");
    containers.delete(name);
    for (const key of Object.keys(environment)) delete process.env[key];
    BASE = `${ORIGIN}/api/v1`;
  }
}

/** A backup made on another machine, restored on empty volumes as acceptance item A4 does it. */
async function restoreElsewhere() {
  const port = 33211;
  const project = "kost-a4-check";
  const name = `${project}-kost-1`;
  const folder = resolve(restoreSet);
  const state = JSON.parse(readFileSync(join(folder, "state.json"), "utf8"));
  secrets.push(...Object.values(state.keys), state.password, state.totpSecret, state.sessionToken);
  measured.push(`backup to restore was made on: ${state.madeOn}`);
  const settings = { ...state.keys, KOST_A4_IMAGE: image, KOST_A4_PORT: String(port) };
  Object.assign(process.env, settings);
  const compose = (args, options) => docker(["compose", "-p", project, "-f", "deploy/acceptance/compose.yml", ...args], options);
  const remains = () => docker(["volume", "ls", "-q", "--filter", `label=com.docker.compose.project=${project}`]).stdout;
  const erase = () => compose(["--profile", "tools", "down", "-v", "--remove-orphans"]);
  BASE = `http://127.0.0.1:${port}/api/v1`;
  try {
    for (const [form, directory, file] of [["backup folder", join(folder, "server"), state.backup], ["downloaded file", folder, "downloaded.kostset"]]) {
      const label = `restore elsewhere, ${form}`;
      const own = (text, passes, detail) => check(`${label}: ${text}`, passes, detail);
      erase();
      Object.assign(process.env, { KOST_A4_INCOMING: directory, KOST_A4_BACKUP: file });
      const other = { APP_ENCRYPTION_KEY: APP_KEY, BACKUP_ENCRYPTION_KEY: BACKUP_KEY };
      const wrong = compose(["run", "-T", "--rm", ...Object.entries(other).flatMap(([key, value]) => ["-e", `${key}=${value}`]), "restore"], { allowFailure: true });
      own("other keys do not open it", wrong.status !== 0 && wrong.stderr.includes("Restore failed"), wrong.stderr.slice(-300));
      const restored = compose(["run", "-T", "--rm", "restore"], { allowFailure: true });
      if (!own("the command restores it on an empty volume, with its image", restored.status === 0 && restored.stdout.includes("1 uploaded file(s) restored"), (restored.stdout + restored.stderr).slice(-400))) continue;
      own("its schema is what this version ships", compose(["run", "-T", "--rm", "verify", "--restorable"], { allowFailure: true }).status === 0);
      const financial = compose(["run", "-T", "--rm", "verify", "--financial"], { allowFailure: true });
      own("the financial checks find nothing wrong", financial.status === 0 && JSON.parse(financial.stdout).ok === true, financial.stdout.slice(0, 300));
      const open = compose(["run", "-T", "--rm", "--entrypoint", "node", "verify", "-e",
        'const {DatabaseSync}=require("node:sqlite");console.log(new DatabaseSync("/data/kost.db").prepare("SELECT count(*) AS open FROM sessions WHERE revoked_at IS NULL").get().open)']);
      own("no session is open before the first sign-in", open.stdout === "0", open.stdout);

      compose(["up", "-d", "--no-build"]);
      containers.add(name);
      if (!own("the server starts on the restored data", await healthy(name))) continue;
      checkHardening(label, name);
      own("scheduled jobs are off", docker(["exec", name, "printenv", "SCHEDULER_ENABLED"]).stdout === "false");
      const outward = docker(["exec", name, "node", "-e",
        'require("node:net").connect({host:"1.1.1.1",port:443,timeout:4000}).on("connect",()=>process.exit(0)).on("error",()=>process.exit(3)).on("timeout",()=>process.exit(3))'], { allowFailure: true });
      own("the container cannot connect out", outward.status === 3, `exit code ${outward.status}`);
      await verifyRestored(`http://127.0.0.1:${port}`, state, own);
      logs.push(output(name));
    }
    erase();
    check("restore elsewhere: the documented cleanup leaves no volume", remains() === "", remains());
  } finally {
    erase();
    containers.delete(name);
    for (const key of [...Object.keys(settings), "KOST_A4_INCOMING", "KOST_A4_BACKUP"]) delete process.env[key];
    BASE = `${ORIGIN}/api/v1`;
  }
}

/** The stack template deployed and redeployed through Portainer's API. */
async function portainer() {
  const PORTAINER = "portainer/portainer-ce:2.45.6@sha256:5f54937b7cd8db38d917f529153ad77bdd79752fc6beef9b34b45c6ef305ab9f";
  const folder = mkdtempSync(join(tmpdir(), "kost-portainer-"));
  const password = `Synthetic-${randomBytes(12).toString("hex")}`;
  secrets.push(password);
  writeFileSync(join(folder, "password"), password);
  const name = `${PREFIX}-portainer`;
  const manager = volume("portainer");
  const admin = "http://127.0.0.1:39000/api";
  BASE = "http://127.0.0.1:3001/api/v1";
  let token;
  let stack;
  let endpoint;
  const call = async (method, path, body, form) => {
    const response = await fetch(`${admin}/${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: form ?? (body ? JSON.stringify(body) : undefined),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Portainer ${method} ${path} answered ${response.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
  try {
    const stackFileContent = readFileSync("deploy/portainer-stack.yml", "utf8");
    // The image under test answers to the name the template asks for.
    docker(["tag", image, stackFileContent.match(/image: (\S+)/)[1]]);
    docker(["run", "-d", "--name", name, "-p", "127.0.0.1:39000:9000",
      "-v", "/var/run/docker.sock:/var/run/docker.sock", "-v", `${manager}:/data`, "-v", `${join(folder, "password")}:/password:ro`,
      PORTAINER, "--http-enabled", "--admin-password-file", "/password"]);
    containers.add(name);
    for (let waited = 0; waited < 60 && !token; waited++) {
      token = await call("POST", "auth", { Username: "admin", Password: password }).then((result) => result.jwt, () => undefined);
      if (!token) await sleep(1000);
    }
    if (!token) throw new Error("Portainer did not accept the administrator password.");
    secrets.push(token);
    endpoint = (await call("GET", "endpoints"))[0]?.Id;
    if (!endpoint) {
      const form = new FormData();
      form.set("Name", "local");
      form.set("EndpointCreationType", "1");
      endpoint = (await call("POST", "endpoints", undefined, form)).Id;
    }
    const environment = (extra = {}) => Object.entries({ ...deploymentEnvironment(), ...extra }).map(([key, value]) => ({ name: key, value }));
    stack = (await call("POST", `stacks/create/standalone/string?endpointId=${endpoint}`, { name: "kost", stackFileContent, env: environment() })).Id;
    containers.add("kost-app");
    const why = async () => JSON.stringify(await call("GET", `stacks/${stack}`).then((found) => [found.Status, found.DeploymentStatus?.at(-1)], () => null));
    if (!await healthy("kost-app")) return void check("Portainer: the stack template deploys and becomes healthy", false, await why());
    check("Portainer: the stack template deploys and becomes healthy", true);
    checkHardening("Portainer", "kost-app");
    const initialized = await setUp("kost-app", "Portainer fixture");
    check("Portainer: a signed-in change is stored", (await addExpense(initialized.accessToken, initialized.sharedGroupId, "Through Portainer")).status === 201);
    const mounts = () => JSON.parse(docker(["inspect", "-f", "{{json .Mounts}}", "kost-app"]).stdout).map((mount) => `${mount.Name}:${mount.Destination}`).sort().join();
    const before = { mounts: mounts(), id: docker(["inspect", "-f", "{{.Id}}", "kost-app"]).stdout };
    logs.push(output("kost-app"));

    await call("PUT", `stacks/${stack}?endpointId=${endpoint}`, { stackFileContent, env: environment({ RECOVERY_RETENTION_DAYS: "45" }), prune: false, pullImage: false });
    if (!await healthy("kost-app", { replaces: before.id })) return void check("Portainer: a redeploy replaces the container and becomes healthy", false, await why());
    check("Portainer: a redeploy replaces the container and becomes healthy", true);
    check("Portainer: a changed variable reaches the server", docker(["exec", "kost-app", "printenv", "RECOVERY_RETENTION_DAYS"]).stdout === "45");
    check("Portainer: the same volumes are mounted after the redeploy", mounts() === before.mounts, mounts());
    check("Portainer: data survives the redeploy", (await expenseNames(await signIn())).includes("Through Portainer"));
    logs.push(output("kost-app"));
  } finally {
    if (stack) await call("DELETE", `stacks/${stack}?endpointId=${endpoint}`).catch(() => undefined);
    docker(["rm", "-f", "kost-app"], { allowFailure: true });
    containers.delete("kost-app");
    for (const leftover of docker(["volume", "ls", "-q", "--filter", "name=kost_kost_"]).stdout.split("\n").filter(Boolean)) volumes.add(leftover);
    docker(["rm", "-f", name], { allowFailure: true });
    containers.delete(name);
    BASE = `${ORIGIN}/api/v1`;
    rmSync(folder, { recursive: true, force: true });
  }
}

function report() {
  const written = logs.join("\n");
  check("no key, password, code or token appears in any container log", secrets.every((secret) => !written.includes(secret)));
  const summary = [
    `${passed.length} passed, ${failed.length} failed`,
    ...measured,
    ...passed.map((label) => `PASS ${label}`),
    ...failed.map((label) => `FAIL ${label}`),
  ];
  // Annotations can be read without access to the job log.
  if (process.env.GITHUB_ACTIONS) {
    console.log(`::notice title=Container acceptance::${summary.join("%0A")}`);
    for (const label of failed.slice(0, 9)) console.log(`::error title=Container acceptance::${label}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Container acceptance\n\n${summary.join("\n- ")}\n`);
  }
  console.log(`\n${passed.length} passed, ${failed.length} failed`);
}

try {
  measured.push(`image size: ${(Number(docker(["image", "inspect", "-f", "{{.Size}}", image]).stdout) / 1024 / 1024).toFixed(0)} MiB`);
  const scenarios = [["lifecycle", lifecycle], ["refusals", refusals], ["upgrade", earlierImage ? upgrade : null],
    ["isolated stack", isolatedStack ? isolatedCompose : null], ["restore elsewhere", restoreSet ? restoreElsewhere : null],
    ["bind mount", deployments ? bindMounts : null], ["reverse proxy", deployments ? behindProxy : null],
    ["Compose", deployments ? compose : null], ["Portainer", deployments ? portainer : null]];
  for (const [title, scenario] of scenarios) {
    if (!scenario) continue;
    try {
      await scenario();
    } catch (error) {
      check(`the ${title} checks run to the end`, false, error.message);
      for (const name of containers) console.log(output(name).slice(-4000));
    }
    for (const name of [...containers]) remove(name);
  }
} finally {
  for (const name of [...containers]) remove(name);
  for (const name of volumes) docker(["volume", "rm", "-f", name], { allowFailure: true });
  report();
}
process.exit(failed.length ? 1 : 0);
