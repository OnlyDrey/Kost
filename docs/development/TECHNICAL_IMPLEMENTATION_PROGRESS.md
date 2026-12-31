# Technical remediation progress

The findings of the independent audit of 28 December 2026 are tracked in their own [remediation record](REMEDIATION_PROGRESS.md) and are not counted here. Neither are the five findings of the independent verification that followed (IVR-1 to IVR-5): they are corrected and passed an independent review on `0d7fff2`, as did the eight [backup and privacy decisions](REMEDIATION_PROGRESS.md#backup-and-privacy-decisions-b1-to-b8) (B1 to B8). The work package counts are unchanged; because that work changed the same code, the packages marked Verified are confirmed again by the next Full validation. The owner's decisions of the same day added eight database migrations and changed account recovery, sign-in waits, shared allocation rules, covers, missed bills and who opens private finances to an administrator; targeted suites passed on the result ([validation](REMEDIATION_PROGRESS.md#validation)). Performance package 06-05 stays deferred: the history is now read with a fixed limit on memory, and its speed is [left for a later version](future-versions.md).

## Current checkpoint: owner decisions, local validation and restore safety, 2026-12-26

**Release remains NOT READY.** This section supersedes the sections below.

| Commit | Content |
|---|---|
| `145ad29` | Own-name concurrency (O5.9) |
| `e7ea80f` | Local validation; workflows start by hand only |
| `5679f91`, `f8785dd` | Strict restore schema; `cli:verify-db --restorable` |
| `a0e1650` | Signed backup sets and streaming upload (O6.3) |
| `a70292d` | Owner approvals of O1, O5 and O6 |
| `aa85c5e`, `c37bdf0` | Fixes found by Full validation |
| `test(container): ...` | Isolated Compose stack and Linux validation script |
| `build(container): ...` (local) | Image hardening (O1), awaiting container validation |

The two fixes: a request's place at the maintenance gate is now freed when its client leaves early ([regression](../../app/apps/api/test/backup-upload.spec.ts), [gate](../../app/apps/api/src/common/maintenance-admission.spec.ts)), and a database-only backup is one file again, so retention expires recovery sets ([regression](../../app/apps/api/test/complete-backup.spec.ts), [rehearsal](../../scripts/test-upgrade-recovery.ps1)). Full validation on Windows on `c6551ca`: 20 steps passed, none failed, 7 container steps BLOCKED. Results are in the [handover](HANDOVER.md). Work package counts are unchanged.

## Current checkpoint — commits and final regression, 2026-12-25

**Release remains NOT READY.** This section supersedes the statements below about missing commits and pending reruns.

| Commit | Content |
|---|---|
| `7e6090f`, `8954124`, `5c26fe8`, `379d8e3` | Vendor artwork fields, close checklist, automatic payer, maintenance readiness (committed earlier) |
| `20b165d` | Inline vendor creation |
| `7081e88`, `d753e28`, `60a77a8`, `7e270bd` | Restore safety, static delivery, financial write integrity, account backend |
| `0025a3b`, `2a3ef3b` | Build identity and recovery; account UI and real-mode parity (one commit: the changes share `App.tsx`) |
| `bcb1dc7`, `76a6e0c`, `3ebce5f` | Local upgrade/rollback, CI and deployment, documentation |
| `042e1bf`, `860b875`, `5b69726`, `1f53fa8` | New tests: scheduler, restricted paging, transport, render boundary |

**Final regression on `1f53fa8`** (from `app/`): `typecheck`, `api:typecheck`, ESLint on `apps/web packages apps/api/src apps/api/test`, `build` and `api:build` exit 0. Web/shared **168/168** (19 files). API **114 passed, 1 opt-in browser skip** (27 files); that Chromium test then passed separately **1/1**. Regenerated OpenAPI matched the committed file. `pnpm audit --prod --audit-level high` still reports **2 high** (unchanged tooling findings). The local upgrade harness was not rerun; its scripts parse and its earlier seven-scenario evidence is reused.

### 05-20 — automatic payment of loan installments (P0, fixed)

The scheduled job now posts through `PaymentsService.postExpensePayment`, the same step as a manual payment: payment, principal event, loan balance, installment status and audit commit together. Status follows the amount paid, so interest-only installments become `PAID`. If a payment that carried principal is reversed while another payment still covers the installment, that payment takes over the principal (PD-03: posted once when fully paid). No migration; existing rows are not rewritten. Verified by [installment regressions](../../app/apps/api/test/loan-installment-payment.spec.ts) (12, all failing or missing before the fix).

### Checking existing records for 05-20

Read-only. Run it against a verified backup or a stopped database copy, never as a repair. From `app/`, with an absolute path:

```powershell
pnpm.cmd --filter '@kost/api' cli:verify-db --file 'C:\path\to\copy.sqlite' --financial --details
```

In a container: `node dist/cli/verify-db.js --file <copy> --financial`. `affectedAutoPayments` lists IDs, period, amount, scheduled principal and `reconciledSince`. `installmentStatusMismatch` counts installments paid in full but not marked `PAID`. A non-zero exit means at least one check found something.

The owner decides any correction:

- Open period and `reconciledSince: false`: reverse that automatic payment in the app and record it again manually. The job does not repost a reversed payment.
- Closed period, or `reconciledSince: true`: compare the loan balance with the lender's statement first. A later reconciliation may already include the principal; if not, record a documented loan reconciliation. Do not edit closed records.

### Partial-failure recovery — scheduled jobs

- Each due bill now commits on its own. A failed posting leaves no partial rows, does not block or undo other bills, and is retried on the next cycle.
- Every cycle records an `auto-payment` job run; failures mark it `FAILED` with expense IDs only. The response carries `AUTO_PAY_FAILED` warnings without internal error text.
- Alerts, automatic payment and retention are isolated: one failing job no longer stops the others.
- Checks: scheduled, loan-installment, PD financial and lifecycle suites 24/24; API typecheck and scoped lint pass.

### Partial-failure recovery — generation and bulk actions

- Fixed: period generation swallowed every allocation error, so a storage failure could save bills without allocations. Only a rejected allocation basis is tolerated now; anything else rolls the period open back.
- Fixed: `expenses/bulk-status` ran all items in one transaction and caught per-item errors, so a failed item could commit half its writes. Each item is now its own transaction and raw internal error text is no longer returned.
- Verified: mid-generation and mid-salary-recalculation write failures persist nothing and succeed on retry.

### Partial-failure recovery — audit atomicity (AUDIT-09-03)

- Every mutation now writes its audit row, and any required security event, inside the business transaction: household, account administration, setup, password reset, activation, TOTP reset, registers, salary profile, templates, auth policy and import.
- Avatar files are outside the database transaction, so the previous file is removed only after the change commits.
- Checks: full API suite 141 passed, 1 opt-in browser skip.

### Backup and restore interruption

- Fixed: the in-app restore swapped in the archive before revoking its sessions and setup codes, persisted maintenance mode on the live database first, and rolled back by copying over the live file. Preparation now happens on the staged copy and one rename commits; rollback is also a rename of the exact prior file.
- Fixed: `cli:restore` moved the live database away before renaming the new one in, so a kill there left no database.
- The safety backup stays listed after a restore; restore errors no longer expose internal text.
- Checks: full API suite 144 passed, 1 opt-in browser skip. Gaps: uploads are outside in-app backup/restore; process kill on Docker volumes not rehearsed; scheduled backup and retention (BACKUP-07-05) still open.

### Dependency advisories (CISEC-08-06)

- `pnpm audit --prod` is clean: version floors for `effect` and `deepmerge-ts`; Vitest 4.1.12 removes three critical development advisories. See ADR 0004.
- Checks: web 168/168, API 144 passed and 1 opt-in skip, both typechecks, lint and web build pass. `prisma generate` was verified into a scratch output because a running process held the Windows engine file.
- Open: 2 moderate lint-tool `minimatch` advisories; image layer scan, SBOM and container startup on this dependency set.

### Log privacy (OPS-09-05)

- Fixed: failure logs carried exception messages and query strings, and the database client printed query arguments itself. Logs now keep error type, code, stack locations, route and request ID. `LOG_LEVEL=debug` re-enables client output as an explicit opt-in.
- Startup failures keep their message; configuration errors quote only non-secret choice values.
- Checks: full API suite 146 passed, 1 opt-in skip. Open: log rotation on a real deployment.

### Security review, HTTP boundary (SEC-08-05)

- Fixed: unreadable request bodies were quoted back to the client; oversized bodies and foreign origins returned 500; the API description was public in production; the code default trusted one external origin.
- Now: `INVALID_REQUEST_BODY`, 413, 403 `ORIGIN_NOT_ALLOWED`, no API description in production, localhost-only default origin.
- Checks: full API suite 150 passed, 1 opt-in skip.
- Owner decisions, unchanged: `deploy/docker-compose.yml` and `portainer-stack.yml` default `CORS_ORIGINS` to the owner's domain, so another operator must override it. `TRUST_PROXY=true` is safe only behind a proxy; a directly exposed API would let clients forge the address used for rate limiting.
- Open: real ingress and TLS check, independent security acceptance.

### Real-backend parity (PARITY-05-10, partial)

- Fixed: real mode could show the browser's illustrative balances when server reconciliation was unavailable, and labelled server figures illustrative.
- Added: administrator correction of a bill in a closed month (PD-06), applied to the open month; the closed bill is unchanged.
- Checks: web 171/171; new wire test runs the web adapter against the real API.
- Still without a screen: historical period statement and revisions, and corrections for payments, contributions, settlements and salary. These remain API-only.

### Form errors and drafts (UX-04-05, partial)

- Stable API codes now have Norwegian and English messages; unmapped codes keep the server's explanation.
- A failed save keeps the dialog and its values and shows a focused message inside the form, not only a passing toast.
- Checks: web 172/172, typecheck, lint, build.
- Open: side-by-side conflict comparison (a version conflict asks the user to reopen), reauthentication retry outside the account dialogs, screen-reader and real-device checks.

### Version and compatibility (DEL-03-01)

The release version was repeated in seven places and nothing detected a web app talking to an incompatible server. Each app now has one version constant, held equal to all three package manifests by a test. Health, readiness and setup status report `apiContract` and `minimumWebContract`; `build.json` records the web build's contract. Before it loads or writes anything, the web app stops with a translated explanation if either side is too old. A server that declares no contract counts as contract 1.

Evidence: two builds of the same commit produced different build IDs and identical hashed asset names; unit tests cover both incompatible directions and missing metadata; a render test shows that only the status request is made against an incompatible server; API tests pass 153 with one opt-in skip, web tests 174.

Limits: the check runs when the app loads. An already open tab relies on the new-build notice; the server does not reject requests from an old client. Mapping the image digest to a release belongs to publication.

### Remaining work

- **Escalated, each on its own:** RESTORE-07-06 / BACKUP-07-05 cross-process fencing, uploads in backups and retention; SEC-08-05 ingress and independent acceptance.
- **Still locally eligible, broader than a targeted test:** PARITY-05-10, UX-04-05, BACKUP-07-05. CONTRACT-10-02 needs the CI run.
- **Blocked or owner-only:** Docker/Portainer, real proxy and iPhone, WebKit, publication.

## Reauthentication over open forms (UX-04-05)

A `REAUTH_REQUIRED` answer outside the account dialogs told the user to confirm their password but offered no way to do it, for example when enabling 2FA or changing the role of a participant with a login more than the reauthentication window after sign-in. One dialog now opens over whatever asked, keeps the form underneath, and retries nothing on its own. A render test covers a wrong password, the kept draft and the successful second attempt.

## Private groups in period history (SEC-05-21)

Found while preparing the historical statement screen: the period detail, close checklist and close response returned every group, private ones included, to any reader with `periods:read`. The stored revision is unchanged; responses and period counts are now filtered by the reader's accessible groups, and other groups' unresolved items appear as one warning without details, still requiring acknowledgement. No record needs repair, but an installation that ran the earlier code may already have shown these figures to other household members.

The new test failed before the fix. It also reads 31 other endpoints as an administrator against a member's private expense, payment, template, subscription, loan, private loan, card and salary; none returned them.

## Closed-month statement (PARITY-05-10)

Reports for a closed month now show the stored revision as the server lets the reader see it: per group the expenses, payments, contributions, each participant's share and closing balance, the corrections recorded afterwards, and earlier revisions of a reopened month. Nothing is recalculated in the browser.

## Payment and settlement corrections (PARITY-05-10)

Owner decision, 25 December 2026: corrections start from the original payment or settlement, or from a general pick list. `GET /periods/:periodKey/transactions`, `POST /transaction-corrections/preview` and `POST /transaction-corrections` compute every figure on the server.

- A settlement correction changes the debt between the two people by the difference, in the open month. Only those who may confirm the settlement may correct it (FR-042).
- A payment in the open month is replaced through the normal reversal and posting paths.
- A payment in a closed month adds the difference to the open month's paid total and, where the payment was credited as a contribution, to the payer's contributions. Loan installments also adjust principal and status (PD-03). The original record and closed revisions are not edited.
- Each correction is refused if the amount changed after it was reviewed, is idempotent, and is audited with the original as its subject. A corrected payment can no longer be reversed; it is corrected again.

Interpretation for owner review: PD-06 does not say how a payment without a linked contribution reaches the open month. It is added to that month's paid total, which affects unmatched funding and no personal balance.

## Edit conflicts (UX-04-05)

Owner decision, 25 December 2026: a concurrent change must not force the user to close the form or lose the draft. A save refused with `VERSION_CONFLICT` now loads the latest authorized workspace and opens a comparison of the differing fields. A field changed on both sides needs an explicit choice. Reapplying only refills the form, so the user validates and saves again against the new version; dismissing the dialog keeps the draft, and saving it unchanged is refused again. A record that is no longer visible is reported without discarding the draft. The server's version check is unchanged.

Covered: expenses, templates, loans, cards, participants, groups and the three registers. Household settings and cancellation reload the current values and ask the user to try again, because they hold no draft. Editing one's own name uses an endpoint without a version check, so two sessions of the same user can still overwrite each other there.

The same work found that the transaction correction dialog replaced the typed amount with the server value after "the transaction changed". Fixed, and the test now requires the typed value to survive.

## Scheduled recovery sets (BACKUP-07-05)

The household settings already held a schedule (03:00) and a retention period (30 days), but nothing ran them. The job, its retention rules and its limits are described in [Backup and restore](../deployment/backup-and-restore.md#scheduled-backup-implemented-behaviour); [regressions](../../app/apps/api/test/scheduled-backup.spec.ts) cover the schedule across the clock changes, verification, upload copies, retention, a recorded and retried failure, and a missing newest copy. The settings endpoint now refuses any schedule that is not a daily time.

Still open: restore of a set on a fresh volume, full-disk behaviour on a real deployment, an off-host copy, and whether scheduled backups must be encrypted, which needs an owner decision on where the password would live.

Found on the way: the `data/` ignore rule also matched the API data module, so `restore-candidate.ts` had never been committed and a clean checkout did not compile. Fixed; a clean-checkout build is now part of the release gates.

Server notifications other than salary changes showed their type code in the interface; each now has Norwegian and English text.

## Final verification, 2026-12-25

Candidate `f812242`. New results on this source: API 157 passed including the opt-in Chromium test; web and shared 176; both typechecks, ESLint and both builds; OpenAPI regenerated with no difference (140 paths); all seven synthetic upgrade and rollback scenarios passed; production dependency audit clean, two moderate advisories in lint tooling. Lockfile SHA-256 starts `e022140bbba54f3a`, OpenAPI `9a9ccac9b556b638`. Gaps and external gates are listed in the handover of that date.

## Verified follow-up

- Scoped lint and both typechecks passed. Vendor/checklist/financial-boundary tests 13/13, exit 0. Real SQLite financial-wire 13/13, exit 0: stale checklist refusal, reviewed-checklist acceptance, payer preserved on rename, missing payer rejected and explicit transfer. PERIOD-05-14 is verified. WRITE-05-19 still needs a second authorized editor and the departed-payer/due-day job matrix. READ-05-11 now additionally covers a denied later page, repeated row and changed total, not the full paging permission matrix.
- Finding count: 7 verified, 16 implemented awaiting remaining verification, 10 in progress, 2 planned, 3 blocked, 5 deferred, 1 not applicable. The earlier full suites predate this follow-up.
- Commit checkpoint: Git author identity missing (exit 128). The three-file artwork-contract patch is still the only staged work; no commit hash. After the owner supplies the intended repo-local identity, commit this patch before staging another verified change. Keep broader inline editor and checklist work separate from unrelated unstaged changes.
- Exact next verification: run WRITE-05-19 with two authorized editors and execute the due-day scheduled job on the same isolated fixture. Then review READ-05-11 against multiple populated register pages and filtered access. Use the final regression only once candidate changes are complete.
- Focused escalation: PERIOD-05-13 / AUDIT-09-03 require a two-connection close-versus-post test with failed audit writes and checks on original revision bytes, ledger and audit consistency. RESTORE-07-06 requires cross-process fencing and interruption capture on disposable Docker volumes. CISEC-08-06 remains open until a supported Prisma dependency set or tooling split is verified; the two high findings are not waived.

## Resumed checkpoint — vendor and checklist verification

- Vendor: the flex layout corrected overlapping controls. Chromium then exposed an expense default that selected the first rule instead of respecting the group default. Real mode now uses the group default until an explicit rule is selected. Production build and focused Chromium passed (1/1, exit 0, including inline creation, retained draft and saved expense).
- Commit checkpoint: only the artwork wire correction, its standalone regression and API documentation are staged. The local commit failed with exit 128 because Git author identity is not configured. No commit hash was created. Supply the intended repo-local identity before retrying; do not stage the rest of the working tree.
- PERIOD-05-14: the dialog can retry an unavailable checklist and loads fresh warnings after a stale acknowledgement. It respects the server's close capability. Focused checklist, UI refinements and vendor contract tests passed 10/10 with web typecheck.
- READ-05-09: 8/8 household-date and unsafe/missing schedule value tests passed. Added READ-05-11 rejection cases for a denied subsequent page, duplicate rows and changed total. Broader aggregates and paging permissions remain open.
- Next: collect the focused paging and real close-checklist tests. Then verify the outstanding payer, transaction/audit and parity criteria before final regression. Preserve the current staged patch and unrelated unstaged work. No migration, household writes, push or deployment.

## Paused checkpoint — 2026-12-25

Paused in Phase 19, at the real-browser vendor follow-up (Phase 11/12). The register payload fix and permission-gated inline creation are present. Typechecks, scoped lint, the targeted draft workflow (1 passed) and financial wire tests (12 passed) passed. The production web and API builds passed. The later Chromium follow-up failed: the inline vendor button is visible but the neighboring amount field intercepts clicks. The interrupted layout patch is not present. No new tests or implementation were run for this pause.

Resume by fixing the inline field layout and running only the affected workflow and built-app Chromium test. The earlier pre-vendor baseline was 141 web/shared and 108 API tests passing, with Chromium included in the API count; it does not clear the new browser regression. The finding register still contains 6 verified, 17 implemented awaiting verification, 10 in progress, 2 planned, 3 blocked, 5 deferred, and 1 not applicable. Release remains NOT READY. No migration was added; no household changes, commit, push or deployment.

## Candidate verification and handover — 2026-12-25

**NOT READY.** See the [44-row finding register](TECHNICAL_IMPLEMENTATION_PLAN.md) for previous/current status, evidence, dependency and remaining verification per finding.

| Phase | Result and remaining action |
|---|---|
| 09 | Recovered the branch and re-ran both P0 cases plus keyed loan/card creation, distinct payloads, retries and injected audit failures. |
| 10 | Verified concurrent repayments, audit atomicity, scoped replay, keyed expense/loan/card creation, and linked payment posting/reversal. Operational retry for non-keyed commands and browser-session interruption is not complete. |
| 11 | Expense/state reads, group edits, allocation revisions, guarded checklist, signed opening balances and historical refusal checks have real fixture coverage. Added authoritative installments and server refinancing preview/confirmation. Broader real-mode parity, numerical extremes and historical data compatibility on owner-supplied copies remain open. |
| 12 | Added deadlines, obsolete read cancellation, transaction outcome messages and draft protection in the ordinary editor. All specialist form flows and full fault-injection/keyboard handling still need review. |
| 13 | Checked generated metadata references and static asset behavior. Added update deferral and in-app check/refresh. Real TLS proxy, multi-client/physical-iPhone upgrade acceptance remains blocked locally. |
| 14 | Verified synthetic backup checks, isolated offline/API restore, maintenance admission and carry-forward safeguards. Scheduled recovery-set retention, cross-process fencing and interruption rehearsal are not complete. |
| 15 | Browser policy and actor/resource replay controls tightened. Registry audit finds two unresolved high Prisma tooling advisories; the current lockfile and checked latest Prisma manifests do not provide a verified drop-in fix for both. Container SBOM, image, ingress and secret scanning remain release gates. |
| 16 | Integrated readiness/rotation and a private acceptance procedure are in place. Docker and Portainer runtime unavailable locally. No deploy proficiency is inferred from configuration alone. |
| 17 | Representative 36-month report and mixed-request metrics collected. Remaining optimization proposals reassessed below; retain justification rather than turning them into speculative refactors. |
| 18 | CI has deployment triggers, integrated disposable smoke and dependency-audit definitions. No remote CI run, release publication or registry mutation. |
| 19 | Current web/shared **141/141 exit 0**, typechecks, lint, both production builds and OpenAPI 140 paths. The initial API candidate run was 106 pass, 1 fail, 1 browser-skip (exit 1). The benchmark fixture incorrectly used bare CLOSED flags; it now seeds revisions through actual API closure. Corrected benchmark + browser **3/3 exit 0**; clean API rerun below. |
| 20 | Traceability and owner-only recovery/deployment procedures are recorded. The release checklist remains open until security, production recovery, device and remaining feature parity checks pass. |

**Commands:** from `app/`, `pnpm.cmd typecheck`, `pnpm.cmd api:typecheck`, `pnpm.cmd exec eslint apps/web packages apps/api/src apps/api/test`, `pnpm.cmd build`, and `pnpm.cmd --filter '@kost/api' openapi:generate` with a disposable database URL. Run `pnpm.cmd test --maxWorkers=2 --minWorkers=1 --testTimeout=30000 --reporter=dot` and `pnpm.cmd api:test --testTimeout=60000 --hookTimeout=60000 --reporter=dot`. With Playwright available and 3009 free, point `KOST_PLAYWRIGHT_PATH` to the installed module to include the isolated supported Chromium check; otherwise its skip is explicit. For the production lockfile, `pnpm.cmd audit --prod --audit-level high` completed with exit 1. Do not substitute old test counts for current evidence.

**Resume:** preserve the branch and all uncommitted changes; continue from the current findings, starting with missed real-mode parity and scheduled recovery verification. Keep the release blocked on a supported, verified tooling remediation and isolated production/physical-device acceptance. No migration or household data operation was performed.

**Integrated API rerun:** `pnpm.cmd api:test --testTimeout=60000 --hookTimeout=60000 --reporter=dot` with the opt-in Chromium path completed **108/108, exit 0** after correcting the closed-period benchmark fixture. This is the pre-vendor-follow-up checkpoint. The 141-test web/shared run and validated production artifact also preceded that focused change.

**Vendor follow-up:** the real registry adapter now sends the DTO's lowercase `artworkKind` and correct `artworkColor` for create/edit. The server publishes the vendor write capability in the paged vendor response. Authorized users can add and select a supplier from expense/loan/card editors without discarding the draft; the API still checks current permissions. No migration. Verify with the focused registration workflow and financial wire suite.

## Continuation — phases 09–15

- **09 baseline:** branch `v3.0.0`, HEAD `c4df78f`, existing working tree preserved. The previously interrupted four-file API command passed **16/16, exit 0**. Loan/card keyed creation tests exercise concurrent same-key POSTs through the browser adapter, mismatched payloads, retry after rejected mandatory audit writes, distinct intents and audit count. Both original P0 regressions passed again.
- **10–11:** expense creation consumes its receipt in the same transaction as expense, shares and audit. Added versioned rule editing through the existing effective-dated API, preserved prior shares, read frozen periods as read-only. A second isolated run of financial-wire, household-authz and three-month-acceptance passed **16/16, exit 0**. Later stable ordering and changed-result pagination checks require candidate rerun.
- **13:** foreground update polling also listens for focus. Added a user-controlled deferral/open-form component regression.
- **14:** live restore now validates recorded checksums, SQLite integrity, foreign keys and migration compatibility on a staging copy before any replacement. Full admission/drain coordination and production rehearsal remain open. Prefer the tested stopped-copy operator flow for acceptance.
- **15:** tightened current authorization and intent checks for additional replay paths; no reproduction details in the register. Current full API and frontend phase-boundary runs in progress.
- **Next:** verify recent writes; continue real-mode parity and targeted release gates. No household access or schema migration.

### Current phase-boundary evidence

- Full web/shared: first 138/140 exit 1 (About heading assertion and a timing-sensitive portrait test). Updated the heading assertion for the intended UI and confirmed the portrait test in isolation. After corrections and new refinancing coverage, **141/141 exit 0**. This run predates workspace-request cancellation.
- API: first 102/104 exit 1 because two authorization unit stubs did not expose the transaction-aware client. Corrected the stubs without changing the assertions. Second run was **102/104 exit 1**, with one migration timeout under parallel load and one static test whose revised CSP assertion was loaded after the old app factory had already been cached by the running suite. Verify both on a fresh, isolated run. Do not claim the full API gate passed.
- Backup/import and financial-wire focused run **13/13 exit 0** after adding staged restore validation. Real refinancing uses server preview, explicit confirmation and an unchanged retry key. Opt-in old-loan closure independently rechecks principal. Other financial parity and recovery coordination remain in progress.
- Built the remediation frontend (606.08 kB JS before compression; Vite large-chunk warning), both typechecks, scoped ESLint and API build/OpenAPI generation passed. Backend benchmark in the API phase run: simulated 36-month report ~58 ms, dashboard p95 ~47 ms, 30 mixed requests with zero errors. These measurements do not justify immediate database redesign or speculative tuning.
- Browser acceptance is restricted to synthetic fixtures. Local Chromium is available, WebKit and Docker are not. Deployment/Portainer procedure is described in the [Docker guide](../deployment/docker.md). Scan and actual device/ingress validation remain separate mandatory gates.

**2026-12-25 continuation:** Fresh static/migration/PD regression passed 8 tests; the browser in that combined batch first failed because the random fixture origin was not in the allow-list. Retested Chromium at the checked-free isolated port 3009 with an explicit fixture origin: **1/1 exit 0**, real login, seven dashboard widths without horizontal overflow, and household account-status legend. This is not the whole cross-language/theme or financial workflow matrix. Kept a documented opt-in test; it skips when `KOST_PLAYWRIGHT_PATH` is absent. Fixed its CommonJS typecheck issue before the integrated gate. Guarded real registration drafts on dismissal/unload and cancelled superseded workspace reads.

Registry audit resumed with authorized network access and reported two high findings in the unchanged Prisma tooling dependency chain (exit 1). Existing exposure and upgrade constraints are recorded in [dependency advisory assessment](../backend/dependency-advisory-assessment.md#3-prisma-dependency-security-prisma6193--prismaclient6193). No lockfile override, container, ingress, image scan or physical device result is claimed. Blanketing those failures as “tests passed” would be incorrect.

### Phase 17 reassessment

| Finding | Disposition and reason |
|---|---|
| 06-03 | Defer bundle splitting until a slow-phone profile identifies a meaningful cold-path target. The web payload is about 188 kB gzipped, while the existing Vite size warning is based on the larger uncompressed chunk. |
| 06-04 | Superseded workspace fan-outs now abort instead of applying stale results. Keep broader caching/revalidation changes deferred until they can be measured and safely keyed to authorization, period and mutation generation. |
| 06-05 | Keep new indexes and SQL refactoring deferred. A 36-month report completed in roughly 30–58 ms and mixed requests produced no errors in the synthetic phase runs. Use a representative host and query plan before changing storage strategy. |
| 06-06 | Keep ingress resource compression pending a real deployment trace; Vite build ratios are not evidence of actual proxy negotiation or serving headers. |
| 10-06 | Keep quality-gate cost optimization deferred; the runtime and verification gates are not yet stable enough to justify caching or dropping checks. |

### Integrated verification checkpoint

Sequential run from `app/`: `pnpm.cmd typecheck`, `pnpm.cmd api:typecheck`, `pnpm.cmd exec eslint apps/web packages apps/api/src apps/api/test`, `pnpm.cmd test --maxWorkers=2 --minWorkers=1 --testTimeout=30000 --reporter=dot` (**141 passed, exit 0**), `pnpm.cmd api:test --testTimeout=60000 --reporter=dot` (**104 passed, 1 opt-in browser skip, exit 0**), `pnpm.cmd build`, and OpenAPI generation with an isolated unused database URL (140 paths) all completed. The migration timeout and static-header snapshot failure from the preceding run did not recur. No final integrated gate is claimed for modifications after this run.

**Recovery follow-up:** the restore command now closes in-process API/job admission, drains active operations or times out without replacing the database, and renames a flushed staging copy instead of overwriting the live file in place. Offline CLI still requires stopped service. Re-run targeted maintenance-admission, backup/import, static, browser and financial-wire tests, then apply the fully integrated final release gate. Cross-process volume fencing is an operator deployment requirement; interrupted replacement and upload consistency require external rehearsal.

### Financial write inventory (phase 10)

In this candidate, the financial entry points below join a Prisma transaction, including required audit writes. This does not make every operation safe to repeat after an uncertain response.

| Operation family | Scope and concurrency | Retry / recovery |
|---|---|---|
| Expense creation, update and cancellation | Group write authorization; period checks and recorded version on update/cancel; keyed creation with atomic shares and audit. | Reuse the original create intent; reload and review on a version conflict. |
| Expense payment, contribution and reversal | Group and payer scope; installment principal, payment, optional linked contribution and reversal remain atomic. Existing reversal and immutable period restrictions still apply. | Keyed submission or identity of the original payment. Recheck the outcome before repeating a reversal. Standalone contribution reversal parity still requires review. |
| Loan, private loan, and credit card | Group or participant ownership/grants; version checks for metadata edits and serialized transaction-local principal. Financial term changes use separate events rather than metadata patch. | Keyed standard loan/card creation and supported repayments. Older unkeyed write clients, card invoice creation and private loan creation require outcome review, not blind retries. |
| Refinancing | Target and linked loan scope, exact server allocation, explicit opt-in closure with balance rechecked; all resulting loans, rules and audit commit together. | Canonical preview inputs and fixed intent key in the editor. New preview after a known balance conflict. Uncertain retries use the same reviewed request. |
| Settlement, salary, rule and historical period | Group or private scope, existing reauthentication and period rules. Settlement and correction commands use durable identities; salary recalculation and versioned rules are transaction-aware. Checklist fingerprint prevents stale acknowledgement. | Reopen or correct with existing approved commands only. Do not retry salary/rule/closure blindly; independent fault injection and active-vs-closed races remain release tests. |

Baseline 2026-12-24: v3.0.0 at c4df78feee72e30391af3c2b8b646e7ed34dc831; 27 tracked modifications and 19 untracked files before remediation. Preserve the UI, lifecycle and local recovery work. Ordinary managed API/web 3001/5173 are off limits. Use test/test-app.ts disposable file databases and ephemeral loopback ports. No commits, push, installation upgrade or publication.

## Phase 01 — in progress

Start: real adapter → Nest → Prisma contract tests, then versioned loan/card metadata and serialized repayments. [Task register](TECHNICAL_IMPLEMENTATION_PLAN.md) and [manual gates](RELEASE_READINESS.md). No migration planned. Ordinary household configuration and data must not be used by tests.

## 01 — CONTRACT baseline, WRITE-05-06, BAL-05-07, VERIFY-01

Added app/apps/api/test/financial-wire.spec.ts. Red run: 3/3 failed on existing ID saves and 8000 vs 7000 with real SQLite. Fixed a Prisma getter binding issue in initial implementation, and asserted audit events by payment IDs (not parent loan ID). From app/apps/api: pnpm.cmd exec vitest run test/financial-wire.spec.ts test/pd-financial-regression.spec.ts test/api-and-lifecycle-integrity.spec.ts test/cli-verify-db.spec.ts --reporter=dot → 12/12 exit 0, including actual HTTP adapter edit/stale/unknown tests, parallel repayments, replay, audit failure rollback and read-only aggregate checks. No migration: existing idempotency records carry references only. P0 evidence pending final gate and extended debt-history checks.
Changed loans service/controller/DTO, Prisma service, audit/security/authorization/allocation service client binding, common/financial-intent.ts, cli/verify-db.ts (--financial on copies), contracts, App and real-adapter. Loan metadata may be edited, principal/terms require recorded commands. Do not infer corruption from opening adjustments. Next: READ response/paging/date, WRITE memberships and payer. Keep tests isolated.

## Follow-up checkpoint — 2026-12-24

**Release remains NOT READY.** The task register links every audit finding and records the latest disposition. Do not upgrade an installation from this unfinished tree. No migrations were added or applied to the household.

| Phase | Delivered | Still open |
|---|---|---|
| 01 | Both P0 regressions pass through real HTTP, the adapter (for edits), Prisma and file-backed SQLite. Read-only verifier recognizes an injected imbalance without changing the record. | Re-run final regressions after the keyed creation extension; add installment/history checks and do not infer duplicate real records. |
| 02 | Correct expense shares, reversals, cancellation and version. Real adapter follows page metadata; 202 expenses round-trip. Reject unsafe money conversions. Use household date for shared forms/repayments. Group membership edits persist atomically; stale version is rejected. Carry explicit payer and use server peer debt in real mode. | Required/optional response semantics in remaining views; authoritative loan schedules, refinance and other approved workflow parity. Real refinance is explicitly unavailable rather than submitting a normal loan. Existing allocation-rule edits refuse creation but still need an effective-dated editor. |
| 03 | Shared transaction for key financial writes, recalculation, period changes and mandatory audit. Scoped payload receipts for core posting; existing write authorization still applies. Checklist fingerprint guards stale confirmation; failure to load blocks close. Scheduled automatic payment read/write now shares a transaction. | Complete command coverage, lifecycle of ambiguous writes across sessions, legacy checklist API compatibility, targeted races/rollback for all paths, carry-forward validation and auto-pay loan principal behavior. |
| 04 | Root render recovery, request and response-body deadlines, malformed success handling, stale workspace response guard and duplicate-submit guard in ordinary saving. Distinguish saved-but-reload-failed. | Localized persistent form errors, route-specific recovery, broader draft/abort handling and browser coverage. |
| 05 | Asset 404/MIME/cache policy and HTTP test; distinct build IDs with unchanged hashed assets stable; build notice, manual reload/deferral, entry-load fallback and sanitized About diagnostics. No service worker. | Frontend/backend compatibility contract, mixed-generation rollout, tab coordination, actual reverse proxy and installed iPhone. |
| 06 | Container pre-migration verification and recovery staging, bounded logs, offline CLI stages and validates copies before swapping files, independent verification of original on rejected input. | Live API restore coordination, scheduled backups, remote recovery/durability, private security and supply-chain assurance, Docker/Portainer runtime tests. |
| 07 | Less silent truncation, no speculative optimizations. | Deferred tuning until representative measurements; record baseline on final data shape. |
| 08 | CI path filters cover deployment/scripts; disposable integrated-image smoke job added. Local OpenAPI regenerated (140 paths). | CI execution, container and full backend/web release suites on the exact candidate, browser matrix, physical iPhone, Portainer and owner acceptance. |

### Evidence and continuation

- From `app/apps/api`: `pnpm.cmd exec vitest run test/financial-wire.spec.ts --reporter=dot` → **7/7, exit 0**. Covers stable IDs, stale or missing edit, group membership, 202 expense rows, reversal/allocation, changed checklist, offline restore on stopped copy, repayment concurrency/replay/audit rollback. The injected audit insert failure is expected. The subsequent create-intent extension was not exercised in this run.
- Earlier boundary batches: **20 API, 16 API, 41 web**, exit 0, not additive; they cover overlapping code. Two earlier frontend failures were unrealistic reconciliation responses in mocks, corrected to match the API; the 41-test rerun passed. The broader four-file API rerun after checklist changes was not executed because automatic approval review reached its usage limit. Do not count it as a test failure or a pass.
- API and frontend typechecks, scoped ESLint, production builds, OpenAPI generation passed on the checked snapshot. Consecutive unchanged builds had different build IDs and stable asset names. Bundle size warning remains. Rerun affected tests/build gates after subsequent edits. No browser/device or Docker runtime acceptance in this remediation session.
- Implementation: API transaction context, loan/expense/payment/period/salary/group/notification services, loan DTO/controller, financial intent helper, database verifier, static handler, offline restore and pre-migrate CLI; frontend command transport, App, close modal, render boundary/update notice, Vite and startup HTML; Compose, container entrypoint, CI and documentation. See [write-boundary ADR](../architecture/decisions/0003-financial-write-boundary.md) and `git status --short` for the pre-existing and new files. No temporary servers are retained from tests.
- **Exact next action:** in `app/apps/api`, rerun `pnpm.cmd exec vitest run test/financial-wire.spec.ts test/static-delivery.spec.ts test/cli-verify-db.spec.ts test/pd-financial-regression.spec.ts --reporter=dot` once approval capacity permits. Add and verify same-intent create contract tests for loan/card. Then take the remaining Phase 02/03 tasks in the plan before release sign-off. The test harness uses disposable file databases and loopback ports; never use the actual configuration/database.

Final local non-escalated checks after the keyed creation changes: from `app/`, `pnpm.cmd typecheck`, `pnpm.cmd api:typecheck`, `pnpm.cmd exec eslint apps/web packages apps/api/src apps/api/test`, and `pnpm.cmd api:build` all returned **0**. Git diff whitespace check also returned **0**. No check requires touching the ordinary servers.

### Eventual owner-only local application

Superseded by [the local upgrade procedure](../deployment/local-upgrade.md). Nothing has been applied.

## Debts across closed months (BAL-05-22), 2026-12-26

Reproduced first: an open debt of 500 was gone in the next month, and settling it showed the receiver owing 500 back. Debts are now read from the records up to the month shown. No schema change, and stored period revisions are untouched. Two expectations in the correction tests described the defect and were updated to the ledger result.

**After upgrading, debts that were never recorded as settled reappear in the open month.** Where money was in fact handed over, record a settlement for it.

A related gap in the corrections added earlier: a corrected payment changed balances and loan principal but not what the bill showed as paid, or the principal and status worked out for later payments. Bills, the closing checklist, reports, reminders and automatic payment now count the corrected amount; recorded payment rows are unchanged.

## Payments for closed months (PD-17), 2026-12-26

A closed month's bill can be paid from its detail view; the dialog states the month it will be booked in. One column was added (`expense_payments.accounting_period_key`, migration `20261226000000_payment_accounting_period`), so an earlier application version needs the backup taken before the upgrade. Seven API scenarios on a migrated SQLite database and one web scenario.

Choices to check: the amount is limited to what is still owed, so a bill cannot be paid twice; the right needed is that of correcting a closed month; a settlement pending at closing moves to the month it is confirmed in; a debt between two people is one running balance, so a later settlement does not point at one closed month.

## Session expiry (PD-15), 2026-12-26

A refused session no longer signs the app out. The sign-in screen covers it, the workspace stays mounted but hidden and inert, and typed values exist only in that tab's memory. After sign-in the draft returns only if the user, participant and household are the same and no role, administrator right or group has gone; otherwise it is discarded with a notice. Nothing is sent again by itself. A record changed in the meantime reaches the existing conflict comparison, and a save refused for lack of a session keeps its operation identity. Signing out, giving up the draft, or signing out in another tab discards it. Browser storage holds only a marker (`signed-in` or `signed-out` with a time) that tells other tabs.

Found by the new tests: after a different person signed in, a fast reload could leave the previous person's open form on screen. The workspace is now remounted on every discard.

Limits: a draft does not survive closing or reloading the tab, which still warns. A chosen file in an upload field is kept like other input but was not tested.

Real browser: the opt-in [Chromium check](../../app/apps/api/test/browser-remediation.spec.ts) revokes the session under an open form at 375 px, signs in again, saves once, and checks sign-out across two tabs and the encryption controls. Passed on the built application with a synthetic database.

## Backup encryption (PD-16), 2026-12-26

One column (`household_settings.backup_encryption_enabled`, migration `20261226010000_backup_encryption_setting`, default off; setup turns it on). New files are `KOSTENC2`; password files and plaintext backups stay restorable. All backup writers go through one staged, rename-to-publish routine. `kost-local.ps1` generates the key for a new local installation and removes backup key lines from the configuration copies it puts in backup folders.

Choices to check: an upgraded installation stays unencrypted until an administrator turns it on; the local upgrade recovery set stays unencrypted so that rollback works without the newer code; a new installation without the key has no backups until it is set, and says so.

## Rollback target after many commits, 2026-12-26

The upgrade tool looked for the rollback commit only among the last 80 and fell back to the current code. Once the matching commit was 85 back, an upgrade would have recorded a target that cannot read the restored database. It now takes the commit just before the next migration was added, verifies it, and refuses to upgrade when there is none; rollback re-checks the commit a recovery set names. Found by the synthetic harness, which failed and then passed all seven scenarios.

## Pre-push checks and acceptance preparation, 2026-12-26

- Push approved by the owner and not yet performed at this point. No CI result exists for this candidate.
- Remote `origin/v3.0.0` at `379d8e3`, local branch ahead only, no merge commits or tags. The push can start only the v3.0.0 workflow, which publishes and deploys nothing; the older workflow on `main` and on the other remote branch does not trigger on `v3.0.0`.
- Outgoing history: no database, archive, binary or local environment file; neither secret value in the local API environment file occurs in it; the 64-digit and address matches are fixtures and placeholders.
- Recovery copies: `Protect-PrivateDirectory` run on synthetic folders leaves only the current user and SYSTEM, inherited by copied files; the two existing sets on this computer have the same rules (names and permissions read, nothing else). `9f1de34` makes the upgrade stop when the rules cannot be applied; the synthetic suite passed all 8 scenarios.
- The loan check, key and cleanup commands in [local upgrade](../deployment/local-upgrade.md) ran as written in Windows PowerShell 5.1 on synthetic files.
- The Docker smoke procedure ended with `down -v` under the default project name; it now uses a separate name and stops if a `kost-app` container exists. It has still never been run.
- The 13 implemented packages are reconciled against their remaining checks in the [manual acceptance checklist](../testing/manual-acceptance.md#unfinished-work-packages). None becomes Verified from this work; counts are unchanged.

## Privacy rewrite before the first push, 2026-12-26

- The earlier pre-push scan did not look for personal details. A review found some copied into test fixtures, examples and notes. With the owner's approval the unpublished commits were replayed with fictional data, after one new commit that changes the same kinds of detail in files already published. Published history was not modified.
- Commit IDs in this and other records were updated. Results recorded against a commit were produced before the rewrite, on code that differs only in fictional data and the external host lookup.
- New results on `9890b49`, from a clean export: API 228 passed including the three Chromium tests; web and shared 258; both typechecks, ESLint and both builds; OpenAPI regenerated with no difference; `pnpm audit --prod` clean. From the repository: upgrade and rollback suite 8 of 8, and host lookup checked in Windows PowerShell 5.1.
- Rescan of everything the push would send: no replaced detail, secret, database, archive or environment file, and no name or amount that matches the installation's recovery copy (opened read-only).

## First CI run of the candidate, 2026-12-26

`v3.0.0` pushed as a fast-forward from `379d8e3` to `07bef46`; no merge, tag, release or deployment. CI [run 51913019459](https://github.com/OnlyDrey/Kost/actions/runs/51913019459) on `07bef46` passed on the first attempt:

| Job | Covers | Result |
|---|---|---|
| `checks` | frozen install, both typechecks, ESLint, web/shared and API suites, both builds, API description comparison | Passed |
| `dependency-audit` | production lockfile, high severity and above | Passed |
| `windows-upgrade-recovery` | 8 synthetic upgrade, failure and rollback scenarios | Passed |
| `container-smoke` | AMD64 image build, readiness, non-root, static files, restart | Passed |

Test counts are not quoted from CI because its logs need a signed-in session. The browser tests do not run there. Each job reports a warning that its actions target the deprecated Node.js 20. No work package becomes Verified from this run; counts are unchanged.

## Remaining release work, 2026-12-26

Plan status after this pass: 30 of 44 verified (DEL-03-01, UPDATE-02-04, CIOPS-10-04 and OPS-07-08 added), 13 implemented, 1 blocked. CONTAINER-07-07 moved from blocked, DEVICE-10-03 from in progress and PUBLISH-10-05 from planned to implemented, because CI now exercises what could not be run on this host.

- **Found by the new checks and fixed:** unreadable muted text and missing accessible names; two-factor codes accepted twice; fixable high and critical findings from the package managers in the image; a ready answer without the web app or with an unfinished migration.
- **Found while reviewing acceptance lines and fixed:** restore ignored the saved images (now verified against checksums and restored); the local upgrade guide did not list the newest migration.
- **Contract check:** renaming the expense list's `allocations` field made `financial-wire.spec.ts` fail; the source was restored.
- **Image:** `perl-base` removed (ADR 0005). The running server's memory map shows no library from util-linux, ACL, ncurses or system SQLite.
- **Not done, needs the owner:** see the [manual acceptance checklist](../testing/manual-acceptance.md).

## Decisions O1 to O5, 2026-12-26

| Decision | Commits | Outcome |
|---|---|---|
| O2 job failures | `9c13c18` | Administrator warnings, state and last success; readiness unchanged |
| O3 Windows logs | `11d632b`, `4efe0bd` | Rotation 10 MB, five files, 30 days; log folder limited to the account and the system |
| O4 complete backups | `a64778f`, `7d7d937` | Images in every ordinary backup, one bundle for download and restore; recovery copies unchanged |
| O1 image findings | `910d361`, `92855e8`, `2fd8cd9` | All 61 assessed, options measured with a temporary CI step that has been removed. Open: owner's choice |
| O5 readings | `9c96b39` | Listed in full in the checklist with O6. Open: owner's answers |

- CI: [run 51948548064](https://github.com/OnlyDrey/Kost/actions/runs/51948548064) on `11d632b` passed all six jobs. [Run 51950151992](https://github.com/OnlyDrey/Kost/actions/runs/51950151992) on `92855e8` passed 119 container checks but its temporary measurement step failed to build the trial image. [Run 51952936492](https://github.com/OnlyDrey/Kost/actions/runs/51952936492) on `2fd8cd9` passed all six jobs.
- Image trial (not the candidate): removing the unused packages left 19 of 61 High findings; the server became ready and the `kost` command worked. Base images alone: distroless Node 24 had 11, Alpine Node 24 had 1 without a fix and 31 with one.
- Plan status: 33 of 44 verified (RESTORE-07-06, OPS-09-04 and OPS-09-05 added), 10 implemented, 1 blocked, 5 deferred, 1 not applicable. Release remains **NOT READY**.

