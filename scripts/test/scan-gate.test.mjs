// node --test "scripts/test/*.test.mjs"   (made-up findings only)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { describe, judge, policyProblem, readPolicy } from "../scan-gate.mjs";

const folder = mkdtempSync(join(tmpdir(), "kost-scan-gate-"));
after(() => rmSync(folder, { recursive: true, force: true }));

const match = (severity, fix, id = "CVE-2026-0001", name = "libexample", version = "1.0-1") => ({
  vulnerability: { id, severity, fix: fix ? { state: "fixed", versions: [fix] } : { state: "not-fixed", versions: [] } },
  artifact: { name, version },
});

const entry = { source: "example", packages: ["libexample"], findings: ["CVE-2026-0001", "CVE-2026-0002"], reason: "not loaded" };
const approved = { appliesTo: "beta", approvedOn: "2026-01-01", expiresOn: "2999-01-01", accepted: [entry] };

function run(matches, { packages = [{}], raw, policy = approved, github = {} } = {}) {
  const [sbom, report, list, policyPath] = ["sbom.json", "report.json", "list.json", "policy.json"].map((name) => join(folder, name));
  writeFileSync(policyPath, JSON.stringify(policy));
  writeFileSync(sbom, JSON.stringify({ packages }));
  writeFileSync(report, raw ?? JSON.stringify({ matches }));
  const { GITHUB_ACTIONS: _a, GITHUB_STEP_SUMMARY: _s, ...env } = process.env;
  const done = spawnSync(process.execPath, [fileURLToPath(new URL("../scan-gate.mjs", import.meta.url)), sbom, report, list, policyPath], { encoding: "utf8", env: { ...env, ...github } });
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

test("a high finding without a fix passes when the approved policy names it, and is still reported", () => {
  const { status, output, list } = run([match("High", null), match("High", null, "CVE-2026-0002")]);
  assert.equal(status, 0);
  assert.match(output, /accepted by the risk policy: libexample 1\.0-1: CVE-2026-0001 CVE-2026-0002/);
  assert.deepEqual(list.map(({ id, package: name, version }) => [id, name, version]), [["CVE-2026-0001", "libexample", "1.0-1"], ["CVE-2026-0002", "libexample", "1.0-1"]]);
  assert.ok(list.every((found) => found.covered));
});

test("a high finding the policy does not name fails, also in another package or beside covered ones", () => {
  for (const other of [match("High", null, "CVE-2026-0003"), match("High", null, "CVE-2026-0001", "libother")]) {
    const { status, output, list } = run([match("High", null), other]);
    assert.equal(status, 1);
    assert.match(output, /not covered by the risk policy: lib/);
    assert.equal(list.length, 2);
  }
});

test("the policy never covers a critical finding or one with a fix", () => {
  assert.equal(run([match("Critical", null)]).status, 1);
  assert.equal(run([match("High", "1.1")]).status, 1);
});

test("a policy that is not approved, is out of date or is for another channel accepts nothing", () => {
  for (const change of [{ approvedOn: null }, { expiresOn: "2026-01-02" }, { approvedOn: "2998-01-01" }]) {
    const { status, output, list } = run([match("High", null)], { policy: { ...approved, ...change } });
    assert.equal(status, 1);
    assert.match(output, /accepts nothing/);
    assert.equal(list[0].covered, false);
  }
  for (const version of ["3.0.0", "3.0.0-rc.1", "3.0.0-alpha.1"]) assert.match(policyProblem(approved, version, "2026-06-01"), /for a beta/);
  assert.equal(policyProblem(approved, "3.0.0-beta.2", "2999-01-01"), null);
});

test("a policy that is not exact cannot be judged", () => {
  for (const change of [{ accepted: [{ ...entry, packages: ["*"] }] }, { accepted: [{ ...entry, findings: [] }] }, { accepted: [{ ...entry, reason: "" }] }, { expiresOn: null }, { approvedOn: "yes" }, { approvedOn: undefined }, { appliesTo: "stable" }]) {
    assert.equal(run([match("High", null)], { policy: { ...approved, ...change } }).status, 2, JSON.stringify(change));
  }
});

test("the build summary names every accepted finding and the policy that accepts it", () => {
  const summary = join(folder, "summary.md");
  writeFileSync(summary, "");
  const { status } = run([match("High", null), match("High", null, "CVE-2026-0002", "libexample", "2.0")], { github: { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summary } });
  const text = readFileSync(summary, "utf8");
  assert.equal(status, 0);
  assert.match(text, /^- High, no fix, accepted by the risk policy: libexample 1\.0-1: CVE-2026-0001$/m);
  assert.match(text, /^- High, no fix, accepted by the risk policy: libexample 2\.0: CVE-2026-0002$/m);
  assert.match(text, /^- 2 high finding\(s\) accepted by the risk policy, approved 2026-01-01, expires 2999-01-01, for a beta and isolated testing only$/m);
});

test("the owner's approval counts for a beta, to the end of 31 March 2027", () => {
  const policy = readPolicy();
  assert.equal(policyProblem(policy, "3.0.0-beta.1", "2026-12-31"), null);
  assert.equal(policyProblem(policy, "3.0.0-beta.1", "2027-03-31"), null);
  assert.match(policyProblem(policy, "3.0.0-beta.1", "2027-04-01"), /expired on 2027-03-31/);
  assert.match(policyProblem(policy, "3.0.0", "2026-12-31"), /for a beta/);
});

test("the exception for CVE-2026-72896 covers that finding in three packages, for a beta, until it expires", () => {
  const packages = ["libssl3t64", "openssl", "openssl-provider-legacy"];
  const id = "CVE-2026-72896";
  const uncovered = (matches, version = "3.0.0-beta.1", today = "2027-01-01") =>
    judge({ matches }, readPolicy(), version, today).unfixedHigh.filter((found) => !found.covered).map((found) => `${found.package} ${found.id}`);
  const named = packages.map((name) => match("High", null, id, name));
  assert.deepEqual(uncovered(named), []);
  // The same finding elsewhere, and another finding in the same packages.
  const accepted = readPolicy().accepted;
  assert.deepEqual(accepted.filter((group) => group.findings.includes(id)).flatMap((group) => group.packages), packages);
  assert.deepEqual(uncovered([match("High", null, id, "libcrypto3")]), [`libcrypto3 ${id}`]);
  assert.equal(uncovered(packages.map((name) => match("High", null, "CVE-2026-72897", name))).length, 3);
  // Once it is critical or has a fix it blocks, whatever the policy says.
  for (const worse of [match("Critical", null, id, "openssl"), match("High", "3.5.11-1", id, "openssl")]) {
    assert.equal(judge({ matches: [worse] }, readPolicy(), "3.0.0-beta.1", "2027-01-01").blocking.length, 1);
  }
  assert.deepEqual(uncovered(named, "3.0.0-beta.1", "2027-03-31"), []);
  assert.equal(uncovered(named, "3.0.0-beta.1", "2027-04-01").length, 3);
  assert.equal(uncovered(named, "3.0.0").length, 3);
});

test("the repository's own policy is valid, and the assessment holds every finding it names", () => {
  const assessment = readFileSync(new URL("../../docs/backend/dependency-advisory-assessment.md", import.meta.url), "utf8");
  for (const { packages, findings } of readPolicy().accepted) {
    for (const name of packages) assert.ok(assessment.includes(`\`${name}\``), name);
    for (const id of findings) assert.match(assessment, new RegExp(`^\\| ${id.slice(4)} \\|`, "m"), id);
  }
});

test("lower severities pass, also with a fix, and are not listed", () => {
  const { status, list } = run(["Medium", "Low", "Negligible", "Unknown"].map((severity) => match(severity, "1.1")));
  assert.equal(status, 0);
  assert.deepEqual(list, []);
});

test("no findings pass", () => assert.equal(run([]).status, 0));

test("one finding reported twice is listed once", () => {
  assert.equal(judge({ matches: [match("High", null), match("High", null)] }, approved, "3.0.0-beta.1", "2026-06-01").unfixedHigh.length, 1);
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
  const lines = (found) => describe(judge({ matches: found }, approved, "3.0.0-beta.1", "2026-06-01"));
  assert.deepEqual(lines(matches), lines(matches.toReversed()));
});
