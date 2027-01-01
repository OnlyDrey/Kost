import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";

const work = mkdtempSync(join(tmpdir(), "kost-access-"));
after(() => rmSync(work, { recursive: true, force: true }));
const crane = join(work, "crane");
const signedIn = join(work, "signed-in");
mkdirSync(signedIn); writeFileSync(join(signedIn, "config.json"), '{"auths":{"ghcr.io":{"auth":"synthetic"}}}');
writeFileSync(crane, `#!/usr/bin/env bash
case "$1" in
  ls)
    if [ -n "$LIST_ERROR" ]; then echo "$LIST_ERROR" >&2; exit 1; fi
    printf '%s\\n' '3.0.0-beta.1' '3.0.0-beta.7' '3.1.0-alpha.2';;
  digest|validate)
    [ "$DOCKER_CONFIG" != "$SIGNED_IN" ] || { echo 'inherited credentials' >&2; exit 1; }
    [ ! -e "$DOCKER_CONFIG/config.json" ] || exit 1
    [ "$ANONYMOUS_DENIED" != yes ] || { echo UNAUTHORIZED >&2; exit 1; }
    if [ "$1" = digest ]; then echo "$REMOTE_DIGEST"; fi;;
  *) exit 2;;
esac
`);
chmodSync(crane, 0o755);
const digest = `sha256:${"ab".repeat(32)}`;
const script = fileURLToPath(new URL("../promote-image.sh", import.meta.url));
const run = (args, env = {}) => spawnSync("bash", [script, ...args], { encoding: "utf8", env: { ...process.env, CRANE: crane, DOCKER_CONFIG: signedIn, SIGNED_IN: signedIn, REMOTE_DIGEST: digest, ...env } });

test("public access uses an empty credential store and verifies the anonymous digest", () => {
  assert.equal(run(["public", "ghcr.io/example/kost:3.0.0-beta.1", digest]).status, 0);
  const denied = run(["public", "ghcr.io/example/kost:3.0.0-beta.1", digest], { ANONYMOUS_DENIED: "yes" });
  assert.equal(denied.status, 1); assert.match(denied.stderr, /cannot be fetched anonymously/);
  const wrong = run(["public", "ghcr.io/example/kost:3.0.0-beta.1", digest], { REMOTE_DIGEST: `sha256:${"cd".repeat(32)}` });
  assert.equal(wrong.status, 1); assert.match(wrong.stderr, /not the tested/);
});

test("tag listing distinguishes an absent package from denied access and connection failure", () => {
  const listed = run(["tags", "ghcr.io/example/kost"]);
  assert.equal(listed.status, 0);
  assert.deepEqual(JSON.parse(listed.stdout), ["3.0.0-beta.1", "3.0.0-beta.7", "3.1.0-alpha.2"]);
  const missing = run(["tags", "ghcr.io/example/kost"], { LIST_ERROR: "NAME_UNKNOWN" });
  assert.equal(missing.status, 0); assert.deepEqual(JSON.parse(missing.stdout), []);
  for (const error of ["UNAUTHORIZED", "403 Forbidden", "connection refused", "TLS error"]) {
    const failed = run(["tags", "ghcr.io/example/kost"], { LIST_ERROR: error });
    assert.equal(failed.status, 1); assert.equal(failed.stdout, "");
  }
});
