// node --test "scripts/test/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { requestProblems } from "../release-request.mjs";

const folder = mkdtempSync(join(tmpdir(), "kost-request-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const script = fileURLToPath(new URL("../release-request.mjs", import.meta.url));
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const good = {
  version: "3.0.0", channel: "beta", repositoryVersion: "3.0.0-beta.1", event: "workflow_dispatch", ref: "refs/heads/v3.0.0",
  owner: "Owner", actor: "Owner", triggeringActor: "Owner",
};
const refused = (change, message) => assert.match(requestProblems({ ...good, ...change }).join("; "), message);

test("the owner's own start is enough to publish a beta from the release branch", () => {
  assert.deepEqual(requestProblems(good), []);
  assert.deepEqual(requestProblems({ ...good, actor: "owner", triggeringActor: "OWNER" }), []);
});
test("a run that somebody else started is refused", () => {
  refused({ actor: "guest", triggeringActor: "guest" }, /started by guest, who is not/);
  refused({ actor: "Owner2" }, /not the repository's owner/);
});
test("the owner's run started again by somebody else is refused, and the other way round", () => {
  refused({ triggeringActor: "guest" }, /this attempt was started by guest/);
  refused({ actor: "guest" }, /started by guest/);
});
test("nobody counts as the owner when a name is missing", () => {
  refused({ owner: undefined, actor: undefined, triggeringActor: undefined }, /not the repository's owner/);
  refused({ owner: "", actor: "", triggeringActor: "" }, /not the repository's owner/);
});
test("a run that was not started by hand is refused", () => {
  for (const event of ["push", "schedule", "pull_request", undefined]) refused({ event }, /not by hand/);
});
test("checks alone need the owner too, but no version and no branch", () => {
  assert.deepEqual(requestProblems({ ...good, version: "", ref: "refs/heads/other" }), []);
  refused({ version: "", triggeringActor: "guest" }, /guest/);
});
test("another version, branch or channel is refused", () => {
  refused({ version: "3.0.0-beta.2" }, /base version x.x.x/);
  assert.deepEqual(requestProblems({ ...good, version: "3.0.1" }), []);
  refused({ ref: "refs/heads/main" }, /not on v3\.0\.0/);
  refused({ ref: "refs/tags/v3.0.0" }, /not on v3\.0\.0/);
  for (const channel of ["stable", "rc", "", "other"]) refused({ channel }, /not approved/);
  assert.deepEqual(requestProblems({ ...good, channel: "alpha" }), []);
});

test("the command reads GitHub's variables and stops the job", () => {
  const run = (version, change = {}) => spawnSync(process.execPath, [script, "request", version], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/v3.0.0", GITHUB_REPOSITORY_OWNER: "Owner", GITHUB_ACTOR: "Owner", GITHUB_TRIGGERING_ACTOR: "Owner", ...change },
  });
  const { version } = JSON.parse(read("../../app/package.json"));
  assert.equal(run(version.replace(/-.*/, "")).status, 0);
  assert.equal(run("").status, 0);
  const other = run(version.replace(/-.*/, ""), { GITHUB_TRIGGERING_ACTOR: "guest" });
  assert.equal(other.status, 1);
  assert.match(other.stdout, /^::error title=Request::refused: this attempt was started by guest/m);
});

test("the record says what was published, who started it and which policy allowed the findings", () => {
  const [record, findings, out] = ["record.json", "findings.json", "out.json"].map((name) => join(folder, name));
  const digest = `sha256:${"a1".repeat(32)}`;
  writeFileSync(record, JSON.stringify({ published: false, version: "3.0.0-beta.1", rehearsalDigest: digest, revision: "abc" }));
  writeFileSync(findings, JSON.stringify([{ id: "CVE-2026-0001", package: "libexample", version: "1.0", covered: true }]));
  assert.equal(spawnSync(process.execPath, [script, "record", record, findings, "registry/kost:3.0.0-beta.1", out], { env: { ...process.env, GITHUB_TRIGGERING_ACTOR: "Owner" } }).status, 0);
  const written = JSON.parse(readFileSync(out, "utf8"));
  assert.deepEqual([written.published, written.digest, written.revision, written.startedBy, written.highFindings.length], [true, digest, "abc", "Owner", 1]);
  assert.match(written.riskPolicy.expiresOn, /^\d{4}-/);
});

// An image that was not built would otherwise fail every later step too, and hide the cause.
test("no step that needs the image runs when it was not built", () => {
  const workflow = read("../../.github/workflows/frontend.yml");
  const container = workflow.slice(workflow.indexOf("\n  container:\n"), workflow.indexOf("\n  publish:\n"));
  const steps = container.split(/^ {6}- /m).slice(1);
  const build = steps.findIndex((step) => /docker build .* -t kost-ci /.test(step));
  assert.match(steps[build], /^ {8}id: build$/m);
  const later = steps.slice(build + 1).map((step) => ({ step, condition: step.match(/^ {8}if: (.*)$/m)?.[1] ?? "success()" }));
  assert.ok(later.length >= 6);
  for (const { step, condition } of later) {
    assert.doesNotMatch(condition, /always\(\)/, step);
    if (condition.includes("failure()")) assert.match(condition, /^\(success\(\) \|\| failure\(\)\) && steps\.(build|transfer)\.outcome == 'success'$/, step);
  }
});

// With no person in between, the workflow's own order is what keeps an untested image back.
test("the workflow publishes only after every other job, and checks the owner first", () => {
  const workflow = read("../../.github/workflows/frontend.yml");
  const jobs = [...workflow.slice(workflow.indexOf("\njobs:\n")).matchAll(/^ {2}([a-z-]+):\n((?: {4}.*\n|\n| {2}#.*\n)*)/gm)].map(([, name, body]) => ({ name, body }));
  const publish = jobs.find(({ name }) => name === "publish");
  const needs = publish.body.match(/needs: \[([^\]]+)\]/)[1].split(", ");
  assert.deepEqual(needs.toSorted(), jobs.map(({ name }) => name).filter((name) => name !== "publish").toSorted());
  assert.match(publish.body, /^ {4}if: inputs\.publish_version != ''$/m);
  for (const { name, body } of jobs) {
    assert.doesNotMatch(body, /continue-on-error|environment:/, name);
    assert.equal(/packages: write/.test(body), name === "publish", `${name} may write packages`);
  }
  const position = (text) => { const at = publish.body.indexOf(text); assert.ok(at >= 0, text); return at; };
  const order = ["release-request.mjs request", "scan-gate.mjs", "auth login", "promote-image.sh publish", "docker pull", "promote-image.sh public", "promote-image.sh channel"].map(position);
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  assert.doesNotMatch(publish.body, /docker build/);
});


