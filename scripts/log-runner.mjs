// Runs a Node program with its standard output and error in rotated log files.
// scripts/kost-local.ps1 starts the local server and web server through it; a container
// logs through its runtime instead. It passes the environment on and records nothing of
// its own beyond rotation failures, named by file name only.
//
//   node log-runner.mjs --out a.log --err b.log [--max-mb 10] [--keep 5] [--max-age-days 30] -- program.js args
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { createRotatingLog } from "./log-rotation.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    err: { type: "string" },
    "max-mb": { type: "string", default: "10" },
    keep: { type: "string", default: "5" },
    "max-age-days": { type: "string", default: "30" },
  },
});

const positive = (name) => {
  if (!/^[1-9]\d{0,5}$/.test(values[name])) throw new Error(`--${name} must be a whole number above zero.`);
  return Number(values[name]);
};
if (!values.out || !values.err || positionals.length === 0) throw new Error("--out, --err and a program are required.");
const limits = { maxBytes: positive("max-mb") * 1024 * 1024, keep: positive("keep"), maxAgeDays: positive("max-age-days") };

let errors;
const warn = (message) => errors?.write(Buffer.from(`log-runner: ${message}\n`));
errors = createRotatingLog(values.err, { ...limits, warn });
const output = createRotatingLog(values.out, { ...limits, warn });
errors.start();
output.start();
// Age is checked as time passes too, not only when a file fills up.
setInterval(() => { output.prune(); errors.prune(); }, 60 * 60 * 1000).unref();

const child = spawn(process.execPath, positionals, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
child.stdout.on("data", (chunk) => output.write(chunk));
child.stderr.on("data", (chunk) => errors.write(chunk));
child.on("error", (error) => {
  warn(`could not start the program (${error.code ?? error.name})`);
  process.exitCode = 1;
});
child.on("close", (code) => {
  output.end();
  errors.end();
  process.exitCode = code ?? 1;
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
