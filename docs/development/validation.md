# Validation

**Policy, permanent from 2026-12-26.** Routine validation runs on a local machine. No GitHub Actions workflow starts by itself: not on a commit, push, pull request, schedule or another workflow. A workflow is started by hand only, and only with the owner's explicit approval. Agents never start one without it.

## Commands

From the repository root, in Windows PowerShell 5.1:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Quick
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Standard
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Full
```

| Level | Runs | When |
|---|---|---|
| Quick | Workflow trigger check, database client, both typechecks, lint, the tests of the release scripts, and the tests related to changed files | Before each commit |
| Standard | Quick's checks with **all** web, shared and API tests, lockfile consistency, both builds, version and tag rules, two-build comparison, committed API description, both dependency audits | At a meaningful milestone, and before pushing a series of commits |
| Full | Standard, then browser and accessibility tests in Chromium and WebKit, log rotation with a locked file, upgrade and rollback rehearsal, Compose and Portainer files, image build, container acceptance with the upgrade from an earlier build and the restore of a backup made on Windows, SBOM and vulnerability scan, release rehearsal against a throwaway registry | Before release acceptance, and after a change to the image or deployment files |

Do not run the whole test suite for every commit.

Quick takes `-Tests restore,backup` to run named tests instead, and `-Base <revision>` to treat everything changed since a revision as changed. A change to a PowerShell script has no related test: run its rehearsal. The transfer of an image between registries has a test that needs the program `crane`, but no Docker: [`scripts/test/promote-image.sh`](../../scripts/test/promote-image.sh).

## Results

Each step ends as **PASS**, **FAIL**, **BLOCKED** (something needed is missing, so nothing was checked) or **SKIPPED** (nothing to check). The exit code is 0, 1 for a failure, or 2 when steps were only blocked. **A blocked step is never a passed step**, and a run with one is not release evidence. Every run writes a report with the commit and the number of uncommitted files to `.validation/`, which Git ignores; keep the report of an accepted candidate with its release.

## Prerequisites

| For | Needs |
|---|---|
| Every level | Git, Node.js 22.12 or later, the pinned pnpm, dependencies installed with `pnpm install --frozen-lockfile` in `app/` |
| Audits | Network access to the advisory service |
| Browser tests | `pnpm exec playwright install chromium webkit` in `app/`; port 3009 free |
| Upgrade rehearsal | Ports 3191 and 5191 free |
| Container checks | Docker with Linux containers. Without it they are all BLOCKED |
| Compose and Portainer deployments | `-DisposableDockerHost`, on a machine with no Kost installation: they use its container name and port 3001 and give Portainer the Docker socket |

The container checks were developed on Linux. Running them through Docker Desktop on Windows is untested.

**A Linux Docker server** runs the container part without PowerShell or Node: see [container validation on Linux](../testing/linux-docker-validation.md). Full also runs an isolated Compose stack there and here ([`compose.yml`](../../deploy/validation/compose.yml)).

**A running installation.** Standard and Full rebuild `app/apps/api/dist` in the working copy, which a local installation started from it loads at its next start: follow [the upgrade procedure](../deployment/local-upgrade.md) before restarting it. If its engine file blocks generating the database client, that step is BLOCKED.

A local run uses the existing working copy and installed packages. It does not prove that a clean checkout installs, so before a release run Full in a fresh clone.

## GitHub Actions

[`frontend.yml`](../../.github/workflows/frontend.yml) holds the same checks and keeps `workflow_dispatch` as its only trigger. It is the main place for building, checking and scanning the container image, since the development machine has no Docker. Started with a version, it can also publish a beta after the owner's approval ([how](../deployment/release.md#publishing-a-controlled-beta)); without one it checks only. Two limits apply today:

- GitHub starts a workflow by hand only if a file with that name is on the default branch. It exists on `v3.0.0` only, so it cannot be started until `main` has a copy.
- `main` carries an older workflow, `ci.yml`, that still runs on pushes and pull requests to `main`, `develop` and `claude/**`. It does not run for `v3.0.0` pushes.

A change to `main` for both is prepared and waits for the owner's authorization (`PD-REL-06`).
