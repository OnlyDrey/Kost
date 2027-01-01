#!/usr/bin/env node
/**
 * Rehearses a release without publishing anything.
 *
 *   node scripts/release-rehearsal.mjs check
 *       The version is the same everywhere it is written, and the tag rules hold.
 *   node scripts/release-rehearsal.mjs builds <dist-a> <dist-b>
 *       Two web builds of one commit have their own build IDs and the same asset names.
 *   node scripts/release-rehearsal.mjs image <image> <record.json> [<layout-directory>]
 *       Push the tags the version calls for to a throwaway registry on this machine,
 *       confirm they name one digest that pulls back as the tested image, and write
 *       the release record. Needs Docker. With a directory, also save the image there as
 *       an OCI layout, which is what gets published (scripts/promote-image.sh).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const sha256 = (path) => createHash("sha256").update(read(path).replace(/\r\n/g, "\n")).digest("hex");

/** Stable releases move the short tags and latest; a prerelease only ever has its own. */
export function tagsFor(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.([1-9]\d*))?$/.exec(version);
  if (!match) throw new Error(`Not a release version: ${version}`);
  const [, major, minor, , channel] = match;
  return channel ? [version] : [version, `${major}.${minor}`, major, "latest"];
}

function versions() {
  const found = {};
  for (const path of ["app/package.json", ...["apps/api", "apps/web", "packages/contracts", "packages/domain", "packages/mock-api", "packages/ui"].map((dir) => `app/${dir}/package.json`)]) {
    found[path] = JSON.parse(read(path)).version;
  }
  const written = [
    ["app/apps/api/src/common/version.ts", /APP_VERSION = "([^"]+)"/],
    ["app/apps/web/src/api/compatibility.ts", /WEB_VERSION = "([^"]+)"/],
    ["app/apps/api/Dockerfile", /ARG KOST_RELEASE_VERSION=(\S+)/],
    ["deploy/portainer-stack.yml", /image: kost:(\S+)/],
    ["deploy/portainer-stack.backend.yml", /image: kost-api:(\S+)/],
  ];
  for (const [path, pattern] of written) found[path] = read(path).match(pattern)?.[1];
  return found;
}

function check() {
  assert.deepEqual(tagsFor("3.0.0-alpha.1"), ["3.0.0-alpha.1"]);
  assert.deepEqual(tagsFor("3.0.0-beta.2"), ["3.0.0-beta.2"]);
  assert.deepEqual(tagsFor("3.0.0-rc.1"), ["3.0.0-rc.1"]);
  assert.deepEqual(tagsFor("3.1.4"), ["3.1.4", "3.1", "3", "latest"]);
  for (const wrong of ["3.0", "v3.0.0", "3.0.0-alpha", "3.0.0-dev.1", "latest"]) assert.throws(() => tagsFor(wrong), wrong);
  const found = versions();
  const version = found["app/package.json"];
  const differing = Object.entries(found).filter(([, value]) => value !== version);
  assert.deepEqual(differing, [], `these do not say ${version}`);
  console.log(`version ${version} in ${Object.keys(found).length} places; tags: ${tagsFor(version).join(", ")}`);
  return version;
}

function builds(first, second) {
  const describe = (dist) => ({
    ...JSON.parse(readFileSync(join(dist, "build.json"), "utf8")),
    assets: readdirSync(join(dist, "assets")).sort(),
  });
  const [a, b] = [describe(first), describe(second)];
  assert.notEqual(a.buildId, b.buildId, "each build needs its own build ID");
  assert.equal(a.version, b.version);
  assert.equal(a.apiContract, b.apiContract);
  assert.deepEqual(a.assets, b.assets, "the same commit must give the same asset names");
  console.log(`two builds: different IDs, ${a.assets.length} identical asset names`);
}

function docker(...args) {
  const run = spawnSync("docker", args, { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`docker ${args[0]} failed: ${run.stderr.trim().slice(-600)}`);
  return run.stdout.trim();
}

/** Saves the pushed image and shows that its configuration is that of the tested one. */
function exportLayout(reference, digest, testedId, layout) {
  const run = spawnSync("bash", [join(root, "scripts/promote-image.sh"), "export", `${reference}@${digest}`, layout], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`the image could not be exported: ${(run.stderr || run.error?.message || "").trim().slice(-600)}`);
  const manifest = JSON.parse(readFileSync(join(layout, "blobs/sha256", digest.slice(7)), "utf8"));
  // Docker names an image by its configuration, or by its manifest with the containerd store.
  assert.ok([manifest.config.digest, digest].includes(testedId), "the exported image is not the tested one");
}

async function image(name, record, layout) {
  const version = check();
  const inspect = () => JSON.parse(docker("image", "inspect", name))[0];
  const tested = inspect();
  const revision = tested.Config.Labels?.["org.opencontainers.image.revision"];
  assert.equal(tested.Config.Labels?.["org.opencontainers.image.version"], version, "image version label");
  if (process.env.GITHUB_SHA) assert.equal(revision, process.env.GITHUB_SHA, "image revision label");

  const registry = "127.0.0.1:5000";
  const repository = `${registry}/kost`;
  docker("run", "-d", "--rm", "--name", "kost-rehearsal-registry", "-p", `${registry}:5000`, "registry:2.8.3");
  try {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await fetch(`http://${registry}/v2/`).then((res) => res.ok, () => false)) break;
      await new Promise((done) => setTimeout(done, 1000));
    }
    const tags = tagsFor(version);
    const digests = new Map();
    for (const tag of tags) {
      docker("tag", name, `${repository}:${tag}`);
      const pushed = docker("push", `${repository}:${tag}`);
      digests.set(tag, pushed.match(/digest: (sha256:[0-9a-f]{64})/)?.[1]);
    }
    const [digest] = digests.values();
    assert.ok(digest, "the registry reported no digest");
    assert.ok([...digests.values()].every((value) => value === digest), "tags name different digests");
    const listed = await (await fetch(`http://${registry}/v2/kost/tags/list`)).json();
    assert.deepEqual(listed.tags.sort(), [...tags].sort(), "only the tags the rules allow");
    for (const tag of tags) docker("rmi", `${repository}:${tag}`);
    docker("pull", `${repository}@${digest}`);
    assert.equal(JSON.parse(docker("image", "inspect", `${repository}@${digest}`))[0].Id, tested.Id, "pulled image is not the tested one");
    if (layout) exportLayout(repository, digest, tested.Id, layout);

    const migrations = readdirSync(join(root, "app/apps/api/prisma/migrations"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    writeFileSync(record, JSON.stringify({
      published: false,
      version, tags, revision,
      imageId: tested.Id,
      rehearsalDigest: digest,
      platform: `${tested.Os}/${tested.Architecture}`,
      lockfileSha256: sha256("app/pnpm-lock.yaml"),
      openapiSha256: sha256("docs/backend/openapi.json"),
      // Migrations only go forward: going back needs the pre-migration recovery set.
      migrations,
      builtBy: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : "local",
    }, null, 2) + "\n");
    const line = `${version}: tags ${tags.join(", ")} name one digest that pulls back as the tested image; nothing published`;
    console.log(line);
    if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Release rehearsal::${line}`);
  } finally {
    spawnSync("docker", ["rm", "-f", "kost-rehearsal-registry"]);
  }
}

async function main([command, ...args]) {
  if (command === "check") check();
  else if (command === "builds" && args.length === 2) builds(...args);
  else if (command === "image" && [2, 3].includes(args.length)) await image(...args);
  else {
    console.error("Usage: release-rehearsal.mjs check | builds <dist-a> <dist-b> | image <image> <record.json> [<layout-directory>]");
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));

