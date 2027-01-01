import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { checkApiDescription, checkResolved, manifestPaths, nextVersion, prepareVersion } from "../release-version.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "kost-version-"));
after(() => rmSync(folder, { recursive: true, force: true }));

test("each base and channel starts at one and advances beyond the highest published number", () => {
  const tags = ["3.0.0-beta.1", "3.0.0-beta.9", "3.0.0-beta.2", "3.0.0-alpha.50", "3.0.1-beta.80", "latest", "3.0.0-beta.01", "3.0.0-beta.12-extra"];
  assert.equal(nextVersion("3.0.0", "beta", tags), "3.0.0-beta.10");
  assert.equal(nextVersion("3.0.0", "alpha", tags), "3.0.0-alpha.51");
  assert.equal(nextVersion("3.1.0", "beta", tags), "3.1.0-beta.1");
  assert.equal(nextVersion("3.0.0", "alpha", ["3.0.0-beta.1"]), "3.0.0-alpha.1");
  assert.equal(nextVersion("3.0.0", "beta", ["3.0.0-beta.9007199254740993"]), "3.0.0-beta.9007199254740994");
});

test("malformed input and registry responses never allocate a version", () => {
  for (const base of ["v3.0.0", "03.0.0", "3.0", "3.0.0-beta.1", "3.0.0\n", "3.0.0;touch /tmp/no"]) assert.throws(() => nextVersion(base, "beta", []));
  for (const channel of ["stable", "rc", "", "BETA"]) assert.throws(() => nextVersion("3.0.0", channel, []));
  for (const tags of [null, {}, "", [1]]) assert.throws(() => nextVersion("3.0.0", "beta", tags));
  assert.throws(() => nextVersion("3.0.0", "beta", [`3.0.0-beta.${"9".repeat(125)}`]));
});

test("a repeated publish keeps the resolved version, not a newly allocated number", () => {
  checkResolved("3.0.0", "beta", "3.0.0-beta.2");
  for (const version of ["3.0.0-alpha.2", "3.0.1-beta.2", "3.0.0-beta.0", "3.0.0-beta.02", "3.0.0-beta.2\n"]) assert.throws(() => checkResolved("3.0.0", "beta", version));
});

test("resolution is passed to job output once and corrupt JSON fails without output", () => {
  const tags = join(folder, "tags.json"), out = join(folder, "output");
  const script = join(root, "scripts/release-version.mjs");
  writeFileSync(tags, '["3.0.0-beta.1"]');
  const run = () => spawnSync(process.execPath, [script, "resolve", "3.0.0", "beta", tags], { encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: "" } });
  assert.equal(run().status, 0);
  assert.equal(readFileSync(out, "utf8"), "version=3.0.0-beta.2\n");
  writeFileSync(tags, '{');
  assert.equal(run().status, 1);
  assert.equal(readFileSync(out, "utf8"), "version=3.0.0-beta.2\n");
});

test("the selected version reaches manifests, API, web, image and deployment metadata", () => {
  const paths = [...manifestPaths, "app/apps/api/src/common/version.ts", "app/apps/web/src/api/compatibility.ts", "app/apps/api/Dockerfile", "deploy/portainer-stack.yml", "deploy/portainer-stack.backend.yml"];
  const fixture = join(folder, "checkout");
  for (const path of paths) { mkdirSync(dirname(join(fixture, path)), { recursive: true }); cpSync(join(root, path), join(fixture, path)); }
  const original = new Map(paths.map((path) => [path, readFileSync(join(fixture, path), "utf8")]));
  prepareVersion("", fixture);
  for (const path of paths) assert.equal(readFileSync(join(fixture, path), "utf8"), original.get(path));
  prepareVersion("3.1.0-alpha.2", fixture);
  for (const path of paths) assert.match(readFileSync(join(fixture, path), "utf8"), /3\.1\.0-alpha\.2/, path);
  for (const path of manifestPaths) {
    const before = JSON.parse(original.get(path)), after = JSON.parse(readFileSync(join(fixture, path), "utf8"));
    assert.equal(after.version, "3.1.0-alpha.2");
    after.version = before.version;
    assert.deepEqual(after, before, "dependencies and package settings do not change");
  }
  assert.throws(() => prepareVersion("3.0.0", fixture));
});

test("OpenAPI comparison allows only the selected version, never contract drift", () => {
  const before = { info: { version: "3.0.0-beta.1", title: "Kost" }, paths: { "/health": {} } };
  const generated = structuredClone(before); generated.info.version = "3.0.0-beta.2";
  checkApiDescription(before, generated, "3.0.0-beta.2");
  assert.throws(() => checkApiDescription(before, generated, "3.0.0-beta.3"));
  generated.paths["/other"] = {};
  assert.throws(() => checkApiDescription(before, generated, "3.0.0-beta.2"));
});

test("workflow serializes publication and prepares one frozen version in every job", () => {
  const workflow = readFileSync(join(root, ".github/workflows/frontend.yml"), "utf8");
  assert.match(workflow, /group: kost-image-publication\n  cancel-in-progress: false/);
  assert.equal((workflow.match(/release-version\.mjs resolve/g) ?? []).length, 1);
  assert.equal((workflow.match(/release-version\.mjs prepare/g) ?? []).length, 7);
  assert.match(workflow, /version: \$\{\{ steps.version.outputs.version \}\}/);
  assert.match(workflow, /release-version\.mjs verify/);
  assert.doesNotMatch(workflow, /promote-image.sh private|continue-on-error/);
});
