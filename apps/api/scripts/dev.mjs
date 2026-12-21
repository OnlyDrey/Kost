import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { setTimeout } from "node:timers";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tscBin = require.resolve("typescript/bin/tsc", { paths: [apiDir] });
const mainEntry = resolve(apiDir, "dist/main.js");

// Perform an initial TypeScript build with full emitDecoratorMetadata support
// before starting the NestJS server. (tsx/esbuild strips design:paramtypes.)
const initialBuild = spawnSync(
  process.execPath,
  [tscBin, "-p", "tsconfig.build.json"],
  { cwd: apiDir, stdio: "inherit" },
);

if (initialBuild.status !== 0) {
  process.exit(initialBuild.status ?? 1);
}

const tscWatch = spawn(
  process.execPath,
  [tscBin, "-p", "tsconfig.build.json", "--watch", "--preserveWatchOutput"],
  { cwd: apiDir, stdio: "inherit" },
);

const server = spawn(process.execPath, ["--watch", mainEntry], {
  cwd: apiDir,
  stdio: "inherit",
});

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (!server.killed) server.kill("SIGTERM");
  if (!tscWatch.killed) tscWatch.kill("SIGTERM");
  setTimeout(() => process.exit(code), 150).unref();
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

server.on("exit", (code) => {
  if (!shuttingDown) shutdown(code ?? 0);
});
tscWatch.on("exit", (code) => {
  if (!shuttingDown && code && code !== 0) shutdown(code);
});
