# Releasing Kost

The only workflow that can push an image is started by hand, by the repository's owner. **Starting it with a version is the authorization to publish that version:** when every check passes, the image is published without another question.

## Three approvals, kept apart

| | Controlled beta | Stable public release | Running a household on Docker |
|---|---|---|---|
| What it allows | An image under its exact beta version, in a private package, for isolated testing | `3.0.0` with the moving tags, for everybody | Replacing the installation a household uses |
| Decided on | The beta of one commit, by the owner's start of the workflow | One candidate commit and its image | One published digest, for one installation |
| [Manual acceptance](../testing/manual-acceptance.md) | May be open | All of it passed | A4 with that digest, and the rest of section A |
| Independent security verification | [What is open](../testing/security-review.md#what-is-still-to-be-verified) may stay open | Complete | Complete |
| Status | Not published | **NOT READY** | Not approved |

One never implies another. A beta is not a release candidate that has passed, and must not hold a household's only copy of anything. Decided by the owner on 31 December 2026 ([PD-REL](../requirements/decision-register.md#owner-decisions-on-publishing)).

## Version and tags

The version is written in the package manifests, the API, the image label and the Portainer templates; `node scripts/release-rehearsal.mjs check` fails when they differ.

| Version | Tags |
|---|---|
| `3.0.0-alpha.N`, `-beta.N`, `-rc.N` | the exact version only |
| `3.0.0` (stable) | `3.0.0`, `3.0`, `3`, `latest` |

A published tag is never moved. A change, however small, is a new beta number.

## Publishing a controlled beta

All of this must hold for the image that is published:

1. The container checks passed on Linux: acceptance, upgrade and rollback, the Compose and Portainer files, and the restore of a backup made on Windows.
2. No critical finding, with or without a fix, and no high finding that has one ([gate](../../scripts/scan-gate.mjs)).
3. Every high finding that remains is covered by the [risk policy](#the-risk-policy).
4. No known security defect that makes testing the beta unsafe.
5. The application, browser, upgrade and dependency checks passed on the same commit.

It goes to `ghcr.io/onlydrey/kost`, for `linux/amd64`, as a private package. There is no `latest`, no Git tag and no GitHub Release.

### Who can start it

The first job, and the publishing job again, refuse a run unless the repository's owner started it by hand and also started the present attempt ([check](../../scripts/release-request.mjs)). The second look is needed because GitHub leaves out the jobs that passed when somebody starts only the failed ones again, and gives a repeated run the rights of whoever started it at first. A version is published only from the branch `v3.0.0`, and only when it is the version of that commit.

This stops mistakes and other people's runs of this workflow. It does not protect against somebody with write access to the repository, who could change the workflow itself. **Give write access to nobody you would not let publish.**

GitHub shows *Run workflow* only for a file that is also on the default branch, so `main` holds a starter with the same name and the same input. No environment is needed; `ghcr-beta` from the first attempt is not used and can be deleted.

### The risk policy

[`image-risk-policy.json`](../../scripts/image-risk-policy.json) names the high findings without a fix that a beta may be published with: each vulnerability, in each package, with the reason. The [gate](../../scripts/scan-gate.mjs) refuses the image when a high finding is not named there. All of them are reported, covered or not.

- **Approved by the owner on 31 December 2026, for distributing betas and for isolated testing only** (`PD-REL-13`). It does not allow a household to use the image, or a stable release. One finding was added on 1 January 2027 under the same limits: [CVE-2026-72896](../backend/dependency-advisory-assessment.md#cve-2026-72896-added-1-january-2027) in the OpenSSL packages (`PD-REL-15`).
- 31 March 2027 is the last day it counts (`expiresOn`, in UTC). After that it covers nothing until the owner has approved it again. The publishing job judges the scan once more, so an earlier run cannot be continued after that day.
- It never covers a critical finding, one that has a fix, or one it does not name.
- The run's summary and the publication record list every finding it accepted.
- **When a run fails on a new finding:** assess it in the [assessment](../backend/dependency-advisory-assessment.md#container-image-findings), add it to the policy, and have the owner approve that change. Then start a new run. Never add a finding just to make a run pass.

### Each beta

1. Under Actions, choose **Application checks and beta image**, *Run workflow*, the branch **`v3.0.0`**, and type the version. With the version left empty the same checks run and nothing is published.
2. Wait. If any job fails, nothing is published. To stop a run, cancel it before the `publish` job starts.
3. Read the image scan in the run's summary, and keep the `publication-record` artifact: digest, commit, who started the run, findings, policy, SBOM and scan report. GitHub removes it after 90 days.
4. Check under Packages that `kost` is private, and in its settings who has access: a package linked to a repository takes over that repository's access rights. The workflow checks, before and after it pushes, that nobody can read the package without signing in. GitHub does not let a public package become private again.

A new run builds again, so its digest is another one. The repository is public, so the logs, the summary and the artifacts of a run can be read by others. They hold no secret and synthetic data only.

### How one image gets through

Jobs run on separate machines, and what one of them holds is gone when it ends, a registry too. The image is therefore handed over as a file that contains its digest's own source ([ADR 0007](../architecture/decisions/0007-publish-the-tested-image.md)):

| Step | Job | What shows that it is the same image |
|---|---|---|
| Built once, without attestations | `container` | |
| Tested, scanned | `container` | By its image ID |
| Pushed to a throwaway registry, exported as an OCI layout | `container` | The digest comes from that registry. The exported configuration must be the tested image ID, and every layer must match the manifest |
| Uploaded and downloaded as an artifact | `container`, `publish` | The digest is passed on separately; every part is checksummed again |
| Copied to GHCR | `publish` | The manifest and the compressed layers are sent as they are. GHCR must report the same digest |
| Pulled back by digest on a clean machine | `publish` | The image ID must be the tested one |

Only the `publish` job may write packages. [`promote-image.sh`](../../scripts/promote-image.sh) does the copying, and [its test](../../scripts/test/promote-image.sh) shows that the digest survives between two registries that never run at the same time.

## Publishing a stable release

1. Every mandatory item in [release readiness](../development/RELEASE_READINESS.md) and the [manual acceptance checklist](../testing/manual-acceptance.md) has a recorded pass for the candidate commit.
2. Full validation of that commit, run with `-DisposableDockerHost` in a fresh clone, ended with PASS and nothing blocked. A run of the workflow on that commit in which every job passed counts as its container part. Keep the report and the supply-chain files with the release.
3. The independent security verification is complete, with no material finding open.
4. Update [CHANGELOG.md](../../CHANGELOG.md) with the date, and confirm the known limitations.
5. The image you push must be the one you tested, moved as above and never built again. The workflow refuses everything but a beta, so a stable version needs a change to it and an authorization of its own.
6. Tag the commit with the version only after the push succeeds. Do not move an existing version tag.

The authorization of a beta, and the risk policy for betas, do not carry over.

## Before Docker runs a household

- A4 has passed with the exact digest ([procedure](../testing/restore-acceptance.md)), and A2 and A5 are done.
- The independent security verification is complete.
- The two findings in the C++ runtime (`gcc`: CVE-2026-102010 and CVE-2026-95619) are [assessed again](../backend/dependency-advisory-assessment.md#residual-risk-for-the-owner). The risk policy for betas does not cover this use.
- **Backups leave the host by themselves**, at least once a day, to storage that does not share the machine, its hypervisor or its disks. A failed or late copy is noticed.
- Restoring one of those copies has been tried.

The owner accepts losing at most 24 hours (recovery point objective). **It is not met yet.** Kost makes one scheduled backup a day, and a copy fetched by hand each day can be somewhat older than 24 hours. Copying by hand is a temporary measure on the present installation. The objective counts as met only when how often backups are made and copied has been measured.

## What Full validation rehearses on every candidate

[`validate.ps1 -Mode Full`](../development/validation.md) builds the AMD64 image once, runs the [container acceptance checks](../../scripts/test-container.mjs) on disposable volumes, writes an SBOM and a vulnerability report ([script](../../scripts/scan-image.sh)), and [rehearses the release](../../scripts/release-rehearsal.mjs) against a throwaway registry on the same machine: only the tags the version allows, one digest, and a pull that returns the tested image.

The run writes `sbom.spdx.json`, `vulnerabilities.json`, `high-findings.json` and `release-record.json` to `.validation/supply-chain/`, which Git ignores.

## Going back

Migrations only go forward. Keep the previous image digest; to return to it, restore the pre-migration set as in [rolling back a container upgrade](docker.md#rolling-back-a-container-upgrade). Anything recorded after the upgrade is lost.
