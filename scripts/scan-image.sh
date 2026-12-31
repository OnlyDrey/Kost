#!/usr/bin/env bash
# Writes an SBOM and a vulnerability report for a local image, and fails on a critical
# finding, on a high one that has a fix, and on a high one without a fix that the approved risk
# policy does not cover (scan-gate.mjs). All high findings without a fix are listed in
# high-findings.json. The scanners are release binaries pinned by checksum.
#
#   bash scripts/scan-image.sh <image> <output-directory>      (from the repository root)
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

# Totals, what forbids publishing, and the high findings without a fix.
node scripts/scan-gate.mjs "$out/sbom.spdx.json" "$out/vulnerabilities.json" "$out/high-findings.json"
