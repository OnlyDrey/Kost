# Kost v3.0.0 release readiness

**31 December 2026: a stable release is NOT READY.** Of the audit's 29 findings, 27 are verified; IPA-01 waits for the owner's checks A2, A4 and A5, and IPA-25 for the container checks. [Status of each finding](REMEDIATION_PROGRESS.md).

A **controlled beta**, `3.0.0-beta.1`, is prepared and not published. It has requirements of its own, which do not lower those below ([three approvals, kept apart](../deployment/release.md#three-approvals-kept-apart)).

What still blocks a stable release:

| Blocker | Who | Where | Blocks the beta |
|---|---|---|---|
| Container checks on Linux, also for IPA-25. They have not run since `4eda59d` | The [manual workflow](../deployment/release.md#publishing-a-controlled-beta), started by the owner | [V1](../testing/manual-acceptance.md#v-full-validation) | **Yes** |
| The high image findings that remain | Owner. For betas a [risk policy](../deployment/release.md#the-risk-policy) is approved until 31 March 2027; for a stable release, accept them after the scan of its image | [O1](../testing/manual-acceptance.md#o-decisions) | Only a finding outside the policy |
| Independent verification of the container, S1 to S10, the points to judge and what changed after `0d7fff2` | Somebody who did not write it | [V-1 to V-4](../testing/security-review.md#what-is-still-to-be-verified) | No |
| Recovery of the installation that was reachable (IPA-01). A1, A3, A6 and A7 are covered by the accepted upgrade; A2, A4 and A5 are open | Owner | [A1 to A8](../testing/manual-acceptance.md#a-your-own-installation) | No |
| The choices in O7 | Owner | [O7](../testing/manual-acceptance.md#o-decisions) | No |
| 11 work packages that need a person, a device, a host or permission | Owner | [List](../testing/manual-acceptance.md#unfinished-work-packages) | No |

No longer a blocker: the independent verification of IVR-1 to IVR-5 and of B1 to B8, which passed on `0d7fff2` ([outcome](../testing/security-review.md#verified-independently)), and Full validation on Windows, which passed on the same commit. The candidate for release needs its own run.

The assessment below is from before the audit.

**26 December 2026: NOT READY.** 33 of 44 work packages are verified. One technical step is open: the container checks have not run on the current code, and the image hardening decided in O1 is not built or scanned, because the development machine has no Docker. The rest needs the owner or something only the owner can provide. All of it is listed with procedures in the [manual acceptance checklist](../testing/manual-acceptance.md). No image is approved, published or deployed. The checkboxes below are unticked because each needs the exact released candidate.

Remediation checkpoint: both original P0 regressions passed in an isolated API suite. Do not interpret that as candidate acceptance; remaining parity, recovery, security, container and device gates are open. See [current progress](TECHNICAL_IMPLEMENTATION_PROGRESS.md).

### External acceptance after the integrated candidate passes

| Preconditions | Action | Expected result | On failure |
|---|---|---|---|
| Tested build A on a synthetic HTTPS stack, physical iPhone signed in via the Home Screen icon, unsaved registration open | Deploy compatible build B to the synthetic stack and return to the app. Try Update now with the registration open, then save/dismiss and retry. | Update is reported without clearing storage or flushing a draft; one intentional reload loads matching new assets, with login and preferences intact. | Keep both build IDs, Safari network metadata and proxy headers sanitized; do not clear all site data or deploy to the household. |
| Signed-in desktop Chromium/Safari on deployed build, synthetic records | Check confirmation and cancellation on expense/loan/card edits, group membership, payments and history. Compare IDs, amounts, open/closed state and audit records after reload. | One write per intent, stable existing IDs, correct visibility, no unreviewed changes to historical snapshots. | Preserve the test fixture. Capture an isolated regression; do not retry an uncertain write blindly. |
| Tested AMD64 image digest, disposable Compose and Portainer stack, no household volume bindings | Follow the [deployment procedure](../deployment/docker.md#isolated-compose-and-portainer-acceptance), including readiness, ingress and restore checks. | Verified upgrade backup and reproducible stopped restore; no private data exposed through ingress, storage or diagnostics. | Keep failed volumes isolated and recover with the previous compatible digest. |
| Exact candidate lockfile and container digest | Run dependency, image, secret and SBOM verification in the authorized release environment. | No unresolved release-blocking advisory or unexpected secret, with artifact provenance. | Record privately and block promotion. A CI definition alone is not evidence of a successful run. |

### Non-publishing release record

Record the source revision and exact manifest/lockfile hash, the frontend build ID from `app/apps/web/dist/build.json`, and the generated OpenAPI hash. On the isolated container host, record the AMD64 image ID and, if a registry artifact already exists under owner authorization, its resolved digest. Attach the SBOM and scan results generated for that artifact plus the compatible previous image and backup manifest ID. Verify the same release candidate through the smoke and restore rehearsal; changing JS, runtime dependencies or the migration set invalidates the record. Keep promotion separate from read-only checks. That assignment did not publish any tag, image, SBOM artifact or release. How a beta is published is in [releasing Kost](../deployment/release.md).

**Recommendation: NOT READY — 24 December 2026.** The version was then 3.0.0-alpha.1. Do not publish, merge, tag, migrate the household or treat an alpha test as production acceptance.

[Evidence register](TECHNICAL_READINESS_AUDIT.md) · [Finding IDs, effort and dependencies](TECHNICAL_BACKLOG.md) · [AC-01–10 and owner gate](../testing/acceptance-criteria.md#L20) · [Docker validation procedure](../backend/docker-validation-procedure.md)

A checkbox means **passed on the exact candidate** with a retained result. Empty means open, not necessarily absent functionality. Record revision, clean-tree state, lockfile hash, build IDs, image digest, platform, test command/exit code, date, reviewer and link to sanitized evidence. Keep raw security results private. Recheck affected gates on any change. No production data in CI, screenshots or fixtures.

## Decision and remaining blockers

| Gate | Evidence now | Still required |
|---|---|---|
| Financial commands and ledger | The P0 and P1 integrity findings are verified by regression tests on real HTTP and SQLite | Owner acceptance of the new forms (PARITY-05-10) |
| Resilience and updates | Missing assets, build identity, update and rollback verified in Chromium and WebKit | Real proxy and iPhone (DEVICE-01-05, DEVICE-10-03) |
| Recovery and deployment | Upgrade, backup, restore and interruption pass locally; Compose and Portainer last passed on `4eda59d`, before the image, restore and backup format changed | The owner's host, keys and off-host copy (CONTAINER-07-07, BACKUP-07-05) |
| Security | Route, permission, hardening and dependency checks pass locally; uploaded databases are validated against Kost's own schema | Independent review; the image hardening decided in O1 built and scanned, and the remaining findings accepted (SEC-08-05, CISEC-08-06) |
| Candidate and release | Version, tags, digest, SBOM and release record rehearsed without publishing | Fresh operator, deployed contract, authorization and publication (DOC-07-09, CONTRACT-10-02, PUBLISH-10-05) |

Do not waive a confirmed integrity, data-loss, critical or high security, or mandatory acceptance failure. If reprioritizing work, record the evidence, owner decision, residual risk and tracking ID.

The checks a person must perform are prioritized in the [manual acceptance checklist](../testing/manual-acceptance.md).

## 1. Financial integrity and functional acceptance

- [ ] Trace each applicable AC-01–10 and PD-01–14 to a named passing test or manual record. No mock-only flow represented as production. Verify the actual React → Nest → migrated SQLite → reload path.
- [ ] Existing loan and card edits preserve ID and row count. Repeated save, lost response, stale version, extra repayment, manual reconciliation, deferral, credit-card invoice and refinance all retain event history. No implicit closure or double counting.
- [ ] File-backed SQLite with two independent HTTP requests: opening 10000 minus 1000 and 2000 must end at 7000 if both commit; if one conflicts, only its successful sibling is recorded. Verify principal history, schedule and no negative payoff. Repeat across private debt, installments and extra payments.
- [ ] Expense read-back: cancelled item stays cancelled, reversed payment does not count, assigned 5000 remains 5000. Confirm cancel version, edits and payment reversal. Test invoice lines, allocation rule versions, membership changes and read-only former-member history.
- [ ] Duplicate intent vs two legitimate equal payments: one outcome per intent, associated contribution and reversal exactly once. Test changed payload, interruption, lost acknowledgement, simultaneous taps, restart and unauthorized replay. No automatic unsafe retry.
- [ ] Use the household local date for defaults, status, reporting and jobs. Verify DST and month/year transitions. Round-trip exact minor units, deterministic remainder ties, zero and extreme values. Verify allocation sums and reject invalid rules.
- [ ] Verify explicit automatic payer, validity on due day, manual payment races and missed-run catch-up. Recalculate open salary-based allocations including paid bills without altering payments. Force failures midway through salary, recurring and audit operations; no partial visible writes.
- [ ] Fully paged and scoped results: >200 expenses and >100 directory/register records. Match UI and server allocation, contributions, carried balances, raw overpayment, peer debt, settlement confirmation, reports, exports and dashboard. No hidden financial data in totals or search.
- [ ] Checklist failure cannot acknowledge warnings. Race close with payment/edit/generation/open/reopen; verify one consistent period state, frozen allocations, revision numbering and exact opening balances. Correction, reversal and later reopening never overwrite prior snapshots. Invalid historical input fails visibly.

## 2. Security, privacy and reliability

- [ ] Independent defensive review in an isolated environment: inventory routes, enforce household, group, object, action and field permissions server-side. Test explicit deny, owner-only private data, temporary access scope/expiry, self-approval refusal, revoked grants, former members, pagination, search, exports and history. Repeat operations after access changes.
- [ ] Account association, concurrent activation/reset, expired/reused credentials, login rename, TOTP and recovery, failed-login policy, CSRF, current reauthentication, last-admin races, remember-me, logout and session invalidation all pass. Confirm production limiter configuration, trusted proxy and TLS at actual ingress.
- [ ] Review browser policy and content handling including inline startup compatibility, response headers, origins, output encoding, upload dimensions/size and file access. Inspect cookies and client storage after sign-out. No authenticated API caching, offline financial writes or sensitive exception display.
- [ ] Run private dependency, image, secret and build-tool checks against final lockfile and artifact. Confirm reviewed SBOM, remediation evidence and no unresolved critical/high vulnerability. Do not publish scanner details or secrets.
- [ ] Simulate malformed successful response, timeout, stale period response, proxy failure, offline, expired session and rendering failure. Recover without full storage clearing, losing drafts or duplicating writes. Distinguish unavailable, unauthorized, empty and accepted-but-refresh-failed states.
- [ ] Check trace IDs end to end, bounded local/container logs, retention, safe error details, migration/job/backup failure notices and immutable financial audit. Confirm the system works without external monitoring.

## 3. CI and build proof

- [ ] Review all intended tracked and untracked files. Verify a fresh candidate checkout contains required components, tests, CLI files, recovery scripts and approved assets but no runtime files, real user data, local environment, generated logs or secrets. A green run on the base revision is insufficient.
- [ ] Use [the existing workflow](../../.github/workflows/frontend.yml#L20) from the application workspace: frozen pnpm install and Prisma generation, both strict typechecks, ESLint, web/shared suite, API suite, web and API builds. Capture native exit codes directly, counts, skips and non-flaky reruns. Prior wrapper discrepancy must be closed. Keep tests on disposable databases.
- [ ] Verify generated OpenAPI against the candidate in an isolated checkout. Exercise representative request and response fixtures, conflict envelopes, pagination and schema evolution through the real adapter. Check module boundaries and frontend-only mock isolation.
- [ ] Require targeted browser, keyboard/accessibility, upgrade, backup, migration and recovery automation. Include changes under deploy, scripts and build-context controls. Verify short PR checks and protected full release checks. Fail on missing required jobs, not just red jobs.
- [ ] Verify the exact static assets referenced by HTML and the matching server compatibility metadata. Archive size/performance comparison and image digest once, reuse that digest for runtime validation and promotion.
- [ ] Informational by default: existing bundle-size warning, detailed profile/SQL timings, optional compression tuning, formatting baseline debt and CI duration. Escalate broken budgets or demonstrable regressions. Do not run the aggregate check in addition to its steps or count overlapping suites as independent coverage.

## 4. Deployment, backup and recovery

- [ ] On Linux AMD64 build and run the integrated image, verify production mode, same-origin API, non-root effective UID, permissions, minimized privileges, persistent mounts, secrets supplied externally and no dev server. Validate limits, startup failure reporting, shutdown/restart and one writer. ARM64 is outside the mandatory v3.0.0 scope ([PD-19](../requirements/decision-register.md)): do not advertise it without a real run.
- [ ] Clean Compose installation: real proxy domain and HTTPS, first setup, admin sign-in, reload, second synthetic member and first transaction. Verify liveness, readiness, database schema, static file delivery, job startup and persistence after container recreation.
- [ ] Deploy that same digest with Portainer. Verify variable handling, named/bind volume ownership, no accidental new empty volume on stack change, TLS/proxy configuration, setup command, health, upgrade and rollback. Do not conflate historical backend-only templates with integrated deployment.
- [ ] Rehearse Windows managed start/status/stop/restart and complete synthetic upgrade suite with direct exit capture. Verify backup-list, invalid checksum rejection, port conflict, migration failure, preserved failed state, compatible rollback worktree, safe cleanup and no unrelated process termination.
- [ ] On disposable previous-version volumes create a verified pre-migration set before existing-data migration. Include DB, uploads, secret recovery procedure, configuration, checksums, migration level and compatible prior image. Verify an independent protected copy and successful scheduled/retention cycle. Confirm a backup failure stops upgrade.
- [ ] Restore to a fresh location with explicit operator confirmation. Test corrupt file, wrong password, wrong schema, missing asset, WAL sidecars, read-only mount, disk exhaustion and interrupted replacement. Preserve failed state and prove cutover or clean rollback. Verify integrity, foreign keys, version history, counts, financial totals, uploads, login, factor usability and revoked stale credentials.
- [ ] Roll back app and data as a matched pair. Never run an older image blindly on a newer schema. Record elapsed restore time and recovered point; agree acceptable loss window with owner. Test actual operator instructions without unpublished knowledge.

## 5. Desktop, mobile and installed iPhone

- [ ] On desktop and mobile, both themes and languages: keyboard-only navigation, screen-reader labels, focus recovery, zoom, long names, roles, status legend, amounts and dates, list actions and dialogs. Check 320/375/390/430/768/1024/1440 px for clipping, touch targets and overflow. Preserve compact financial selectors.
- [ ] Test Chromium and WebKit, then a physical iPhone in Safari **and** Home Screen mode. Record device/OS, install state, origin and build IDs without personal data. Check safe areas, keyboard show/hide, date entry, overlay scrolling, background resume, sign-in and reauthentication.
- [ ] Start on generation A with a warm client, a second tab and an unsaved draft. Deploy CSS-only B, then JS-changing C. Compare actual HTML, requested asset URLs, MIME, validators and computed style before intervention. Confirm the prompt detects the deployed build, not merely a newly published release.
- [ ] Defer, save and apply. Verify one controlled reload, session/preferences retained, no forced discard in other tabs, no silent failed write. Try offline/resume, unavailable metadata, interrupted download, removed chunk and rollback. No infinite loops, mandatory storage reset or stale API response. Compare direct origin and proxy independently.
- [ ] Check approved product flows with synthetic data in both release client and server. Record unresolved defects privately where appropriate. No need to modify the real household.

## 6. Final disposition

- [ ] Attach test/scan summaries, compatibility manifest, verified upgrade/rollback instructions and release notes including known limitations. Verify exact prerelease/stable tag policy and registry targets in a nonpublishing rehearsal.
- [ ] Obtain explicit owner approval for the actual release and each publication action. This audit gives none. Use the already verified immutable digest, never a rebuilt substitute.

Until the integrity defects, high-priority gates and mandatory acceptance evidence are resolved, **remain on the development line**.
