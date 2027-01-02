import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { aliasDecision } from "../channel-alias.mjs";
import { tagsFor } from "../release-rehearsal.mjs";

const root = mkdtempSync(join(tmpdir(), "kost-channel-"));
after(() => rmSync(root, { recursive: true, force: true }));
const image = "ghcr.io/example/kost";
const digest = `sha256:${"a1".repeat(32)}`;
const oldDigest = `sha256:${"b2".repeat(32)}`;
const script = fileURLToPath(new URL("../promote-image.sh", import.meta.url));

test("channel aliases follow numeric release order and never downgrade on an old rerun", () => {
  assert.equal(aliasDecision("3.0.0-beta.2"), "advance");
  assert.equal(aliasDecision("3.0.0-beta.10", "3.0.0-beta.9"), "advance");
  assert.equal(aliasDecision("3.1.0-beta.1", "3.0.0-beta.100"), "advance");
  assert.equal(aliasDecision("3.0.0-beta.2", "3.0.0-beta.3"), "keep");
  assert.equal(aliasDecision("3.0.0-beta.2", "3.0.0-beta.2"), "same");
  assert.throws(() => aliasDecision("3.0.0-beta.2", "3.0.0-alpha.1"));
  for (const version of ["3.0.0", "3.0.0-rc.1", "3.0.0-beta.0", "3.0.0-beta.1\n"]) assert.throws(() => aliasDecision(version));
  assert.deepEqual(tagsFor("3.0.0-beta.2"), ["3.0.0-beta.2", "beta"]);
  assert.deepEqual(tagsFor("3.0.0-alpha.1"), ["3.0.0-alpha.1", "alpha"]);
  assert.deepEqual(tagsFor("3.0.0-rc.1"), ["3.0.0-rc.1"]);
});

function fixture(current = "", aliasDigest = oldDigest, error = "") {
  const folder = mkdtempSync(join(root, "run-"));
  const statePath = join(folder, "state.json");
  const state = { tags: { [`${image}:3.0.0-beta.2`]: digest }, configs: { [digest]: "3.0.0-beta.2", [aliasDigest]: current }, writes: 0, error };
  if (current) state.tags[`${image}:beta`] = aliasDigest;
  writeFileSync(statePath, JSON.stringify(state));
  const crane = join(folder, "crane");
  writeFileSync(crane, `#!${process.execPath}
const fs = require('node:fs');
const state = JSON.parse(fs.readFileSync(process.env.CHANNEL_STATE, 'utf8'));
const [command, target, alias] = process.argv.slice(2);
if (state.error && target.endsWith(':beta')) { console.error(state.error); process.exit(1); }
if (command === 'digest') {
  if (!state.tags[target]) { console.error('MANIFEST_UNKNOWN'); process.exit(1); }
  console.log(state.tags[target]);
} else if (command === 'config') {
  console.log(JSON.stringify({ config: { Labels: { 'org.opencontainers.image.version': state.configs[target.split('@')[1]] } } }));
} else if (command === 'tag') {
  state.tags[target.split('@')[0] + ':' + alias] = target.split('@')[1];
  state.writes++; fs.writeFileSync(process.env.CHANNEL_STATE, JSON.stringify(state));
} else if (command !== 'validate') process.exit(2);
`);
  chmodSync(crane, 0o755);
  return {
    run: () => spawnSync("bash", [script, "channel", image, "3.0.0-beta.2", digest, "beta"], { encoding: "utf8", env: { ...process.env, CRANE: crane, CHANNEL_STATE: statePath, GITHUB_STEP_SUMMARY: "" } }),
    state: () => JSON.parse(readFileSync(statePath, "utf8")),
  };
}

test("a channel points to the tested digest without rebuilding or moving its exact tag", () => {
  for (const previous of ["", "3.0.0-beta.1"]) {
    const f = fixture(previous);
    const run = f.run(); assert.equal(run.status, 0, run.stderr);
    assert.equal(f.state().tags[`${image}:beta`], digest);
    assert.equal(f.state().tags[`${image}:3.0.0-beta.2`], digest);
    assert.equal(f.state().writes, 1);
    assert.match(run.stdout, /without rebuilding/);
  }
});

test("repeated publication is idempotent and older runs cannot downgrade the channel", () => {
  const same = fixture("3.0.0-beta.2", digest);
  assert.equal(same.run().status, 0); assert.equal(same.state().writes, 0);
  const newer = fixture("3.0.0-beta.3");
  assert.equal(newer.run().status, 0); assert.equal(newer.state().writes, 0);
  assert.equal(newer.state().tags[`${image}:beta`], oldDigest);
});

test("conflicting digests, corrupt channel metadata and registry failures stop alias changes", () => {
  for (const f of [fixture("3.0.0-beta.2"), fixture("3.0.0-alpha.2"), fixture("not-a-version"), fixture("", oldDigest, "UNAUTHORIZED"), fixture("", oldDigest, "connection refused")]) {
    assert.equal(f.run().status, 1);
    assert.equal(f.state().writes, 0);
  }
});
