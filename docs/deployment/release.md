# Releasing Kost

Nothing here publishes by itself. No workflow starts by itself or can push an image. Publishing needs the owner's explicit authorization for the named version.

## What Full validation rehearses on every candidate

[`validate.ps1 -Mode Full`](../development/validation.md) builds the AMD64 image once and then does the following. The manual-only [workflow](../../.github/workflows/frontend.yml) holds the same steps.

1. runs the [container acceptance checks](../../scripts/test-container.mjs) on disposable volumes;
2. writes an SBOM and a vulnerability report, failing on a high or critical finding that has a fix ([script](../../scripts/scan-image.sh));
3. [rehearses the release](../../scripts/release-rehearsal.mjs) against a throwaway registry on the same machine: only the tags the version allows, one digest, and a pull that returns the tested image.

The run writes `sbom.spdx.json`, `vulnerabilities.json` and `release-record.json` to `.validation/supply-chain/`, which Git ignores.

## Version and tags

The version is written in the package manifests, the API, the image label and the Portainer templates; `node scripts/release-rehearsal.mjs check` fails when they differ.

| Version | Tags |
|---|---|
| `3.0.0-alpha.N`, `-beta.N`, `-rc.N` | the exact version only |
| `3.0.0` (stable) | `3.0.0`, `3.0`, `3`, `latest` |

## Publishing, after authorization

1. Every mandatory item in [release readiness](../development/RELEASE_READINESS.md) and the [manual acceptance checklist](../testing/manual-acceptance.md) has a recorded pass for the candidate commit.
2. Full validation of that commit, run with `-DisposableDockerHost` in a fresh clone, ended with PASS and nothing blocked. Keep its report and the three supply-chain files with the release.
3. Update [CHANGELOG.md](../../CHANGELOG.md) with the date, and confirm the known limitations.
4. Build from a clean checkout of exactly that commit, with `--build-arg KOST_BUILD_REVISION=<commit>`, and run steps 1 to 3 above against that build. The image you push must be the one you tested: push it, and record the digest the registry reports.
5. Tag the commit with the version only after the push succeeds. Do not move an existing version tag.

## Going back

Migrations only go forward. Keep the previous image digest; to return to it, restore the pre-migration set as in [rolling back a container upgrade](docker.md#rolling-back-a-container-upgrade). Anything recorded after the upgrade is lost.
