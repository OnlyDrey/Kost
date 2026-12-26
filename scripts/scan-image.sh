#!/usr/bin/env bash
# Writes an SBOM and a vulnerability report for a local image, and fails on a
# high or critical finding that has a fix. Findings without a fix are reported,
# not failed. The scanners are release binaries pinned by checksum.
#
#   bash scripts/scan-image.sh <image> <output-directory>
set -euo pipefail

image="${1:?image}"
out="${2:?output directory}"
tools="$(mktemp -d)"
trap 'rm -rf "$tools"' EXIT
mkdir -p "$out"

fetch() { # name version sha256
  local archive="$1_$2_linux_amd64.tar.gz"
  curl -sSfL --retry 5 --retry-all-errors -o "$tools/$archive" \
    "https://github.com/anchore/$1/releases/download/v$2/$archive"
  echo "$3  $tools/$archive" | sha256sum --check --quiet
  tar -xzf "$tools/$archive" -C "$tools" "$1"
}
fetch syft 1.58.0 8bf6b1b9f1cd0b9eaca595f8f4b45f5d2815850a5b0f78d31fac0023772d24e8
fetch grype 0.124.0 eac3d7bfde660dcf286c32da3e470e1dd957fe5fe31bf4b32967587b35fb28fe

"$tools/syft" "docker:$image" -q -o "spdx-json=$out/sbom.spdx.json" -o "syft-json=$tools/sbom.syft.json"
"$tools/grype" "sbom:$tools/sbom.syft.json" -q -o "json=$out/vulnerabilities.json"

# One line per severity, and the fixable high and critical findings by name.
node - "$out/sbom.spdx.json" "$out/vulnerabilities.json" <<'JS'
const { readFileSync, appendFileSync } = require("node:fs");
const [sbom, report] = process.argv.slice(2).map((file) => JSON.parse(readFileSync(file, "utf8")));
const counts = {};
const fixable = new Set();
const unfixed = new Map();
for (const { vulnerability, artifact } of report.matches) {
  const fixed = vulnerability.fix?.state === "fixed";
  const key = `${vulnerability.severity} ${fixed ? "with a fix" : "without a fix"}`;
  counts[key] = (counts[key] ?? 0) + 1;
  if (!fixed && ["High", "Critical"].includes(vulnerability.severity)) {
    const found = unfixed.get(artifact.name) ?? new Set();
    unfixed.set(artifact.name, found.add(vulnerability.severity === "Critical" ? `${vulnerability.id} (critical)` : vulnerability.id));
  }
  if (fixed && ["High", "Critical"].includes(vulnerability.severity)) {
    fixable.add(`${vulnerability.severity} ${vulnerability.id} ${artifact.name} ${artifact.version} -> ${vulnerability.fix.versions.join(", ")}`);
  }
}
const lines = [`${sbom.packages.length} packages in the SBOM`, ...Object.keys(counts).sort().map((key) => `${key}: ${counts[key]}`), ...[...fixable].sort(),
  // Named so that the release decision can judge whether Kost reaches them.
  ...[...unfixed].sort().map(([name, ids]) => `no fix yet: ${name}: ${[...ids].sort().join(" ")}`)];
console.log(lines.join("\n"));
if (process.env.GITHUB_ACTIONS) {
  console.log(`::notice title=Image scan::${lines.join("%0A")}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Image scan\n\n- ${lines.join("\n- ")}\n`);
}
if (fixable.size) {
  console.log(`::error title=Image scan::${fixable.size} high or critical findings have a fix`);
  process.exit(1);
}
JS
