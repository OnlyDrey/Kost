#!/usr/bin/env node
/**
 * Judges the vulnerability report of an image.
 *
 *   node scripts/scan-gate.mjs <sbom.spdx.json> <vulnerabilities.json> [<high-findings.json> [<policy.json>]]
 *
 * Fails on any critical finding, with or without a fix, and on a high finding that has a fix.
 * A high finding without one is always reported, and fails too unless the risk policy
 * (image-risk-policy.json) names that finding in that package. The policy counts only when the
 * owner has approved it, until the day it expires, and for a beta (docs/deployment/release.md).
 * Exit code 0: nothing forbids publishing. 1: something does. 2: the report cannot be judged.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SEVERITIES = ["Critical", "High", "Medium", "Low", "Negligible", "Unknown"];
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isDate = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text ?? "") && !Number.isNaN(Date.parse(text));

export function readPolicy(path = new URL("./image-risk-policy.json", import.meta.url)) {
  const policy = JSON.parse(readFileSync(path, "utf8"));
  if (policy.appliesTo !== "beta" || !isDate(policy.expiresOn) || !(policy.approvedOn === null || isDate(policy.approvedOn)) || !Array.isArray(policy.accepted)) {
    throw new Error("the risk policy is not valid");
  }
  for (const { source, packages, findings, reason } of policy.accepted) {
    if (!source || !reason || !packages?.length || !findings?.length || [...packages, ...findings].some((name) => !/^[A-Za-z0-9][\w.+-]*$/.test(name))) {
      throw new Error(`the risk policy names no exact packages, findings or reason for ${source ?? "an entry"}`);
    }
  }
  return policy;
}

/** Why the policy accepts nothing for this version today, or null when it counts. */
export function policyProblem(policy, version, today) {
  if (!policy.approvedOn) return "the owner has not approved the risk policy";
  if (policy.approvedOn > today) return `the risk policy is approved from ${policy.approvedOn}`;
  if (policy.expiresOn < today) return `the risk policy expired on ${policy.expiresOn}`;
  if (!/-beta\.[1-9]\d*$/.test(version)) return `the risk policy is for a beta, not for ${version}`;
  return null;
}

/**
 * Splits the findings of a Grype report into what forbids publishing whatever the policy says,
 * and the high ones without a fix, each with whether the policy covers it.
 */
export function judge(report, policy, version, today) {
  if (!Array.isArray(report?.matches)) throw new Error("not a Grype report: it has no list of matches");
  const problem = policyProblem(policy, version, today);
  const covered = ({ id, package: name }) => !problem && policy.accepted.some((entry) => entry.packages.includes(name) && entry.findings.includes(id));
  const counts = {};
  const blocking = new Map();
  const unfixedHigh = new Map();
  for (const { vulnerability, artifact } of report.matches) {
    if (!vulnerability?.id || !artifact?.name) throw new Error("a match names no vulnerability or package");
    const severity = vulnerability.severity ?? "Unknown";
    // A new spelling must not slip past as harmless.
    if (!SEVERITIES.includes(severity)) throw new Error(`unknown severity "${severity}" of ${vulnerability.id}`);
    const fixed = vulnerability.fix?.state === "fixed";
    const key = `${severity} ${fixed ? "with a fix" : "without a fix"}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const finding = { id: vulnerability.id, severity, package: artifact.name, version: artifact.version ?? "", fixedIn: fixed ? vulnerability.fix.versions ?? [] : [] };
    const name = `${finding.id} ${finding.package} ${finding.version}`;
    if (severity === "Critical" || (severity === "High" && fixed)) blocking.set(name, finding);
    else if (severity === "High") unfixedHigh.set(name, { ...finding, covered: covered(finding) });
  }
  const sorted = (found) => [...found].sort(([a], [b]) => byText(a, b)).map(([, finding]) => finding);
  return { counts, blocking: sorted(blocking), unfixedHigh: sorted(unfixedHigh), problem };
}

/** The lines shown to people: totals, what blocks, and every high finding without a fix, per package. */
export function describe({ counts, blocking, unfixedHigh, problem }) {
  const perPackage = (found) => {
    const packages = new Map();
    for (const { package: name, version, id } of found) {
      const key = `${name} ${version}`;
      packages.set(key, [...(packages.get(key) ?? []), id]);
    }
    return [...packages].sort(([a], [b]) => byText(a, b)).map(([name, ids]) => `${name}: ${ids.join(" ")}`);
  };
  return [
    ...Object.keys(counts).sort(byText).map((key) => `${key}: ${counts[key]}`),
    ...blocking.map((found) => `blocks publishing: ${found.severity} ${found.id} ${found.package} ${found.version} -> ${found.fixedIn.join(", ") || "no fix"}`),
    ...(problem && unfixedHigh.length ? [`the risk policy accepts nothing: ${problem}`] : []),
    ...perPackage(unfixedHigh.filter((found) => !found.covered)).map((line) => `blocks publishing: High, no fix, not covered by the risk policy: ${line}`),
    ...perPackage(unfixedHigh.filter((found) => found.covered)).map((line) => `High, no fix, accepted by the risk policy: ${line}`),
  ];
}

function main([sbomPath, reportPath, listPath, policyPath]) {
  if (!sbomPath || !reportPath) {
    console.error("Usage: scan-gate.mjs <sbom.spdx.json> <vulnerabilities.json> [<high-findings.json> [<policy.json>]]");
    return 2;
  }
  let result;
  let packages;
  let policy;
  try {
    packages = JSON.parse(readFileSync(sbomPath, "utf8")).packages?.length ?? 0;
    // An empty inventory gives an empty report, which must not look like a clean image.
    if (!packages) throw new Error("the SBOM lists no packages");
    const { version } = JSON.parse(readFileSync(new URL("../app/package.json", import.meta.url), "utf8"));
    policy = readPolicy(policyPath);
    result = judge(JSON.parse(readFileSync(reportPath, "utf8")), policy, version, new Date().toISOString().slice(0, 10));
  } catch (error) {
    console.error(`Image scan: ${error.message}`);
    return 2;
  }
  if (listPath) writeFileSync(listPath, `${JSON.stringify(result.unfixedHigh, null, 2)}\n`);
  const accepted = result.unfixedHigh.filter((found) => found.covered).length;
  const lines = [
    `${packages} packages in the SBOM`,
    ...describe(result),
    ...(accepted ? [`${accepted} high finding(s) accepted by the risk policy, approved ${policy.approvedOn}, expires ${policy.expiresOn}, for a beta and isolated testing only`] : []),
  ];
  console.log(lines.join("\n"));
  if (process.env.GITHUB_ACTIONS) {
    console.log(`::notice title=Image scan::${lines.join("%0A")}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Image scan\n\n- ${lines.join("\n- ")}\n`);
  }
  const uncovered = result.unfixedHigh.length - accepted;
  if (!result.blocking.length && !uncovered) return 0;
  console.log(`${process.env.GITHUB_ACTIONS ? "::error title=Image scan::" : ""}${result.blocking.length + uncovered} finding(s) forbid publishing: ${result.blocking.length} critical, or high with a fix; ${uncovered} high without a fix that the risk policy does not cover`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
