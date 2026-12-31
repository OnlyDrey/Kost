# Kost v3.0.0 manual acceptance checklist

For the owner or operator who accepts the release. It holds everything that automated validation cannot show. **The stable release is NOT READY until all of it has been performed.** A [controlled beta](../deployment/release.md#publishing-a-controlled-beta) may be published before that; it needs V1's container part, and no finding outside the approved [risk policy](../deployment/release.md#the-risk-policy). So far the owner has accepted the upgrade of their own installation to `0d7fff2` ([status](../development/HANDOVER.md)); the items of section A are not ticked one by one, and nothing else is performed.

**Rules.** Use synthetic data and a disposable stack, except in section A, which is your own installation. Never attach the household's volumes to a test stack. For each item record date, commit, platform, result and a sanitized note. A box is ticked only for the exact candidate being released; a code change reopens the items it affects.

**Not required:** ARM64 is outside the mandatory v3.0.0 scope ([PD-19](../requirements/decision-register.md)). Do not advertise it.

## Checked by automation

Validation runs locally ([how](../development/validation.md)); nothing runs on GitHub by itself. No need to repeat these by hand unless something behaves differently. The [container checks](../../scripts/test-container.mjs) last passed on `4eda59d` (119 of 119, run by GitHub Actions on a Linux AMD64 runner, with synthetic data). Changes since then to the image, the restore and the backup format are **not** covered until [V1](#v-full-validation), which can use [a Linux Docker server](linux-docker-validation.md). The checks cover setup, persistent volumes and bind mounts, restart, SIGTERM and kill during writes, encrypted backup, restore, interrupted restore, restore of a downloaded backup with its images, wrong and missing keys, a full backup volume, upgrade from an earlier build, failed migration and rollback, Compose, Portainer, log rotation, a read-only root filesystem, 256 MB of memory, and HTTPS through a reference proxy. Browser tests run in Chromium and WebKit, including automated accessibility checks. Full validation on Windows rehearses the local upgrade and rollback, the log rotation with a locked file and who can read the logs.

## Order

| Step | Section | Needs |
|---|---|---|
| 1 | [O. Decisions](#o-decisions) | Nothing for O7; a "change" answer creates work before the rest is worth doing. O1 follows V. |
| 2 | [A. Your own installation](#a-your-own-installation) | Only before you upgrade it |
| 3 | [B. Docker](#b-docker-host) and [C. Portainer](#c-portainer) | Your AMD64 host |
| 4 | [D. Reverse proxy and TLS](#d-reverse-proxy-and-tls) | B or C |
| 5 | [E. iPhone](#e-iphone-and-installed-app), [F. Forms](#f-forms), [G. Accessibility](#g-accessibility) | D |
| 6 | [V. Full validation](#v-full-validation), [S. Security review](#s-independent-security-review), [H. Fresh operator](#h-fresh-operator) | A frozen candidate; run V early to find failures |
| 7 | [R. Release](#r-release) | Everything above |

## O. Decisions

**Decided on 2026-12-26** and recorded in the [decision register](../requirements/decision-register.md#owner-approvals-of-2026-12-26-o1-o5-and-o6): O1 (keep Debian, harden the image), O2 to O4 (job warnings, log rotation, images in every backup), O5.1 to O5.8 and O6.1 to O6.2 (approved as built), O5.9 (version check on your own name, built) and O6.3 (streamed, authenticated backup upload, built). Two things are still yours.

- [ ] **O1 Remaining image findings** (CISEC-08-06). After the hardened image has been built and scanned, read the [assessment](../backend/dependency-advisory-assessment.md#residual-risk-for-the-owner) and accept the remaining findings with a review date, or ask for something else. For betas you have approved the [risk policy](../deployment/release.md#the-risk-policy), until 31 March 2027. It does not count for the stable release or for a household, and nothing is accepted for those until you do. The findings in the C++ runtime are to be assessed again before a household uses the image.

- [ ] **O7 Choices made while building O6.3 and restore validation.** Answer each with *accept* or *change*; silence is not acceptance.

| Item | What was built | Proposed |
|---|---|---|
| **O7.1** Lost images | A backup whose manifest lists images that are gone is refused. Before, the data was restored with a warning. `cli:restore --database-only` still restores the data alone. | Accept |
| **O7.2** Database file alone | An unencrypted `.sqlite` file is still accepted, as before, although nothing can prove it unchanged or that images belonged with it. | Accept |
| **O7.3** Signing keys | A set is signed with the backup password, else the backup key, else `APP_ENCRYPTION_KEY`. Another installation needs the same key, or `cli:restore --accept-unauthenticated`. | Accept |
| **O7.4** Strict schema | A database changed by hand, for example by an added index or `ANALYZE`, is refused. Versions work as before: the app restores only its own migrations; an earlier backup goes onto an empty volume with `cli:restore`. | Accept |
| **O7.5** No upload screen | The upload is an API endpoint and the command line. The app has no restore screen. | Accept for this release |
| **O7.6** Development sets | The unsigned `.kostset` of earlier development builds restores only with `cli:restore --accept-unauthenticated`. | Accept |

## A. Your own installation

If the installation could be reached from outside while it ran an earlier version, close that access first and keep it closed until A6 is done.

- [ ] **A1 Recovery set.** Follow [the local upgrade](../deployment/local-upgrade.md) steps 1 to 4. Recovery copies older than 30 days are removed once the new version runs (the newest verified one of each kind stays); set `RECOVERY_RETENTION_DAYS=0` first if you want to keep all. Expected: a verified recovery set, and the dry run lists exactly the pending migrations in that document (eleven from an installation of 23 December 2026).
- [ ] **A2 Loan check.** Step 5, and before the upgrade the same check on [a fresh copy](../deployment/local-upgrade.md#check-a-fresh-copy-first). Expected: every listed payment matches the lender's statement, or you record what differs.
- [ ] **A3 After the upgrade.** Steps 6 and 7. Expected: a closed month, the open month, loan balances, debts between people and uploads match what you saw before, apart from [the listed changes](../deployment/local-upgrade.md#after-the-upgrade). Two-factor sign-in works.
- [ ] **A4 Key and restore.** With encryption on, store the backup key away from the backups. Download a backup (only encrypted ones can be) and restore it on a **separate**, disposable installation that only you can reach, with the same keys ([backup and restore](../deployment/backup-and-restore.md)). Expected: sign-in, records and images are back, old sessions are refused, two-factor sign-in works. Restore it once by [uploading the file](../deployment/backup-and-restore.md#restoring-from-an-uploaded-file-implemented-behaviour) or with `cli:restore`. **Decided on 31 December 2026:** with the published beta image on a disposable, encrypted Linux machine, after a rehearsal with synthetic data. [Step by step](restore-acceptance.md), with the cleanup.
- [ ] **A5 Off-host copy.** A recent backup exists on another device, with its images: a downloaded `.kostset` file, or a backup file with its `.uploads` folder. You can say how old a copy you accept losing. **You accept 24 hours, and that is not shown to be met yet** ([what it takes](../deployment/release.md#before-docker-runs-a-household)). Until backups are copied automatically, copy one every day by hand, to a device that does not share the server's machine or disks.

- [ ] **A6 Keys and accounts.** With Kost stopped, run `rotate-keys` ([how](../deployment/backup-and-restore.md#encryption-and-keys-implemented-behaviour)). Everyone changes password, sets up two-factor sign-in again and saves new recovery codes; those without two-factor sign-in make new recovery codes on the profile page, since earlier ones no longer recover an account. Expected: the [access report](../deployment/windows-production.md#see-who-has-signed-in) shows `newPassword` for every active account, and an older encrypted backup still opens.
- [ ] **A7 From outside.** [Settings, firewall and the outside check](../deployment/windows-production.md#check-the-result). Expected: 404 for every path listed, nothing on port 3001.
- [ ] **A8 Earlier records.** Go through "Earlier records to review" in the app. Expected: every correction you approve gives the result shown beforehand, once; closed months are unchanged. A missed bill names the rule of its own month, or asks you for the shares.

## B. Docker host

- [ ] **B1 Approved image.** On your AMD64 host, build the candidate commit with `--build-arg KOST_BUILD_REVISION=<commit>` and record the image ID. Deploy [Compose](../deployment/docker.md#quick-start--docker-compose-interactive-activation-default) as a separate project with its own secrets and empty volumes. Set up, sign in, add an expense, restart. Expected: healthy, `/api/v1/ready` answers 200, data survives the restart.

## C. Portainer

- [ ] **C1 Stack.** Deploy the B1 image with [the stack](../deployment/docker.md#quick-start--portainer), secrets in stack variables. Expected: healthy, and `kost setup-code` works in the console.
- [ ] **C2 Redeploy.** Change a variable and update the stack. Expected: the same volumes and data, no new empty volume, variables kept.

## D. Reverse proxy and TLS

- [ ] **D1 HTTPS.** Open the app only through your proxy, with `CORS_ORIGINS` set to that exact address. Expected: valid certificate, sign-in works, the session cookie is `Secure` and `HttpOnly`, no content-security-policy errors in the console.
- [ ] **D2 One proxy hop.** Kost trusts exactly one proxy. Make 16 sign-ins within a minute with a made-up user name from one device, then sign in from a second device on another network. Expected: the first is refused as too many requests; the second works. If you chain two proxies, record it as a finding.
- [ ] **D3 Refusals.** Send a request with another `Origin`, and try the API port from outside the proxy. Expected: not allowed, and not reachable.
- [ ] **D4 Caching.** In the browser's network view through the proxy, expected: `index.html` is revalidated, `build.json` and API responses are not stored, hashed assets may be.

## E. iPhone and installed app

- [ ] **E1 Install.** Open in Safari, add to the Home Screen, sign in. Expected: correct icon and name, no content under the notch or home indicator.
- [ ] **E2 Forms.** Add and edit an expense and a loan payment. Expected: the keyboard does not hide the save button, date entry works, dialogs scroll, no sideways scrolling.
- [ ] **E3 Session and background.** Leave the app until the session expires with a form open. Sign in as the same person: the draft is back and saves once. Sign in as someone else: it is gone.
- [ ] **E4 Two updates and a rollback.** With a form open, deploy a new build; later another; then the previous one. Do not clear website data. Expected: each time an update notice, the draft is not discarded, one reload after you choose it, still signed in, same theme and language. Note the build ID under Settings, System and data each time.
- [ ] **E5 Offline.** Go offline, try to save, come back. Expected: a clear message and no duplicate record.

## F. Forms

- [ ] **F1 New loan, card and settlement forms**, on the deployed build. Record each operation once. Expected: every save succeeds, and the preview matches the saved result and balances. This is your acceptance of these forms.
- [ ] **F2 Conflicts and double submit.** Edit one record in two windows and save both. Expected: the second shows a comparison and overwrites nothing. Double-click save: one record.
- [ ] **F3 Interrupted save.** Stop the server, save, start it, save again from the same form: one record. Repeat, but close the browser instead: on the next sign-in Kost says whether it was recorded, and sends nothing by itself.

- [ ] **F4 What you decided after the audit.** With an administrator, two members and made-up entries. Expected:
  - a member cannot change a shared rule until you give them the right, and can afterwards (R1);
  - Kost refuses to start a recovery for a member with neither recovery codes nor two-factor sign-in; once the member has made codes, your link works only together with one of them, and you never see a password (R2);
  - a cover you record between the two others changes no balance until both have confirmed, and neither does taking it back; the effect shown beforehand is what happens when both have (R3);
  - an administrator who asks for access to your private finances sees nothing until **you** approve; the other administrator has no button for it, and what you approved ends when you say so, when the time is up and when your account is deactivated. For a person who never had an account, the administrator gives a reason and an end, and it ends when that person gets an account (IVR-5);
  - an unencrypted backup is marked "on the server only", and you cannot get it out of Kost (B1 to B3). An export holds your own private entries and nobody else's (B4);
  - after a member who shares their salary is deactivated and activated again, nobody sees the salary until they share it anew (B6), also when you restore a backup from before (B5). Sharing goes through the API, since the app has no page for it yet;
  - after five wrong passwords and a restart, a new browser still has to wait (R6).

## G. Accessibility

- [ ] **G1 Keyboard.** Close a period without a mouse. Expected: focus always visible and returned after the dialog. (Sign-in and a new expense are automated.)
- [ ] **G2 Screen reader.** VoiceOver (iPhone or Mac) or NVDA. Expected: fields, errors, the conflict comparison, the update notice and status labels are announced with their meaning.
- [ ] **G3 Zoom.** 200 % zoom, both themes and languages. Expected: nothing clipped, no sideways scrolling. (320 px width is automated.)

## V. Full validation

- [ ] **V1 The candidate commit.** Every step of Full validation passes on one commit with no uncommitted file. Either run the [manual workflow](../deployment/release.md#publishing-a-controlled-beta), which holds the same checks, or [`validate.ps1 -Mode Full -DisposableDockerHost`](../development/validation.md) in a fresh clone on a machine with Docker and no Kost installation, or combine `validate.ps1 -Mode Full` on Windows with [the container part on Linux](linux-docker-validation.md). Expected: no step is FAIL, and each step BLOCKED in one run is PASS in the other. The Compose and Portainer deployments need a throwaway machine. So far: the Windows run passed on `c6551ca` (2026-12-26, 20 steps PASS, 7 container steps BLOCKED). It passed again on `0d7fff2` (2026-12-30), after the audit remediation, with the same steps blocked. The container part has not run since `4eda59d`, and the candidate needs both halves.

## S. Independent security review

- [ ] **S1 Review.** Someone who did not write the code performs what is [still to be verified](security-review.md#what-is-still-to-be-verified): the container, checks S1 to S10, the open points, and what changed after `0d7fff2`. F1 to F13, IVR-1 to IVR-5 and B1 to B8 are done and need no repeat. Expected: each check has a recorded pass, fail or accepted risk, and no material finding is open.

## H. Fresh operator

- [ ] **H1 Documents only.** Someone who has not operated Kost uses only `docs/deployment` on a disposable installation, on Windows and in a container: install, set up, back up, restore, upgrade, roll back. Expected: no step needs unwritten knowledge; record counts, images and versions match.

## R. Release

- [ ] **R1 Authorize.** The registry is chosen (`PD-REL-03`). Give explicit permission to publish the stable version; a beta's permission does not count. Nothing is published without it.
- [ ] **R2 Publish** as in [releasing Kost](../deployment/release.md#publishing-a-stable-release). Expected: the pushed digest is that of the tested image, only the tags the version allows exist, and SBOM, scan report and release record are kept with it.

## Optional

- [ ] Image size and memory on your host. The container checks measured about 280 MiB and under 100 MiB idle.
- [ ] A read-only root filesystem, if your host supports it (`--read-only --tmpfs /tmp`).

## Unfinished work packages

Status in the [plan](../development/TECHNICAL_IMPLEMENTATION_PLAN.md). All are priority P1, so **each blocks release**. What remains in them needs you or something only you can provide; the items above give the procedure and expected result.

| Package | What remains | Why it cannot be done autonomously | Your action |
|---|---|---|---|
| CONTRACT-10-02 | The forms against the deployed build | No deployment exists, and none is authorized | D1, F1 |
| PARITY-05-10 | Acceptance of the new loan, card and settlement forms | A product judgement | F1 |
| UX-04-05 | Screen-reader check of errors and conflicts | Needs a person listening | G2 |
| BACKUP-07-05 | Your keys and your off-host copy | Needs your secrets and a second device | A4, A5 |
| SEC-08-05 | Independent review and the real proxy | The author of the code cannot clear it | S1, D1 to D4 |
| CISEC-08-06 | Scanning the hardened image and accepting what remains | Docker is needed, and accepting risk is the owner's | V1, O1 |
| DOC-07-09 | A fresh operator follows the documents | Needs a person who has not seen them work | H1 |
| CONTAINER-07-07 | Both deployments of one approved image on your host | No access to your host; no image is published | B1, C1, C2 |
| DEVICE-01-05 | Upgrades and rollback through your proxy on a phone | Needs your proxy and an iPhone | D4, E4 |
| DEVICE-10-03 | Physical device and screen-reader sign-off | Needs devices and a person | E1 to E5, G1 to G3 |
| PUBLISH-10-05 | A registry and a real publication | Publication is not authorized | R1, R2 |
