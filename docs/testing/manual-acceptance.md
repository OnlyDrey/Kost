# Kost v3.0.0 manual acceptance checklist

For the owner or operator who accepts the release. It holds everything that tests and CI cannot show. **Nothing on this list has been performed yet, and the release is NOT READY until it has.**

**Rules.** Use synthetic data and a disposable stack, except in section A, which is your own installation. Never attach the household's volumes to a test stack. For each item record date, commit, platform, result and a sanitized note. A box is ticked only for the exact candidate being released; a code change reopens the items it affects.

**Not required:** ARM64 is outside the mandatory v3.0.0 scope ([PD-19](../requirements/decision-register.md)). Do not advertise it.

## Already checked by CI

No need to repeat these unless something here behaves differently. On a Linux AMD64 runner, with synthetic data, the [container checks](../../scripts/test-container.mjs) cover setup, persistent volumes and bind mounts, restart, SIGTERM and kill during writes, encrypted backup, restore, interrupted restore, wrong and missing keys, a full backup volume, upgrade from an earlier build, failed migration and rollback, Compose, Portainer, log rotation, a read-only root filesystem, 256 MB of memory, and HTTPS through a reference proxy. Browser tests run in Chromium and WebKit, including automated accessibility checks. A Windows job rehearses the local upgrade and rollback.

## Order

| Step | Section | Needs |
|---|---|---|
| 1 | [O. Decisions](#o-decisions) | Nothing. A "change it" answer creates work before the rest is worth doing. |
| 2 | [A. Your own installation](#a-your-own-installation) | Only before you upgrade it |
| 3 | [B. Docker](#b-docker-host) and [C. Portainer](#c-portainer) | Your AMD64 host |
| 4 | [D. Reverse proxy and TLS](#d-reverse-proxy-and-tls) | B or C |
| 5 | [E. iPhone](#e-iphone-and-installed-app), [F. Forms](#f-forms), [G. Accessibility](#g-accessibility) | D |
| 6 | [S. Security review](#s-independent-security-review), [H. Fresh operator](#h-fresh-operator) | A frozen candidate |
| 7 | [R. Release](#r-release) | Everything above |

## O. Decisions

- [ ] **O1 Image findings without a fix** (CISEC-08-06). Read the [assessment](../backend/dependency-advisory-assessment.md#container-image-findings). Choose: accept them for this release and scan again when publishing (recommended), or wait for Debian or change the base image.
- [ ] **O2 Readiness and background jobs** (OPS-09-04). Today a failed or overdue job does not make `/api/v1/ready` fail; administrators are notified and see the last backup and failed jobs under Settings, Data and system. The plan asks for job freshness in the deployment check. Choose: keep it out of readiness (recommended, so that a failed backup does not mark a working app as down), or include it.
- [ ] **O3 Local Windows logs** (OPS-09-05). `.kost-runtime` logs are recreated at each start and the server writes no line per request, but nothing caps their size while it runs. Accept (recommended) or ask for a cap.
- [ ] **O4 Images in backups** (RESTORE-07-06). Scheduled backups hold the uploaded images, with checksums; manual backups, pre-restore copies and downloads hold the database only. Accept (recommended) or ask for images in those too.
- [ ] **O5 Readings of earlier decisions.** Say if any is wrong; silence is not acceptance.
  - PD-06: a closed-month payment without a linked contribution is added to the open month's paid total.
  - PD-16: an upgraded installation stays unencrypted until you turn encryption on; the local upgrade's recovery set stays unencrypted so that rollback works with the older code.
  - PD-17: the amount is limited to what is still owed; the right needed is that of correcting a closed month; a settlement pending at closing moves to the month it is confirmed in.
  - PD-20 and PD-21: the choices listed under each in the [decision register](../requirements/decision-register.md).

## A. Your own installation

- [ ] **A1 Recovery set.** Follow [the local upgrade](../deployment/local-upgrade.md) steps 1 to 4. Recovery copies older than 30 days are removed once the new version runs (the newest verified one of each kind stays); set `RECOVERY_RETENTION_DAYS=0` first if you want to keep all. Expected: a verified recovery set, and the dry run lists exactly the pending migrations in that document.
- [ ] **A2 Loan check.** Step 5. Expected: every listed payment matches the lender's statement, or you record what differs.
- [ ] **A3 After the upgrade.** Steps 6 and 7. Expected: a closed month, the open month, loan balances, debts between people and uploads match what you saw before, apart from [the listed changes](../deployment/local-upgrade.md#after-the-upgrade). Two-factor sign-in works.
- [ ] **A4 Key and restore.** With encryption on, store the backup key away from the backups. Download a backup and restore it on a **separate**, disposable installation that only you can reach, with the same keys ([backup and restore](../deployment/backup-and-restore.md)). Expected: sign-in and records are back, old sessions are refused, two-factor sign-in works. A download holds no images.
- [ ] **A5 Off-host copy.** A scheduled backup and its `.uploads` folder exist on another device, and you can say how old a copy you accept losing.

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

## S. Independent security review

- [ ] **S1 Review.** Someone who did not write the code performs [the review pack](security-review.md) (its checks S1 to S10) and judges its open points. Expected: each check has a recorded pass, fail or accepted risk, and no material finding is open.

## H. Fresh operator

- [ ] **H1 Documents only.** Someone who has not operated Kost uses only `docs/deployment` on a disposable installation, on Windows and in a container: install, set up, back up, restore, upgrade, roll back. Expected: no step needs unwritten knowledge; record counts, images and versions match.

## R. Release

- [ ] **R1 Authorize.** Choose the registry and give explicit permission to publish. Nothing is published without it.
- [ ] **R2 Publish** as in [releasing Kost](../deployment/release.md#publishing-after-authorization). Expected: the pushed digest is that of the tested image, only the tags the version allows exist, and SBOM, scan report and release record are kept with it.

## Optional

- [ ] Image size and memory on your host. CI measured about 280 MiB and under 100 MiB idle.
- [ ] A read-only root filesystem, if your host supports it (`--read-only --tmpfs /tmp`).

## Unfinished work packages

Status in the [plan](../development/TECHNICAL_IMPLEMENTATION_PLAN.md). All are priority P1, so **each blocks release**. What remains in them needs you or something only you can provide; the items above give the procedure and expected result.

| Package | What remains | Why it cannot be done autonomously | Your action |
|---|---|---|---|
| CONTRACT-10-02 | The forms against the deployed build | No deployment exists, and none is authorized | D1, F1 |
| PARITY-05-10 | Acceptance of the new loan, card and settlement forms | A product judgement | F1 |
| UX-04-05 | Screen-reader check of errors and conflicts | Needs a person listening | G2 |
| BACKUP-07-05 | Your keys and your off-host copy | Needs your secrets and a second device | A4, A5 |
| RESTORE-07-06 | Restore of your own backup; which backups hold images | Needs your data and keys; a scope choice | O4, A4 |
| OPS-09-04 | Whether jobs belong in readiness | Changes a stated requirement | O2 |
| OPS-09-05 | Whether uncapped local Windows logs are acceptable | Changes a stated requirement | O3 |
| SEC-08-05 | Independent review and the real proxy | The author of the code cannot clear it | S1, D1 to D4 |
| CISEC-08-06 | Acceptance of unfixed base-image findings | A risk decision; Debian has no fix | O1 |
| DOC-07-09 | A fresh operator follows the documents | Needs a person who has not seen them work | H1 |
| CONTAINER-07-07 | Both deployments of one approved image on your host | No access to your host; no image is approved | B1, C1, C2 |
| DEVICE-01-05 | Upgrades and rollback through your proxy on a phone | Needs your proxy and an iPhone | D4, E4 |
| DEVICE-10-03 | Physical device and screen-reader sign-off | Needs devices and a person | E1 to E5, G1 to G3 |
| PUBLISH-10-05 | A registry and a real publication | Publication is not authorized | R1, R2 |
