# Kost v3.0.0 manual acceptance checklist

For the owner or operator who accepts the release. It holds everything that automated validation cannot show. **Nothing on this list has been performed yet, and the release is NOT READY until it has.**

**Rules.** Use synthetic data and a disposable stack, except in section A, which is your own installation. Never attach the household's volumes to a test stack. For each item record date, commit, platform, result and a sanitized note. A box is ticked only for the exact candidate being released; a code change reopens the items it affects.

**Not required:** ARM64 is outside the mandatory v3.0.0 scope ([PD-19](../requirements/decision-register.md)). Do not advertise it.

## Checked by automation

Validation runs locally ([how](../development/validation.md)); nothing runs on GitHub by itself. No need to repeat these by hand unless something behaves differently. On a Linux AMD64 runner, with synthetic data, for the commit named in the [handover](../development/HANDOVER.md), the [container checks](../../scripts/test-container.mjs) cover setup, persistent volumes and bind mounts, restart, SIGTERM and kill during writes, encrypted backup, restore, interrupted restore, restore of a downloaded backup with its images, wrong and missing keys, a full backup volume, upgrade from an earlier build, failed migration and rollback, Compose, Portainer, log rotation, a read-only root filesystem, 256 MB of memory, and HTTPS through a reference proxy. Browser tests run in Chromium and WebKit, including automated accessibility checks. A Windows job rehearses the local upgrade and rollback, the log rotation with a locked file and who can read the logs.

## Order

| Step | Section | Needs |
|---|---|---|
| 1 | [O. Decisions](#o-decisions) | Nothing. A "change" answer creates work before the rest is worth doing. |
| 2 | [A. Your own installation](#a-your-own-installation) | Only before you upgrade it |
| 3 | [B. Docker](#b-docker-host) and [C. Portainer](#c-portainer) | Your AMD64 host |
| 4 | [D. Reverse proxy and TLS](#d-reverse-proxy-and-tls) | B or C |
| 5 | [E. iPhone](#e-iphone-and-installed-app), [F. Forms](#f-forms), [G. Accessibility](#g-accessibility) | D |
| 6 | [V. Full validation](#v-full-validation), [S. Security review](#s-independent-security-review), [H. Fresh operator](#h-fresh-operator) | A frozen candidate |
| 7 | [R. Release](#r-release) | Everything above |

## O. Decisions

**Decided on 2026-12-26 and implemented**, so there is nothing to choose: O2 background job warnings without changing readiness ([behaviour](../deployment/docker.md#background-jobs)), O3 rotation of the Windows logs ([settings](../backend/integration-and-runtime-guide.md#log-files)) and O4 images in every ordinary backup ([behaviour](../deployment/backup-and-restore.md#what-a-backup-holds-implemented-behaviour)). The choices made while implementing them are listed under O6.

- [ ] **O1 Image findings without a fix** (CISEC-08-06). Read the [assessment](../backend/dependency-advisory-assessment.md#container-image-findings) of all 61 and choose among its options A to F (they can be combined). Nothing is accepted or suppressed until you do.

- [ ] **O5 Readings of earlier decisions.** Where an approved decision did not settle a point, this is how it was built. Answer each with *accept* or *change*; silence is not acceptance. "Proposed" is a recommendation, not a decision.

| Item | What was built | If you change it | Proposed |
|---|---|---|---|
| **O5.1** PD-06 | A correction to a payment in a closed month that was not credited as a contribution is added to the open month's paid total. It moves the group's unmatched funding and no personal balance. Where the payment was credited as a contribution, the payer's contributions move too. | Keep such a correction out of the open month, or ask each time | Accept |
| **O5.2** Corrections (25 December) | A settlement correction changes the debt between the two people by the difference, in the open month, and only someone who may confirm the settlement may make it. A payment in the open month is corrected by reversing it and recording it again. A corrected payment can no longer be reversed, only corrected again. A correction is refused if the amount changed after you reviewed it. Original records and closed statements are never edited. | Say which rule | Accept |
| **O5.3** PD-15 session expiry | The draft comes back only if the user, participant and household are the same and no role, administrator right or group has been lost; otherwise it is discarded with a notice. It lives only in that tab's memory, so closing or reloading the tab loses it. Signing out in another tab discards it. | Restore after some losses of rights, or store drafts | Accept |
| **O5.4** PD-16 encryption | An upgraded installation stays unencrypted until you turn encryption on. The local upgrade's recovery set stays unencrypted, so that a rollback works with the older code; it sits beside the database, which is not encrypted either. The container's pre-migration set follows the setting. A restore keeps the current setting, not the one in the restored data. A password backup is sealed with its password whatever the setting. JSON exports and `cli:backup --plaintext` are readable. | Seal local recovery sets (the older code then cannot read them by itself) | Accept |
| **O5.5** PD-17 closed-month payments | At most what is still owed can be paid, so a bill cannot be paid twice. It takes the right to correct a closed month (writing periods in that group) as well as the right to record payments. A settlement still pending when a month closes is booked in the month it is confirmed in. A debt between two people is one running balance, so a later settlement does not point at one closed month. | Allow overpayment, or a different right | Accept |
| **O5.6** Debts across months | Debts are worked out from all records up to the month shown. After upgrading, a debt that was never recorded as settled reappears in the open month; where money was handed over, record a settlement. | No alternative that keeps the balances correct | Accept |
| **O5.7** PD-20 recovery copies | Thirty days by default (`RECOVERY_RETENTION_DAYS`, 0 turns it off; needs the scheduler). The newest verified copy of **each kind** stays, and any newer than it. Nothing is removed while an upgrade or rollback is unfinished, and only recognised Kost folders are touched. Recorded backups are not recovery copies: scheduled ones keep their own retention, and manual and pre-restore ones are never removed automatically, although they now hold images too. | Keep only one copy in all, or expire manual backups | Accept, and remove old manual backups by hand if space matters |
| **O5.8** PD-21 duplicate protection | The browser keeps the account ID, a random operation identity and a time, at most 50, in `localStorage`. It covers writes the server keeps a receipt for; closing a loan, approvals and reversals are protected by the record's state instead. Asking about an identity the server never received sets it aside, so a late request cannot post and you enter it again. Receipts do not expire. | A different limit or coverage | Accept |
| **O5.9** Own name | Editing your own name has no version check, so two of your own sessions can overwrite each other. Everything else reports a conflict. | Add the check before release | Accept for this release |

- [ ] **O6 Choices made while implementing O2 to O4.** Same rule: *accept* or *change*.

| Item | What was built | Proposed |
|---|---|---|
| **O6.1** Jobs | All five jobs count as non-critical, automatic payment and backup included: a failure leaves work undone, not figures wrong. *Stalled* after one hour; *overdue* after two days without success on a server up for more than an hour. The warning is for administrators, on the overview and under Data and system. No new notification: a failed backup already sends one. | Accept |
| **O6.2** Logs | 10 MB means 10 × 1024 × 1024 bytes. Each start begins new files. Age counts from a file's last line. Cleanup happens only while Kost runs. A log another program holds grows past the limit until released. The settings are in `app/apps/api/.env`, and the log folder is limited to your account and the system. Containers keep their runtime's rotation (10 MB, three files). | Accept |
| **O6.3** Backups | A download with images is a new `.kostset` file; without images it is the database file as before. The list of parts in it is readable and not sealed; it holds only server-made file names, and each sealed part is authenticated on its own. The app accepts an uploaded backup up to `JSON_BODY_LIMIT` (2 MB); larger ones are restored by backup ID or with `cli:restore`. "Uploaded assets" means everything in the upload directory: profile pictures and register artwork. | Accept |

## A. Your own installation

- [ ] **A1 Recovery set.** Follow [the local upgrade](../deployment/local-upgrade.md) steps 1 to 4. Recovery copies older than 30 days are removed once the new version runs (the newest verified one of each kind stays); set `RECOVERY_RETENTION_DAYS=0` first if you want to keep all. Expected: a verified recovery set, and the dry run lists exactly the pending migrations in that document.
- [ ] **A2 Loan check.** Step 5. Expected: every listed payment matches the lender's statement, or you record what differs.
- [ ] **A3 After the upgrade.** Steps 6 and 7. Expected: a closed month, the open month, loan balances, debts between people and uploads match what you saw before, apart from [the listed changes](../deployment/local-upgrade.md#after-the-upgrade). Two-factor sign-in works.
- [ ] **A4 Key and restore.** With encryption on, store the backup key away from the backups. Download a backup and restore it on a **separate**, disposable installation that only you can reach, with the same keys ([backup and restore](../deployment/backup-and-restore.md)). Expected: sign-in, records and images are back, old sessions are refused, two-factor sign-in works. A download larger than 2 MB is restored with `cli:restore`.
- [ ] **A5 Off-host copy.** A recent backup exists on another device, with its images: a downloaded `.kostset` file, or a backup file with its `.uploads` folder. You can say how old a copy you accept losing.

## B. Docker host

- [ ] **B1 Approved image.** On your AMD64 host, build the candidate commit with `--build-arg KOST_BUILD_REVISION=<commit>` and record the image ID. Deploy [Compose](../deployment/docker.md#quick-start--docker-compose-interactive-activation-default) as a separate project with its own secrets and empty volumes. Set up, sign in, add an expense, restart. Expected: healthy, `/api/v1/ready` answers 200, data survives the restart.

## C. Portainer

- [ ] **C1 Stack.** Deploy the B1 image with [the stack](../deployment/docker.md#quick-start--portainer), secrets in stack variables. Expected: healthy, and `kost setup-code` works in the console.
- [ ] **C2 Redeploy.** Change a variable and update the stack. Expected: the same volumes and data, no new empty volume, variables kept.

## D. Reverse proxy and TLS

- [ ] **D1 HTTPS.** Open the app only through your proxy, with `CORS_ORIGINS` set to that exact address. Expected: valid certificate, sign-in works, the session cookie is `Secure` and `HttpOnly`, no content-security-policy errors in the console.
- [ ] **D2 One proxy hop.** Kost trusts exactly one proxy. Make 16 wrong sign-ins within a minute from one device, then sign in from a second device on another network. Expected: the first is refused as too many requests; the second works. If you chain two proxies, record it as a finding.
- [ ] **D3 Refusals.** Send a request with another `Origin`, and try the API port from outside the proxy. Expected: not allowed, and not reachable.
- [ ] **D4 Caching.** In the browser's network view through the proxy, expected: `index.html` is revalidated, `build.json` and API responses are not stored, hashed assets may be.

## E. iPhone and installed app

- [ ] **E1 Install.** Open in Safari, add to the Home Screen, sign in. Expected: correct icon and name, no content under the notch or home indicator.
- [ ] **E2 Forms.** Add and edit an expense and a loan payment. Expected: the keyboard does not hide the save button, date entry works, dialogs scroll, no sideways scrolling.
- [ ] **E3 Session and background.** Leave the app until the session expires with a form open. Sign in as the same person: the draft is back and saves once. Sign in as someone else: it is gone.
- [ ] **E4 Two updates and a rollback.** With a form open, deploy a new build; later another; then the previous one. Do not clear website data. Expected: each time an update notice, the draft is not discarded, one reload after you choose it, still signed in, same theme and language. Note the build ID under Settings, Data and system each time.
- [ ] **E5 Offline.** Go offline, try to save, come back. Expected: a clear message and no duplicate record.

## F. Forms

- [ ] **F1 New loan, card and settlement forms**, on the deployed build. Record each operation once. Expected: every save succeeds, and the preview matches the saved result and balances. This is your acceptance of these forms.
- [ ] **F2 Conflicts and double submit.** Edit one record in two windows and save both. Expected: the second shows a comparison and overwrites nothing. Double-click save: one record.
- [ ] **F3 Interrupted save.** Stop the server, save, start it, save again from the same form: one record. Repeat, but close the browser instead: on the next sign-in Kost says whether it was recorded, and sends nothing by itself.

## G. Accessibility

- [ ] **G1 Keyboard.** Close a period without a mouse. Expected: focus always visible and returned after the dialog. (Sign-in and a new expense are automated.)
- [ ] **G2 Screen reader.** VoiceOver (iPhone or Mac) or NVDA. Expected: fields, errors, the conflict comparison, the update notice and status labels are announced with their meaning.
- [ ] **G3 Zoom.** 200 % zoom, both themes and languages. Expected: nothing clipped, no sideways scrolling. (320 px width is automated.)

## V. Full validation

- [ ] **V1 The candidate commit.** In a fresh clone on a machine with Docker and no Kost installation, run [`validate.ps1 -Mode Full -DisposableDockerHost`](../development/validation.md). Expected: the result is PASS, no step is FAIL or BLOCKED, and the report names the candidate commit with no uncommitted file.

## S. Independent security review

- [ ] **S1 Review.** Someone who did not write the code performs [the review pack](security-review.md) (its checks S1 to S10) and judges its open points. Expected: each check has a recorded pass, fail or accepted risk, and no material finding is open.

## H. Fresh operator

- [ ] **H1 Documents only.** Someone who has not operated Kost uses only `docs/deployment` on a disposable installation, on Windows and in a container: install, set up, back up, restore, upgrade, roll back. Expected: no step needs unwritten knowledge; record counts, images and versions match.

## R. Release

- [ ] **R1 Authorize.** Choose the registry and give explicit permission to publish. Nothing is published without it.
- [ ] **R2 Publish** as in [releasing Kost](../deployment/release.md#publishing-after-authorization). Expected: the pushed digest is that of the tested image, only the tags the version allows exist, and SBOM, scan report and release record are kept with it.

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
| CISEC-08-06 | Choosing what to do about the unfixed image findings | A risk decision; Debian has no fix | O1 |
| DOC-07-09 | A fresh operator follows the documents | Needs a person who has not seen them work | H1 |
| CONTAINER-07-07 | Both deployments of one approved image on your host | No access to your host; no image is approved | B1, C1, C2 |
| DEVICE-01-05 | Upgrades and rollback through your proxy on a phone | Needs your proxy and an iPhone | D4, E4 |
| DEVICE-10-03 | Physical device and screen-reader sign-off | Needs devices and a person | E1 to E5, G1 to G3 |
| PUBLISH-10-05 | A registry and a real publication | Publication is not authorized | R1, R2 |
