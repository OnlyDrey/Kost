# Container deployment references simplified, 2027-01-02

Docker Compose is the sole documented container deployment path (PD-REL-20). Removed the retired deployment-manager choice from activation help, runtime/CLI wording, workflow labels, validation scripts and documentation, including historical reference text. Docker Compose and Windows activation commands remain. The API foundation test now checks the single shipped Compose file instead of deleted templates.

The dedicated manager API acceptance scenario is removed. Compose acceptance retains the useful behavior: recreate after changing a variable, require a replacement healthy container, verify the changed value, unchanged volume mounts and preserved expense data. The container runner no longer starts an extra management service or mounts the Docker socket into one. Existing container, backup, restore, upgrade, ingress, logging and image-security checks remain.

Validation: reference scan and JavaScript/Bash syntax checks pass. All 46 release-script tests pass. The changed web/API tests, PowerShell checks and actual Compose deployment cannot run in this workspace because the application dependencies, PowerShell and Docker are unavailable. No workflow, image publication, registry tag update or deployment is started by this cleanup.

# Shared minimal Compose and moving channel aliases, 2027-01-02

This section supersedes earlier deployment instructions. Under PD-REL-18/19 there is one consumer file: `deploy/docker-compose.yml`, used by Docker Compose. The duplicated deployment manifests are removed. Isolated validation and acceptance stacks remain internal test fixtures. The consumer pulls `ghcr.io/onlydrey/kost:beta` rather than building. Only APP_ENCRYPTION_KEY, a different BACKUP_ENCRYPTION_KEY and CORS_ORIGINS need operator values. Runtime defaults come from the image; secure cookies, local proxy trust, readiness, storage, logging and hardening remain explicit. Advanced variables are documented in `docs/deployment/docker.md`, not duplicated into the default file.

Run 53258334590 on `5d187d1` passed all jobs and published beta.2, including anonymous digest verification. The next owner-started publication on this change creates/advances the alpha or beta alias only after the exact version has passed all verification, without rebuilding the image. Numeric version comparison prevents an older rerun from downgrading it. Stable and latest remain blocked, and the beta risk policy is unchanged. This change does not itself create a live registry alias. Until the first such publication, set KOST_IMAGE=ghcr.io/onlydrey/kost:3.0.0-beta.2.

Validation: 46/46 Node release-script tests passed, including execution of the alias shell path with a synthetic registry client, downgrade/idempotency/collision and failed-registry cases. Metadata consistency, Bash syntax, test-container JavaScript syntax and static YAML checks passed. The YAML check confirms one consumer file, exactly three required operator values, preserved mounts and hardening, and channel promotion last in the workflow. Docker/Compose and live registry credentials are unavailable here, so the revised real Docker deployment, transfer and image scan remain unverified. No workflow, registry tag mutation or deployment was started.

Compose acceptance uses the shared deployment file and the image under test. Exact-version metadata preparation no longer depends on deleted templates. Run a new manual validation before publication. For installations with custom optional environment values, retain those entries explicitly when replacing an old template; unchanged keys and volumes must be preserved.

# Follow-up to workflow run 53215908662, 2027-01-02

The owner started a publication run with base `3.0.0` and beta. The new allocator correctly selected `3.0.0-beta.2`. Chromium, WebKit, Windows backup, dependency audit and the container job passed. Publication was skipped: one UI test still expected the literal beta.1, and the Windows log-rotation check read a file between renaming and recreation.

The UI assertion now obtains its exact expected release version from the web package manifest, independently of the displayed constant. Log-rotation checks use one Get-Item snapshot, retry only missing files, and require an existing file to confirm resumed rotation. Other filesystem failures still stop the test. Missing/present snapshot regression checks are included in the PowerShell test. Log locking also retries the brief missing-file interval. No runtime application code or release gates changed.

The 42 release-script tests still pass. The affected UI test and the Windows integration test could not run in this workspace: application dependencies and PowerShell are unavailable. They are NOT verified locally. Start a new manual workflow on this commit; do not rerun ad0ed13. No workflow, publication or deployment was started by these changes. Since beta.2 was not published, the next publication still selects beta.2 unless another writer has published it meanwhile.

# Current release workflow update, 2027-01-02

This section supersedes older workflow instructions below. Owner decisions PD-REL-16/17 allow public image download and automatic alpha/beta numbering. Enter only `x.x.x`, choose the channel, or leave version empty to validate without publishing. Stable remains blocked; the beta-only vulnerability exceptions are unchanged.

Run [53210829402](https://github.com/OnlyDrey/Kost/actions/runs/53210829402) passed all prerequisite jobs on `8deee4b` and pushed `ghcr.io/onlydrey/kost:3.0.0-beta.1`. Pull-back and digest comparison passed. The last check failed because it required a private package. The image already exists; do not overwrite beta.1. The new workflow verifies anonymous access to the exact tested digest instead.

The request job lists GHCR tags and freezes one next version, shared by every job. Version preparation updates disposable checkouts only, before building or scanning. All runs share one non-cancelling concurrency group, and published tags remain immutable. The `main` starter needs the same inputs; only that starter is updated there.

Validation of this change: `node --test "scripts/test/*.test.mjs"` passed 42/42 tests; release metadata consistency check and Bash syntax passed. Workflow YAML parsed without duplicate keys. Public-access and registry-error tests use a synthetic crane command. No Docker, PowerShell or installed application dependencies are available in this workspace: Full/Standard/Quick validation, a real registry transfer, actual browser/application builds and the resulting image scan remain unverified here. The owner must start the manual workflow; no workflow, image publication or deployment is started by this change.

Next: start a new validation run on `v3.0.0` with the version empty. When ready to publish, enter `3.0.0` and choose beta; the existing beta.1 means the next number is at least beta.2. Alpha numbering is available, but the current beta risk policy accepts no findings for alpha. Stable remains NOT READY.

# Development handover

## Controlled beta 3.0.0-beta.1 prepared, 2026-12-31 (latest)

The direction is now one Linux container image, published first as a controlled beta. The preparation (WP1 to WP6) is written and pushed. **No image has been published.** The workflow has built, tested and scanned one (fourth run below). Stable release is **NOT READY** ([blockers](RELEASE_READINESS.md)). The Windows installation stays as it is.

| Package | What there is now | Commits |
|---|---|---|
| WP1 Policy | [Three approvals kept apart](../deployment/release.md#three-approvals-kept-apart): beta, stable release, Docker for a household. Decisions `PD-REL-01` to `PD-REL-14` | the commit of this section, `777cd78` |
| WP2 Version | `3.0.0-beta.1` in all places; a check fails when they differ | `348408b` |
| WP3 Scan gate | Refuses any critical finding, any high one that has a fix, and any other high one that the [risk policy](../deployment/release.md#the-risk-policy) does not name ([`scan-gate.mjs`](../../scripts/scan-gate.mjs)) | `3337e25`, extended after the first run |
| WP4 Publishing | The manual workflow publishes the tested image when the owner started it and every check passed, without building again ([ADR 0007](../architecture/decisions/0007-publish-the-tested-image.md)) | `083f986`, simplified after the first run |
| WP5 A4 | An isolated stack ([`deploy/acceptance`](../../deploy/acceptance/compose.yml)) and the [restore procedure](../testing/restore-acceptance.md) | `3c36d06`, `eafbf49` |
| WP6 Windows backup | The container checks can restore a synthetic backup made on Windows; the workflow makes one and passes it on | `3c36d06` |

- **Checked with stand-ins only:** the new container checks ran against a simulated Docker, and the image transfer between two local registries with a made-up image. Neither is evidence about the real container. The first run of the workflow is.
- **Independent review:** a second review passed IVR-1 to IVR-5 and B1 to B8 on `0d7fff2`. [V-1 to V-4](../testing/security-review.md#what-is-still-to-be-verified) are left: the container, S1 to S10, the points to judge, and what changed after `0d7fff2`.
- **Owner acceptance:** A2, A4 and A5 are open, so IPA-01 still awaits validation. IPA-25 waits for the container checks.
- **Backups:** the owner accepts losing at most 24 hours. That is [not met yet](../deployment/release.md#before-docker-runs-a-household); backups that leave the host by themselves must work before Docker runs a household.
- **The schema and the migrations** are those of `0d7fff2`. The API differs in the version number and in how backups are named (below).

**The first run** ([52930560716](https://github.com/OnlyDrey/Kost/actions/runs/52930560716), on `9f67c2d`) was refused because the environment `ghcr-beta` had no required reviewer. The owner then decided that their own start of the workflow is authorization enough (`PD-REL-11`), so the reviewer, the environment and the approval of each digest are gone. In their place the workflow checks that the owner started the run and every repeated attempt, and the scan gate enforces a written risk policy (`PD-REL-12`). Repeating the old run does not help, since GitHub repeats the old commit.

**The second run** ([53020480726](https://github.com/OnlyDrey/Kost/actions/runs/53020480726), on `364fe19`) got further and published nothing. The browser, dependency and Windows jobs passed. Two causes, both corrected and confirmed by the third run:

- **The image could not be built.** `adduser` in the base image needs `passwd`, which the Dockerfile removes. It is removed too now ([ADR 0006](../architecture/decisions/0006-runtime-image-hardening.md#correction-2026-12-31)). The steps that need the image now stay out when it was not built, so one cause gives one failure.
- **A backup replaced another.** Manual backups were named by the millisecond, so two within the same one got the same file, and the checksum check rightly refused the first. This is a real fault and not only one of the test; it is in `0d7fff2` too. Every backup name now has a random part. A name is held by one writer at a time, and the file system itself refuses the last step when the name is in use. `--out` still replaces a file the operator named, but never a backup that the application lists or anything saved with it. Backups made by earlier versions are listed, downloaded and restored as before.

**The third run** ([53049631276](https://github.com/OnlyDrey/Kost/actions/runs/53049631276), on `97b10e3`) built the image for the first time since the hardening, and published nothing. All other jobs passed, the API tests on Linux included. Of the container checks, 162 passed and one failed.

- **The failed check was out of date.** It hid the web files and expected a server that is alive but not ready. Since `e3c4374` the server refuses to start then, as intended, so the request to it broke off the check and skipped the two database cases after it. The check now requires that refusal: exit code 1, the reason in the log, and nothing listening. Each refusal runs by itself ([`container-refusals.mjs`](../../scripts/container-refusals.mjs)), so one that breaks off fails without hiding the others. The fourth run passed them against the real container.
- **CVE-2026-72896 stopped publication,** in `libssl3t64`, `openssl` and `openssl-provider-legacy` 3.5.10. It is high to the scanner, low to OpenSSL, and not in the risk policy. On 1 January 2027 Debian had no fixed version in any release ([tracker](https://security-tracker.debian.org/tracker/CVE-2026-72896)), and OpenSSL plans the releases with the fix for 26 January 2027 ([advisory](https://openssl-library.org/news/secadv/20261229.txt)). The library cannot be removed: `coreutils`, which is essential, and the database engine use it. The flaw is in AES, ARIA and SM4 in CCM mode; Kost encrypts with AES-GCM. The owner has since accepted it for betas and isolated testing only, until 31 March 2027 (`PD-REL-15`, [assessment](../backend/dependency-advisory-assessment.md#cve-2026-72896-added-1-january-2027)).

**The fourth run** ([53101738458](https://github.com/OnlyDrey/Kost/actions/runs/53101738458), on `b2921b3`, without a version) passed every job, the container checks and the scan of the finished image included. **The fifth** ([53106951362](https://github.com/OnlyDrey/Kost/actions/runs/53106951362), same commit) published nothing, because one WebKit test failed: the accent colours never appeared after the change to the profile page.

- **A fault in the app, not in the test.** The app reads the address when it draws the first screen, and began to listen for changes a moment later. A change in between was lost: the address said profile and the overview stayed. On the development machine that moment was about 5 ms in Chromium, and 50 to 150 ms in WebKit without other load. A change forced into it was lost 10 times of 10 in both. The app now reads the address again when it starts to listen. The run kept no picture or address, so that this is what happened there is concluded from the match, not seen.
- **Failures explain themselves.** A failed accessibility test now reports the address, the heading shown, failed requests and browser errors, and the workflow keeps a screenshot for seven days ([browser tests](../testing/test-strategy.md#browser-tests)).

**`main`** holds the starter that makes *Run workflow* appear, and an older `ci.yml` that starts by hand only (`e68e6e6`). When an input of the workflow here is renamed, rename it in the starter too.

**The risk policy is approved** for betas and isolated testing, until 31 March 2027 (`PD-REL-13`). The findings in the C++ runtime must be [assessed again](../backend/dependency-advisory-assessment.md#residual-risk-for-the-owner) before a household uses the image.

**Next:** the owner starts a run of the workflow without a version, which checks and publishes nothing. When the container checks and the scan of the finished image have passed, the owner may start one with `3.0.0-beta.1` ([steps](../deployment/release.md#each-beta)). **That start publishes, if every check passes.** The hardened image was measured in the third run: 60 high findings, all without a fix, of which the policy then covered 57; the other three are CVE-2026-72896. A fix after publication is `3.0.0-beta.2`; a tag is never moved. [Automatic version numbers](future-versions.md#automatic-version-numbers-and-build-channels) are a later task, not to be started before beta.1 is complete.

## Production upgrade accepted, 2026-12-31

The section above supersedes this one where they differ.

The owner has upgraded their Windows installation to `0d7fff2` and approved an ordinary push of `v3.0.0`. This supersedes the push rule and the order for the owner in the section below. Release is still **NOT READY** ([blockers](RELEASE_READINESS.md)). Nothing is merged to `main`, tagged, published or deployed from here.

**Reported by the owner, not checked by a developer:** the upgrade of the database, the comparison of the figures, manual acceptance, the source and package checks, new keys, passwords, recovery codes and two-factor setup, the review of the access report, backup encryption with one encrypted backup made and downloaded, and a healthy start.

**Acceptance of the upgrade is complete.** The owner has since confirmed the two last stages of their private notes (9 and 10) and all manual checks that remained, and reports that the final checks of protection and health passed with exit code 0. This accepts the upgrade of that installation to `0d7fff2`, not a release. No finding has changed status: IPA-01 waits for A2, A4 and A5 of [the checklist](../testing/manual-acceptance.md#a-your-own-installation), and IPA-25 for the container checks ([the record](REMEDIATION_PROGRESS.md)).

**Update to `3e3e4ce`, prepared, and deferred by the owner.** It changes the web app's settings page and documents only. The API, the migrations, the scripts, the package manifests and the lockfile are identical to `0d7fff2`, so it needs no migration and no install. The owner has the commands. They were rehearsed on 31 December 2026 on Windows with a synthetic installation: verified backup, update, health checks, return to `0d7fff2` without touching the database, and restore of the backup. A checkout whose files were rewritten with other line endings refuses the fast-forward although nothing differs; refreshing the Git index first solves it without writing a file.

**New since `0d7fff2`, not in production**

- The settings tab is called System og data (System and data): three cards, and backups in a section of their own (`SystemStatusCard`, `BackupManagement`, `BackupEncryption`, `InfoHint`). The server, its API and the database are unchanged.
- The app still has no button to download or restore a backup. Both exist in the API only, as before.
- Standard validation passed on `8478781` on 30 December 2026, on Windows: 342 web and shared tests and 609 API tests, with 10 API tests skipped, both builds and both dependency audits. The browser test that turns backup encryption off and on also passed in Chromium. The page was looked at in Chromium from 320 to 1440 pixels, light and dark, Norwegian and English, with made-up data. **Not run on these commits:** Full validation, WebKit, the whole browser suite and the container checks.

**Where to work:** on `v3.0.0`, which tracks `origin/v3.0.0`, in a separate clone with its own Git folder and package store, never in the folder an installation runs from. pnpm ties installed packages to their store and, outside CI, offers to delete and reinstall them when the store setting has changed. So give the clone its store through `pnpm_config_store_dir` in its own window, and do not change the store setting of a machine that runs Kost from its packages.

## Audit remediation and owner decisions, 2026-12-28

Branch `remediation/ipa`, local only, on top of `v3.0.0` at `23fea3c`. Its tip is the new candidate for independent verification. Nothing is pushed, merged, tagged, published or deployed. Release is **NOT READY** ([blockers](RELEASE_READINESS.md)).

- **Audit:** of 29 findings, 25 are verified, 2 are verified with the rest left for a later version by approval, and 2 await validation. [Each finding](REMEDIATION_PROGRESS.md), with evidence, commits and what is left.
- **Independent verification:** it failed `57e5290` with five findings (IVR-1 to IVR-5). They are corrected in `57e5290..HEAD` and covered by regression tests, and passed a second independent review on 30 December 2026 ([status](REMEDIATION_PROGRESS.md#findings-of-the-independent-verification)). They are not counted among the 29.
- **IVR-5 is decided and built:** only the affected person opens their private finances to an administrator (`PD-IPA-17` to `PD-IPA-21`, [rules](../backend/access-rules.md#temporary-access)). The upgrade ends all temporary access that is open.
- **The ways around IVR-5 are decided and closed (B1 to B8, `PD-IPA-22` to `PD-IPA-29`):** only backups sealed with a server key can be downloaded, exports follow ordinary access, a restore brings no access back, and private shares end with the account ([status](REMEDIATION_PROGRESS.md#backup-and-privacy-decisions-b1-to-b8)). They passed the same review. No migration, no change to stored backups. No question to the owner is open.
- **Owner decisions:** D1 and D2 are recorded as [left for a later version](future-versions.md). R1 to R6 are built. The two last questions are answered and built: recovery of an account needs a factor its owner holds (`PD-IPA-15`), and taking back a cover needs both people (`PD-IPA-16`). [What that means](REMEDIATION_PROGRESS.md#what-the-two-last-decisions-mean). No earlier question from the audit is open.
- **Found in the owner's manual acceptance of `e3e2944`, and corrected after it:** with several shared groups in view, the overview, the settlement page and the monthly report showed the balance of the first group only (UAT-001); the settlement page held an English sentence in Norwegian (UAT-002). A rehearsal of the installation's own upgrade showed that a rollback restored the database but did not start the older version; that is corrected too, and the rehearsal script now covers it. These commits came **after** the Full validation of `e3e2944`, so it must be run again on the tip.
- **Left for later:** a smaller JavaScript bundle. The build warns about its size; nothing fails.
- **Work packages:** unchanged at 33 verified, 10 implemented, 1 blocked and 5 deferred.

**Rules while this is open**

- Do not push. The fixes describe weaknesses that installations not yet upgraded still have. Pushing needs the owner's new approval, after their own installation is upgraded and its keys are replaced.
- Work in a separate worktree. The owner's installation runs from the main working copy: do not edit, build or test there.
- The audit report and the owner's private notes are excluded from Git. Never stage or quote them.

**Order for the owner**

1. Steps 1 to 3 of the private notes: contain, keep the evidence, read the logs.
2. Independent verification of the five corrections and the eight decisions, in one review by somebody who did not write them ([corrections](../testing/security-review.md#the-five-corrections-ivr-1-to-ivr-5), [decisions](../testing/security-review.md#the-eight-decisions-b1-to-b8)). Then Full validation on `remediation/ipa` ([how](validation.md)), and the [container part on Linux](../testing/linux-docker-validation.md) on the same commit.
3. [Upgrade](../deployment/local-upgrade.md), replace keys and passwords, make recovery codes, and check from outside ([A1 to A8](../testing/manual-acceptance.md#a-your-own-installation)).
4. Answer [O1 and O7](../testing/manual-acceptance.md#o-decisions).
5. A new independent review of the changed code, in a fresh session ([F1 to F13](../testing/security-review.md#focus-after-the-audit)).

**For a developer**

- An upgrade from an installation of 23 December 2026 now runs eleven migrations, eight of them from this work ([what each does](../deployment/local-upgrade.md#the-new-migrations)). A later migration needs the same treatment: a synthetic older record in `migration-acceptance.spec.ts` and `scripts/test-upgrade-recovery.ps1`, and a row in that table.
- Every path that gives, closes or takes away an account must call `TemporaryAccessService.accountCreated` or `accountClosed` in the same transaction. Tests that touch the salary of somebody without an account open it with `openFinances` from `test-app.ts`.
- Whatever gathers several kinds of records (an export, a search, a report) asks `AuthorizationService.getReadableGroupIds` once per kind. `getAccessibleGroupIds` alone does not say whether the person may read that kind.
- A new way to share private records ends in `endPrivateShares`, and a new table that says who may see what is kept from the installation in `restore-access.ts`. A new way to hand out a backup goes through `sealedBackup`.
- `POST /users` takes no password. Tests make an active account with `activateAccount` from `test-app.ts`.
- `HistoricalAllocationService.associations` decides whom a correction can concern, `assertNotPayer` who may confirm a settlement, `assertReviewedByAnother` who may approve an ordinary request, and `accessPolicy` and `isInForce` who opens private finances and whether an access counts. Use them; do not write the rule again.
- A new rule about records gets a check in `src/cli/record-checks.ts`, dated by its migration, with a damaged copy in `verify-records.spec.ts` ([what each check proves](financial-verification.md)).
- `migration-acceptance.spec.ts` takes about 12 of its 30 seconds. It can miss the limit when several suites run at once; run it alone before looking for a fault.
- **Next:** fix what the validation runs and the review find. Do not start work from the later-version list.

## Candidate checkpoint, 2026-12-26

The section above supersedes this one where they differ. This section supersedes the older sections below. Branch `v3.0.0`. Nothing is merged, tagged, released, published or deployed, and no household data was modified. Release is **NOT READY**. Plan status: 33 of 44 work packages verified, 10 implemented and awaiting acceptance, 1 blocked, 5 deferred.

One commit is **local and not pushed**: `build(container): ...`, the image hardening decided in O1. It has not been built or scanned, because this machine has no Docker. Push it only after the container checks pass on it.

### Act on these first

- **Next step, the owner runs:** [the container part on the Linux Docker server](../testing/linux-docker-validation.md), on `c6551ca` (`git checkout --detach c6551ca` after cloning), so that both halves of Full are on one commit. The container checks have not run since `4eda59d`, and the Linux script has never run on a Docker host. Push the local commits once they pass.
- **Owner:** accept or change the [O1 and O7 items](../testing/manual-acceptance.md#o-decisions), then work through the rest of the checklist.
- **GitHub Actions.** Workflows on this branch start only by hand. `origin/main` still holds `.github/workflows/ci.yml`, which starts on pushes to `main`, `develop` and `claude/**` and on pull requests to `main` and `develop`; it was not changed. Starting a workflow by hand needs a copy of it on the default branch. No workflow was started in this work.
- **Upgrade the local installation before restarting it**, with [the upgrade procedure](../deployment/local-upgrade.md), including its `--restorable` check of the recovery copy. The working copy needs three migrations, its dependencies changed, and a running frontend dev server already serves screens an older backend refuses. Builds made in this work replaced `app/apps/api/dist` and `app/apps/web/dist`, and `prisma generate` updated the client the backend loads at its next start.
- Earlier builds show [private groups to other members](../backend/sec-05-21-exposure.md) and record automatic loan payments without reducing principal (step 5 of the procedure checks for that, read-only).
- `CORS_ORIGINS` is required by every deployment template and by production startup. `TRUST_PROXY=true` is only safe behind a reverse proxy.
- **History was rewritten before the first push** to replace personal details with fictional data; unpublished commit IDs changed. Use only fictional names, addresses, host names and figures in committed files. The local branch `local-only/pre-anonymization-20261226` keeps the old commits: never push it, and never use `git push --all` or `--mirror`.
- **External host name.** `kost-local.ps1` has no built-in domain. It uses `-ExternalDomain`, then `KOST_EXTERNAL_DOMAIN`, then the first `https` host name in `CORS_ORIGINS`.

### Completed since the previous checkpoint

- Owner decisions O1, O5 and O6 are [recorded](../requirements/decision-register.md#owner-approvals-of-2026-12-26-o1-o5-and-o6).
- O5.9: saving one's own name from stale values is refused and the conflict shown.
- Validation is local, with `scripts/validate.ps1`; no workflow on this branch starts by itself.
- A restore accepts only the schema Kost's own migrations make; `cli:verify-db --restorable` says beforehand.
- O6.3: backup sets are signed, and a large backup is uploaded as a stream ([behaviour](../deployment/backup-and-restore.md#what-proves-a-backup-unchanged-implemented-behaviour)).
- Two defects found by Full validation and fixed: a client leaving early (for example a cancelled download) blocked every later restore until a restart; and, since signed sets were added, database-only recovery copies would never have expired.
- O1: hardening prepared in the local commit, which also updates the [assessment](../backend/dependency-advisory-assessment.md#container-image-findings) with what remains for the owner.

### Verification

The owner ran Full validation on Windows on `c6551ca` with no uncommitted file, on 2026-12-26 (17 minutes, synthetic data). Result: **BLOCKED**, exit 2, with 20 steps passed, none failed and 7 blocked for lack of Docker.

| Check | Result |
|---|---|
| Web and shared suite | 287 passed |
| API suite | 315 passed, 10 browser tests skipped here and run in the next row |
| Browser and accessibility tests | 10 passed in Chromium, 10 in WebKit |
| Upgrade and rollback rehearsal, log rotation with a locked file | All passed |
| Typechecks, lint, lockfile, builds, version rules, two-build comparison, API description, both dependency audits | Passed |
| Compose files, image build, earlier image, container checks, deployments, SBOM and scan, release rehearsal | **BLOCKED**, Docker is not installed. Last passed on `4eda59d` in GitHub Actions |

The isolated stack checks are new: 17 passed against a locally run API with Docker simulated.

### Commands

From the repository root in Windows PowerShell 5.1:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Quick
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Standard
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Full
```

Without Docker, the best Full result is exit 2: every other step passed and the container steps BLOCKED. Container part: [on Linux](../testing/linux-docker-validation.md). Upgrading the local installation is separate: [procedure](../deployment/local-upgrade.md).

### Known gaps

- Not accepted on a physical iPhone, the real reverse proxy, a screen reader or the owner's Docker host. No independent security review.
- The base image carries findings with no Debian fix; 57 are expected after the hardening, not yet measured.
- Scheduled backups stay on the same host. The live database and local upgrade recovery sets are not encrypted.
- The app has no restore screen; upload is an API endpoint and the command line. An unencrypted database file alone is accepted although nothing proves it unchanged.

## Technical remediation checkpoint

Use the [implementation plan](TECHNICAL_IMPLEMENTATION_PLAN.md) and [progress record](TECHNICAL_IMPLEMENTATION_PROGRESS.md) before resuming. Both P0 regressions passed on synthetic SQLite; release remains **NOT READY**. Broader verification, real financial feature parity and production recovery/device acceptance remain open. No local instance upgrade, live restore, commit, push or release.

Vendor follow-up: the DTO fix, inline creation, and field layout work in the built-app Chromium smoke. A new expense now relies on the group's allocation default unless a rule is explicitly selected. The verified artwork contract, its regression and its contract documentation are staged separately; Git rejected the commit because no author identity is configured. See the [resumed checkpoint](TECHNICAL_IMPLEMENTATION_PROGRESS.md#resumed-checkpoint--vendor-and-checklist-verification). No schema change or managed restart.

Branch: `v3.0.0` (independent root history). Version: `3.0.0-alpha.1`.

## UI-011 / UI-012 — roles and account names, 2026-12-24

Account navigation uses the registered full name (including middle names) in More and the sidebar. The shared [RoleIndicator](../../app/apps/web/src/components/RoleIndicator.tsx) accepts the resolved role and existing translated label. Administrator → ShieldCheck, Member → UserRound, Viewer → Eye, Group Manager → Users; Participant and unmapped labels → Shield. The profile uses the neutral Chip; administration uses the UserIdentity secondary slot. The edit banner uses the same inline role. UI-009, financial selectors, privileges and role resolution are unchanged. Switch account is a sign-in action without a role label.

From `app/`: `pnpm.cmd typecheck`, `pnpm.cmd exec eslint apps/web packages`, `pnpm.cmd build`, and `pnpm.cmd exec vitest run apps/web/src/component-standardization.test.tsx apps/web/src/app.test.tsx apps/web/src/real-integration.test.tsx apps/web/src/user-account-lifecycle.test.tsx --maxWorkers=2 --minWorkers=1 --testTimeout=30000 --reporter=dot` passed (83/83). Verified role and status markers in the hashed JS/CSS referenced by the built HTML; compiled role text contrast was at least 4.84:1 in the default themes. Vite's large chunk warning remains. Isolated mock Chromium at 320, 375, 390, 430, 768, 1024 and 1440 px covered both languages/themes, long names/custom labels, status and legend, profile navigation and editing. No WebKit installed. No backend suite or service-worker changes.

Next: physical iPhone Safari and installed PWA verification. From the repository root, if a local refresh is needed: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 restart`. Close the installed app in the app switcher, reload the same Kost origin in Safari, then reopen the Home Screen app online. Verify the full name in More, neutral profile badge, and status tap/dismissal. If stale, check the served version and any reverse proxy cache before changing local storage.

## UI-009 — administration account indicators, 2026-12-24

Only the household administration directory opts into the shared UserIdentity avatar overlay. Its accountStatus comes from the participant record, never from the username, role, membership or online activity. Missing status leaves a plain avatar. The demo fixtures declare their states. The account dialog retains its details; salary editing remains a separate action. The bilingual legend and avatar use the same definitions and a read-only anchored portal with visual viewport bounds.

From `app/`: `pnpm.cmd typecheck`, `pnpm.cmd exec eslint apps/web packages`, `pnpm.cmd build` passed. Root lint traversal was blocked by the protected API backups directory; frontend and shared packages were linted directly. `pnpm.cmd exec vitest run apps/web/src/component-standardization.test.tsx apps/web/src/user-account-lifecycle.test.tsx apps/web/src/real-integration.test.tsx apps/web/src/app.test.tsx --maxWorkers=2 --minWorkers=1 --testTimeout=30000 --reporter=dot` passed 75/75; 22/22 passed on the component and lifecycle rerun. Isolated mock Chromium: 320, 375, 390, 430, 768 and 1440 px, both languages/themes, all four states, long identities, edit dialog, touch, keyboard, hover and dismissal. Next: physical iPhone Safari/PWA acceptance; WebKit was not installed. No API, database, migration or dependency changes for UI-009.

## Account lifecycle checkpoint, 2026-12-24

Working tree on `v3.0.0`, base `c4df78feee72e30391af3c2b8b646e7ed34dc831`. No release, commit or production cutover. This checkpoint supersedes the historical phase summaries below. WP numbers here refer to the account handoff, not the original implementation plan.

- **WP-01–02:** Recovered the existing implementation. A financial participant can acquire a login without changing participant ID or replacing financial relationships. The association transaction creates one pending user, preferences, role and credential, retains existing groups and provisions a private group if absent. A legacy invitation without a user can be superseded.
- **WP-03–04:** Central username validation, admin/self edits, guarded status changes, activation and recovery. Fixed write-time version checks, last-admin races, pending disable/re-enable bypass, archived-account checks, stale credential/session races, recovery-code reuse and TOTP re-enrollment bypass. Other members no longer receive email in the participant directory. See [account API](../api/api-specification.md), [OpenAPI](../backend/openapi.json) and [credential handling](../backend/security-and-threat-model.md).
- **WP-05:** Bilingual account/profile dialogs, identity and status presentation, group picker, activation/reset routes. Corrected narrow-screen username wrapping, stale modal versions, premature save confirmation, reauthentication on personal edits and credential fragments in history.
- **WP-06:** Isolated SQLite and Chromium verification below. Recovery harness updated to avoid waiting on redirected server handles and to clean only its own worktree with long-path support. No household mutations. Ordinary services remained on 3001/5173. Verification listeners on 3009/5182 and 3191/5191 stopped.
- **WP-07:** Documentation and owner handoff. Next: owner acceptance, physical iPhone PWA, CI release gate and live container checks. No Docker, ARM64 or production acceptance claimed.

### Verification evidence

From `app/` in Windows PowerShell 5.1, use `pnpm.cmd` to avoid the locally blocked PowerShell shim:

```powershell
pnpm.cmd api:typecheck
pnpm.cmd api:build
pnpm.cmd typecheck
pnpm.cmd lint
pnpm.cmd build
pnpm.cmd api:test
pnpm.cmd test --maxWorkers=2 --minWorkers=1 --testTimeout=30000
pnpm.cmd --filter @kost/api exec vitest run test/user-account-lifecycle.spec.ts test/participant-usernames.spec.ts test/household-authz.spec.ts test/auth.spec.ts --reporter=dot
pnpm.cmd exec vitest run apps/web/src/user-account-lifecycle.test.tsx apps/web/src/real-integration.test.tsx --testTimeout=30000 --reporter=dot
```

Both typechecks, lint and both production builds passed. Vite warns about a >500 kB chunk; Node warns about shell argument handling in the existing Prisma test helper. OpenAPI regenerated with a temporary DATABASE_URL (139 paths). Full gate before final focused additions: backend Vitest 91/91 in 21 files (the filtered PowerShell pipeline returned 1 despite the passing summary, so not a verified zero-exit full command); web/shared 128/128 in 11 files (117 web, 5 domain, 6 mock API). No skipped tests reported. Final targeted tests: 20/20 API in four files, 17/17 web in two, including six lifecycle tests on each side. These overlap the full runs; do not add the counts. CI should run the full gate without output filtering.

Real API checks include participant identity, group membership, allocation, notification delivery, credential expiry/reissue/revocation, concurrent activation and creation, login switchover, stale reauthentication, same-version edits, cross-household refusal, private-group denial, session rejection after reactivation, password reset, short-password TOTP recovery and last-admin races. Broader financial, snapshot, migration and backup regression suites passed; not every financial model was separately seeded in the account fixture.

Temporary Playwright harness used Chromium, production assets and a loopback Nest test app with disposable SQLite. Checked 320/375/390/430/768/1024/1440 px, alternating nb/light and en/dark, household administration, create/edit and profile forms, group picker, security rows, long identities, duplicate feedback, overflow and scroll behavior. Created and activated a synthetic account and completed reset and login at 1440 px. No WebKit executable installed. All seven synthetic upgrade/recovery scenarios passed across two runs of the harness (1–6 plus 1/2/7 after fixing live rollback capture), including health, readiness, proxy, checksum rejection, preserved failed state and reuse of the compatible 600d23f worktree. Reproduce from root with `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\test-upgrade-recovery.ps1`.

### Owner refresh and acceptance

No new schema, migration, environment variable or Compose service. Read-only metadata confirmed all four existing migrations and the unique participant_id, username_norm and email_norm indexes. Keep the existing database, uploads, keys and environment; back up before refreshing. The local upgrade stops managed services, creates and verifies a recovery bundle, runs migrate deploy and restarts. Only proceed if the dry run shows the expected database and **no pending migrations** for this installation. These commands are for the owner, not performed on the household:

```powershell
Set-Location C:\Git\Kost
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 upgrade -DryRun
# After verifying the plan:
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 upgrade
if ($LASTEXITCODE -ne 0) { throw 'Upgrade failed; inspect recovery output before continuing.' }
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 backup-list
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 status
```

In Settings → Household & access, record the participant's existing memberships and representative historical amounts. Edit that participant's existing row (not New participant), choose Create user account, enter the agreed username and optional email, verify the intended role and confirm. Reauthenticate if prompted. Verify pending status and share the single-use link privately. For a localhost link, use a signed-out browser on the same computer or provide the token for the recipient's trusted Kost activation page. The recipient chooses their own password and signs in. Verify @username in the directory and group picker, rename in Edit user → Save account details, then sign out and test new and old usernames. Check the same single participant, groups, distribution rules, expenses, payments, loans, settlements and closed reports. No account was created in the real household.

## Historical phase

WP-00 foundation and initial WP-01–WP-05 frontend implementation; **WP-06 review checkpoint reached, acceptance pending**. Do not mark all requirements complete. No backend or stable release. The product owner requested work through phase 6, then handoff to Antigravity.

The starting commit was the user's `8083281a6f2cbd88177c9febb51a5ae8649b4c5c`. Existing branches must not be modified. Approved D4/S5 visual assets are retained exactly.

## Run locally

All unified local lifecycle commands run from the repository root (`C:\Git\Kost`):

```powershell
Push-Location app; pnpm install --frozen-lockfile; Pop-Location
.\scripts\kost-local.ps1 start
.\scripts\kost-local.ps1 status
.\scripts\kost-local.ps1 stop
```

For isolated mock-mode frontend development:

```powershell
.\scripts\kost-local.ps1 start-mock
# or directly inside the application workspace:
Push-Location app; pnpm dev; pnpm check; Pop-Location
```

The app is served at `http://localhost:5173`. In mock mode, Settings → System and data → Reset demo restores fictional fixtures.

## Post-testing fixes & owner-approved enhancements (local on v3.0.0, not pushed)

1. **Salary hydration & iOS bottom-sheet stabilization (`600d23f`)**: Fixed real-mode salary hydration (`effectiveVersion` / `profile.versions` + `?asOf=` end-of-period query), deterministic same-day `validFrom` tie-breaking by `createdAt`, and `useVisualViewportOverlay` (`--vv-top`, `--vv-height`, `data-keyboard-open`) for mobile sheets and iOS touch date pickers.
2. **Settings scroll spasm fix, member role persistence, split names & admin salary management**:
   - **Settings mobile scroll spasm (`app/apps/web/src/App.tsx`, `app/apps/web/src/styles.css`)**: Guarded mobile `.topbar-compact` collapse behind sufficient scrollable headroom (`>= 200px`), added a `260ms` transition cooldown so browser scroll-clamping from the topbar height change is never misread as reverse scrolling, reset state across route/tab transitions, and added `overflow-anchor: none` on `.topbar`.
   - **Member role persistence (`schema.prisma`, `household.service.ts`, `real-adapter.ts`)**: Added additive `designated_role_key` on `Participant` (backfilled from `user_roles` for existing users) and fixed `real-adapter.ts` reading `user.userRoles` and sending `designatedRoleKey` on `POST`/`PATCH /participants` so pre-account `Member` records persist as `Medlem`/`Member` instead of reverting to `Deltaker`/`Participant`.
   - **Segregated participant names (`schema.prisma`, `common/names.ts`, `household.service.ts`, `auth.service.ts`, `App.tsx`)**: Added additive `first_name` (required), `middle_name` (optional), and `last_name` (optional) on `Participant` while retaining `display_name` (`Person.name`) everywhere across the app except on the user's own Profile (`Min konto`), where structured name fields are displayed and editable.
   - **Admin salary for participants & pre-account members with confirmation, audit & notification (`authorization.service.ts`, `salaries.service.ts`, `schema.prisma`, `real-adapter.ts`, `App.tsx`)**: Allowed administrators to define/edit salaries for non-login `Participant` and pre-account `Member` records so income-based allocation rules calculate accurately while keeping `PD-07` strict for active account holders. Modifying a `Member` requires explicit confirmation (`adminConfirmed: true`, UI confirmation modal), writes an `AuditEvent` + `SecurityEvent` (`ADMIN_MODIFIED_MEMBER_SALARY`), and queues a `PendingParticipantNotification` (or immediate `Notification` if an account exists, never containing monetary amounts) automatically materialized into `notifications` upon account activation/invitation acceptance and displayed in the in-app `Varsler` drawer.
   - **Additive migration**: `app/apps/api/prisma/migrations/20261223070000_participant_names_role_pending_notifications/migration.sql` (purely additive `ALTER TABLE ADD COLUMN` + `CREATE TABLE`, backfilling existing rows safely). Local live installations should run the verified backup → migrate → start procedure before activating.
3. **Pre-push regression, migration acceptance & UI polish**:
   - **First name as display name (`common/names.ts`, `real-adapter.ts`, `App.tsx`)**: Removed the separate `Visningsnavn` / `Display name` field from Profile and Participant dialogs and the Profile facts list; `firstName` is now used directly as the display name across the app while Profile displays structured `Fornavn`, `Mellomnavn` (optional), and `Etternavn` (optional).
   - **Equal-height Profile & System tiles, Security card & themed checkboxes (`App.tsx`, `styles.css`)**: Split `Sikkerhet` into its own tile on `Min profil` in an equal-height 2×2 desktop grid (`Min konto`, `Sikkerhet`, `Min lønn`, `Preferanser`), aligned `Data og system` tiles to equal height (`align-items: stretch`), increased `.list-row-actions` gap from `2px` to `8px`, and styled all checkboxes with theme-aware Nordic Finance styling.
   - **Full pre-push validation**: `pnpm lint`, `pnpm typecheck`, `pnpm api:typecheck`, `pnpm build`, `pnpm api:build`, **9/9 frontend & shared files (109/109 tests)**, **18/18 backend files (83/83 tests)** = **192/192 PASS** (up from 182 baseline, +10 net tests, including synthetic `ce95478` → `20261223070000` upgrade + idempotency + backup/restore, complete 7-case authorization/privacy matrix, restart-persistent exact-once notifications, and same-day/historical/closed-period financial regression). `pnpm audit --prod` unchanged (2 documented CLI-only Prisma advisories, 0 new). Physical iOS PWA, Docker Compose runtime, and external HTTPS acceptance remain pending.

## UI/UX refinement round 2: mobile & form components (UI-009..UI-015, local on v3.0.0)

Implemented and verified all seven Round 2 improvements identified during physical iPhone testing without altering financial calculations, allocation rules, authentication policies, authorization boundaries, database schema, or API contracts (zero new dependencies; `app/pnpm-lock.yaml` unchanged):

- **UI-009 (Refined 2FA Screen & Compact Auth Header — `app/apps/web/src/auth/AuthScreens.tsx`, `app/apps/web/src/styles.css`)**: Extracted shared single-input `SixDigitCodeInput` (`inputMode="numeric"`, `autoComplete="one-time-code"`, 6 visual slots, leading-zero preservation, paste sanitization, cursor tracking); removed the redundant `TOTP_REQUIRED` informational callout; added safe automatic submission on 6-digit entry (never for recovery codes) with duplicate-submit guard and failed-code anti-loop tracking; added expired-challenge & rate-limit localization; placed equal-weight secondary actions below the primary CTA (**Left:** `Bytt konto` / `Switch account` with `ArrowLeftRight`, **Right:** `Bruk gjenopprettingskode` / `Use recovery code` with `KeyRound`); and tightened auth header language/theme controls while keeping 44 px mobile touch targets.
- **UI-010 (Responsive Filter Panels — `app/packages/ui/src/index.tsx`, `app/apps/web/src/styles.css`)**: Converted shared `MobileFilterDrawer` into a bottom-anchored content-height bottom sheet on mobile (`<= 760px`, rounded upper corners, decorative `.sheet-handle`, `max-height: min(86dvh, ...)`, sticky `Nullstill` / `Bruk` footer, zero unintended changes on dismiss) while preserving the right-aligned sidebar presentation on desktop (`>= 761px`).
- **UI-011 (Dropdown Option Spacing — `app/packages/ui/src/index.tsx`, `app/apps/web/src/styles.css`)**: Added `8px` container padding on `.select-popover` and `6px` vertical gap on `.select-options`, preserving individual option borders, rounded corners, selected highlight, checkmark, search, and keyboard navigation; updated `Select` placement to use `window.visualViewport` so popovers stay clear of keyboards and sticky footers.
- **UI-012 & UI-013 (Compact Form Layouts & Single Safe-Area Strategy — `app/apps/web/src/styles.css`, `app/apps/web/src/App.tsx`)**: Standardized mobile form targets (`44px` controls, `16px` input font size, `6px` label gap, `12px` field gap, `68px` mobile textarea, `44×44px` close targets, `96px + var(--safe-bottom)` mobile `main` scroll clearance). Centralized `--safe-top`/`--safe-bottom`/`--safe-left`/`--safe-right` tokens, eliminated duplicated bottom safe-area padding between `.dialog` and footers, removed `safe-area-inset-top` from bottom-anchored sheets and centered modals, replaced inflated `calc(12px + safe-bottom)` with `max(12px, var(--safe-bottom))`, added horizontal landscape safe-area insets, and added `scroll-padding-bottom: 24px` on scrollable overlay bodies.
- **UI-014 (Currency & Amount Inputs — `app/packages/ui/src/index.tsx`, `app/apps/web/src/App.tsx`)**: Added shared `CurrencyInput` with trailing configured currency-symbol adornment (`data-currency`, never part of raw input or `<label>` text), locale-aware NB (`1 250,50`, `0,00`) and EN (`1,250.50`, `0.00`) formatting/parsing, currency-paste sanitization, strict unknown (`null` / `""` with `Ukjent` / `Unknown` placeholder) vs explicit zero (`0`) preservation, and localized New Expense helper text (`"Forventet beløp brukes frem til endelig beløp er registrert."` / `"The expected amount is used until the final amount is recorded."`), applied across Expenses, Loans, Salary, Payments, Settlements, Credit Cards, Refinancing, and Amount Filters while leaving non-currency numeric inputs plain.
- **UI-015 (User-Friendly Date Fields — `app/packages/ui/src/index.tsx`, `app/apps/web/src/App.tsx`)**: Replaced technical `"dd.MM.yyyy"` placeholders across forms and filters with shared `DateField` using localized empty placeholders (`"Velg dato"` / `"Select date"`), UTC-safe `Intl.DateTimeFormat` display (`1. jan. 2027` / `Jan 1, 2027`, zero timezone day shift), native calendar picker + desktop manual entry, accessible clear button on optional date fields, and automatic re-formatting across NB ↔ EN switches while preserving canonical `YYYY-MM-DD`.
- **SQLite & Docker Ops Docs**: Documented production implications of `connection_limit=1` in [operations-and-deployment.md](../backend/operations-and-deployment.md) and added a 30-request mixed read/write WAL concurrency & restart-persistence check to [docker-validation-procedure.md](../backend/docker-validation-procedure.md).
- **Validation**:
  - **Phase 1 CI (`190bd7c`)**: GitHub Actions `Application checks` Run #19 ([51189245954](https://github.com/OnlyDrey/Kost/actions/runs/51189245954)) **PASSED** on `ubuntu-latest` (all steps green: `pnpm install --frozen-lockfile`, `api:db:generate`, `typecheck`, `api:typecheck`, `lint`, `test`, `api:test`, `build`, `api:build`).
  - **Automated suite from `app/`**: `eslint` (0 errors/warnings), `tsc --noEmit`, `api:typecheck`, `vite v7.3.8 build`, `api:build`, **9/9 frontend & shared files (106/106 tests, including 7 new tests in `ui-refinements-round2.test.tsx`)**, **16/16 backend files (76/76 tests)** = **182/182 PASS**; `pnpm audit --prod` unchanged (2 documented CLI-only Prisma advisories, 0 new).
  - **Live browser acceptance (isolated real backend on port `3104`, disposable SQLite DB)**: Verified `UI-009`–`UI-015` across `320`–`1920` px in Light & Dark modes and NB & EN (zero overflow, 6-slot 2FA with leading-zero auto-submit & zero retry loop, mobile bottom sheet with `heightRatio=0.58`, `6px` dropdown gaps, compact `New expense` with `Unknown`/`0.00`/`kr` and `Dec 20, 2026`).
  - **Pending acceptance gates (unchanged)**: Physical iOS standalone PWA acceptance, live Docker Compose container runtime acceptance, and external HTTPS (`https://kost.example.com`) security validation remain pending.

## CI-001: Linux SQLite concurrency & supertest server lifecycle stabilization (pushed at 190bd7c)

Resolved the GitHub Actions Linux (`ubuntu-latest`) failure in `app/apps/api/test/performance.spec.ts` (`read ECONNRESET` → `PrismaClientUnknownRequestError: Response from the Engine was empty` → HTTP 500s across multiple Prisma models during the 30-request concurrent mixed read/write benchmark):

- **Root cause**:
  1. `createTestApp()` and `createTestAppOnExistingDb()` (`app/apps/api/test/test-app.ts`) only called `app.init()` without binding a loopback listener. Under `Promise.all` of 30 concurrent `supertest` calls, `supertest@7.1.4` (`lib/test.js`) implicitly called `app.listen(0)` on request `#0` and called `server.close()` the instant request `#0` completed — resetting/closing in-flight concurrent sockets (`read ECONNRESET`). That caused `Promise.all` to reject immediately while ~20–25 Express handlers were still mid-query, triggering Vitest `afterAll` → `app.close()` → `prisma.$disconnect()` and crashing every orphaned Prisma query with `Response from the Engine was empty`.
  2. `PrismaService` (`app/apps/api/src/prisma/prisma.service.ts`) left SQLite `DATABASE_URL` without `connection_limit=1`, causing Prisma 6's Quaint pool to open multiple intra-process SQLite connections (`num_cpus * 2 + 1`) where per-connection PRAGMAs (`foreign_keys`, `busy_timeout`, `synchronous`) applied only to the first connection.
- **Fix**:
  - `app/apps/api/test/test-app.ts`: Bound test servers explicitly via `await app.listen(0, "127.0.0.1")` so `supertest` reuses a stable listener and never closes the server mid-concurrency, and `app.close()` drains HTTP requests before `$disconnect()`.
  - `app/apps/api/src/prisma/prisma.service.ts`: Added `normalizeSqliteDatasourceUrl()` appending `connection_limit=1&socket_timeout=10&pool_timeout=20` for `file:` SQLite URLs (leaving PostgreSQL URLs untouched), ensuring all per-connection SQLite PRAGMAs apply uniformly and eliminating intra-process SQLite writer contention.
  - `app/apps/api/test/performance.spec.ts`: Kept the full 30-request mixed concurrent read+write workload (24 reads, 6 writes) intact while using `Promise.allSettled` before assertions so all in-flight handlers always drain cleanly before `afterAll` cleanup and any failure reports exact status/reason.
- **Validation**: `pnpm lint`, `pnpm typecheck`, `pnpm api:typecheck`, `pnpm build`, `pnpm api:build`, **3x consecutive `performance.spec.ts` runs** (`30MixedConc`: 324ms / 309ms / 375ms, `err=0`), **16/16 backend files (76/76 tests, `30MixedConc=270ms`, `err=0`, exercising `prisma migrate deploy` on isolated temp SQLite DBs)**, and **8/8 frontend/shared files (99/99 tests)** all **PASS**. `schema.prisma` is unchanged (running `prisma generate` locally was blocked only by the owner's live Kost instance holding `query_engine-windows.dll.node`, which was left undisturbed). Note: native Linux execution could not be run locally on this Windows host (WSL returns `Wsl/E_ACCESSDENIED` and Docker is not installed); live `ubuntu-latest` CI verification will run immediately upon approved push to `origin/v3.0.0`.

## Application workspace relocation & repository cleanup (REPO-001, local on v3.0.0)

Relocated the complete pnpm application workspace into top-level `app/` using Git-aware moves (`git mv`, preserving history) and cleaned up the repository root from **21 tracked entries → 12 tracked entries**:

- **Workspace relocation (`app/`)**: Moved `apps/`, `packages/`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `eslint.config.js`, `tsconfig.json`, and `vitest.config.ts` into `app/`. Zero duplicate root `package.json` or lockfile was created.
- **Documentation & branding**: Moved canonical documentation branding assets (`assets/branding/*`) into `docs/assets/branding/`, moved `HANDOVER.md` into `docs/development/HANDOVER.md`, retained `AGENTS.md` and minimal `CLAUDE.md` (`@AGENTS.md`) at root, added a full categorized documentation index at [docs/README.md](../README.md), and updated all documentation, branding (`app/apps/web/src/branding.test.ts`), and OpenAPI generator (`app/apps/api/src/cli/generate-openapi.ts`) paths (`BROKEN_DOC_LINKS: 0`).
- **Docker & CI**: Updated `app/apps/api/Dockerfile` (`COPY app/...`, preserving container paths `/app`, `/data`, `/backups`, non-root `kost` user, and `/usr/local/bin/kost`), added root `.dockerignore`, updated `deploy/docker-compose.yml` and `deploy/docker-compose.backend.yml`, and updated `.github/workflows/frontend.yml` (`working-directory: app`, `pnpm@11.25.0`, `cache-dependency-path: app/pnpm-lock.yaml`, running full frontend + backend checks). Existing Docker volumes require **no database migration**.
- **Root-level Windows PowerShell 5.1 lifecycle & safe local migration (`scripts/kost-local.ps1`, [local-workspace-migration.md](../deployment/local-workspace-migration.md))**: Preserved all root commands (`start`, `stop`, `restart`, `status`, `logs`, `setup-code`, `init-env`, `migrate`, `backup`, `test-all`, `start-mock`, `start-api`, `start-web-real`) resolving paths relative to `$PSScriptRoot` (verified from outside repo CWD). Added safe `migrate-local` (`-DryRun`, active-process guard, pre-flight conflict detection refusing overwrite, SHA-256 checksum verification before/after, repeatable `[SKIP-IDENTICAL]`, preserves legacy `apps/` files for rollback) plus a legacy-pending guard on `start`/`init-env`/`migrate` so existing local installations never silently create an empty DB. Updated `.gitignore` to ignore both legacy `apps/` and new `app/apps/` env/data/DB paths.
- **Post-relocation validation**:
  - `Push-Location app; pnpm install --frozen-lockfile; pnpm api:db:generate; Pop-Location`: **PASS** (`pnpm@11.25.0`, Prisma Client `6.19.3`).
  - Frontend & shared packages from `app/`: `eslint` (0 errors/warnings), `tsc --noEmit`, `vite v7.3.8 build`, **8/8 test files, 99/99 tests PASS** (including `branding.test.ts` and `ui-refinements.test.tsx`).
  - Backend from `app/`: `pnpm api:typecheck`, `pnpm api:build`, `pnpm --filter @kost/api openapi:generate` (**131 paths**), **16/16 test files, 76/76 tests PASS** = **24/24 files, 175/175 tests PASS**.
  - Production audit from `app/`: `pnpm audit --prod` = **2** (exact 2 documented CLI-only Prisma advisories, 0 new).
  - Synthetic `migrate-local` verification: dry run, SHA-256 copy of `.env`/`.env.local`/`.db`/`-wal`/backup, idempotent repeat (`[SKIP-IDENTICAL]`), conflict refusal (exit 1), and legacy-pending guard on `start` all **PASS**.
  - Isolated relocated `scripts/kost-local.ps1` lifecycle from outside repo CWD (`3103`/`5275`, isolated `-RuntimeDirPath`): `migrate`, `start`, `status`, direct & proxied `/health` & `/ready` (`200`), PWA manifest & apple-touch-icon (`200`), `setup-code`, `restart`, and clean process-tree `stop` all **PASS**.
  - Owner's actual local files (`apps/api/.env`, `apps/web/.env.local`, `apps/api/data/kost-integration.db`) were **NOT moved or modified** (SHA-256 unchanged), and the owner's live Kost instance was left undisturbed.
  - **Honest limitations**: Live Docker Compose image build & runtime acceptance remains **BLOCKED** (Docker CLI not installed on this Windows host); physical iOS PWA validation remains **PENDING**. Local commits on `v3.0.0` only — awaiting push approval.

## Frontend review refinements

The product-owner feedback batch consolidates registration form layouts, dashboard reordering, category artwork, translated role names and mobile header navigation. Targeted validation passed: `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run apps/web/src/app.test.tsx packages/mock-api/src/mock.test.ts` (16 tests), and `pnpm build`. The expense register, payment picker and notifications reuse single-artwork rows with vendor-first fallback, and mobile inputs use 16px text to avoid Safari focus zoom. Automatic artwork replaces registry display modes; existing fictional data and exports are normalized, and missing categories use name initials. Explicit artwork now supports full HEX/Auto/Transparent background choices, contrasting foreground and dual-theme preview. Actual mobile/desktop browser acceptance remains pending. See the frontend handoff for the detailed changes.

## UI review batch

Local changes: shared expense row side padding; five-item register pagination; personal profile entry on mobile and desktop with fictional name/email/avatar and salary editing; clearly unavailable authentication controls; logo-to-home navigation; dd.MM.yyyy display/entry with canonical ISO data and unchanged YYYY-MM period; flexible mobile financial rows; dynamic dark surfaces. Targeted UI/mock tests passed (20 tests), typecheck, lint and production frontend build passed. Calculated muted/active accent text contrast exceeds 4.5:1 on the three tinted dark surfaces for all eight existing palette colors (not a full accessibility audit). Actual visual browser validation could not run: the installed Chromium wrapper has no browser executable and Playwright's bundled browsers are absent. Real mobile acceptance remains pending. The product owner authorized publishing this review batch to the development branch.

## Local workflow validation

The local mock transport now generates record IDs on insecure LAN HTTP as well as HTTPS/localhost, using Web Crypto random bytes when randomUUID is unavailable. Monetary forms accept comma or dot decimals, validate exact minor units, dates and numeric ranges, and keep invalid forms open. Expense edits preserve payment history; duplicates remove existing payments and closed-period allocations. The mock rejects edits to closed-period records even if their target period is changed. Private loan creation preserves the selected lending direction.

Targeted regression coverage includes 17 workflow tests (successful saves and API state assertions), 17 shell tests and four mock-boundary tests. Typecheck, lint and frontend build passed. These are jsdom and mock tests, not real browser/device acceptance. The acceptance checkpoint remains open: production authentication, permissions, automatic payment scheduling, complete loan and settlement logic, historical corrections, and backed-up durable storage are not implemented.

## Mobile registration review batch

Registration dialogs use explicitly paired fields, full-width isolated amount fields, vertically aligned controls, responsive select stacking, a vertical-only form scroll region, bounded native calendar controls, and a shared payment summary. New expenses, recurring templates and subscriptions have an optional category stored as null. The category chart includes uncategorized expenses. Targeted validation: 20 workflow tests and 17 shell tests passed, then five mock-boundary tests passed after the nullable-category normalization was added. Typecheck, lint and production build passed. Device-level Safari verification remains necessary; do not claim geometry acceptance from jsdom. Publication was approved by the product owner together with the desktop layout and dropdown review.

## Desktop layout and themed dropdown review

Local product-owner review: profile grouping and salary emphasis; equal-height settings/dashboard cards; three independent registry panels on wide desktops and a compact registry selector otherwise; paired contribution/settlement, month settlement, report and refinance cards; bounded single-column lists; period actions in the month heading; loan forecast milestone cards; expandable audit rows with chevrons; and a desktop floating registration action. Application choices use a shared themed combobox with keyboard selection, selected-item feedback and viewport-aware placement. Native date and file pickers remain unchanged. Existing financial logic and mock boundaries are retained. `pnpm check` passed (typecheck, ESLint, all 54 tests and production frontend build). Real desktop and mobile browser geometry, touch and assistive-technology acceptance remain pending. The product owner approved publishing this review batch to the v3.0.0 development branch. Host allowlist configuration is untouched.

## Upcoming dashboard payment artwork correction

Fixed an overly broad plain-row flex rule from `9471cbd` that stretched both the artwork wrapper and its inner square on the dashboard. Only the description grows; artwork remains a non-growing 36 × 36px tile. Added a jsdom computed-style regression test. `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run apps/web/src/app.test.tsx` (24 tests), and `pnpm build` passed. Actual browser geometry remains unverified. This change is included in the accumulated product-owner-approved review batch.

## History card width correction

Salary, settlement and report history now reuse the compact card layout: half of the available content grid at viewport widths of 1200px and above, bounded at intermediate widths and full-width on mobile. Removed the separate 900px history width. Four targeted history tests (including the three routes), typecheck, lint and build passed. Browser geometry remains unverified; included in the accumulated product-owner-approved review batch.

## Year-grouped loan schedules and themed scrollbars

The loan detail drawer uses a 780px maximum width on desktop and full-height mobile layout with a single scrolling body, fixed header and edit footer. Illustrative installments are grouped by calendar year and expandable month rows, with month count/range, cumulative term number, annual interest/principal/fee totals and closing balance. The first group starts expanded; others start collapsed. Because the demo has no dated balance snapshot or explicit next due date, the first projected month is estimated from the configured due day on or after the fixed demo reference date (clamped to the end of that month). This is presentation only; the existing schedule amounts are unchanged. Scrollbar thumb/track use shared theme and accent tokens with forced-colors override and a WebKit fallback. Added tests for partial calendar years, unchanged schedule amounts, zero balance, month-end due day, annual expansion and removal of nested scrolling. `pnpm check` passed (60 tests, typecheck, lint, build); changed source files also pass Prettier. Browser/device geometry and native scrollbar rendering are not yet verified. Included in the accumulated product-owner-approved review batch.

## Independent navigation and anchored desktop registration

Desktop sidebar labels/leading icons navigate; independent 40px trailing chevrons toggle each submenu without route/filter changes. Active destination expands on navigation, can be collapsed explicitly, and other expanded menus retain their state. Mobile More behavior is unchanged. Quick registration retains the FAB origin through subsequent selection and form dialogs, including the payment picker and payment editor. Desktop panels stay anchored near the lower-right action; bounded scroll is retained, and mobile/direct-page dialogs retain their existing layouts. Closing quick registration clears its origin. Added regression coverage for active/inactive submenu toggles, navigation, collapse/reopen, quick payment selection and subsequent form, and direct versus quick dialogs. `pnpm check` passed (all 61 tests, typecheck, lint and build). Browser geometry and touch/assistive-technology acceptance remain pending. The product owner approved publishing the accumulated layout corrections from this and the preceding review batches to the development branch; host allowlist configuration remains unchanged.

## Register columns, central settings and history review

The shared expense register now uses stable grid tracks and column sorting (name, due, status, amount), combined search/vendor/date/status/amount filters and equivalent compact controls. Default sorting remains ascending due date. Sidebar rows explicitly allocate a 40px chevron column without changing independent navigation behavior. Expense detail ellipsis opens a local popover instead of replacing the dialog. Personal theme/accent/language controls are inline on the profile; system currency and IANA time zone live in a separate household setting, with legacy demo currency migration and Europe/Oslo default. UTC event instants and all local date-only values are preserved. Settings access is UI-gated by fictional role: administrator sees all tabs, Group Manager sees access/registers (user/group grant mutations remain read-only pending real permissions), other users see no settings menu. This is not backend authorization. History is one destination with text, type, object and actor filters and old route compatibility; stable actor and collection IDs are present for new demo events. The payment list remains transactional detail, not a separate audit page. Full pnpm check passed (69 tests, typecheck, lint and production build). Real browser/mobile geometry is still unverified. Host allowlist unchanged. The product owner approved publishing this review batch to v3.0.0.

## Sidebar and register layout hotfix

The product owner's desktop screenshot showed unstyled column controls and independent chevrons below their parents. This is consistent with stale or incomplete layout CSS; the exact browser/cache cause could not be reproduced here. A directly imported register layout stylesheet, explicit sidebar grid placements, and shared inline column tracks for the desktop header and rows eliminate the conflicting responsive rules. The register observes actual content width: at 600px and above it renders only column controls, otherwise only compact selectors. Sort/filter state is retained across resizing. The register can grow to a workable width on intermediate desktops while maintaining the half-width intent on large desktops. Existing picker/notification rows remain unchanged. Full pnpm check passed (71 tests); the regression tests verify the identical tracks, same-row chevrons, and conditional controls across width changes. Vite development HTTP responses and production CSS contain the new layout. Browser geometry remains unverified in this environment; restart the dev server and hard refresh the client before retesting. Host allowlist unchanged. The product owner authorized this fix and commit.

## Compact filter, time-zone search and temporary navigation review

Desktop expense column filters now open compact popovers at the filter icon without shifting register rows. Vendor/status filters offer direct selectable options; date/amount ranges retain live filtering, column reset and dismissal. Compact-width register controls remain available. The shared Select component supports optional search with keyboard selection and empty results; time zones use that mode, with a non-scrolling search field and theme-matched option scrollbars. WebKit-compatible scrollbar styling now uses the explicit themed track/thumb and removes native arrows; other engines retain standard scrollbar tokens and forced-color support. Desktop and mobile More submenus open only from independent chevrons, one at a time, and reset on navigation/dismissal. Single-view destinations no longer render redundant submenu chevrons or tabs. Functional tests cover explicit submenu opening/dismissal, single-view navigation, anchored filtering, and time-zone text search/selection. Typecheck, lint and the production frontend build passed. All 71 tests passed across the validation runs; a 5-second timeout in an existing registration workflow during the final parallel run passed on a separate repeat (21/21 workflow tests). Browser geometry and native scrollbar rendering are pending; the Chromium wrapper has no executable. The product owner approved publishing this review batch to v3.0.0 and starting backend development in parallel. Keep the existing mock transport and frontend demo operational until the real API is ready and integration is approved. Backend work starts at WP-07; do not replace the mock or silently resolve outstanding business decisions. Browser acceptance remains pending.

## iOS launcher icon follow-up

The product owner reported a generic green tile with K when adding Kost to the iOS home screen. The existing approved PNGs are present in the repository and built output, so the exact device-side cause is not confirmed. The Apple touch link now declares the 180px size and points to the conventional root path /apple-touch-icon.png, serving a byte-identical copy of the approved S5 icon; the original branding paths and manifest icons remain intact. A PNG favicon fallback is also declared. Two targeted asset regression tests, typecheck, lint and production build passed. Local Vite preview returned HTTP 200 with the correct image/manifest content types for the root Apple icon and both manifest icons; the downloaded Apple icon matched canonical bytes. Real iOS installation remains unverified. The product owner approved publishing this follow-up together with the dashboard interaction changes; parallel backend work remains separate.

## Dashboard interaction and card review

Category charts now navigate to Month → Expenses with exact category-ID filters, including uncategorized expenses, and the existing scope and period. Cancelled expenses are excluded consistently with the chart totals. The deep link and visible filter support reload and reset. Settlement and upcoming payments use separate cards; the settlement Details button is a secondary button, and category/upcoming rows have visible theme-aware hover and focus styling. Upcoming payments reuse the chronologically sorted, outstanding notification data for the selected scope/period and open a dedicated centered detail modal while other expense detail drawers remain unchanged. Added targeted category drill-down/reset, deep-link/cancelled-expense and centered-modal/card separation tests. Typecheck, lint and 44 targeted frontend/branding tests passed across the validation runs, including a separate repeat of the existing artwork computed-style test after correcting a CSS shorthand interaction in jsdom. Production build passed. Actual browser/iOS visual acceptance is pending. The product owner approved publishing the dashboard changes together with the iOS icon follow-up; backend and mock data contracts are unchanged.

## Mobile UI/UX refinement pass (local on v3.0.0, awaiting push approval)

Refined mobile presentation and interaction across `@kost/ui` and `apps/web` without modifying backend code, mock API, domain calculations, or desktop layouts:

- **Shared mobile-first primitives (`packages/ui/src/index.tsx`)**: Added `MobileFilterDrawer` (portal slide-in right drawer with focus trap, scroll lock, Reset/Apply footer, safe areas), `ListToolbar`, `SearchField`, `ActiveFilterChips`, `ResponsiveTabs` (auto-scrolling active tab, edge-fade overflow indicators, touch-safe hover), `CompactMetricCard`, `FinancialAmount`, and `ResponsiveListItem`. Fixed `Select` popover positioning (`bottom`-anchored upward placement, right-edge viewport clamping, generous min width, stacked `label`/`meta` option layout) eliminating period dropdown wrapping, clipping, and checkmark overlap.
- **Global mobile shell & period presentation**: Compact safe-area mobile header with scroll-collapsible secondary context row, notification badge dot, refined blurred translucent bottom nav with safe-area bottom insets, and localized human-readable period labels (`Des. 2026` / `Desember 2026` with `2026-12` meta preserved).
- **Module refinements**: Applied unified `ListToolbar` + `MobileFilterDrawer` + removable active filter chips across Expense Register, Monthly Expenses, History, Recurring Expenses, Subscriptions, and Loans; redesigned mobile expense rows, recurring/subscription rows, credit cards, private loans (explicit `Avdrag` button + semantic direction tiles), loan cards (3-column metrics strip), compact Dashboard KPI cards (semantic tones + `+` prefix), balanced Monthly Overview (full-width Total hero with `% betalt` progress bar + 2 balanced Paid/Remaining cards), and compact 2-band Loan Repayment Schedule with localized month names (`Januar`–`Desember`).
- **Validation**: `pnpm lint`, `pnpm typecheck`, `pnpm build`, and **82/82 frontend & shared package tests** passed (including 6 new responsive UX tests in `apps/web/src/mobile-ux.test.tsx`; `workflows.test.tsx` passes 21/21 with `--testTimeout=15000` on Windows). Live browser viewport verification at `390×844`, `320×568`, and `1440×900` (Light & Dark themes) confirmed 0px horizontal overflow, unclipped period dropdown, working mobile filter drawer, compact schedule layout, and zero desktop regressions. Physical iOS/Android standalone PWA acceptance remains pending. Changes are committed locally on `v3.0.0` (not pushed).

## UI/UX refinement pass: consistency, profile, navigation & avatar compression (UI-001..UI-008, local on v3.0.0)

Implemented and verified all eight approved UI/UX improvements (`UI-001`–`UI-008`) without altering financial calculations, allocation rules, period lifecycle business logic, authentication policies, or Prisma schema (zero migrations required — reused existing `UserPreferences.profileAvatarPath`):

- **UI-001 (Recovery Codes Modal — `apps/web/src/components/RecoveryCodesModal.tsx`)**: Replaced the plain `<pre>` sidebar with a dedicated centered modal featuring security icon, 2-column monospace grid, `Kopier alle` / `Copy all` (no codes in toast + clipboard error fallback), local `kost-recovery-codes.txt` download with `URL.revokeObjectURL`, saved-code confirmation gating `Ferdig` / `Done`, accidental Backdrop/Escape dismissal warning (`Gå tilbake` / `Lukk uten å lagre`), and immediate transient state cleanup.
- **UI-002 (Compact 3-Column Profile Page — `apps/web/src/App.tsx`, `apps/web/src/styles.css`)**: Consolidated four stretched cards into three top-aligned content-height cards (`Min konto`, `Min lønn`, `Preferanser`) using CSS container queries (`@container` 3→2→1 columns), accessible camera avatar edit button + remove link, grouped security rows, discreet ghost logout button, wrapping accent swatches, and hidden desktop quick-create FAB on `#/profile`.
- **UI-003 (Tab Navigation Hover Effect — `apps/web/src/styles.css`)**: Replaced rectangular tab hover fill with subtle underline on hover (Option B) gated behind `@media (hover: hover) and (pointer: fine)`, `170ms` transition with `prefers-reduced-motion`, transparent hover background, `0px` layout shift, and distinct `:focus-visible` outline across all `ResponsiveTabs`.
- **UI-004 (Data & System Settings Layout — `apps/web/src/App.tsx`, `apps/web/src/styles.css`)**: Reused the top-aligned 3-column container-query grid for `Data og sikkerhetskopi` (concise description + vertical primary/secondary actions), `Systeminnstillinger`, and `Systemstatus` (real version, API, SQLite latency).
- **UI-005 (Sidebar Navigation Hover & Submenu — `apps/web/src/styles.css`)**: Coherent rounded `.nav-row` full-row hover including `.nav-chevron` (`0px` gap) plus restrained secondary chevron hover state, independent navigation vs submenu toggle buttons, rotating chevron, and clear active indicator.
- **UI-006 (Standardized Page Action Placement — `packages/ui/src/index.tsx`, `apps/web/src/App.tsx`)**: Added reusable `PageActionToolbar`; moved `Nytt lån` and `Nytt kort` below tab navigation on `#/loans`, with zero creation button on `Gjeldsutvikling` (`forecast`).
- **UI-007 (Period Status & Close Confirmation — `apps/web/src/components/ClosePeriodModal.tsx`, `apps/web/src/App.tsx`)**: Moved period status (`Desember 2026 · Åpen periode` / `Lukket periode` with compact dot indicator) and neutral secondary `Avslutt periode` button (lock icon, no chevron, no orange warning tone) below Month tabs; added centered confirmation modal fetching real `GET /api/v1/periods/:periodKey/close-checklist` warnings, duplicate-submit guard, and consistent closed-period `Neste måned` + admin `Gjenåpne periode` (with re-auth).
- **UI-008 (Client Image Crop/Compress & Backend Validation — `apps/web/src/lib/image-processor.ts`, `apps/web/src/components/ImageCropModal.tsx`, `apps/api/src/common/image-validation.ts`, `apps/api/src/modules/household/`)**: Zero-dependency reusable crop/resize/compress pipeline accepting up to 25 MB PNG/JPEG/WebP (+ browser-native HEIC with clear localized error when unsupported), EXIF orientation handling, metadata stripping via canvas re-encode, no-upscale for small images, interactive square-crop + circular-preview modal (mouse/touch drag, zoom, reset, cancel), and strict backend `GET/PUT/DELETE /api/v1/me/avatar` enforcing 500 kB hard max, binary magic bytes, PNG/JPEG/WebP header dimension parsing (2048×2048 / 4MP decompression-bomb guard), `nosniff`, and previous-avatar preservation on failure. OpenAPI updated to **131 paths**.
- **Validation**: `pnpm lint` (0 errors/warnings), `pnpm typecheck`, `pnpm api:typecheck`, `pnpm build`, `pnpm api:build`, **16/16 backend test files (76/76 tests)**, **8/8 frontend & shared package test files (99/99 tests)** = **175/175 passing**, `pnpm audit --prod` unchanged (2 documented Prisma CLI advisories, 0 new). Live browser E2E verified all 8 items in Light & Dark modes across `320`–`1920` px (`0px` overflow), real 4,148 kB (`1400×1050`) PNG compressed live to **79,722 B (`77.9 kB`) WebP** (`98.1%` reduction) and served `HTTP 200`, and live 2FA enablement → `RecoveryCodesModal` (10 codes in 2-col grid, Copy all, `kost-recovery-codes.txt` download, Escape dismiss warning, confirmation checkbox).

## Dependency security hardening & final integration gate (pushed at 45e1892)

Completed focused dependency security hardening and Windows lifecycle edge-case validation on top of commits `56210d6` and `e79a522`:

- **Vite security upgrade (`apps/web/package.json`, `pnpm-lock.yaml`)**: Upgraded `vite` from `7.2.2` → **`7.3.8`** (single resolved version across `@kost/web`, `@tailwindcss/vite@4.1.17`, `@vitejs/plugin-react@5.1.1`, and `vitest@3.2.4`). Resolves **all 11 reported Vite advisories** (1 critical `GHSA-p4f5-76q4-ffq7`, 3 high, 6 moderate, 1 low), protecting the externally exposed `kost.example.com` dev proxy while preserving strict `allowedHosts` (`Host: kost.example.com` → `200`, `Host: evil.example.com` → `403`), same-origin `/api` proxy, filesystem restrictions, and PWA assets (`/manifest.webmanifest`, `/apple-touch-icon.png`).
- **Prisma patch upgrade & exposure assessment (`apps/api/package.json`, `docs/backend/dependency-advisory-assessment.md`)**: Upgraded `prisma` and `@prisma/client` from `6.19.1` → **`6.19.3`** (official non-major 6.19.x patch). This updates `@prisma/config@6.19.3` → `effect@3.21.0`, resolving `GHSA-38f7-945m-qr2g` (high). **2 high-severity CLI-only advisories remain** in `pnpm audit --prod` (`effect@3.21.0` `GHSA-7589-6fvf-x4pw`, `deepmerge-ts@7.1.5` `GHSA-ggr8-5vv4-36mx`, both strictly inside build/migration-time `@prisma/config` and unreachable in `dist/main.js` HTTP runtime). Unsupported `pnpm.overrides` and a breaking Prisma 7.x upgrade were intentionally avoided; see [dependency-advisory-assessment.md](../backend/dependency-advisory-assessment.md).
- **Production audit delta (`pnpm audit --prod`)**: Reduced from **14 advisories (1 critical, 6 high, 6 moderate, 1 low)** → **2 advisories (0 critical, 2 high CLI-only, 0 moderate, 0 low)**.
- **Windows PowerShell 5.1 lifecycle edge-case verification (`scripts/kost-local.ps1`)**: Added explicit corrupted `state.json` detection and safe PID coercion; verified missing state, corrupted JSON state, stale PIDs, reused PIDs (mismatched `startTimeTicks` left untouched), inaccessible non-node system PID (`PID 4` classified `PidReused`), unrelated listeners on ports `3001` & `5173` (start aborts exit `1`, unrelated processes left alive), full managed process-tree termination on `restart` & `stop`, and immediate Prisma DLL unlock (`prisma generate` succeeds right after `stop`). Live automated spawning of an elevated `node` process (`AccessDenied` branch) cannot be performed from a non-elevated shell and is verified by code review + the prior real elevated `PID 12988` incident.
- **Full regression gate**: `pnpm lint`, `pnpm typecheck`, `pnpm api:typecheck`, `pnpm build` (Vite `7.3.8`), `pnpm api:build` (Prisma `6.19.3`), **15/15 backend test files (74/74 tests)**, **7/7 frontend/package test files (91/91 tests)**, and isolated Windows PS 5.1 activation/onboarding/login/logout/proxy/host/PWA checks all **PASS**.
- **Deployment status**: **Docker runtime acceptance remains BLOCKED** (Docker CLI is not installed on this Windows host; static inspection does not substitute for live container execution). **Physical iOS PWA validation remains PENDING.** Owner database (`apps/api/data/kost-integration.db`), `apps/api/.env`, and `apps/web/.env.local` remained unchanged (SHA-256 verified), and the owner's Kost instance is stopped.

## Unified installation & activation lifecycle (local on v3.0.0, awaiting push approval)

Replaced the user-facing `SETUP_BOOTSTRAP_TOKEN` `.env` setup workflow with a deployment-independent **interactive one-time activation lifecycle** sharing one backend `ActivationService` and `kost setup-code` CLI across Docker Compose and Windows PowerShell 5.1:

- **Setup modes (`apps/api/src/config/env.ts`)**: Added `KOST_SETUP_MODE` (`"interactive"` default | `"bootstrap"` advanced opt-in). A legacy `SETUP_BOOTSTRAP_TOKEN` in `.env` never silently enables bootstrap mode; explicit `KOST_SETUP_MODE=bootstrap` fails safely if `SETUP_BOOTSTRAP_TOKEN` (< 16 chars) is missing.
- **Additive Prisma schema & migration (`apps/api/prisma/migrations/20261221223000_setup_activation/migration.sql`)**: Added `SetupActivationCode`, `SetupSession`, and singleton `InstallationState` (preventing concurrent initialization races) without altering existing tables. Validated cleanly on both an empty DB and a disposable copy of the existing SQLite DB.
- **Backend activation engine & restricted setup session (`apps/api/src/modules/auth/activation.service.ts`, `setup.controller.ts`, `auth.service.ts`)**:
  - Cryptographically uniform 6-digit code preserving leading zeros (`randomInt`), keyed `HMAC-SHA256` derived from `APP_ENCRYPTION_KEY` + 16-byte random salt, timing-safe comparison, 15-minute TTL, global 5-attempt lockout, atomic single-statement attempt increment & conditional consumption (preventing SQLite deferred-transaction lock contention under concurrent redemption), single active code per installation, and code replacement invalidating prior codes & setup sessions.
  - Restricted 30-minute `SetupSession` (`kost_setup_session` HttpOnly cookie scoped to `/api/v1/setup` + `kost_setup_csrf` CSRF protection, proxy-aware `Secure` flag), zero access to normal `/api/v1/*` endpoints, preserved across correctable setup validation errors, and atomically invalidated upon completion or database restore (`data.service.ts`, `cli/restore.ts`).
  - Public `GET /api/v1/setup/status` returns `setupMode`, `state` (`INITIALIZED` | `ACTIVATION_REQUIRED` | `ACTIVATION_VERIFIED` | `BOOTSTRAP_REQUIRED`), `activationVerified`, `setupSessionExpiresAt`, `bootstrapTokenRequired`; added rate-limited `POST /api/v1/setup/activate`; regenerated `docs/backend/openapi.json` (**130 paths**).
- **Shared administration CLI, Docker & Windows PowerShell 5.1**:
  - `apps/api/src/cli/kost.ts` (`kost setup-code`, `kost setup-status`, `kost --help`), installed as `/usr/local/bin/kost` (`0755`, non-root `kost` user) in `apps/api/Dockerfile`, wired into `deploy/docker-compose.yml`, and `scripts/kost-local.ps1 setup-code`.
  - Fixed Windows PowerShell 5.1 process-tree shutdown in `scripts/kost-local.ps1`: root cause of the earlier lingering backend holding `query_engine-windows.dll.node` was (1) `Test-TrackedProcessRunning` catching `Access Denied` on `$proc.StartTime` for elevated processes and misclassifying them as stopped, (2) `Invoke-StopManaged` unconditionally deleting `.kost-runtime\state.json` even when stop failed, and (3) single-PID termination instead of full descendant process-tree termination. `scripts/kost-local.ps1` now enumerates and stops the full descendant process tree (deepest children first), detects elevated processes accurately without deleting `state.json` on failure, exits non-zero if a managed process remains alive (aborting `restart`), and releases all ports and Prisma DLL locks immediately after `stop` (verified with immediate `prisma generate`).
- **Frontend `ActivationScreen` & wizard wiring (`apps/web/src/auth/AuthScreens.tsx`, `apps/web/src/App.tsx`, `apps/web/src/styles.css`, `packages/ui/src/index.tsx`)**:
  - Dedicated Nordic Finance activation screen inside `AuthShell` with single accessible 6-digit numeric input overlaid on grouped `3 + 3` slots (paste + leading-zero support, `16px` font size, `>=44px` touch targets), localized NB/EN copy & error states (invalid/remaining attempts, expired, consumed, locked, rate-limited), collapsible deployment help (`Docker Compose` default, `Windows`) with copy-command buttons and zero `.env` / `SETUP_BOOTSTRAP_TOKEN` references, interactive wizard without setup-key field, and graceful recovery if the setup session expires.
  - Fixed live-browser-caught mobile overflow when the help panel was expanded (`min-width: 0; max-width: 100%;` on `.auth-main`/`.auth-card`/`.activation-help*`) and fixed `Select` `window.resize` `Node.contains` guard in `packages/ui/src/index.tsx`.
- **Validation**:
  - `pnpm lint`, `pnpm typecheck`, `pnpm api:typecheck`, `pnpm build`, `pnpm api:build`: **PASS**.
  - **Backend tests**: **15/15 files, 74/74 tests PASS** (including `test/setup-activation.spec.ts` 4/4 and `test/bootstrap-runtime.spec.ts` 2/2 exercising real compiled `dist/cli/kost.js setup-code`).
  - **Frontend & package tests**: **7/7 files, 91/91 tests PASS** (including `apps/web/src/real-integration.test.tsx` 9/9).
  - **Isolated Windows PS 5.1 + Live Browser E2E**: Verified on temporary SQLite DBs without touching owner `.env` or `kost-integration.db` (SHA-256 unchanged): `start`, `status`, `setup-code`, zero plaintext code in logs, Light/Dark desktop & mobile screenshots, `0px` horizontal overflow across `320`, `375`, `390`, `430`, `768`, and `1440` CSS px (both help collapsed and expanded), invalid leading-zero rejection (`009999` → 4 attempts left), valid activation → interactive 3-step wizard (no setup key) → authenticated dashboard, replay blocked (`409`), CLI refusal on initialized DB (`ALREADY_INITIALIZED`, exit 1), full process-tree `restart` + post-restart admin login (`200`), and `stop` → immediate `prisma generate` success.
  - **Dependency audit (`pnpm audit --prod`)**: `@kost/api` has the same 3 pre-existing build/migration-time Prisma CLI advisories (`effect` ×2, `deepmerge-ts` ×1, unreachable in runtime); `@kost/web` dev dependency chain (`@tailwindcss/vite>vite@7.x`) reports Vite dev-server advisories (including `GHSA-p4f5-76q4-ffq7` critical in `vite < 7.3.8`, affecting network-exposed Vite dev servers only — not used in production Docker).
  - **Remaining limits**: Live Docker Compose container build & runtime smoke remains **BLOCKED** on this host (Docker CLI not installed); physical iOS standalone PWA validation remains **PENDING**. Local commit(s) on `v3.0.0` only — awaiting push approval.

## Backend integration & runtime validation (pushed at bafc57f)

Kost v3.0.0 now integrates the frontend (`apps/web`) with the real NestJS + Prisma + SQLite backend (`apps/api`) via an explicit dual-mode architecture (`mock` vs `real`), while preserving the mock backend as an isolated dev/demo/test mode:

- **Dual-mode API & same-origin proxy**:
  - `apps/web/src/api/config.ts`: Resolves `VITE_KOST_API_MODE` (`mock` default in local dev/Vitest; `real` required in production builds, blocking accidental mock builds in production).
  - `apps/web/src/api/http-client.ts` & `apps/web/src/api/real-adapter.ts`: Cookie-based sessions (`credentials: "include"`), automatic `X-CSRF-Token` forwarding, `Idempotency-Key` generation, full workspace hydration (`versions`, server allocation shares, group reconciliations, refinancing warnings, sessions, backups, system status), and command-to-REST persistence.
  - `apps/web/src/auth/AuthScreens.tsx`: `BackendUnavailableScreen` (no silent fallback to mock data), `SetupScreen` (15-char password-only policy + `SETUP_BOOTSTRAP_TOKEN` support), and `LoginScreen` (username/email + conditional TOTP/recovery code challenge + lockout handling).
  - `apps/web/vite.config.ts`: Same-origin `/api` proxy → `http://127.0.0.1:${KOST_API_PORT || 3001}` (`xfwd: true`, `changeOrigin: false`) preserving port `5173` and `kost.example.com` (`KOST_EXTERNAL_DOMAIN` / `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS`).
- **Backend runtime & operational hardening**:
  - `apps/api/src/config/env.ts`: Zero-dependency `.env` auto-loader (skipped in tests), `SETUP_BOOTSTRAP_TOKEN`, and `STATIC_WEB_DIR`.
  - `apps/api/src/modules/auth/setup.controller.ts`: Timing-safe `X-Setup-Token` enforcement on `POST /api/v1/setup/initialize` when `SETUP_BOOTSTRAP_TOKEN` is configured (`403 SETUP_TOKEN_INVALID`).
  - `apps/api/src/app.factory.ts`: `Cache-Control: no-store, private, max-age=0` on all `/api/*` routes; optional single-container static SPA serving (`STATIC_WEB_DIR=/app/public`).
  - `apps/api/src/modules/auth/auth.controller.ts`: Reverse-proxy-aware `Secure` cookies (`TRUST_PROXY=true` + `X-Forwarded-Proto: https`).
  - `apps/api/Dockerfile`, `deploy/docker-compose.yml`: Integrated multi-stage production container building both `@kost/web` (`VITE_KOST_API_MODE=real`) and `@kost/api` without Vite dev server.
- **Developer workflow, unified lifecycle & secrets**:
  - `.env.example`, `apps/api/.env.example`, `apps/web/.env.example`: Safe placeholders only. `.gitignore` ignores `.env*`, `*.db*`, `*.enc`, `apps/api/data/`, and `.kost-runtime/` (verified via `git check-ignore`).
  - `apps/api/scripts/dev.mjs` & `apps/api/src/config/preload-env.ts`: Replaced `tsx watch` (esbuild strips NestJS `emitDecoratorMetadata` / `design:paramtypes`, which caused HTTP 500 on `/health` and `/ready`) with `tsc` + `node --watch dist/main.js`, added startup fail-fast DI metadata assertion in `src/main.ts`, UTF-8 BOM stripping in `src/config/env.ts` (for Windows PowerShell 5.1 `.env` files), and preloaded `.env` before `@prisma/client` import.
  - `scripts/kost-local.ps1`: Full Windows PowerShell 5.1 unified lifecycle (`start`, `stop`, `restart`, `status`, `logs`, `start-mock`, plus `init-env`, `migrate`, `start-api`, `start-web-real`, `backup`, `test-all`) with port-conflict protection, duplicate-instance prevention, tracked-PID graceful shutdown, UTF-8 without BOM `.env` creation, and live health/readiness/proxy verification.
- **First-run setup & authentication experience redesign**:
  - `apps/web/src/auth/AuthScreens.tsx`, `apps/web/src/auth/ui-preferences.ts`, `apps/web/index.html`, `apps/web/src/styles.css`: Replaced the long setup form with a 3-step Nordic Finance onboarding wizard (**Step 1: Velkommen til Kost / Household**, **Step 2: Administrator account**, **Step 3: Preferences** with localized month/year start-period picker, currency, language, and visual `Light`/`Dark`/`System` appearance cards).
  - Shared `AuthShell` across Setup, Login, TOTP, Recovery Code, Backend Unavailable, and Loading states with sticky iOS safe-area top bar (`env(safe-area-inset-top)`), Kost logo, accessible Globe language selector (`NO`/`EN` → `Norsk bokmål`/`English`), accessible Theme selector (`Light`/`Dark`/`System` with `Sun`/`Moon`/`Monitor` icons + no-flash inline boot script + dynamic `<meta name="theme-color">`), >=44px touch targets, 16px input text (preventing Safari zoom), masked setup key (`Oppsettsnøkkel`) and password visibility toggles, 15-char requirement indicator, duplicate-submit guard, and subtle `Kost · v3.0.0-alpha.1` footer.
  - Only non-sensitive preferences (`kost.ui.language`, `kost.ui.theme`) are stored in `localStorage` and synchronized with post-login preferences; passwords and setup keys remain strictly in transient memory.
  - Verified live against an isolated temporary SQLite database across widths `320`, `375`, `390`, `430`, `768`, and `1440` CSS px in Light and Dark modes with 0px overflow, invalid-key recovery preserving values, full setup completion, and Login sign-in. Physical iOS standalone PWA verification remains pending.
- **Validation & Gates A–E**:
  - `pnpm lint`, `pnpm typecheck`, `pnpm api:typecheck`, `pnpm build`, `pnpm api:build`: **PASS**.
  - **Backend tests**: **14/14 files, 70/70 tests passing** (including `test/bootstrap-runtime.spec.ts` exercising real `tsc`-compiled `dist/main.js` with a UTF-8 BOM `.env` file, plus `test/three-month-acceptance.spec.ts`).
  - **Frontend & package tests**: **7/7 files, 86/86 tests passing** (including 4 real-mode integration tests in `apps/web/src/real-integration.test.tsx`; mock mode remains 100% intact).
  - **Live Windows PowerShell 5.1 runtime verification**: Verified `start-api` on `127.0.0.1:3001` with `http://127.0.0.1:3001/api/v1/health`, `http://127.0.0.1:3001/api/v1/ready`, `http://localhost:5173/api/v1/health`, and `http://localhost:5173/api/v1/ready` all returning **HTTP 200 OK**, plus full unified lifecycle (`start`, `status`, `403 SETUP_TOKEN_INVALID`, duplicate-start prevention, `logs`, `restart`, `stop`, port-conflict protection preserving unrelated processes, and SHA-256 verification that existing `.env` secrets and `kost-integration.db` remained unchanged).
  - **Gates**: **A (Foundation): PASS**, **B (Auth & Isolation): PASS**, **C (Financial & Persistence): PASS**, **D (Quality & Compatibility): PASS**, **E (Docker Runtime): BLOCKED** (Docker CLI is not installed on this Windows host; static Dockerfile/Compose configs are updated and documented in [Integration & Runtime Guide](../backend/integration-and-runtime-guide.md)).
- **Status**: Changes are committed locally on `v3.0.0` (not pushed). Awaiting explicit project-owner approval to push, test Docker container runtime on Linux AMD64, and perform physical iOS/Android acceptance.

## Read next

- [Local workspace migration guide (`REPO-001`)](../deployment/local-workspace-migration.md) — safe local `.env` and SQLite migration into `app/`
- [Backend integration, runtime & operations guide](../backend/integration-and-runtime-guide.md) — dual-mode architecture, PowerShell commands, `kost.example.com` proxy flow, backup/restore runbook, and Gates A–E
- [Backend implementation tracker & readiness docs](../backend/README.md) — complete WP-00–WP-14 backend implementation status, OpenAPI contract, security threat model, and deferred integration plan
- [Frontend handoff and acceptance evidence](frontend-handoff.md) — exact scope, known gaps and AI instructions
- [Implementation plan](implementation-plan.md)
- [Business rules](../requirements/business-rules.md)
- [Decision register](../requirements/decision-register.md)
- [AGENTS.md](../../AGENTS.md)

## Production backend implementation, QA hardening & approved product decisions (isolated alongside mock frontend)

A complete, independently verified and hardened production backend (`apps/api`, `@kost/api`) has been implemented and synchronized onto `v3.0.0` (rebased onto frontend commit `8508cec`) alongside the untouched frontend and mock backend, incorporating all 14 owner-approved product decisions (`PD-01`..`PD-14`, resolving `BR-OPEN-01`..`BR-OPEN-07` and `INFERRED-01`..`INFERRED-07`):

- **Strict isolation preserved**: zero files modified in `apps/web/**`, `packages/ui/**`, `packages/contracts/**`, `packages/domain/**`, or `packages/mock-api/**` relative to `8508cec`. Existing frontend startup (`pnpm dev`), build (`pnpm build`), typecheck (`pnpm typecheck`), and mock tests (76/76 passing; `workflows.test.tsx` passes 21/21 with `--testTimeout=15000` on Windows) remain unchanged.
- **Scope delivered & verified**: NestJS modular monolith, **53-model** Prisma SQLite schema with **2 additive migrations** (`20261221120000_init`, `20261221150000_pd_owner_decisions`) and PostgreSQL portability, **129 REST paths** (`docs/backend/openapi.json`), setup wizard, local auth (`scrypt`), server sessions + CSRF, TOTP + single-use recovery codes, conditional 15/8 password policy + global configurable lockout (`PD-14`), deny-by-default RBAC with explicit `DENY` precedence, owner-controlled read-only private sharing, scoped time-limited temp admin access (`READ` default, non-self `WRITE` approval), former-member historical read isolation (`PD-07`), strict pre-pagination private audit filtering (`PD-12`), pure `BigInt` + `decimal.js` financial engines, opt-in atomic linked payment+contribution (`PD-01`), group-first reconciliation + non-mutating settlement suggestions (`PD-02`), explicit partial loan principal + overpayment separation (`PD-03`), expired employment validation (`PD-04`), strict allocation validation & rounding (`PD-05`), active-period reconciled closed-period corrections (`PD-06`), explicit auto-pay payer enforcement (`PD-08`), transactional open-period salary recalculation including paid bills (`PD-09`), atomic opt-in refinancing closure + double-count warnings (`PD-10`), raw overpayment unmatched funding (`PD-11`), independent subscription renewal & cancellation deadline alerts (`PD-13`), encrypted WAL-safe backups, operator CLI tools, and isolated Docker configs (`apps/api/Dockerfile`, `deploy/`).
- **QA & verification results**: **15 defects (`DEF-001`..`DEF-015`)** identified and resolved; **12 test files / 67 backend tests passing (0 failed, 0 skipped)**; V8 coverage **85.26% overall Stmts**, **90.70% `src/domain` Branch**, **92.74% `src/modules/authorization` Branch**; 36-month multi-year performance benchmark passed with **0 errors** under 30 mixed concurrent WAL requests (`p50 = 26ms` dashboard); 3 remaining high advisories (`effect` x2, `deepmerge-ts` x1) verified build/migration-time only inside `prisma@6.19.1` (unreachable in production HTTP runtime).
- **Commands**: `pnpm lint`, `pnpm api:typecheck`, `pnpm api:build`, `pnpm api:test`, `pnpm --filter @kost/api test:coverage`, `pnpm api:db:migrate`, `pnpm api:db:seed`, `pnpm api:dev`, `pnpm --filter @kost/api openapi:generate`.
- **Key QA reports**: [Consolidated verification report](../backend/verification-report.md), [Defect register](../backend/defect-register.md), [Approved product decisions](../backend/owner-decisions-br-open.md), [API verification matrix](../backend/api-verification-matrix.md), [Dependency advisory assessment](../backend/dependency-advisory-assessment.md), [Docker validation procedure](../backend/docker-validation-procedure.md), [Integration readiness](../backend/integration-readiness.md).
- **Status distinction**: **Backend implementation complete, QA-hardened, rebased onto `8508cec`, and backend integration ready.** Frontend integration/cutover has NOT been performed (mock transport remains the active default), live Docker container build/runtime smoke awaits a Linux AMD64 host with Docker CLI installed (`docker-validation-procedure.md`), and real browser/iOS mobile acceptance (`BR-OPEN-08`) remains open.

Do not import the source Excel or previous codebases. Track remaining frontend acceptance gaps and obtain product-owner approval before switching the frontend from the mock transport to the real API.


