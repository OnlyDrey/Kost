# Kost v3.0.0 technical readiness audit

This is the historical evidence snapshot. For live remediation status and test boundaries, see the [implementation plan](TECHNICAL_IMPLEMENTATION_PLAN.md) and [progress record](TECHNICAL_IMPLEMENTATION_PROGRESS.md).

**Decision: NOT READY · 24 December 2026 · local candidate, not a release certification**

[Prioritized backlog and roadmap](TECHNICAL_BACKLOG.md) · [Release gates](RELEASE_READINESS.md) · [Product acceptance criteria](../testing/acceptance-criteria.md)

## Executive assessment

The strongest evidence is for domain arithmetic, authentication, isolated API scenarios and local recovery. The weakest link is the transition between the real UI and the API. A successful component test or database transaction is not enough if an edit becomes a creation, a reversal is ignored on reload, or two transactions commit calculations based on the same prior balance.

**Block release first on 05-06 and 05-07.** Existing-loan/card saves select creation contracts. A controlled interleaving of two private repayments demonstrated an inconsistent ledger. These are confirmed defects in the tested paths, not reports of corruption of a real household. Preserve all existing history; any assessment or repair of real records requires a separate authorized, backed-up reconciliation. Do not infer duplicates from similar amounts alone.

Next close response mapping, posting, date, close-period and recovery gaps. In parallel prove artifact consistency and build an executable release gate. Do not treat successful local upgrade exercises as evidence that a Portainer redeploy performs a backup. No cluster, external telemetry or offline transaction queue is needed.

## Scope, method and evidence limits

- Snapshot: branch `v3.0.0`, HEAD `c4df78feee72e30391af3c2b8b646e7ed34dc831`, version `3.0.0-alpha.1`. Before this audit: 27 modified tracked files, 16 nonignored untracked files. Reviewed the working copies, not just HEAD, including account management, UI-009/011/012, CLI verification and recovery scripts. The commit alone cannot reproduce this tree.
- Baseline: [requirements](../requirements/non-functional-requirements.md), [business rules](../requirements/business-rules.md), [approved PD-01–14](../backend/owner-decisions-br-open.md#L9), [decision register](../requirements/decision-register.md#L31), [architecture](../architecture/decisions/0002-backend-isolation-and-persistence.md), [delivery sequence](implementation-plan.md#L18), [test strategy](../testing/test-strategy.md#L14), [existing validation](../backend/verification-report.md), [deployment procedure](../backend/docker-validation-procedure.md#L3) and [handover](HANDOVER.md#L5). The existing integration and backend reports cover narrower or older milestones. This report does not replace them or approve scope changes.
- One row = one independently assessable control or related behavior, not one keyword or endpoint. IDs use the TECH number and item, e.g. **05-06** is TECH-005 item 06. A row can be PARTIAL even when a specific failure is confirmed. Related symptoms share one backlog entry. Roll-up rows are not additional assessments.
- **IMPLEMENTED** means sufficient evidence for the named scope only. **PARTIAL** means a path exists but is incomplete. **MISSING** means no corresponding mechanism found in the reviewed implementation. **NOT APPLICABLE** means outside the current architecture. **UNVERIFIED** means evidence is insufficient, not a failed test.
- Verification is independent: **Runtime verified** = observed behavior of the specified probe, not necessarily an entire deployment. **Automated test verified** = inspected tests plus earlier reported passing runs for that scope. **Static code inspection** = traced current code/configuration without exercising that path. **Documentation only** cannot establish implementation. **Not verified** covers unavailable environments or external processes. No pass inferred merely from installed packages or a file name.
- **Confirmed defect** includes a deterministic contract mismatch or missing required step; possible consequences are not asserted incidents. **Risk** is a plausible failure needing verification. **Verification gap** requires new evidence. **Improvement** is optional. Each finding below gives the basis, impact, recommendation and acceptance test. Join by ID to the backlog for priority, effort, dependency, migration and target; the package table defines delivery order.
- Security scope is a defensive review against OWASP themes (access control, identification, input/output, configuration, dependency assurance, integrity and logging), not a penetration test, blanket security attestation or current advisory scan. Keep sensitive reproduction details, control exceptions and traces private. No secrets, protected records or device identifiers are needed in these documents.
- No changes to application code, settings, dependencies, services or household records. No migrations, release actions, broad test run, live container, attack traffic or physical device testing. Existing generated artifacts were inspected, not rebuilt; they have no reliable source-to-build identity. Prior test numbers describe different snapshots. A new clean release run is required.

## Architecture and evidence from this audit

React/TypeScript with Vite, shared UI/domain/contracts and an explicit mock/real split ([mode selection](../../app/apps/web/src/api/config.ts#L4)). The real adapter hydrates a workspace and translates generic save commands to REST. NestJS modules, Prisma and a file-backed single-instance SQLite database own persisted state. The Windows manager starts Vite with a same-origin API proxy. The integrated production image instead serves the built web directory from Nest/Express, with migrations at startup and persistent data/backup mounts. Portainer consumes a prebuilt image. The two delivery paths are not interchangeable.

### Targeted probes

| Probe | Method and result | What it does not prove |
|---|---|---|
| H — headers and build | Used an ephemeral loopback Nest application with an empty module and existing compiled `configureApp` pointed at existing web dist; no database. GET then If-None-Match revalidation: root and manifest 200 no-cache → 304; hashed JS/CSS 200 public max-age=86400 → 304. Both nonexistent JS and CSS returned **200 text/html**. API miss was 404 no-store. Sampled direct dev root, manifest, main TSX and CSS module: 200 no-cache → 304. Dev health returned 200 no-store. No authentication or financial requests. | No TLS edge, live Docker or iPhone. ETag revalidation is not a guarantee an open tab checks for a new document. |
| H — artifact | Built HTML lines 44–45 reference `index-CGkYuM1b.js` (592,472 bytes) and `index-yVAxLnCL.css` (132,013 bytes). The earlier CSS-only styling change in this session changed the CSS name from `index-GZ2iDbJx.css` while that JS name stayed fixed. A previous JS change also changed its URL. | Not a unique release ID, real network transfer size, or device performance benchmark. |
| C — commands | Transpiled working-copy adapter and HTTP client in memory, intercepted fetch locally and checked emitted JSON with compiled DTOs through Nest ValidationPipe (transform, whitelist, reject unknown fields). Existing-ID loan and card saves emitted POST to collection creates, both accepted by create DTOs. Cancellation rejected for missing integer version. Membership edit emitted only name/version. Identical payment intent submitted twice generated different keys. Decimal string 9007199254740993 becomes 9007199254740992 via JS Number. | No HTTP requests, authorizations or inserts on a real server. Wire shape and conversion are confirmed; persisted consequences require integration tests. |
| F — response | Used the compiled expense decorator and BigInt serializer with synthetic state, then fed the serialized item into real workspace hydration through intercepted responses. CANCELLED, valid paid 0, one reversed payment, assigned share 5000 became cancelled=false, reversed=false, share=0. A two-page envelope triggered only one expense GET; 26 requests total for this sparse fixture. | No production data. Fan-out depends on the user, groups, permissions and available endpoints. |
| L — balance | Called the compiled private repayment service twice concurrently against an in-memory SQLite harness. Reads took the same initial value; minimal repository delegates executed the service's write sets in serialized SQLite transactions. Authorization and audit were test doubles. Opening 10000, accepted payments 1000 and 2000, two rows summing 3000, version advanced twice, **remaining 8000 instead of 7000**. | Demonstrates stale absolute assignment under a valid ordering, not a measured reproduction frequency. Not the full Prisma driver, HTTP stack or a file-backed contention test. |

The current [handover](HANDOVER.md#L45) recorded 91 backend tests passing in a prior full Vitest summary, but a filtered PowerShell wrapper returned 1. Earlier web/shared 128/128; later targeted 20 API, 17 web and [83 identity/navigation tests](HANDOVER.md#L9) overlap, as do the last six lifecycle cases. They are **not additive** and not a green candidate run. Prior seven synthetic recovery scenarios were completed across runs. Docker CLI and local WebKit executable were unavailable. No CI run for this exact working tree was established.

### Reading the register

Paths are relative to repository root and link to the first cited line. Comma-separated numbers are additional source lines. Local dist is an ignored observation, not a source dependency.

`A` = `app/apps/api/src` · `M` = `app/apps/api/src/modules` · `T` = `app/apps/api/test` · `DB` = `app/apps/api/prisma/schema.prisma` · `W` = `app/apps/web/src` · `Web` = `app/apps/web` · `App` = `app/apps/web/src/App.tsx` · `HTTP` = `app/apps/web/src/api/http-client.ts` · `Adapter` = `app/apps/web/src/api/real-adapter.ts` · `Domain` = `app/packages/domain/src/index.ts` · `S` = `scripts/kost-local.ps1` · `HO` = `docs/development/HANDOVER.md` · `Docker` = `app/apps/api/Dockerfile` · `Compose` = `deploy/docker-compose.yml` · `Entry` = `app/apps/api/docker-entrypoint.sh` · `CI` = `.github/workflows/frontend.yml`

## Results by work package

| Area | Overall | Implemented | Partial | Missing | Not applicable | Unverified | P0 | P1 | P2 | P3 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| TECH-001 Frontend asset and cache management | PARTIAL | 2 | 2 | 0 | 0 | 1 | 0 | 2 | 1 | 0 |
| TECH-002 PWA update lifecycle | PARTIAL | 1 | 0 | 2 | 2 | 0 | 0 | 1 | 0 | 1 |
| TECH-003 Build versioning and diagnostics | PARTIAL | 0 | 2 | 0 | 0 | 0 | 0 | 1 | 1 | 0 |
| TECH-004 Application resilience and error recovery | PARTIAL | 1 | 3 | 1 | 0 | 0 | 0 | 4 | 0 | 0 |
| TECH-005 Data integrity and concurrent operations | PARTIAL | 5 | 14 | 0 | 0 | 0 | 2 | 12 | 0 | 0 |
| TECH-006 Performance | PARTIAL | 2 | 3 | 0 | 0 | 1 | 0 | 0 | 4 | 0 |
| TECH-007 Docker and production operations | PARTIAL | 3 | 4 | 0 | 1 | 1 | 0 | 4 | 1 | 0 |
| TECH-008 Security hardening | PARTIAL | 4 | 1 | 0 | 0 | 1 | 0 | 2 | 0 | 0 |
| TECH-009 Observability and logging | PARTIAL | 2 | 3 | 0 | 0 | 0 | 0 | 3 | 0 | 0 |
| TECH-010 CI/CD quality gates | PARTIAL | 1 | 3 | 2 | 0 | 0 | 0 | 4 | 0 | 1 |
| **Total** | **68 controls** | 21 | 35 | 5 | 3 | 4 | 2 | 33 | 7 | 2 |

**44 findings**: 13 confirmed defects, 18 risks, 6 verification gaps, 7 improvements. The 21 implemented and three non-applicable controls have no finding. Priority is independent of effort. P0 concerns confirmed financial integrity failures. P1 includes mandatory evidence gaps, not presumed incidents.

## TECH-001 — Frontend asset and cache management

### 01-01 Production entry points

**IMPLEMENTED** · Runtime verified

Static wrapper serves content-named JS/CSS, local fonts and standalone manifest. Vite defaults, not an explicit naming guarantee; two prior builds changed both entry hashes. [`Web/index.html:41`](../../app/apps/web/index.html#L41); [`Web/vite.config.ts:11`](../../app/apps/web/vite.config.ts#L11); [`A/app.factory.ts:102`](../../app/apps/api/src/app.factory.ts#L102); probe H. HTML and manifest revalidate; current assets have validators.

### 01-02 Development freshness

**IMPLEMENTED** · Runtime verified

Vite source modules including transformed CSS and manifest revalidated locally. [`S:483,628,667,1909`](../../scripts/kost-local.ps1#L483) starts, probes and restarts real-mode Vite plus API; upgrade calls it after verification ([`S:1530`](../../scripts/kost-local.ps1#L1530)). No need to clear browser data, force dependency reoptimization or add request nonces. H tests requests, not suspended clients.

### 01-03 Removed bundle fallback

**PARTIAL** · Runtime verified · Confirmed defect · **P1** · S · DEL

[`A/app.factory.ts:108,118`](../../app/apps/api/src/app.factory.ts#L108) sends the SPA shell for non-API misses. H returned 200 HTML even for absent JS and CSS.

- **Impact:** A stale page receives the wrong MIME type and may never boot.
- **Action:** Limit fallback to document navigation, return true asset 404s with short/no negative caching; publish complete generations and retain the previous one for a bounded window.
- **Verify:** Load old HTML during rollout, remove old file, assert correct MIME/404 and successful bounded recovery.

### 01-04 Static cache tiers

**PARTIAL** · Runtime verified · Improvement · **P2** · S · DEL

[`A/app.factory.ts:108`](../../app/apps/api/src/app.factory.ts#L108); `Web/dist/index.html:44`. One-day public max-age covers hashed bundles and stable icon names; no immutable flag. H saw ETag/304.

- **Impact:** Repeat transfers or long-lived old icons; this alone does not explain the phone.
- **Action:** Long immutable lifetime only for content-addressed assets. Revalidate stable public names or version them. Keep entry and metadata revalidation.
- **Verify:** CSS-only/JS-only rebuild, unchanged asset reuse, icon change and conditional fetch through proxy.

### 01-05 End-to-end cache coherence

**UNVERIFIED** · Not verified · Verification gap · **P1** · S · DEVICE

[`Web/vite.config.ts:13`](../../app/apps/web/vite.config.ts#L13); [`deploy/docker-compose.yml:22`](../../deploy/docker-compose.yml#L22); [`docs/deployment/docker.md:29`](../../docs/deployment/docker.md#L29). iPhone symptom reported; no trace, proxy config or old response bodies.

- **Impact:** Mixed generations cannot be ruled in or out.
- **Action:** Trace origin, edge, warm tab and Home Screen separately. Check Age, Vary, validators, MIME and loaded generation; fix only the failing tier.
- **Verify:** Two upgrades and a rollback on the actual proxy/device; unchanged storage, no routine cache reset.


## TECH-002 — PWA update lifecycle

### 02-01 Install shell

**IMPLEMENTED** · Static code inspection

[`Web/index.html:10,41`](../../app/apps/web/index.html#L10); [`Web/public/manifest.webmanifest:5`](../../app/apps/web/public/manifest.webmanifest#L5). Standalone start, scope and icons exist. This is not evidence of install acceptance or offline data support.

### 02-02 Worker-specific lifecycle today

**NOT APPLICABLE** · Static code inspection

[`W/main.tsx:1`](../../app/apps/web/src/main.tsx#L1); [`Web/vite.config.ts:11`](../../app/apps/web/vite.config.ts#L11); [`Web/public/manifest.webmanifest:1`](../../app/apps/web/public/manifest.webmanifest#L1). No application worker registration, generated worker or Cache Storage strategy found in current web source, public assets or build. Waiting/active transitions, worker script caching, precache versioning, worker navigation routing and worker cleanup therefore have no current object. A historical registration on a device is unknown.

### 02-03 Authenticated offline finance

**NOT APPLICABLE** · Static code inspection

[`docs/requirements/non-functional-requirements.md:8`](../../docs/requirements/non-functional-requirements.md#L8); [`A/app.factory.ts:32`](../../app/apps/api/src/app.factory.ts#L32). Production financial operations require network. Do not persist authenticated responses, queue financial writes or equate an offline shell with account access.

### 02-04 Coordinated update and stale-client recovery

**MISSING** · Static code inspection · Risk · **P1** · M · UPDATE

[`W/main.tsx:1`](../../app/apps/web/src/main.tsx#L1); [`App:478,518,1051`](../../app/apps/web/src/App.tsx#L478); [`HTTP:76`](../../app/apps/web/src/api/http-client.ts#L76). No deployed generation comparison, preload/startup recovery, dirty-state coordination or controlled reload found.

- **Impact:** Old tabs can execute incompatible commands or lose drafts during upgrades.
- **Action:** Implement the worker-free update protocol below; handle missing entry scripts outside React, not only lazy chunk errors.
- **Verify:** Warm/cold, offline and reconnect, two tabs with one dirty, pending save, failed reload, rollback and preserved login/preferences.

### 02-05 Disconnected shell experience

**MISSING** · Static code inspection · Improvement · **P3** · S · LATER

[`App:555,588`](../../app/apps/web/src/App.tsx#L555); [`Web/public/manifest.webmanifest:5`](../../app/apps/web/public/manifest.webmanifest#L5). API-unavailable UI requires a loaded shell.

- **Impact:** A cold offline visit can show the browser error page.
- **Action:** Only if product wants it, provide a generic offline explanation without account content. Avoid a worker unless the benefit justifies its lifecycle.
- **Verify:** Offline start, go online, clean update, sign-out and storage inspection.


## TECH-003 — Build versioning and diagnostics

### 03-01 Version and connection surface

**PARTIAL** · Static code inspection · Risk · **P1** · M · DEL

[`app/package.json:4`](../../app/package.json#L4); [`M/health/health.controller.ts:19,48`](../../app/apps/api/src/modules/health/health.controller.ts#L19); [`M/data/data.service.ts:503`](../../app/apps/api/src/modules/data/data.service.ts#L503); [`A/app.factory.ts:92`](../../app/apps/api/src/app.factory.ts#L92); [`App:5685,5703`](../../app/apps/web/src/App.tsx#L5685); [`Adapter:1234`](../../app/apps/web/src/api/real-adapter.ts#L1234). Repeated alpha literals and connection fallback, no per-artifact ID, source revision/time or compatibility declaration found.

- **Impact:** Operators cannot reliably distinguish new assets, old server, different builds of one release or an unavailable check.
- **Action:** Generate a release version once and unique artifact ID per build with short revision, UTC creation time and API compatibility range. Expose minimal revalidated same-origin metadata and embed matching client constants; map image digest to release.
- **Verify:** Build same commit twice, compare IDs and stable resource URLs, test incompatible client/server pairs, unavailable metadata and rollback.

### 03-02 About and diagnostic export

**PARTIAL** · Static code inspection · Improvement · **P2** · S · ABOUT

[`App:5685`](../../app/apps/web/src/App.tsx#L5685); [`M/data/data.controller.ts:81`](../../app/apps/api/src/modules/data/data.controller.ts#L81); [`M/health/health.controller.ts:25`](../../app/apps/api/src/modules/health/health.controller.ts#L25). Existing status is not a support packet or a reliable release feed.

- **Impact:** Hard to distinguish install/update states; unrestricted exports can disclose private data.
- **Action:** Extend Settings rather than add a dashboard. Allow-list fields and distinguish an available deployed UI from an operator-installed release; see protocol.
- **Verify:** Permission matrix, offline/unknown, clipboard refusal and redaction fixtures in both languages.


## TECH-004 — Application resilience and error recovery

### 04-01 Recoverable entry and close states

**IMPLEMENTED** · Static code inspection

[`App:518,544,588,6569,6595`](../../app/apps/web/src/App.tsx#L518); [`W/components/ClosePeriodModal.tsx:44,77,105,152`](../../app/apps/web/src/components/ClosePeriodModal.tsx#L44). Bootstrap distinguishes loading, setup, login and unavailable; close has busy/error UI, toast has live status. Empty states exist ([`App:3066,5128`](../../app/apps/web/src/App.tsx#L3066)). Not a universal recovery boundary.

### 04-02 Render containment

**MISSING** · Static code inspection · Risk · **P1** · M · UX

[`W/main.tsx:1`](../../app/apps/web/src/main.tsx#L1); [`App:459,706`](../../app/apps/web/src/App.tsx#L459). No React render boundary found around shell or feature views.

- **Impact:** A render exception can unmount the root; fetch catches do not protect rendering.
- **Action:** Add shell and high-risk feature boundaries, local reset/reload choices and a safe error reference. Preserve unaffected navigation and drafts.
- **Verify:** Force throw in a list and in shell; recover by keyboard in nb/en without clearing storage or resubmitting.

### 04-03 Transport deadlines and stale views

**PARTIAL** · Static code inspection · Risk · **P1** · M · UX

[`HTTP:103,118,128,153`](../../app/apps/web/src/api/http-client.ts#L103); [`App:690,741,1051`](../../app/apps/web/src/App.tsx#L690). Fetch errors are wrapped but body reads, non-JSON success, cancellation and out-of-order period loads lack a common policy.

- **Impact:** Endless loading, stale totals for a new month, or an expired session presented as generic failure.
- **Action:** Abort superseded reads, enforce read deadlines and latest-generation wins, validate successful payloads, distinguish 204, offline, 401, 403, conflict and bad gateway. Revalidate on reconnect; limited jittered retry only for safe reads.
- **Verify:** Delay A past B, malformed 200, truncated response, hung connection, offline/online, expired session mid-edit, one failed panel.

### 04-04 Financial submission lifecycle

**PARTIAL** · Runtime verified · Confirmed defect · **P1** · M · INTENT

[`HTTP:94`](../../app/apps/web/src/api/http-client.ts#L94); [`App:1051,1371,7067`](../../app/apps/web/src/App.tsx#L1051); [`Adapter:1395,1515,1596`](../../app/apps/web/src/api/real-adapter.ts#L1395). Ordinary save returns immediately; write and reload share a catch. Probe C saw a new key on identical submits. Some modal-specific busy guards exist.

- **Impact:** Double tap or lost acknowledgement followed by another save can post twice. A refresh failure is not proof the write failed.
- **Action:** One durable operation identity per confirmed intent; disable until settled, distinguish accepted-but-refresh-failed from unknown outcome. Reconcile before retry; never silently retry an unsafe write.
- **Verify:** Tap twice, timeout before and after commit, successful write then 503 on reload, browser restart, simultaneous duplicate and changed payload.

### 04-05 Errors, conflicts and dirty forms

**PARTIAL** · Static code inspection · Risk · **P1** · M · UX

[`HTTP:109,138`](../../app/apps/web/src/api/http-client.ts#L109); [`App:1047,1063,6595,7067`](../../app/apps/web/src/App.tsx#L1047); [`W/components/ClosePeriodModal.tsx:57`](../../app/apps/web/src/components/ClosePeriodModal.tsx#L57). Raw messages and transient toasts coexist with localized alerts. No common unsaved-changes policy found.

- **Impact:** Users can lose edits or overwrite newer work after a conflict. Screen-reader users can miss recovery instructions.
- **Action:** Map stable codes to actionable nb/en messages with persistent field/form feedback, focus recovery, explicit conflict review and dirty/in-flight registry. Keep save-before-refresh; avoid optimistic money changes.
- **Verify:** Keyboard and screen reader, 409 compare/reload, failed navigation, dismiss/back/update with draft and submitting states.


## TECH-005 — Data integrity and concurrent operations

### 05-01 Minor units and deterministic allocation

**IMPLEMENTED** · Automated test verified

[`A/common/money.ts:12,43`](../../app/apps/api/src/common/money.ts#L12); [`A/domain/allocation.ts:41,82,103`](../../app/apps/api/src/domain/allocation.ts#L41); [`M/allocation/allocation.service.ts:185`](../../app/apps/api/src/modules/allocation/allocation.service.ts#L185); [`A/domain/loans.ts:45`](../../app/apps/api/src/domain/loans.ts#L45). Server BigInt/string boundary, Decimal arithmetic and stable largest-remainder ties. [`T/pd-financial-regression.spec.ts:327,445`](../../app/apps/api/test/pd-financial-regression.spec.ts#L327); [`T/performance.spec.ts:141`](../../app/apps/api/test/performance.spec.ts#L141). Preserve PD-04/05 validation; not proof of client precision.

### 05-02 Payment and reversal invariants

**IMPLEMENTED** · Automated test verified

[`M/payments/payments.service.ts:151,219,380`](../../app/apps/api/src/modules/payments/payments.service.ts#L151); [`DB:1057,1077,1103,1376`](../../app/apps/api/prisma/schema.prisma#L1057). Current payments and installment state read inside posting transaction, explicit principal for partial installments, separate overpayment, optional linked funding and atomic reversal. [`T/pd-financial-regression.spec.ts:76,445`](../../app/apps/api/test/pd-financial-regression.spec.ts#L76). Retain PD-01/03/11.

### 05-03 Period revisions and corrections

**IMPLEMENTED** · Automated test verified

[`DB:766,784,802`](../../app/apps/api/prisma/schema.prisma#L766); [`M/periods/periods.service.ts:550,623,716`](../../app/apps/api/src/modules/periods/periods.service.ts#L550); [`M/payments/payments.service.ts:976,1042`](../../app/apps/api/src/modules/payments/payments.service.ts#L976); [`A/domain/expenses-and-settlements.ts:257,294`](../../app/apps/api/src/domain/expenses-and-settlements.ts#L257). Freeze, revision history, reasoned reopen, opening balances, active-period corrections and non-mutating suggestions exist. [`T/pd-financial-regression.spec.ts:203`](../../app/apps/api/test/pd-financial-regression.spec.ts#L203); [`T/three-month-acceptance.spec.ts:33`](../../app/apps/api/test/three-month-acceptance.spec.ts#L33). Concurrent closure is a separate question.

### 05-04 Relational and identity safeguards

**IMPLEMENTED** · Automated test verified

[`DB:163,165,167,939,983`](../../app/apps/api/prisma/schema.prisma#L163); [`A/prisma/prisma.service.ts:19,64`](../../app/apps/api/src/prisma/prisma.service.ts#L19). FK enforcement, unique participants, normalized logins, occurrences, installments and record identifiers. [`T/user-account-lifecycle.spec.ts:128,165,680`](../../app/apps/api/test/user-account-lifecycle.spec.ts#L128) checks rollback, identity and memberships; [`T/migration-acceptance.spec.ts:35`](../../app/apps/api/test/migration-acceptance.spec.ts#L35) checks persisted upgrades.

### 05-05 Expense edit compare-and-swap

**IMPLEMENTED** · Automated test verified

[`M/expenses/expenses.service.ts:487,572,603`](../../app/apps/api/src/modules/expenses/expenses.service.ts#L487); [`T/api-and-lifecycle-integrity.spec.ts:444`](../../app/apps/api/test/api-and-lifecycle-integrity.spec.ts#L444). Version-predicated update and conflict on lost race; single-open and concurrent installment tests exist. Use this pattern beyond this handler.

### 05-06 Edits dispatched as creates

**PARTIAL** · Runtime verified · Confirmed defect · **P0** · L · WRITE

[`App:1914,1999,2075,2124,5112,5254`](../../app/apps/web/src/App.tsx#L1914); [`Adapter:1557,1581`](../../app/apps/web/src/api/real-adapter.ts#L1557); [`M/loans/loans.controller.ts:38,119`](../../app/apps/api/src/modules/loans/loans.controller.ts#L38); [`M/loans/loans.service.ts:214,1010`](../../app/apps/api/src/modules/loans/loans.service.ts#L214). Probe C produced valid create requests from existing IDs.

- **Impact:** An ordinary edit can add a second liability/card instead of changing the original. This is a confirmed wrong financial command, not evidence of affected household rows.
- **Action:** Immediately guard unsupported edits against creation. Implement versioned updates or approved rate, balance and schedule operations by stable ID; preserve events and closed history. Never silently convert an edit into a new record.
- **Verify:** Drive actual web → Nest → isolated SQLite for new, edit, cancel, stale version and retry. Assert same ID, unchanged row count, correct history, balances and schedules.

### 05-07 Concurrent balance replacement

**PARTIAL** · Runtime verified · Confirmed defect · **P0** · M · BAL

[`M/loans/loans.service.ts:546,570,611,1317,1343,1356`](../../app/apps/api/src/modules/loans/loans.service.ts#L546). Probe L reproduced lost principal using the private repayment method. Ordinary extra repayment also computes a replacement before its transaction; that path is a static risk.

- **Impact:** Two recorded payments can disagree with remaining principal. A transaction around writes alone does not protect an earlier read.
- **Action:** Re-read and validate within the same serialized transaction, use version/remaining-balance predicates and check affected count. Include event, schedule and audit. Check card debt, manual reconciliation and refinancing for equivalent timing.
- **Verify:** Barrier two real requests after reads on file-backed SQLite; below/exact/above payoff, concurrent reversal, retry and restart. Sum accepted events to final principal and compare schedule.

### 05-08 Expense response fidelity and cancellation

**PARTIAL** · Runtime verified · Confirmed defect · **P1** · M · READ

[`DB:957,1008,1059`](../../app/apps/api/prisma/schema.prisma#L957); [`M/expenses/expenses.service.ts:119,247`](../../app/apps/api/src/modules/expenses/expenses.service.ts#L119); [`M/expenses/expenses.dto.ts:177`](../../app/apps/api/src/modules/expenses/expenses.dto.ts#L177); [`Adapter:1011,1036,1042,1390`](../../app/apps/web/src/api/real-adapter.ts#L1011); [`App:2396`](../../app/apps/web/src/App.tsx#L2396). Handoff from real decorator to client and cancellation validation failed in probes C/F.

- **Impact:** Cancelled items appear actionable, reversed payments count as valid, assigned shares display as zero and the cancel action fails. No evidence these reads rewrite stored rows.
- **Action:** Map isCancelled, isReversed and shareMinor exactly; respect returned capabilities and totals. Send the expense version on cancel, and compare it at mutation time.
- **Verify:** Round-trip create, pay, reverse, cancel and reload; verify displayed totals, actions and frozen shares against actual API responses, including a 409.

### 05-09 Date and money boundary

**PARTIAL** · Runtime verified · Confirmed defect · **P1** · M · READ

[`App:183,1117,1363,1660,1717,2029`](../../app/apps/web/src/App.tsx#L183); [`Domain:14,319`](../../app/packages/domain/src/index.ts#L14); [`Adapter:121,127,1607`](../../app/apps/web/src/api/real-adapter.ts#L121). A fixed demo day is used in shared forms/status and a UTC substring supplies private repayment dates. Number conversion cannot round-trip every supported integer (C).

- **Impact:** Wrong default transaction day/overdue display outside the fixture; silent truncation or clamping at exceptional values. No claim of a real rounding loss.
- **Action:** Use the household calendar and injectable clock in real mode. Preserve exact minor strings or checked safe integers, reject out-of-range forms, keep server results authoritative. Do not change rounding policy.
- **Verify:** Oslo midnight, DST, leap day, year rollover, other device zone, negative corrections, unsafe integer and repeating split remainders.

### 05-10 Authoritative balances and loan flows

**PARTIAL** · Static code inspection · Confirmed defect · **P1** · L · PARITY

[`App:1126,1354,3078,3522,5106,5261`](../../app/apps/web/src/App.tsx#L1126); [`Adapter:930,1396,1557`](../../app/apps/web/src/api/real-adapter.ts#L930); [`Domain:89,121,319`](../../app/packages/domain/src/index.ts#L89). Real reconciliation is available but the settlement action uses illustrative debt, some schedules are client projections, refinance opens normal creation with fixture defaults and payment body lacks linked-credit/principal choices.

- **Impact:** User can act on a different suggestion than PD-02 or cannot complete PD-01/03/10 through the UI. A loan creation is not refinance execution.
- **Action:** Bind real mode to server suggestions, approved preview/execution, actual schedules, correction and payment contracts. Identify unsupported actions explicitly until wired. Reconcile all AC-02–08 cases; do not infer new product rules.
- **Verify:** Two underfunded parties, carried credit, paid installment with partial principal, linked contribution/reversal, refinance with and without authorized closure, later correction and historical statement.

### 05-11 Incomplete collections

**PARTIAL** · Runtime verified · Confirmed defect · **P1** · M · READ

[`Adapter:253,684,727,1008`](../../app/apps/web/src/api/real-adapter.ts#L253); [`M/expenses/expenses.service.ts:201,293`](../../app/apps/api/src/modules/expenses/expenses.service.ts#L201); [`A/common/pagination.ts:16`](../../app/apps/api/src/common/pagination.ts#L16). One expense page of up to 200, several lists capped at 100, optional 403/404 fallbacks. Probe F observed no next request.

- **Impact:** Hidden items or totals mistaken for complete household data; unavailable and empty can look identical.
- **Action:** Use authorized server summaries over the complete scope, explicit pagers or bounded iteration, stable ordering and per-resource unavailable states. Never fetch beyond permissions.
- **Verify:** 201+ expenses, 101+ participants/register entries, mixed access, filtered total, changing page order, missing optional route and partial outage.

### 05-12 Group and distribution edit semantics

**PARTIAL** · Runtime verified · Confirmed defect · **P1** · M · WRITE

[`W/components/GroupEditor.tsx:30,133`](../../app/apps/web/src/components/GroupEditor.tsx#L30); [`App:2266`](../../app/apps/web/src/App.tsx#L2266); [`Adapter:1628,1709`](../../app/apps/web/src/api/real-adapter.ts#L1628); [`M/household/household.dto.ts:438,471`](../../app/apps/api/src/modules/household/household.dto.ts#L438); [`M/allocation/allocation.service.ts:123`](../../app/apps/api/src/modules/allocation/allocation.service.ts#L123). Existing group PATCH omits membership changes (C); rule save uses creation, not version append.

- **Impact:** UI can report success while membership remains unchanged; rule edits risk disconnected future allocations.
- **Action:** Use explicit validated membership and version commands, atomically where a single save promises it. Preserve prior access cutoffs and rule history. Disable unsupported changes rather than acknowledge them.
- **Verify:** Add/remove, reload as both parties, rejected member, role conflict, existing rule versus new, dated version and closed share comparison.

### 05-13 Close, reopen and mutation serialization

**PARTIAL** · Static code inspection · Risk · **P1** · L · PERIOD

[`M/periods/periods.service.ts:95,472,490,550,623,658`](../../app/apps/api/src/modules/periods/periods.service.ts#L95); [`M/expenses/expenses.service.ts:361,492,674`](../../app/apps/api/src/modules/expenses/expenses.service.ts#L361); [`M/payments/payments.service.ts:86,151,529`](../../app/apps/api/src/modules/payments/payments.service.ts#L86). Checklist and snapshot reads precede freeze; multiple writes check open state before mutation.

- **Impact:** A concurrent payment, expense, edit or reopen could fall between snapshot reads and status change. Revision uniqueness alone cannot guarantee consistency.
- **Action:** Serialize all writers against the period inside the transaction. Use transaction-aware reconciliation and compare state/version; enforce single active period under contention. Consider an additive constraint only if needed and preflight existing data.
- **Verify:** Race close/close, close/pay, move across periods, correction, reopen/open and job/close; one valid serial order, one active month and snapshot equals accepted ledger.

### 05-14 Close warning acknowledgement

**PARTIAL** · Static code inspection · Confirmed defect · **P1** · S · PERIOD

[`W/components/ClosePeriodModal.tsx:57,78,113`](../../app/apps/web/src/components/ClosePeriodModal.tsx#L57); [`App:6569`](../../app/apps/web/src/App.tsx#L6569); [`Adapter:1346`](../../app/apps/web/src/api/real-adapter.ts#L1346); [`M/periods/periods.service.ts:474`](../../app/apps/api/src/modules/periods/periods.service.ts#L474). A failed checklist clears loading, confirmation stays enabled and the client sends acknowledgement unconditionally.

- **Impact:** Unseen or newly changed warnings can be treated as reviewed.
- **Action:** Block on failed checklist, allow retry and bind confirmation to the reviewed warning set or period generation. Recheck at closure.
- **Verify:** Checklist 503, warning added after display, dismiss and repeat confirmation; unchanged reviewed warnings can still be accepted.

### 05-15 Atomic recalculation and generation

**PARTIAL** · Static code inspection · Risk · **P1** · L · PERIOD

[`M/salaries/salaries.service.ts:291,323,468,622`](../../app/apps/api/src/modules/salaries/salaries.service.ts#L291); [`M/periods/periods.service.ts:99,148,201,235,333`](../../app/apps/api/src/modules/periods/periods.service.ts#L99). Salary creation precedes per-expense transactions; period creation precedes recurrence generation. Success tests do not establish failure atomicity.

- **Impact:** A mid-batch failure may expose a new salary with mixed allocations or an incompletely opened period.
- **Action:** Use one bounded transaction per logical change, or a recoverable non-visible pending state if measurement requires it. Preserve paid status and uniqueness; verify salary eligibility and PD-09.
- **Verify:** Inject failure after first/middle/last write, restart/retry and compare rows, totals, payment history and active month to pre-state.

### 05-16 Replay guarantees across commands

**PARTIAL** · Static code inspection · Risk · **P1** · M · INTENT

[`HTTP:96`](../../app/apps/web/src/api/http-client.ts#L96); [`Adapter:1385,1408,1526,1552,1609`](../../app/apps/web/src/api/real-adapter.ts#L1385); [`M/payments/payments.controller.ts:37,68,96`](../../app/apps/api/src/modules/payments/payments.controller.ts#L37); [`M/expenses/expenses.controller.ts:64`](../../app/apps/api/src/modules/expenses/expenses.controller.ts#L64); [`DB:1057,1106,1167`](../../app/apps/api/prisma/schema.prisma#L1057). Some unique keys and routes exist, not a uniform command contract.

- **Impact:** Duplicate, conflicting or ambiguous results if the response is lost. A header alone is not a guarantee.
- **Action:** Require consistent operation identity, actor/scope checks and canonical payload binding; store outcome atomically and reject different intent. Reuse existing records before adding columns.
- **Verify:** Repeat same intent concurrently and after restart, different parameters, lost permission, distinct legitimate equal payments and expiry.

### 05-17 Automatic posting and job failures

**PARTIAL** · Static code inspection · Risk · **P1** · M · BAL

[`M/notifications/notifications.service.ts:124,390,396,471,493`](../../app/apps/api/src/modules/notifications/notifications.service.ts#L124). Eligibility and payer checks plus stable per-expense key exist. Outstanding amount is computed before insertion; catch treats every insertion failure as a duplicate.

- **Impact:** Manual payment/closure can race the job; genuine DB failures may be invisible.
- **Action:** Use the guarded posting path, verify eligibility/balance at commit and distinguish known duplicate from failure. Preserve explicitly assigned payer and PD-08 rules.
- **Verify:** Manual payment, disabled payer, closed month, repeated catch-up, installment eligibility and simulated write failure with visible job outcome.

### 05-18 Historical data validation

**PARTIAL** · Static code inspection · Risk · **P1** · S · PERIOD

[`M/payments/payments.service.ts:976,1002,1015,1042`](../../app/apps/api/src/modules/payments/payments.service.ts#L976); [`M/periods/periods.service.ts:563`](../../app/apps/api/src/modules/periods/periods.service.ts#L563). Prior revision JSON is used for carry-forward; unreadable legacy snapshot can be ignored.

- **Impact:** A plausible opening balance may silently omit history.
- **Action:** Validate shape and totals before use, clearly mark affected calculations unavailable, stop dependent closure and provide audited operator recovery. Do not rewrite historical revisions.
- **Verify:** Missing legitimate first month vs malformed prior JSON, wrong schema, missing shares, correction replay and recovery from verified backup.

### 05-19 Responsible payer on edit

**PARTIAL** · Static code inspection · Confirmed defect · **P1** · M · WRITE

[`docs/requirements/functional-requirements.md:34`](../../docs/requirements/functional-requirements.md#L34); [`App:1281,1317`](../../app/apps/web/src/App.tsx#L1281); [`Adapter:1035,1383,1441`](../../app/apps/web/src/api/real-adapter.ts#L1035); [`M/expenses/expenses.service.ts:51`](../../app/apps/api/src/modules/expenses/expenses.service.ts#L51). The form carries a flag, but the adapter supplies the current participant even when editing an existing automatic bill.

- **Impact:** An otherwise valid edit by a different user can reassign responsibility without a payer decision.
- **Action:** Hydrate and preserve the designated payer. Require explicit authorized selection to enable or change; keep backend validation and warnings.
- **Verify:** Two eligible editors, unrelated edit, explicit transfer, departed payer and due-day execution. Verify actor and payer separately.


### 05-20 Automatic installment posting bypassed

**FIXED** · Reproduced on disposable SQLite, 2026-12-25 · Confirmed defect · **P0** · M · BAL

[`notifications.service.ts`](../../app/apps/api/src/modules/notifications/notifications.service.ts) wrote scheduled payments directly instead of through [`payments.service.ts`](../../app/apps/api/src/modules/payments/payments.service.ts). The same posting step only changed installment status when principal was above zero.

- **Impact:** An automatically paid loan installment recorded the money but left the installment unpaid and the loan balance unreduced. Interest-only installments never became paid.
- **Action:** One posting path for manual and automatic payments; status follows the amount paid; reversal keeps principal posted while the installment is still fully paid. Detect earlier records without changing them.
- **Verify:** Principal excluding interest and fees, repeat and concurrent runs, partial then automatic, injected write failures, reversal, closed period, read-only detection.

### 05-21 Private groups in period history

**FIXED** · Reproduced on disposable SQLite, 2026-12-25 · Confirmed defect · **P0** · S · SEC

[`periods.service.ts`](../../app/apps/api/src/modules/periods/periods.service.ts) returned the stored household-wide history to anyone with `periods:read`, which every role has.

- **Impact:** A member or viewer could read other people's private balances, expense names and corrections for a closed month; an administrator could read members' private data without temporary access (PD-07).
- **Action:** Keep the stored history complete and filter every response by the reader's accessible groups. Report other groups' unresolved close items without details.
- **Verify:** Checklist, close response, period detail, corrections and counts for two private owners; a sweep of the other read endpoints.

### 05-22 Debts disappearing when a month closes

**FIXED** · Reproduced on disposable SQLite, 2026-12-26 · Confirmed defect · **P0** · S · BAL

[`payments.service.ts`](../../app/apps/api/src/modules/payments/payments.service.ts) calculated debts between two people from one month's records only.

- **Impact:** A debt that was not settled before the month closed was no longer shown, and settling it later created a debt in the opposite direction.
- **Action:** Calculate debts from all cover and confirmed settlements up to the month shown, including later settlement corrections. Stored statements are not rewritten.
- **Verify:** Close with an open debt, settle and correct in later months, earlier figures and statements unchanged.

### 05-23 No way to pay a closed month's bill

**FIXED** · 2026-12-26 · Missing function, approved as PD-17 · **P1** · M · BAL

A bill still unpaid when its month closed could only be adjusted by a manual correction, which left the bill unpaid and a loan balance unreduced. A settlement pending at closing could no longer be confirmed.

- **Action:** Book the payment in the open month through the ordinary posting path, on the original bill.
- **Verify:** Part and full payment, installment principal, contribution, settlement, repeats, two at once, reversal, correction and unchanged statements.

## TECH-006 — Performance

### 06-01 Existing performance safeguards

**IMPLEMENTED** · Automated test verified

[`A/prisma/prisma.service.ts:19,54,64,82`](../../app/apps/api/src/prisma/prisma.service.ts#L19); [`DB:984,1070,1118`](../../app/apps/api/prisma/schema.prisma#L984); [`T/performance.spec.ts:141,163`](../../app/apps/api/test/performance.spec.ts#L141). Single-connection default, WAL, busy timeout and relevant indexes plus 36-month/60-month and mixed workload coverage. Prior suite evidence only; not a production SLA.

### 06-02 Asset and image processing

**IMPLEMENTED** · Static code inspection

[`W/lib/image-processor.ts:411,430,442`](../../app/apps/web/src/lib/image-processor.ts#L411); [`W/components/ImageCropModal.tsx:69`](../../app/apps/web/src/components/ImageCropModal.tsx#L69); `Web/dist/index.html:44`; [`Web/package.json:1`](../../app/apps/web/package.json#L1). Local font assets, constrained canvas re-encoding and named icon imports exist. Shipping a font file is not evidence all weights/formats load.

### 06-03 Startup and interaction budget

**PARTIAL** · Runtime verified · Improvement · **P2** · M · PERF

[`App:706,1126,4960,7190`](../../app/apps/web/src/App.tsx#L706); [`Web/vite.config.ts:11`](../../app/apps/web/vite.config.ts#L11); H. One application JS entry 592,472 B and CSS 132,013 B. Eager screen graph, repeated summary/filter work, local list filtering; no route split detected.

- **Impact:** Possible slow cold launch or input lag. Chunk warning alone is not a blocker; no measured device latency or dependency bloat attribution.
- **Action:** Profile cold/warm phone launch, React commits, rendered rows, images, fonts and icon/dependency contributions. Split measured heavy noninitial views only after stale-chunk recovery. Memoize or debounce only expensive paths.
- **Verify:** Record transferred bytes, CPU, memory, visible/interactive time and search latency before/after on ordinary and large fixtures. Check failed chunk retry.

### 06-04 Workspace fan-out and revalidation

**PARTIAL** · Runtime verified · Improvement · **P2** · M · PERF

[`Adapter:650,684,727,783,932`](../../app/apps/web/src/api/real-adapter.ts#L650); [`App:741,1057`](../../app/apps/web/src/App.tsx#L741). F counted 26 requests on a minimal synthetic workspace; additional salary and reconciliation reads scale by participant/group. Reload follows saves.

- **Impact:** Avoidable latency, server contention and burst throttling; no measured household threshold.
- **Action:** Coalesce identical in-flight reads, defer admin-only/route-specific datasets, invalidate affected state and batch only measured hot paths. Scope all transient state by session, permissions and period.
- **Verify:** Compare requests, p50/p95, DB calls and stale results for 2 vs 20 people, concurrent tabs, reconnect, logout and grant revocation.

### 06-05 Query and archive scaling

**PARTIAL** · Static code inspection · Improvement · **P2** · M · PERF

[`M/expenses/expenses.service.ts:247,265,293`](../../app/apps/api/src/modules/expenses/expenses.service.ts#L247); [`M/audit/audit.controller.ts:95`](../../app/apps/api/src/modules/audit/audit.controller.ts#L95); [`M/reports/reports.service.ts:91,238,327,425`](../../app/apps/api/src/modules/reports/reports.service.ts#L91); [`M/data/data.service.ts:263,339,380`](../../app/apps/api/src/modules/data/data.service.ts#L263). Candidate rows decorated before paging, per-group reconciliation and synchronous whole-buffer archive work.

- **Impact:** Large histories may consume memory or block the single writer/event loop. No observed production outage.
- **Action:** Measure SQL counts/plans, RSS, event loop lag, WAL waits and export/restore duration. Project smaller rows, prefilter safely or stream where justified. Preserve privacy before counts/paging and exact totals.
- **Verify:** 36+ months, 200+ bills, concurrent dashboard/write, large archive and report. Compare values and access scopes; add an index migration only after plan evidence.

### 06-06 Transfer compression

**UNVERIFIED** · Runtime verified · Verification gap · **P2** · XS · PERF

[`A/app.factory.ts:102`](../../app/apps/api/src/app.factory.ts#L102); H. Sample static responses were identity encoded. No supplied live edge configuration or external trace.

- **Impact:** WAN users may transfer unnecessarily large text assets.
- **Action:** Check negotiated gzip/Brotli and Vary at the actual TLS edge; enable static text compression there if absent. No new proxy required.
- **Verify:** Compare identity/gzip/br, conditional GET, content type and byte-equivalent decompression.


## TECH-007 — Docker and production operations

### 07-01 Single-service packaging

**IMPLEMENTED** · Static code inspection

[`Docker:4,19,28,33,37,50,66,70`](../../app/apps/api/Dockerfile#L4); [`Compose:5,9,34,37`](../../deploy/docker-compose.yml#L5); [`deploy/portainer-stack.yml:7`](https://github.com/OnlyDrey/Kost/blob/5d187d1bcef429cd43964451175e2ff9c2e24a38/deploy/portainer-stack.yml#L7). Frozen multi-stage Node build, real frontend, UID 1001, named data/backup volumes, restart policy, capability drops and probe. No proof of running artifact.

### 07-02 Managed Windows lifecycle

**IMPLEMENTED** · Automated test verified

[`S:187,341,445,483,667,713,1338,1402,1426,1482,1535,1644,1714,1749,1803`](../../scripts/kost-local.ps1#L187); [`scripts/test-upgrade-recovery.ps1:103,132,188,222,249`](../../scripts/test-upgrade-recovery.ps1#L103); [`HO:49`](../../docs/development/HANDOVER.md#L49). Tracked process checks, dry-run, checksums, config/uploads, preserved failed state and compatible worktree reuse. Seven scenarios covered across prior runs, not one clean final invocation.

### 07-03 SQLite snapshot and migration tools

**IMPLEMENTED** · Automated test verified

[`A/cli/backup.ts:35,47,56`](../../app/apps/api/src/cli/backup.ts#L35); [`A/cli/verify-db.ts:29,74,89`](../../app/apps/api/src/cli/verify-db.ts#L29); [`M/data/data.service.ts:246,284,341,445`](../../app/apps/api/src/modules/data/data.service.ts#L246); [`T/cli-verify-db.spec.ts:11`](../../app/apps/api/test/cli-verify-db.spec.ts#L11); [`T/backup-import-ops.spec.ts:81`](../../app/apps/api/test/backup-import-ops.spec.ts#L81); [`T/migration-acceptance.spec.ts:35`](../../app/apps/api/test/migration-acceptance.spec.ts#L35). VACUUM INTO, optional encryption, integrity and migration checks, safety copy and session invalidation exist. Four migration directories. Not full disaster recovery proof.

### 07-04 Distributed orchestration

**NOT APPLICABLE** · Static code inspection

[`Compose:4`](../../deploy/docker-compose.yml#L4); [`docs/requirements/non-functional-requirements.md:6`](../../docs/requirements/non-functional-requirements.md#L6). One application and embedded SQLite. No DB service dependency ordering, distributed lock service, replicas or Kubernetes needed. Gate storage readiness and single writer instead.

### 07-05 Pre-migration and scheduled recovery sets

**PARTIAL** · Static code inspection · Confirmed defect · **P1** · L · BACKUP

[`Entry:4`](../../app/apps/api/docker-entrypoint.sh#L4); [`S:1402,1426,1500`](../../scripts/kost-local.ps1#L1402); [`M/notifications/notifications.service.ts:124,501`](../../app/apps/api/src/modules/notifications/notifications.service.ts#L124); [`M/household/household.service.ts:172`](../../app/apps/api/src/modules/household/household.service.ts#L172); [`M/data/data.service.ts:246`](../../app/apps/api/src/modules/data/data.service.ts#L246); [`docs/requirements/functional-requirements.md:87`](../../docs/requirements/functional-requirements.md#L87). Container migrates before serving. Manual DB snapshots and local bundles exist, but no equivalent enforced container preflight, daily job or backup pruning found.

- **Impact:** Container redeploy can migrate without a verified recovery point. DB-only archives cannot recreate files and keys. Manual snapshots need not be encrypted.
- **Action:** Reuse verified snapshot tooling. Gate upgrades of existing installations on a verified recovery set, handle clean install explicitly. Schedule daily backup, retention, failure notice and protected independent copy. Include uploads, metadata and separately safeguarded key/config recovery; preserve optional encryption.
- **Verify:** Dry run, missed window, corrupt/missing artifact, full disk, retention excluding last good copy, restore fresh volume, old image and key-dependent data. Verify download and access controls.

### 07-06 Restore staging and rollback fidelity

**PARTIAL** · Static code inspection · Risk · **P1** · L · RESTORE

[`A/cli/restore.ts:48,52,54,59,83`](../../app/apps/api/src/cli/restore.ts#L48); [`M/data/data.service.ts:380,413,423,431,481`](../../app/apps/api/src/modules/data/data.service.ts#L380); [`S:1746,1774`](../../scripts/kost-local.ps1#L1746). Replacement writes live path before post-check; CLI safety copy uses main file; Windows uploads copied over existing tree with silent errors.

- **Impact:** Power loss, WAL sidecars, concurrent jobs or partial upload copy may leave an inconsistent set. Integrity alone does not prove compatible schema or complete media.
- **Action:** Stage and verify checksum, schema/version, integrity, FK and media manifest before cutover. Drain writers/jobs, protect a WAL-consistent prior set, replace via recoverable same-volume steps, verify exact restored files and fail loudly. Retain known-good state and invalidate restored credentials.
- **Verify:** Interrupt every phase, wrong key, incompatible schema, WAL-only commit, orphan/upload mismatch, stale session, permissions and restart. Compare financial invariants, not just health.

### 07-07 Real install and upgrade certification

**UNVERIFIED** · Not verified · Verification gap · **P1** · M · CONTAINER

[`Docker:50,59,66`](../../app/apps/api/Dockerfile#L50); [`Compose:7,9,41`](../../deploy/docker-compose.yml#L7); [`deploy/portainer-stack.yml:7`](https://github.com/OnlyDrey/Kost/blob/5d187d1bcef429cd43964451175e2ff9c2e24a38/deploy/portainer-stack.yml#L7); [`docs/backend/docker-validation-procedure.md:3`](../../docs/backend/docker-validation-procedure.md#L3); [`HO:26`](../../docs/development/HANDOVER.md#L26). No Docker CLI here. Compose builds AMD64; Portainer references an image tag.

- **Impact:** Cannot certify build, CLI, mounted permissions, browser delivery, upgrades or recovery in target runtime.
- **Action:** Run both deployments on AMD64 using the same approved digest; verify real ARM64 before advertising it or obtain scope approval. Preserve single instance. Verify Portainer variable and volume retention on redeploy.
- **Verify:** Exercise the release checklist on clean and prior installations, including SIGTERM while writing, restart, schema checks, rollback, static HTML and a signed-in mutation.

### 07-08 Runtime containment and capacity

**PARTIAL** · Static code inspection · Risk · **P2** · S · OPS

[`Docker:4,33,50,64`](../../app/apps/api/Dockerfile#L4); [`Compose:11,34,37`](../../deploy/docker-compose.yml#L11); [`A/app.factory.ts:85`](../../app/apps/api/src/app.factory.ts#L85). Hardening exists but runtime copies workspace dependencies, no measured size, read-only root proof or resource envelope supplied.

- **Impact:** Avoidable image footprint, writable tree or resource exhaustion on small hosts.
- **Action:** Measure layers and working set; prune only if CLI, engines and migrations still work. Verify owner-only data permissions, read-only root with explicit writable temp mounts where feasible, shutdown grace and realistic limits.
- **Verify:** Inspect UID, file modes and writable paths on both mount types. Test under constrained RAM/disk; measure image and idle/backup peak memory.

### 07-09 Operator instructions and portability

**PARTIAL** · Static code inspection · Confirmed defect · **P1** · S · DOC

[`docs/backend/operations-and-deployment.md:76,84,91`](../../docs/backend/operations-and-deployment.md#L76); [`Docker:50,53,59`](../../app/apps/api/Dockerfile#L50); [`app/apps/api/package.json:23`](../../app/apps/api/package.json#L23); [`docs/deployment/docker.md:12`](../../docs/deployment/docker.md#L12); [`M/data/data.service.ts:167,226`](../../app/apps/api/src/modules/data/data.service.ts#L167). Source CLI scripts reference TypeScript, runner ships dist. Backup encryption is optional. Import applies register records, not an entire SQLite restore.

- **Impact:** A source-workspace command or partial JSON import may be mistaken for production recovery.
- **Action:** Publish tested, context-specific commands for image and Windows, document archive contents/keys and exact restore scope. Distinguish JSON interchange from disaster recovery. Align legacy matrices and verification claims with current tree.
- **Verify:** Fresh operator follows only published runbook on both targets, verifies record counts, uploads, exact versions and rollback.


## TECH-008 — Security hardening

### 08-01 Identity lifecycle controls

**IMPLEMENTED** · Automated test verified

[`M/auth/crypto.util.ts:92,111,126,145,171`](../../app/apps/api/src/modules/auth/crypto.util.ts#L92); [`M/auth/auth.service.ts:621,884,1007,1180,1292`](../../app/apps/api/src/modules/auth/auth.service.ts#L621); [`M/household/household.service.ts:341,1105,1510,1937`](../../app/apps/api/src/modules/household/household.service.ts#L341); [`T/user-account-lifecycle.spec.ts:128,274,354,455,657,680`](../../app/apps/api/test/user-account-lifecycle.spec.ts#L128). Adaptive hashing, random credentials, single-use redemption, expiry, reauthentication, factor recovery, last-admin safeguards, account version and stable association tested. Preserve PD-14.

### 08-02 Session and browser controls

**IMPLEMENTED** · Automated test verified

[`M/auth/auth.controller.ts:59`](../../app/apps/api/src/modules/auth/auth.controller.ts#L59); [`M/auth/session.guard.ts:60,76,90,122`](../../app/apps/api/src/modules/auth/session.guard.ts#L60); [`A/app.module.ts:27,57`](../../app/apps/api/src/app.module.ts#L27); [`HTTP:51,94`](../../app/apps/web/src/api/http-client.ts#L51); [`Adapter:322`](../../app/apps/web/src/api/real-adapter.ts#L322). Opaque server sessions, expiry/revocation, HttpOnly cookie, separate CSRF proof, in-memory client CSRF handling, guard and rate-limit layering. [`T/auth.spec.ts:247`](../../app/apps/api/test/auth.spec.ts#L247); [`T/security-and-auth-hardening.spec.ts:506`](../../app/apps/api/test/security-and-auth-hardening.spec.ts#L506). Remember-me is not a separate refresh-token scheme. Test-mode limits are not production proof.

### 08-03 Object and privacy controls

**IMPLEMENTED** · Automated test verified

[`M/authorization/authorization.service.ts:160,261,305,418,465`](../../app/apps/api/src/modules/authorization/authorization.service.ts#L160); [`M/audit/audit.controller.ts:42,95`](../../app/apps/api/src/modules/audit/audit.controller.ts#L42); [`T/household-authz.spec.ts:66,111,149`](../../app/apps/api/test/household-authz.spec.ts#L66); [`T/participant-usernames.spec.ts:100`](../../app/apps/api/test/participant-usernames.spec.ts#L100); [`T/security-and-auth-hardening.spec.ts:147,171,259,329,415`](../../app/apps/api/test/security-and-auth-hardening.spec.ts#L147). Backend role/grant evaluation, explicit deny, private scope, former membership, temporary approvals and audit filtering have positive and negative tests. Not blanket endpoint certification.

### 08-04 Validation and image defenses

**IMPLEMENTED** · Automated test verified

[`A/app.factory.ts:29,74`](../../app/apps/api/src/app.factory.ts#L29); [`A/common/image-validation.ts:13,164,184,203`](../../app/apps/api/src/common/image-validation.ts#L13); [`T/avatar-upload.spec.ts:59,90`](../../app/apps/api/test/avatar-upload.spec.ts#L59); [`T/security-and-auth-hardening.spec.ts:415`](../../app/apps/api/test/security-and-auth-hardening.spec.ts#L415). DTO whitelist, request limits, bounded binary validation, dimensions, authenticated uploads and CSV safety. Preserve React text rendering; no raw HTML sink found in reviewed UI.

### 08-05 Production security assurance

**PARTIAL** · Static code inspection · Verification gap · **P1** · M · SEC

[`A/app.factory.ts:17,22,44`](../../app/apps/api/src/app.factory.ts#L17); [`A/config/env.ts:20,27,88`](../../app/apps/api/src/config/env.ts#L20); [`Compose:23`](../../deploy/docker-compose.yml#L23); [`M/auth/auth.controller.ts:57`](../../app/apps/api/src/modules/auth/auth.controller.ts#L57); [`Web/index.html:12`](../../app/apps/web/index.html#L12). Header middleware, explicit origins, cookie options, validation and production key checks are present; end-to-end policy is not proven.

- **Impact:** Server and edge settings may not jointly enforce the intended browser and host boundary.
- **Action:** Complete a private OWASP-aligned control review of authenticated and public responses, trusted proxy/TLS, CSP compatibility, origins, sign-in and replay/resource boundaries, file handling, secret lifecycle and logs. Resolve material deviations privately.
- **Verify:** Isolated allow/deny matrix including changed permissions and replay, HTTPS cookie/CSRF checks, content-policy report then enforce, input/output and upload tests, realistic limiter settings. No sensitive trace in public artifacts.

### 08-06 Current supply-chain assurance

**UNVERIFIED** · Not verified · Verification gap · **P1** · M · CISEC

[`app/pnpm-lock.yaml:1`](../../app/pnpm-lock.yaml#L1); [`docs/backend/dependency-advisory-assessment.md:1,25`](../../docs/backend/dependency-advisory-assessment.md#L1); [`Docker:4,33,50`](../../app/apps/api/Dockerfile#L4); [`CI:24`](../../.github/workflows/frontend.yml#L24). Pinned workspace resolution and historical assessment exist, not current advisory, secret or image results.

- **Impact:** A dependency classed as tooling still matters if used during container startup. Cannot assert no release-blocking advisories.
- **Action:** Scan exact lock, build tools, shipped layers, history/diff and manifest privately. Record reviewed reachability and remediation against the candidate. Prefer tested automated update proposals.
- **Verify:** Fresh advisory data, image digest and SBOM, no unresolved critical/high per release policy, validate scan failure behavior.


## TECH-009 — Observability and logging

### 09-01 Local logging and request correlation

**IMPLEMENTED** · Static code inspection

[`A/common/logger.ts:43,73,106`](../../app/apps/api/src/common/logger.ts#L43); [`A/common/errors.ts:70,154`](../../app/apps/api/src/common/errors.ts#L70); [`A/main.ts:23,55`](../../app/apps/api/src/main.ts#L23); [`A/app.factory.ts:39`](../../app/apps/api/src/app.factory.ts#L39). Structured levels, key-based redaction, request IDs and server errors exist. Keep operational logs apart from security and accounting records. No external telemetry required.

### 09-02 Health and operations baseline

**IMPLEMENTED** · Runtime verified

[`M/health/health.controller.ts:13,25,42`](../../app/apps/api/src/modules/health/health.controller.ts#L13); [`M/data/data.service.ts:503`](../../app/apps/api/src/modules/data/data.service.ts#L503); [`S:667,713,775`](../../scripts/kost-local.ps1#L667); [`HO:49`](../../docs/development/HANDOVER.md#L49). Health returns success; readiness includes connection/setup/maintenance state, admin status includes last backup and jobs. Prior isolated checks exercised health, ready and proxy. Not migration completeness.

### 09-03 Durable mutation audit

**PARTIAL** · Static code inspection · Risk · **P1** · M · AUDIT

[`M/audit/audit.service.ts:25`](../../app/apps/api/src/modules/audit/audit.service.ts#L25); [`M/expenses/expenses.service.ts:572,639`](../../app/apps/api/src/modules/expenses/expenses.service.ts#L572); [`M/payments/payments.service.ts:151,299`](../../app/apps/api/src/modules/payments/payments.service.ts#L151); [`M/loans/loans.service.ts:637,1365`](../../app/apps/api/src/modules/loans/loans.service.ts#L637); [`M/periods/periods.service.ts:550,600`](../../app/apps/api/src/modules/periods/periods.service.ts#L550). Event calls can follow commit.

- **Impact:** A logging failure can leave a successful write with an error response and missing audit evidence, encouraging duplicate submission.
- **Action:** Pass the same transaction to required audit writes, or use a small transactional outbox only if necessary. Separate noncritical notifications. Preserve actor, scope, operation and revision without secrets.
- **Verify:** Fail audit insertion after business writes; assert all-or-nothing outcome, one event on replay, private filtering and no sensitive error output.

### 09-04 Readiness and job diagnostics

**PARTIAL** · Static code inspection · Risk · **P1** · S · OPS

[`M/health/health.controller.ts:27,42`](../../app/apps/api/src/modules/health/health.controller.ts#L27); [`M/notifications/notifications.service.ts:20,109,124`](../../app/apps/api/src/modules/notifications/notifications.service.ts#L20); [`Entry:6`](../../app/apps/api/docker-entrypoint.sh#L6); [`Compose:41`](../../deploy/docker-compose.yml#L41). Liveness drives healthcheck, readiness reports maintenance in a 200 response and does not establish migration/static completeness.

- **Impact:** Deployment can be called healthy before it is usable; failed backup/job can go unnoticed.
- **Action:** Keep liveness distinct. Add an explicit deployment gate for schema, maintenance, required shell, API and job freshness. Show actionable local last success/failure without exposing paths. Distinguish awaiting first setup from failure.
- **Verify:** DB down, maintenance, partially upgraded schema, missing assets, stalled job, retry and recovery on both targets.

### 09-05 Bounded logs and safe diagnostics

**PARTIAL** · Static code inspection · Risk · **P1** · S · OPS

[`M/notifications/notifications.service.ts:501`](../../app/apps/api/src/modules/notifications/notifications.service.ts#L501); [`A/common/logger.ts:43,80`](../../app/apps/api/src/common/logger.ts#L43); [`A/main.ts:55`](../../app/apps/api/src/main.ts#L55); [`HTTP:129`](../../app/apps/web/src/api/http-client.ts#L129); [`S:414,775`](../../scripts/kost-local.ps1#L414); [`Compose:4`](../../deploy/docker-compose.yml#L4). Security cleanup exists; no bounded Docker logging policy in supplied service or complete correlation into browser support UI established.

- **Impact:** Disk exhaustion or sensitive/unhelpful support output.
- **Action:** Configure bounded host/container and local rotation. Allow-list diagnostic fields, classify startup/restore failures and surface safe correlation IDs locally. Do not expire financial history as technical logs.
- **Verify:** Rotate through limit, verify retention exclusions and permissions. Synthetic canaries in nested errors, request keys, URLs and startup logs must not appear in exports.


## TECH-010 — CI/CD quality gates

### 10-01 Baseline PR controls

**IMPLEMENTED** · Static code inspection

[`CI:1,15,18,24,33`](../../.github/workflows/frontend.yml#L1); [`app/tsconfig.json:8,18`](../../app/tsconfig.json#L8); [`app/apps/api/tsconfig.json:8,22`](../../app/apps/api/tsconfig.json#L8); [`app/vitest.config.ts:5`](../../app/vitest.config.ts#L5). Read-only contents, frozen install, pnpm cache, generation, both strict typechecks, lint, web/shared and separate API tests and builds exist. API exclusion means the two suites are not duplicates.

### 10-02 Contract and candidate parity gate

**PARTIAL** · Static code inspection · Risk · **P1** · M · CONTRACT

[`CI:5,11,33`](../../.github/workflows/frontend.yml#L5); [`A/cli/generate-openapi.ts:30`](../../app/apps/api/src/cli/generate-openapi.ts#L30); [`docs/backend/openapi.json:1`](../../docs/backend/openapi.json#L1); [`W/real-integration.test.tsx:511`](../../app/apps/web/src/real-integration.test.tsx#L511); [`HO:45`](../../docs/development/HANDOVER.md#L45). Generation and mocks exist, but no drift check or comprehensive browser-to-Nest contract gate in the workflow. Scripts and deploy-only changes can bypass paths.

- **Impact:** Passing isolated layers missed real wire mismatches; prior backend wrapper did not prove a zero exit.
- **Action:** Widen relevant triggers. Validate runtime fixtures in both directions including success bodies, compare generated OpenAPI, enforce checked dependency boundaries and run the exact candidate with direct exit codes. Include untracked implementation before release.
- **Verify:** Change DTO, response and deployment-only fixtures; prove checks trigger/fail. Validate all approved journeys on disposable SQLite, archived evidence, no hidden skips.

### 10-03 Browser, accessibility and device evidence

**PARTIAL** · Automated test verified · Verification gap · **P1** · M · DEVICE

[`HO:9,17,49`](../../docs/development/HANDOVER.md#L9); [`W/component-standardization.test.tsx:48,507`](../../app/apps/web/src/component-standardization.test.tsx#L48); [`CI:33`](../../.github/workflows/frontend.yml#L33). Component tests and prior synthetic Chromium runs exist, not a durable cross-engine gate. WebKit and installed iOS not verified.

- **Impact:** Mobile keyboard/viewport, assistive technology and update behavior may differ from Chromium.
- **Action:** Retain focused Chromium smoke and accessibility checks in CI, add supported WebKit runner and physical device sign-off. Keep shared identity, neutral roles and localized status interactions.
- **Verify:** Keyboard, VoiceOver, focus, long names, forms, offline and upgrade matrix in checklist. Test real API with synthetic data, not only mock screens.

### 10-04 Deployment regression automation

**MISSING** · Static code inspection · Risk · **P1** · M · CIOPS

[`CI:20,33`](../../.github/workflows/frontend.yml#L20); [`scripts/test-upgrade-recovery.ps1:103,222,249`](../../scripts/test-upgrade-recovery.ps1#L103); [`T/migration-acceptance.spec.ts:35`](../../app/apps/api/test/migration-acceptance.spec.ts#L35); [`T/backup-import-ops.spec.ts:81`](../../app/apps/api/test/backup-import-ops.spec.ts#L81). Database tests run, but workflow lacks Windows recovery, image and Compose lifecycle jobs.

- **Impact:** Local safeguards and runtime packaging may regress unnoticed.
- **Action:** Add path-scoped Windows verification and Linux build-once smoke with disposable volumes; promote only the tested image. Keep Portainer and physical devices as recorded acceptance.
- **Verify:** Fail broken entrypoint, missing volume, migration error and rollback; test shutdown and cleanup plus clean exit of verification shell.

### 10-05 Release provenance and publication controls

**MISSING** · Static code inspection · Risk · **P1** · M · PUBLISH

[`CI:1,15,41`](../../.github/workflows/frontend.yml#L1); [`deploy/portainer-stack.yml:7`](https://github.com/OnlyDrey/Kost/blob/5d187d1bcef429cd43964451175e2ff9c2e24a38/deploy/portainer-stack.yml#L7); [`docs/requirements/non-functional-requirements.md:13`](../../docs/requirements/non-functional-requirements.md#L13). No repository release pipeline, image labels, SBOM attachment, approved notes or immutable publication proof found.

- **Impact:** Operator cannot reproduce which artifact was checked or roll back confidently.
- **Action:** Prepare a protected manual release process with digest, provenance, SBOM, changelog, rollback compatibility and explicit owner authorization. Keep checks read-only and publication rights separate.
- **Verify:** Dry run without publishing. Verify digest equality, beta/RC and exact tag policy, latest only on stable, registry and approval boundaries.

### 10-06 CI cost and feedback

**PARTIAL** · Static code inspection · Improvement · **P3** · S · LATER

[`CI:20,31,33`](../../.github/workflows/frontend.yml#L20); [`app/package.json:18,20`](../../app/package.json#L18); [`S:2019`](../../scripts/kost-local.ps1#L2019). One job already shares install. Format check exists but is not run here. Local enumerated test-all differs from discovery. No current CI wall time captured.

- **Impact:** Adding redundant suites slows feedback; selected-script drift makes local results misleading.
- **Action:** Measure per-step time and flake rate. Reuse artifacts/install, cancel superseded PR work, use changed-file format checks and test discovery. Do not stack aggregate check on its constituent steps.
- **Verify:** Compare discovered tests and job duration before/after; ensure release path still covers every mandatory suite.

## Recommended update and diagnostics protocol (01-03, 01-04, 01-05, 02-04, 03-01, 03-02)

1. **Publish coherent artifacts.** Generate metadata on build, not container restart. Embed the ID in the shell/JS, tie asset names to the same manifest, validate all referenced resources before switching the serving generation. Retain one prior asset set for a measured grace period or make prior immutable assets reachable. Use real 404s when unavailable. A digest identifies an artifact; semver describes the release; a timestamp is not an ordering guarantee after rollback.
2. **Detect safely.** Offer a same-origin, small revalidated metadata document outside authenticated data. Check on launch, foreground/resume, reconnection and explicit request, with bounded frequency. Compare identities for inequality, not monotonic order. Keep dev HMR and no-cache validators. A managed restart may disconnect HMR; after restart verify HTML, manifest and referenced assets as well as the API proxy. Do not flush browser data or append random query strings. No evidence justifies deleting Vite's cache on every start.
3. **Notify, do not force.** A different *deployed* compatible client warrants a compact bilingual status notice with “Update now” and “Later”. A published but **not installed** server release is an operator decision, not permission to upgrade. No silent external polling; manual approved release-source check or offline instructions. Incompatible responses should prevent unsafe submissions and explain recovery, never mutate the server automatically.
4. **Protect work.** Before activation, ask the current view about drafts and unsettled requests. Offer save, cancel or explicit discard; do not serialize financial forms or tokens into persistent client storage. Broadcast only the generation to other tabs; each tab independently defers while dirty. Preserve session cookies, settings, chosen period and safe route. Avoid replaying credential URLs. Reauthenticate only when actually required.
5. **Recover predictably.** Handle dynamic load failures and initial entry failure separately. Confirm network/build availability, then allow at most one guarded reload per target generation per tab, for clean state only. Never retry a financial command as part of reload. On repeated failure, show an accessible retry/help screen with safe reference; no looping. On offline transitions, state that live data is unavailable, disable posting and revalidate on reconnect. Test with slow, stale and rollback deployments.
6. **No worker required.** Current code has no worker lifecycle to activate. If later justified, isolate production registration; revalidate worker script, version only app-owned static caches, avoid stale HTML, bypass API and authentication entirely, coordinate waiting/activation after consent, guard controller-change reload and retire only obsolete app-owned generations after clients finish. Never clear unrelated storage. Diagnose any historical device registration separately before attributing stale CSS to it.
7. **About Kost.** Extend the existing Settings surface with actual client version/build, API version/compatibility, connection state and last check. Show revision, build date, install type and release instructions only at an appropriate privilege level. “Check” compares deployed metadata; “Refresh” uses the guarded flow. “Copy diagnostics” previews an allow-list of versions, coarse state, safe error code, timestamp and correlation reference. Exclude names, addresses, amounts, paths, hosts, cookies, tokens, keys, recovery material, environment dumps and stacks. Local-only operation must still work.

**Phone observation:** mixed-looking styling disappeared after a refresh. Plausible alternatives include a retained page, HMR disconnect, mismatched proxy validation, interrupted deployment, historical cache ownership or a CSS/layout difference. None was established as the cause. Compare Safari and standalone mode on the same origin and generation, record the referenced files and response types before any intervention, then compare the visible computed style. A failed asset returning HTML is a separate reproducible defect.

## Cross-cutting conclusions

- **Financial truth and contracts:** preserve approved semantics, integer persistence, local dates, actor attribution and immutable snapshots. UI conversion, save dispatch and stale observations are higher leverage than changing algorithms. Do not silently change the meaning of carried debt, payer, refinance, privacy or approval. If a proposed resolution needs a new financial rule, record it for the owner first.
- **Maintainability and testability:** keep the existing modular monolith. Extract typed response/command boundaries only as each confirmed mismatch is fixed, reuse shared form, identity, overlay and status primitives. Centralize operation outcomes instead of adding retries per screen. Preserve tests for compact financial identities versus account navigation. Large files alone do not block release.
- **Scope and evidence:** the mock adapter and synthetic demos are valuable for UI work but are not production acceptance. Link UI action → serialized body → DTO → service transaction → read-back → rendered totals. Keep mock-only examples out of real calculations. Preserve backend authorization even if controls disappear from the screen.
- **Deployment and documentation:** [historical integration notes](../backend/integration-readiness.md#L30) still describe some implemented wiring as future work. Use the current source, AC matrix and a fresh provenance record. Distinguish installed volumes, application backup, registry-only import and external copies. Operators need an executable rollback procedure for the digest they actually installed.
- **Residual uncertainty:** private control assurance, dependency and image state, hosted branch protections, TLS/proxy behavior, device acceptance, shutdown under load and container disaster recovery remain unproved. Tests of success paths cannot substitute for these gates. See [release decision and checklist](RELEASE_READINESS.md).

