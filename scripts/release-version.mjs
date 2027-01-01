#!/usr/bin/env node
// Resolve once before any build. Every job prepares the same version in its disposable checkout.
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const basePattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function nextVersion(base, channel, tags) {
  if (basePattern.exec(base)?.[0] !== base) throw new Error("Use a base version x.x.x without a prefix or suffix");
  if (!["alpha", "beta"].includes(channel)) throw new Error("Stable publication is not approved; choose alpha or beta");
  if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string")) throw new Error("Registry tags must be a complete array of strings");
  const prefix = `${base}-${channel}.`;
  let maximum = 0n;
  for (const tag of tags) {
    if (!tag.startsWith(prefix)) continue;
    const number = tag.slice(prefix.length);
    if (/^[1-9]\d*$/.exec(number)?.[0] !== number) continue;
    const value = BigInt(number);
    if (value > maximum) maximum = value;
  }
  const version = `${prefix}${maximum + 1n}`;
  if (version.length > 128) throw new Error("Resolved version exceeds the registry tag length limit");
  return version;
}

export function checkResolved(base, channel, version) {
  nextVersion(base, channel, []);
  if (!version.startsWith(`${base}-${channel}.`) || /^[1-9]\d*$/.exec(version.slice(`${base}-${channel}.`.length))?.[0] !== version.slice(`${base}-${channel}.`.length) || version.length > 128) {
    throw new Error("Resolved version does not match the requested base and channel");
  }
}

export const manifestPaths = ["app/package.json", ...["apps/api", "apps/web", "packages/contracts", "packages/domain", "packages/mock-api", "packages/ui"].map((dir) => `app/${dir}/package.json`)];

export function prepareVersion(version, directory = root) {
  if (!version) return; // Validation without publishing keeps the committed version.
  const match = /^(\d+\.\d+\.\d+)-(alpha|beta)\.([1-9]\d*)$/.exec(version);
  if (!match) throw new Error("Only resolved alpha and beta versions may be prepared");
  checkResolved(match[1], match[2], version);
  // Check every destination before writing any of them. Dependencies and lockfile stay intact.
  const updates = manifestPaths.map((path) => {
    const file = join(directory, path);
    const text = readFileSync(file, "utf8");
    JSON.parse(text);
    if (!/^  "version": "[^"]+"/m.test(text)) throw new Error(`Missing version: ${path}`);
    return [file, text.replace(/^(  "version": ")[^"]+(")/m, (_, before, after) => `${before}${version}${after}`)];
  });
  for (const [path, pattern] of [
    ["app/apps/api/src/common/version.ts", /(APP_VERSION = ")[^"]+(";)/],
    ["app/apps/web/src/api/compatibility.ts", /(WEB_VERSION = ")[^"]+(";)/],
    ["app/apps/api/Dockerfile", /(ARG KOST_RELEASE_VERSION=)\S+/],
    ["deploy/portainer-stack.yml", /(image: kost:)\S+/],
    ["deploy/portainer-stack.backend.yml", /(image: kost-api:)\S+/],
  ]) {
    const file = join(directory, path);
    const text = readFileSync(file, "utf8");
    if (!pattern.test(text)) throw new Error(`Missing version: ${path}`);
    updates.push([file, text.replace(pattern, (_, before, after) => `${before}${version}${typeof after === "string" ? after : ""}`)]);
  }
  for (const [file, text] of updates) writeFileSync(file, text);
}

export function checkApiDescription(expected, generated, version) {
  // Only release metadata may differ; all paths, schemas and contracts must still match.
  const normalized = structuredClone(expected);
  normalized.info.version = version;
  assert.deepEqual(generated, normalized, "The generated API description differs from the committed contract");
}

function main([command, ...args]) {
  if (command === "resolve" && args.length === 3) {
    const version = nextVersion(args[0], args[1], JSON.parse(readFileSync(args[2], "utf8")));
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Selected version\n\n\`${version}\`\n`);
    console.log(version);
  } else if (command === "openapi" && args.length === 3) {
    checkApiDescription(...args.slice(0, 2).map((path) => JSON.parse(readFileSync(path, "utf8"))), args[2]);
  } else if (command === "prepare" && args.length === 1) prepareVersion(args[0]);
  else if (command === "verify" && args.length === 3) checkResolved(...args);
  else throw new Error("Usage: release-version.mjs resolve <base> <channel> <tags.json> | prepare <version> | verify <base> <channel> <version>");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`release-version: ${error.message}`); process.exitCode = 1; }
}
