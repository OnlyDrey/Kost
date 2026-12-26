import { spawnSync } from "node:child_process";
import {
  appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** The log files of the local Windows installation (scripts/kost-local.ps1). */
const scripts = resolve(__dirname, "../../../../scripts");

interface RotatingLog { start(): void; write(chunk: Buffer): void; end(): void; prune(now?: number): void }
type Create = (path: string, options: object) => RotatingLog;

describe("local log rotation", () => {
  let createRotatingLog: Create;
  let dir = "";
  let active = "";
  const limits = { maxBytes: 100, keep: 3, maxAgeDays: 30 };
  const line = (n: number) => Buffer.from(`line ${String(n).padStart(3, "0")} ${"x".repeat(30)}\n`); // 40 bytes
  const names = () => readdirSync(dir).sort();
  /** Oldest first, so the lines read in the order they were written. */
  const everything = () => ["stream.3.log", "stream.2.log", "stream.1.log", "stream.log"]
    .filter((name) => existsSync(join(dir, name)))
    .map((name) => readFileSync(join(dir, name), "utf8")).join("");

  beforeAll(async () => {
    ({ createRotatingLog } = await import(pathToFileURL(join(scripts, "log-rotation.mjs")).href) as { createRotatingLog: Create });
  });
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "kost-log-")); active = join(dir, "stream.log"); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it("keeps whole lines, never passes the size limit and holds only the newest files", () => {
    const log = createRotatingLog(active, limits);
    log.start();
    for (let n = 1; n <= 20; n++) log.write(line(n));
    expect(names()).toEqual(["stream.1.log", "stream.2.log", "stream.3.log", "stream.log"]);
    for (const name of names()) expect(statSync(join(dir, name)).size).toBeLessThanOrEqual(limits.maxBytes);
    const kept = everything().trimEnd().split("\n");
    // Eight lines in four files: the last eight written, each complete and in order.
    expect(kept).toEqual(Array.from({ length: 8 }, (_, i) => line(13 + i).toString().trimEnd()));
  });

  it("splits one write larger than a whole file without losing a byte", () => {
    const log = createRotatingLog(active, limits);
    log.write(Buffer.from(`${"a".repeat(250)}\n`));
    expect(everything()).toBe(`${"a".repeat(250)}\n`);
    expect(statSync(active).size).toBeLessThanOrEqual(limits.maxBytes);
  });

  it("does not cut a line that arrives in pieces in two, and writes an unfinished last line at the end", () => {
    const log = createRotatingLog(active, limits);
    log.write(line(1));
    log.write(line(2));
    const third = line(3);
    log.write(third.subarray(0, 10));
    log.write(third.subarray(10));
    log.write(Buffer.from("no newline"));
    expect(readFileSync(join(dir, "stream.1.log"), "utf8")).toBe(`${line(1)}${line(2)}`);
    expect(readFileSync(active, "utf8")).toBe(third.toString());
    log.end();
    expect(readFileSync(active, "utf8")).toBe(`${third}no newline`);
  });

  it("puts the previous run aside when a new one starts", () => {
    writeFileSync(active, "previous run\n");
    createRotatingLog(active, limits).start();
    expect(readFileSync(join(dir, "stream.1.log"), "utf8")).toBe("previous run\n");
    expect(readFileSync(active, "utf8")).toBe("");
  });

  it("removes rotated files by age and number, never the active or an unrelated file", () => {
    const old = new Date(Date.now() - 31 * 86_400_000);
    for (const name of ["stream.log", "stream.1.log", "stream.2.log", "stream.9.log", "other.1.log", "stream.1.log.bak", "state.json"]) {
      writeFileSync(join(dir, name), "x\n");
    }
    for (const name of ["stream.log", "stream.2.log", "other.1.log", "stream.1.log.bak", "state.json"]) {
      utimesSync(join(dir, name), old, old);
    }
    createRotatingLog(active, limits).prune();
    expect(names()).toEqual(["other.1.log", "state.json", "stream.1.log", "stream.1.log.bak", "stream.log"]);
  });

  it("keeps writing when rotation fails, discards no older file by retrying, and recovers", () => {
    const warnings: string[] = [];
    let locked = false;
    const log = createRotatingLog(active, {
      ...limits,
      warn: (message: string) => warnings.push(message),
      files: {
        appendFileSync, readdirSync, rmSync, statSync,
        renameSync: (from: string, to: string) => {
          if (locked && from === active) throw new Error("EBUSY");
          renameSync(from, to);
        },
      },
    });
    for (let n = 1; n <= 8; n++) log.write(line(n));
    locked = true;
    for (let n = 9; n <= 30; n++) log.write(line(n));
    expect(warnings[0]).toBe("could not rotate stream.log; still writing to it");
    expect(warnings.length).toBeGreaterThan(1);
    // Everything written while the file could not be moved is in it, and the earlier files remain.
    expect(readFileSync(active, "utf8")).toContain("line 030");
    expect(everything()).toContain("line 003");
    locked = false;
    for (let n = 31; n <= 40; n++) log.write(line(n));
    expect(statSync(active).size).toBeLessThanOrEqual(limits.maxBytes);
    expect(everything()).toContain("line 040");
  });

  it("keeps writing when an expired file cannot be removed", () => {
    const warnings: string[] = [];
    writeFileSync(join(dir, "stream.9.log"), "x\n");
    const log = createRotatingLog(active, {
      ...limits,
      warn: (message: string) => warnings.push(message),
      files: {
        appendFileSync, readdirSync, renameSync, statSync,
        rmSync: () => { throw new Error("EPERM"); },
      },
    });
    log.prune();
    log.write(line(1));
    expect(warnings).toEqual(["could not remove stream.9.log; will try again"]);
    expect(readFileSync(active, "utf8")).toBe(line(1).toString());
  });

  it("runs a program with separate rotated streams and passes its exit code on", () => {
    const program = join(dir, "program.mjs");
    writeFileSync(program, [
      "for (let n = 0; n < 30000; n++) console.log(`out ${n} ${'x'.repeat(100)}`);",
      "console.error('one error for ' + process.argv[2]);",
      "process.exitCode = 3;",
    ].join("\n"));
    const run = spawnSync(process.execPath, [
      join(scripts, "log-runner.mjs"), "--out", active, "--err", join(dir, "stream.err.log"),
      "--max-mb", "1", "--keep", "2", "--", program, "an argument",
    ], { encoding: "utf8" });
    expect(run.status).toBe(3);
    expect(run.stderr).toBe("");
    expect(names()).toEqual(["program.mjs", "stream.1.log", "stream.2.log", "stream.err.log", "stream.log"]);
    for (const name of ["stream.log", "stream.1.log", "stream.2.log"]) {
      expect(statSync(join(dir, name)).size).toBeLessThanOrEqual(1024 * 1024);
    }
    expect(readFileSync(active, "utf8")).toContain("out 29999 ");
    expect(readFileSync(join(dir, "stream.err.log"), "utf8")).toBe("one error for an argument\n");
  });
});
