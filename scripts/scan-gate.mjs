#!/usr/bin/env node
/**
 * Judges the vulnerability report of an image.
 *
 *   node scripts/scan-gate.mjs <sbom.spdx.json> <vulnerabilities.json> [<high-findings.json>]
 *
 * Fails on any critical finding, with or without a fix, and on a high finding that has a
 * fix. High findings without one do not fail: they are listed for the owner, who accepts or
 * refuses them for the image that was scanned (docs/deployment/release.md).
 * Exit code 0: nothing forbids publishing. 1: something does. 2: the report cannot be judged.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SEVERITIES = ["Critical", "High", "Medium", "Low", "Negligible", "Unknown"];
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Splits the findings of a Grype report into what forbids publishing and what the owner must accept. */
export function judge(report) {
  if (!Array.isArray(report?.matches)) throw new Error("not a Grype report: it has no list of matches");
  const counts = {};
  const blocking = new Map();
  const toAccept = new Map();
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
    else if (severity === "High") toAccept.set(name, finding);
  }
  const sorted = (found) => [...found].sort(([a], [b]) => byText(a, b)).map(([, finding]) => finding);
  return { counts, blocking: sorted(blocking), toAccept: sorted(toAccept) };
}

/** The lines shown to people: totals, what blocks, and the accepted-by-nobody-yet findings per package. */
export function describe({ counts, blocking, toAccept }) {
  const packages = new Map();
  for (const { package: name, version, id } of toAccept) {
    const key = `${name} ${version}`;
    packages.set(key, [...(packages.get(key) ?? []), id]);
  }
  return [
    ...Object.keys(counts).sort(byText).map((key) => `${key}: ${counts[key]}`),
    ...blocking.map((found) => `blocks publishing: ${found.severity} ${found.id} ${found.package} ${found.version} -> ${found.fixedIn.join(", ") || "no fix"}`),
    ...[...packages].sort(([a], [b]) => byText(a, b)).map(([name, ids]) => `High, no fix, needs the owner's acceptance: ${name}: ${ids.join(" ")}`),
  ];
}

function main([sbomPath, reportPath, listPath]) {
  if (!sbomPath || !reportPath) {
    console.error("Usage: scan-gate.mjs <sbom.spdx.json> <vulnerabilities.json> [<high-findings.json>]");
    return 2;
  }
  let result;
  let packages;
  try {
    packages = JSON.parse(readFileSync(sbomPath, "utf8")).packages?.length ?? 0;
    // An empty inventory gives an empty report, which must not look like a clean image.
    if (!packages) throw new Error("the SBOM lists no packages");
    result = judge(JSON.parse(readFileSync(reportPath, "utf8")));
  } catch (error) {
    console.error(`Image scan: ${error.message}`);
    return 2;
  }
  if (listPath) writeFileSync(listPath, `${JSON.stringify(result.toAccept, null, 2)}\n`);
  const lines = [`${packages} packages in the SBOM`, ...describe(result)];
  console.log(lines.join("\n"));
  if (process.env.GITHUB_ACTIONS) {
    console.log(`::notice title=Image scan::${lines.join("%0A")}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Image scan\n\n- ${lines.join("\n- ")}\n`);
  }
  if (!result.blocking.length) return 0;
  console.log(`${process.env.GITHUB_ACTIONS ? "::error title=Image scan::" : ""}${result.blocking.length} finding(s) forbid publishing: critical, or high with a fix`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
