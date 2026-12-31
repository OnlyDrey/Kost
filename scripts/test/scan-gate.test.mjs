// node --test "scripts/test/*.test.mjs"   (made-up findings only)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { describe, judge } from "../scan-gate.mjs";

const folder = mkdtempSync(join(tmpdir(), "kost-scan-gate-"));
after(() => rmSync(folder, { recursive: true, force: true }));

const match = (severity, fix, id = "CVE-2026-0001", name = "libexample", version = "1.0-1") => ({
  vulnerability: { id, severity, fix: fix ? { state: "fixed", versions: [fix] } : { state: "not-fixed", versions: [] } },
  artifact: { name, version },
});

function run(matches, { packages = [{}], raw } = {}) {
  const [sbom, report, list] = ["sbom.json", "report.json", "list.json"].map((name) => join(folder, name));
  writeFileSync(sbom, JSON.stringify({ packages }));
  writeFileSync(report, raw ?? JSON.stringify({ matches }));
  const { GITHUB_ACTIONS: _a, GITHUB_STEP_SUMMARY: _s, ...env } = process.env;
  const done = spawnSync(process.execPath, [fileURLToPath(new URL("../scan-gate.mjs", import.meta.url)), sbom, report, list], { encoding: "utf8", env });
  return { status: done.status, output: done.stdout + done.stderr, list: done.status === 2 ? null : JSON.parse(readFileSync(list, "utf8")) };
}

test("a critical finding without a fix fails", () => {
  const { status, output } = run([match("Critical", null)]);
  assert.equal(status, 1);
  assert.match(output, /blocks publishing: Critical CVE-2026-0001 libexample 1\.0-1 -> no fix/);
});

test("a critical finding with a fix fails", () => assert.equal(run([match("Critical", "1.1")]).status, 1));

test("a high finding with a fix fails", () => {
  const { status, output } = run([match("High", "1.1")]);
  assert.equal(status, 1);
  assert.match(output, /-> 1\.1/);
});

test("a high finding without a fix passes and is listed for the owner", () => {
  const { status, output, list } = run([match("High", null), match("High", null, "CVE-2026-0002")]);
  assert.equal(status, 0);
  assert.match(output, /needs the owner's acceptance: libexample 1\.0-1: CVE-2026-0001 CVE-2026-0002/);
  assert.deepEqual(list.map(({ id, package: name, version }) => [id, name, version]), [["CVE-2026-0001", "libexample", "1.0-1"], ["CVE-2026-0002", "libexample", "1.0-1"]]);
});

test("lower severities pass, also with a fix, and are not listed", () => {
  const { status, list } = run(["Medium", "Low", "Negligible", "Unknown"].map((severity) => match(severity, "1.1")));
  assert.equal(status, 0);
  assert.deepEqual(list, []);
});

test("no findings pass", () => assert.equal(run([]).status, 0));

test("one finding reported twice is listed once", () => {
  assert.equal(judge({ matches: [match("High", null), match("High", null)] }).toAccept.length, 1);
});

test("what cannot be judged is never a pass", () => {
  assert.equal(run([], { raw: "{}" }).status, 2);
  assert.equal(run([], { raw: "not JSON" }).status, 2);
  assert.equal(run([], { packages: [] }).status, 2);
  assert.equal(run([match("CRITICAL", null)]).status, 2);
  assert.equal(run([{ vulnerability: {}, artifact: {} }]).status, 2);
});

test("the list is the same however the scanner orders it", () => {
  const matches = [match("High", null, "CVE-2026-0002", "b"), match("High", null, "CVE-2026-0001", "a")];
  assert.deepEqual(describe(judge({ matches })), describe(judge({ matches: matches.toReversed() })));
});
