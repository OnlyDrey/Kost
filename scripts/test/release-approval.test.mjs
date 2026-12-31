// node --test "scripts/test/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { comment, requestProblems, reviewerOf } from "../release-approval.mjs";

const folder = mkdtempSync(join(tmpdir(), "kost-approval-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const script = fileURLToPath(new URL("../release-approval.mjs", import.meta.url));
const digest = `sha256:${"a1".repeat(32)}`;

const good = {
  version: "3.0.0-beta.1", repositoryVersion: "3.0.0-beta.1", ref: "refs/heads/v3.0.0",
  environment: { protection_rules: [{ type: "required_reviewers", reviewers: [{ type: "User" }] }], deployment_branch_policy: { custom_branch_policies: true } },
  branches: [{ name: "v3.0.0" }],
};
const refused = (change, message) => assert.match(requestProblems({ ...good, ...change }).join("; "), message);

test("a beta from the release branch with a protected environment may be published", () => assert.deepEqual(requestProblems(good), []));
test("an environment that does not exist is refused", () => refused({ environment: null }, /does not exist/));
test("an environment without a reviewer is refused", () => {
  refused({ environment: { ...good.environment, protection_rules: [] } }, /no required reviewer/);
  refused({ environment: { ...good.environment, protection_rules: [{ type: "wait_timer" }] } }, /no required reviewer/);
});
test("an environment open to other branches is refused", () => {
  refused({ branches: [{ name: "v3.0.0" }, { name: "main" }] }, /only/);
  refused({ branches: [{ name: "*" }] }, /only/);
  refused({ environment: { ...good.environment, deployment_branch_policy: null } }, /only/);
});
test("another version, branch or channel is refused", () => {
  refused({ version: "3.0.0-beta.2" }, /this commit is 3\.0\.0-beta\.1/);
  refused({ ref: "refs/heads/main" }, /not on v3\.0\.0/);
  for (const version of ["3.0.0", "3.0.0-rc.1", "3.0.0-alpha.1"]) refused({ version, repositoryVersion: version }, /not a beta/);
});

const approval = (change = {}) => [{ state: "approved", comment: comment(digest), environments: [{ name: "ghcr-beta" }], user: { login: "owner" }, ...change }];

test("only an approval that names this image counts", () => {
  assert.equal(reviewerOf(approval(), "ghcr-beta", digest), "owner");
  assert.equal(reviewerOf(approval({ comment: `Read the scan.\r\n ${comment(digest)} ` }), "ghcr-beta", digest), "owner");
  for (const change of [{ comment: "ok" }, { comment: "" }, { comment: null }, { comment: `do not ${comment(digest)}` },
    { comment: comment(`sha256:${"b2".repeat(32)}`) }, { state: "rejected" }, { environments: [{ name: "other" }] }]) {
    assert.equal(reviewerOf(approval(change), "ghcr-beta", digest), null, JSON.stringify(change));
  }
  assert.equal(reviewerOf([], "ghcr-beta", digest), null);
  assert.throws(() => comment("latest"));
});

test("an unconfirmed approval stops the job, and the record names who accepted what", async () => {
  const answers = [];
  const server = createServer((_request, response) => response.end(JSON.stringify(answers))).listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  const { spawn } = await import("node:child_process");
  const confirm = () => new Promise((done) => {
    const child = spawn(process.execPath, [script, "confirm", "ghcr-beta", digest], {
      env: { ...process.env, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "1", GITHUB_TOKEN: "none", GITHUB_OUTPUT: "" },
    });
    child.on("close", done);
  });
  try {
    assert.equal(await confirm(), 1);
    answers.push(...approval());
    assert.equal(await confirm(), 0);
  } finally {
    server.close();
  }
  const [record, findings, out] = ["record.json", "findings.json", "out.json"].map((name) => join(folder, name));
  writeFileSync(record, JSON.stringify({ published: false, version: "3.0.0-beta.1", rehearsalDigest: digest, revision: "abc" }));
  writeFileSync(findings, JSON.stringify([{ id: "CVE-2026-0001", package: "libexample", version: "1.0" }]));
  const asked = spawnSync(process.execPath, [script, "ask", record, findings], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
  assert.match(asked.stdout, /CVE-2026-0001 \| libexample \| 1\.0/);
  assert.ok(asked.stdout.includes(comment(digest)));
  assert.equal(spawnSync(process.execPath, [script, "record", record, findings, "registry/kost:3.0.0-beta.1", "owner", out]).status, 0);
  const written = JSON.parse(readFileSync(out, "utf8"));
  assert.deepEqual([written.published, written.digest, written.highFindingsAcceptedBy, written.highFindings.length], [true, digest, "owner", 1]);
});
