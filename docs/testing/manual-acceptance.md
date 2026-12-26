# Kost v3.0.0 manual acceptance checklist

For the owner or operator who accepts the release by hand. It covers what tests and CI cannot show. Nothing on this list has been performed yet.

**Rules.** Use synthetic data and a disposable stack, except in P0, which is your own installation. Never attach the household's volumes to a test stack. For each item record date, commit, platform, result and a sanitized note. A box is ticked only for the exact candidate being released; any code change reopens the affected items.

**Not required:** ARM64 is outside the mandatory v3.0.0 scope ([PD-19](../requirements/decision-register.md)). Do not advertise it.

## P0: before upgrading your own installation

- [ ] **A1 Recovery set.** Follow [the local upgrade](../deployment/local-upgrade.md) steps 1 to 4. Expected: a verified recovery set, and the dry run lists only the pending migrations in that document.
- [ ] **A2 Loan check.** Step 5. Compare every listed payment with the lender's statement.
- [ ] **A3 After the upgrade.** Steps 6 and 7. Expected: a closed month, the open month, loan balances, debts between people and uploads match what you saw before, apart from [the listed changes](../deployment/local-upgrade.md#after-the-upgrade).
- [ ] **A4 Key and backup.** With encryption on, store the backup key away from the backups. Download a backup, then restore it on a **separate** synthetic installation with the same keys ([backup and restore](../deployment/backup-and-restore.md)). Expected: sign-in, records and uploads are back, old sessions are refused, and two-factor sign-in still works.
- [ ] **A5 Off-host copy.** A backup exists on another device, and you can say how old a copy you accept losing.

## P1: release gates

Run them in this order; each needs the one before.

### Docker (Linux AMD64)

- [ ] **B1 Smoke.** On a host with **no** Kost installation, run the [smoke procedure](../backend/docker-validation-procedure.md). Expected: healthy, non-root, setup works, data survives a restart.
- [ ] **B2 Upgrade and interruption.** Upgrade a volume made by the previous version. Expected: a `pre-migration-*` set is written before the migration; without the backup key (encryption on) the container stops and migrates nothing. Kill the container during a restore; it must come back with either the old or the new data, never a mix.
- [ ] **B3 Volumes and limits.** Fill the backup volume. Expected: the backup fails visibly, the last good copy remains. Check that logs rotate and only the container user can read `/data` and `/backups`.

### Portainer

- [ ] **C1 Stack.** Build `kost:3.0.0-alpha.1` on the Portainer host and deploy [the stack](../deployment/docker.md#quick-start--portainer) with secrets in stack variables. Expected: `kost setup-code` works in the console.
- [ ] **C2 Redeploy.** Redeploy and update the stack. Expected: the same volumes and data, no new empty volume, variables kept.

### Reverse proxy and TLS

- [ ] **D1 HTTPS.** Open the app only through your proxy, with `CORS_ORIGINS` set to that exact address. Expected: valid certificate, sign-in works, cookies are `Secure` and the session cookie `HttpOnly`, no content-security-policy errors in the console.
- [ ] **D2 One proxy hop.** Kost trusts exactly one proxy. From one device, make 16 wrong sign-ins within a minute, then sign in from a second device on another network. Expected: the first is refused as too many requests; the second still works. If you chain two proxies, record it as a finding.
- [ ] **D3 Refusals.** A request from another origin is refused; the API port is not reachable from outside the proxy.
- [ ] **D4 Caching.** `index.html` and `build.json` are revalidated, hashed assets may be cached, API responses are not cached by the proxy.

### iPhone and installed app (PWA)

- [ ] **E1 Install.** Open in Safari, add to the Home Screen, sign in. Expected: correct icon and name, no content under the notch or home indicator.
- [ ] **E2 Forms.** Add and edit an expense and a loan payment. Expected: the keyboard does not hide the save button, date entry works, dialogs scroll, no sideways scrolling.
- [ ] **E3 Session and background.** Leave the app until the session expires while a form is open. Sign in as the same person: the draft is back and is saved once. Sign in as someone else: it is gone.
- [ ] **E4 Update.** With a form open, deploy a new build. Expected: an update notice, the draft is not discarded, one reload after you choose it, still signed in.
- [ ] **E5 Offline and rollback.** Go offline, try to save, come back: a clear message and no duplicate record. Deploy the previous build: the app recovers without clearing storage.

### Forms (desktop)

- [ ] **F1 New loan, card and settlement forms.** Record each operation once. Expected: the preview matches the saved result and the balances.
- [ ] **F2 Conflicts and double submit.** Edit one record in two windows, then save both. Expected: the second shows a comparison, nothing is overwritten. Double-click save: one record.
- [ ] **F3 Interrupted save.** Stop the server, save, restart, save again from the same form: one record. Repeat, but close the browser instead: on the next sign-in Kost says whether it was recorded, and nothing is sent again.

### Accessibility

- [ ] **G1 Keyboard.** Complete sign-in, one expense and one period close without a mouse. Focus is always visible and returns after a dialog closes.
- [ ] **G2 Screen reader.** VoiceOver (iPhone or Mac) or NVDA: fields, errors, conflict comparison, update notice and status labels are announced.
- [ ] **G3 Zoom and width.** 200 % zoom and 320 px width, both themes and both languages: nothing clipped.
- [ ] **G4 WebKit.** Repeat F1 and F2 in Safari. Automated browser checks used Chromium only.

## P2: not blocking unless it fails a gate above

- [ ] **H1** Image size and memory at idle and during a backup, on the real host.
- [ ] **H2** Read-only root filesystem with writable mounts, if your host supports it.

## Work packages waiting on these checks

Status in the [plan](../development/TECHNICAL_IMPLEMENTATION_PLAN.md). A package is not Verified until everything in its row has passed.

| Package (Implemented) | Still needed |
|---|---|
| CONTRACT-10-02 | D1 and F1 against the deployed build |
| INTENT-04-04 | F3; your decision whether the lost identity after a browser restart is acceptable |
| PARITY-05-10 | F1 (your acceptance of the new forms) |
| UX-04-05 | G2 |
| DEL-03-01 | E4 and E5 on a deployed build; image digest recorded at release |
| UPDATE-02-04 | E4, E5; an older build against a newer server |
| BACKUP-07-05 | A4, A5, B3 |
| RESTORE-07-06 | A4, B2 |
| OPS-09-04 | B1, B2 (readiness during failure and maintenance) |
| OPS-09-05 | B3 |
| SEC-08-05 | D1 to D4 and an independent security review |
| CISEC-08-06 | Image scan and SBOM of the candidate image |
| DOC-07-09 | A fresh operator completes B1, C1 and A1 to A4 from the documents alone |

Other open packages: CIOPS-10-04 (failure cases in CI, then promotion, which needs authorization), CONTAINER-07-07 (B1 to C2), DEVICE-01-05 (D4, E4, E5), DEVICE-10-03 (E, G), OPS-07-08 (B3, H1, H2), PUBLISH-10-05 (needs release authorization).
