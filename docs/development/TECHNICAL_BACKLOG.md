# Kost v3.0.0 technical backlog and implementation roadmap

Work approved for a later version after the independent audit is on [its own page](future-versions.md). The original audit statuses below are retained. The [implementation task register](TECHNICAL_IMPLEMENTATION_PLAN.md) records current dispositions by finding.

**Planning only · 2026-12-24 · NOT READY** · [Evidence and reproduction notes](TECHNICAL_READINESS_AUDIT.md) · [Release checklist](RELEASE_READINESS.md)

Each of the 44 findings appears once below. IDs link to the audit entry containing implementation evidence, impact, recommended change and required tests. The first two digits are the TECH area. Shared packages are coordination boundaries, not instructions to ship all entries together.

- **P0** confirmed critical integrity defect, block release. **P1** material risk, defect or required evidence, normally block v3.0.0. **P2** plan separately unless an acceptance threshold fails. **P3** optional. Effort is independent: XS isolated tweak; S focused change; M related components; L multiple modules; XL architectural. No calendar estimates.
- Dependencies are package prerequisites for completion. Test design, reproductions and immediate containment can start before dependencies land. “—” means no new prerequisite. Migration = **No** planned schema change or **Conditional** on design evidence, not permission to alter the schema. A suite may exercise migrations without requiring one itself. No change to a PD-01–14 decision is authorized.
- Target **3.0.0** includes the release-candidate verification gates; **3.0.x** is a maintenance candidate, not an approved release. Promote optional work only for measured need or a specified release criterion.

## Consolidated queue

| ID | Finding | Status | Priority | Effort | Dependencies | Migration | Target release | Package |
|---|---|---|---|---|---|---|---|---|
| [05-06](TECHNICAL_READINESS_AUDIT.md#05-06-edits-dispatched-as-creates) | Edits dispatched as creates | PARTIAL | P0 | L | CONTRACT | No | 3.0.0 | WRITE |
| [05-07](TECHNICAL_READINESS_AUDIT.md#05-07-concurrent-balance-replacement) | Concurrent balance replacement | PARTIAL | P0 | M | CONTRACT | No | 3.0.0 | BAL |
| [10-02](TECHNICAL_READINESS_AUDIT.md#10-02-contract-and-candidate-parity-gate) | Contract and candidate parity gate | PARTIAL | P1 | M | — | No | 3.0.0 | CONTRACT |
| [05-12](TECHNICAL_READINESS_AUDIT.md#05-12-group-and-distribution-edit-semantics) | Group and distribution edit semantics | PARTIAL | P1 | M | CONTRACT | No | 3.0.0 | WRITE |
| [05-19](TECHNICAL_READINESS_AUDIT.md#05-19-responsible-payer-on-edit) | Responsible payer on edit | PARTIAL | P1 | M | CONTRACT | No | 3.0.0 | WRITE |
| [05-17](TECHNICAL_READINESS_AUDIT.md#05-17-automatic-posting-and-job-failures) | Automatic posting and job failures | PARTIAL | P1 | M | CONTRACT | No | 3.0.0 | BAL |
| [05-08](TECHNICAL_READINESS_AUDIT.md#05-08-expense-response-fidelity-and-cancellation) | Expense response fidelity and cancellation | PARTIAL | P1 | M | CONTRACT | No | 3.0.0 | READ |
| [05-09](TECHNICAL_READINESS_AUDIT.md#05-09-date-and-money-boundary) | Date and money boundary | PARTIAL | P1 | M | CONTRACT | No | 3.0.0 | READ |
| [05-11](TECHNICAL_READINESS_AUDIT.md#05-11-incomplete-collections) | Incomplete collections | PARTIAL | P1 | M | CONTRACT | No | 3.0.0 | READ |
| [09-03](TECHNICAL_READINESS_AUDIT.md#09-03-durable-mutation-audit) | Durable mutation audit | PARTIAL | P1 | M | CONTRACT | Conditional | 3.0.0 | AUDIT |
| [04-04](TECHNICAL_READINESS_AUDIT.md#04-04-financial-submission-lifecycle) | Financial submission lifecycle | PARTIAL | P1 | M | CONTRACT, AUDIT | Conditional | 3.0.0 | INTENT |
| [05-16](TECHNICAL_READINESS_AUDIT.md#05-16-replay-guarantees-across-commands) | Replay guarantees across commands | PARTIAL | P1 | M | CONTRACT, AUDIT | Conditional | 3.0.0 | INTENT |
| [05-13](TECHNICAL_READINESS_AUDIT.md#05-13-close-reopen-and-mutation-serialization) | Close, reopen and mutation serialization | PARTIAL | P1 | L | BAL, AUDIT | Conditional | 3.0.0 | PERIOD |
| [05-14](TECHNICAL_READINESS_AUDIT.md#05-14-close-warning-acknowledgement) | Close warning acknowledgement | PARTIAL | P1 | S | BAL, AUDIT | No | 3.0.0 | PERIOD |
| [05-15](TECHNICAL_READINESS_AUDIT.md#05-15-atomic-recalculation-and-generation) | Atomic recalculation and generation | PARTIAL | P1 | L | BAL, AUDIT | Conditional | 3.0.0 | PERIOD |
| [05-18](TECHNICAL_READINESS_AUDIT.md#05-18-historical-data-validation) | Historical data validation | PARTIAL | P1 | S | BAL, AUDIT | No | 3.0.0 | PERIOD |
| [05-10](TECHNICAL_READINESS_AUDIT.md#05-10-authoritative-balances-and-loan-flows) | Authoritative balances and loan flows | PARTIAL | P1 | L | READ, WRITE, INTENT, PERIOD | No | 3.0.0 | PARITY |
| [04-02](TECHNICAL_READINESS_AUDIT.md#04-02-render-containment) | Render containment | MISSING | P1 | M | CONTRACT | No | 3.0.0 | UX |
| [04-03](TECHNICAL_READINESS_AUDIT.md#04-03-transport-deadlines-and-stale-views) | Transport deadlines and stale views | PARTIAL | P1 | M | CONTRACT | No | 3.0.0 | UX |
| [04-05](TECHNICAL_READINESS_AUDIT.md#04-05-errors-conflicts-and-dirty-forms) | Errors, conflicts and dirty forms | PARTIAL | P1 | M | CONTRACT | No | 3.0.0 | UX |
| [01-03](TECHNICAL_READINESS_AUDIT.md#01-03-removed-bundle-fallback) | Removed bundle fallback | PARTIAL | P1 | S | — | No | 3.0.0 | DEL |
| [03-01](TECHNICAL_READINESS_AUDIT.md#03-01-version-and-connection-surface) | Version and connection surface | PARTIAL | P1 | M | — | No | 3.0.0 | DEL |
| [02-04](TECHNICAL_READINESS_AUDIT.md#02-04-coordinated-update-and-stale-client-recovery) | Coordinated update and stale-client recovery | MISSING | P1 | M | DEL, UX, INTENT | No | 3.0.0 | UPDATE |
| [07-05](TECHNICAL_READINESS_AUDIT.md#07-05-pre-migration-and-scheduled-recovery-sets) | Pre-migration and scheduled recovery sets | PARTIAL | P1 | L | — | Conditional | 3.0.0 | BACKUP |
| [07-06](TECHNICAL_READINESS_AUDIT.md#07-06-restore-staging-and-rollback-fidelity) | Restore staging and rollback fidelity | PARTIAL | P1 | L | BACKUP | No | 3.0.0 | RESTORE |
| [09-04](TECHNICAL_READINESS_AUDIT.md#09-04-readiness-and-job-diagnostics) | Readiness and job diagnostics | PARTIAL | P1 | S | — | No | 3.0.0 | OPS |
| [09-05](TECHNICAL_READINESS_AUDIT.md#09-05-bounded-logs-and-safe-diagnostics) | Bounded logs and safe diagnostics | PARTIAL | P1 | S | — | No | 3.0.0 | OPS |
| [08-05](TECHNICAL_READINESS_AUDIT.md#08-05-production-security-assurance) | Production security assurance | PARTIAL | P1 | M | CONTRACT | No | 3.0.0 | SEC |
| [08-06](TECHNICAL_READINESS_AUDIT.md#08-06-current-supply-chain-assurance) | Current supply-chain assurance | UNVERIFIED | P1 | M | — | No | 3.0.0 | CISEC |
| [10-04](TECHNICAL_READINESS_AUDIT.md#10-04-deployment-regression-automation) | Deployment regression automation | MISSING | P1 | M | BACKUP, RESTORE, DEL, OPS | No | 3.0.0 | CIOPS |
| [07-07](TECHNICAL_READINESS_AUDIT.md#07-07-real-install-and-upgrade-certification) | Real install and upgrade certification | UNVERIFIED | P1 | M | CIOPS, SEC, CISEC | No | 3.0.0 | CONTAINER |
| [01-05](TECHNICAL_READINESS_AUDIT.md#01-05-end-to-end-cache-coherence) | End-to-end cache coherence | UNVERIFIED | P1 | S | UPDATE, PARITY, SEC, CONTAINER | No | 3.0.0 | DEVICE |
| [10-03](TECHNICAL_READINESS_AUDIT.md#10-03-browser-accessibility-and-device-evidence) | Browser, accessibility and device evidence | PARTIAL | P1 | M | UPDATE, PARITY, SEC, CONTAINER | No | 3.0.0 | DEVICE |
| [07-09](TECHNICAL_READINESS_AUDIT.md#07-09-operator-instructions-and-portability) | Operator instructions and portability | PARTIAL | P1 | S | CONTAINER, RESTORE | No | 3.0.0 | DOC |
| [10-05](TECHNICAL_READINESS_AUDIT.md#10-05-release-provenance-and-publication-controls) | Release provenance and publication controls | MISSING | P1 | M | DEVICE, DOC, CISEC, CONTRACT | No | 3.0.0 | PUBLISH |
| [01-04](TECHNICAL_READINESS_AUDIT.md#01-04-static-cache-tiers) | Static cache tiers | PARTIAL | P2 | S | — | No | 3.0.x | DEL |
| [07-08](TECHNICAL_READINESS_AUDIT.md#07-08-runtime-containment-and-capacity) | Runtime containment and capacity | PARTIAL | P2 | S | — | No | 3.0.x | OPS |
| [03-02](TECHNICAL_READINESS_AUDIT.md#03-02-about-and-diagnostic-export) | About and diagnostic export | PARTIAL | P2 | S | DEL, OPS | No | 3.0.x | ABOUT |
| [06-03](TECHNICAL_READINESS_AUDIT.md#06-03-startup-and-interaction-budget) | Startup and interaction budget | PARTIAL | P2 | M | READ, DEL | No | 3.0.x | PERF |
| [06-04](TECHNICAL_READINESS_AUDIT.md#06-04-workspace-fan-out-and-revalidation) | Workspace fan-out and revalidation | PARTIAL | P2 | M | READ, DEL | No | 3.0.x | PERF |
| [06-05](TECHNICAL_READINESS_AUDIT.md#06-05-query-and-archive-scaling) | Query and archive scaling | PARTIAL | P2 | M | READ, DEL | Conditional | 3.0.x | PERF |
| [06-06](TECHNICAL_READINESS_AUDIT.md#06-06-transfer-compression) | Transfer compression | UNVERIFIED | P2 | XS | READ, DEL | No | 3.0.x | PERF |
| [02-05](TECHNICAL_READINESS_AUDIT.md#02-05-disconnected-shell-experience) | Disconnected shell experience | MISSING | P3 | S | UPDATE, CONTRACT | No | Future | LATER |
| [10-06](TECHNICAL_READINESS_AUDIT.md#10-06-ci-cost-and-feedback) | CI cost and feedback | PARTIAL | P3 | S | UPDATE, CONTRACT | No | Future | LATER |

## Efficient sequence

1. **Contain and reproduce.** Do not deploy. Establish CONTRACT tests for write routing, read fidelity and repayment ordering first. Guard accidental creation on edit and fix stale principal replacement independently. For already deployed test installations, compare copies of events, balances, IDs and schedules with operator authorization. Do not merge, delete or reassign records by heuristic.
2. **Parallel work without a schema project.** Run WRITE, BAL and READ after baseline fixtures; introduce transaction-aware AUDIT and UX in parallel. Independently start DEL, BACKUP, OPS and CISEC. Keep changes reviewable per command; gate edited paths against the actual API. Do not wait for the optional About UI before fixing delivery.
3. **Enforce consistency.** Finish INTENT and PERIOD against the shared transaction patterns; then prove PARITY. Complete RESTORE, UPDATE and SEC. Confirm an authorized reader still gets the correct scope after every optimization. Never change rounding, permission or settlement rules just to reconcile two implementations.
4. **Prove the artifact.** Run CIOPS and freeze the tested candidate; finish CONTAINER, then DEVICE and DOC. Recheck security scans on that digest. PUBLISH is a dry run until explicit release approval. Any subsequent artifact change invalidates the corresponding evidence.
5. **Optional after stabilization.** Schedule ABOUT, PERF, nonblocking DEL/OPS refinements and LATER by measured impact. Do not make new infrastructure or a service worker a prerequisite for this single-household architecture.

## Work packages

“API” is code impact, not who runs the tests. Both = frontend plus backend; Yes = backend required; Client, Docs, CI, Ops or Test = no backend implementation assumed. “Manual” indicates operator, browser, product or security sign-off beyond automated checks. Reasoning is recommended task depth, not delivery effort.

| Package | Finding IDs | Depends on | API | Migration | Manual | Reasoning | Scope and outcome | Required tests / evidence |
|---|---|---|---|---|---|---|---|---|
| CONTRACT | 10-02 | — | Test | No | Yes | High | Capture wire and candidate baselines first. Add currently failing contract examples as release checks; finish end-to-end after repairs. | Versioned fixture exchange, direct test exits and deploy-path triggers. |
| WRITE | 05-06, 05-12, 05-19 | CONTRACT | Yes | No | Yes | High | Guard existing-ID saves immediately. Deliver separate loan/card, membership/rule and explicit payer fixes. | ID and count preservation, access transitions and payer round-trip. |
| BAL | 05-07, 05-17 | CONTRACT | Yes | No | Yes | High | Repair private balance replacement first; follow with ordinary principal and scheduled postings. | File SQLite barriers, ledger sums, restart, job failure. |
| READ | 05-08, 05-09, 05-11 | CONTRACT | Both | No | Yes | High | Fix response fields and cancel command, then date/precision boundaries and completeness of collections. | Real DTO round-trip, boundary values and paging. |
| AUDIT | 09-03 | CONTRACT | Yes | Conditional | No | High | Introduce transaction-aware mandatory audit and failure semantics; roll through each financial handler. | Injected failures and immutable, scope-filtered events. |
| INTENT | 04-04, 05-16 | CONTRACT, AUDIT | Both | Conditional | Yes | High | Define operation identity and reconciliation, then client busy/unknown-result states. Do not wait to disable unsafe repeats. | Lost response, payload mismatch, retry after restart. |
| PERIOD | 05-13, 05-14, 05-15, 05-18 | BAL, AUDIT | Both | Conditional | Yes | High | Separate changes for period fencing, reviewed warnings, salary/generation rollback and carry-forward validation. | Close races, immutable revisions and fault injection. |
| PARITY | 05-10 | READ, WRITE, INTENT, PERIOD | Both | No | Yes | High | Replace demonstrator paths with authorized server data and commands; verify each approved financial journey independently. | PD scenarios with reconciliation, principal, refinance and correction evidence. |
| UX | 04-02, 04-03, 04-05 | CONTRACT | Client | No | Yes | Medium | Split render containment, request lifetimes and localized conflict/dirty UX into small changes. Share state with UPDATE and INTENT. | Render throw, out-of-order reads, expiry, network and keyboard recovery. |
| DEL | 01-03, 01-04, 03-01 | — | Both | No | Yes | Medium | Fix MIME/fallback and metadata first, then cache tiers. One release identifier and per-build evidence, no automatic server upgrade. | H probe matrix, paired builds, proxy variants, rollback. |
| UPDATE | 02-04 | DEL, UX, INTENT | Client | No | Yes | High | Add a worker-free compatible build prompt, safe apply and bounded entry recovery. Exercise old/new tabs. | Cold/warm offline transitions, unsaved forms, failed update and no loop. |
| BACKUP | 07-05 | — | Yes | Conditional | Yes | High | Protect pre-migration and daily recovery sets with retention and independent storage. Reuse CLI integrity tooling. | Fresh versus existing volume, restored uploads and keys, disk faults. |
| RESTORE | 07-06 | BACKUP | Yes | No | Yes | High | Quiesce writers, stage restore and verify coherent cutover on supported operator paths. | Interruptions, incompatible set, WAL, failed-state preservation. |
| OPS | 07-08, 09-04, 09-05 | — | Both | No | Yes | Medium | Gate readiness, startup and local failure reporting. Bound logs before release; measure optional capacity improvements separately. | Maintenance and failure probes, log rotation and diagnostics redaction. |
| SEC | 08-05 | CONTRACT | Both | No | Yes | High | Privately confirm production control policy, actor/resource checks and browser behavior. Retest after affected changes. | Sign-off with authorization matrix and proxy/browser evidence, no private data published. |
| CISEC | 08-06 | — | CI | No | Yes | Medium | Define dependency, secret and image assurance for exact artifacts; verify resolution and update policy. | Clean or formally resolved results under release policy, matching SBOM. |
| CIOPS | 10-04 | BACKUP, RESTORE, DEL, OPS | CI | No | No | High | Make synthetic recovery and single-image smoke repeatable in CI. Can scaffold jobs early. | Checks fail on broken migration/startup and validate rollback. |
| CONTAINER | 07-07 | CIOPS, SEC, CISEC | Ops | No | Yes | High | Run actual clean and prior-volume upgrades with the tested digest and target storage/proxy. Check both orchestrator surfaces. | AMD64 Compose and Portainer acceptance record; verify each advertised architecture. |
| DEVICE | 01-05, 10-03 | UPDATE, PARITY, SEC, CONTAINER | Test | No | Yes | High | Keep a small browser gate and perform physical phone, desktop and warm-cache acceptance on final candidate. | Language, accessibility, overflow, keyboard, saved state and generation evidence. |
| DOC | 07-09 | CONTAINER, RESTORE | Docs | No | Yes | Medium | Validate and align current operator instructions, compatibility and recovery claims. | Independent clean install and recovery from the runbook. |
| PUBLISH | 10-05 | DEVICE, DOC, CISEC, CONTRACT | CI | No | Yes | High | Dry-run notes, tags, image provenance and rollback packet. Require all mandatory rows and explicit owner approval before publication. | Promotion without rebuild; never publish from PR validation. |
| ABOUT | 03-02 | DEL, OPS | Both | No | Yes | Medium | Add optional About and sanitized diagnostic copy using the minimal metadata contract. | Unauthorized fields absent; unavailable and offline states verified. |
| PERF | 06-03, 06-04, 06-05, 06-06 | READ, DEL | Both | Conditional | Yes | Medium | Baseline on target hardware before query, bundle, network or proxy tuning. Keep only measured wins. | Compare latency, bytes, query counts and memory with identical fixtures. |
| LATER | 02-05, 10-06 | UPDATE, CONTRACT | Client/CI | No | Yes | Low | Optional generic cold-offline experience and independent workflow cost tuning; not an offline financial ledger. | Test cache exclusions and compare job timing without cutting coverage. |

## Decisions before opening migration work

- **04-04 / 05-16:** inspect the existing idempotency data model, retention and command-specific unique keys before extending it. Require the logical request identity and recorded outcome to survive the intended retry window. Do not retry a write on a timer or reuse an identity for a distinct payment.
- **05-13 / 05-15:** use transactional predicates and existing versions first. A database constraint or explicit pending-generation state needs an ADR, conflict detection on copied data and forward/rollback rehearsal. Do not silently close periods to make a constraint fit.
- **09-03:** prefer transaction-local audit inserts. Additional durable delivery storage only if an external side effect truly requires it; no external telemetry dependency.
- **07-05:** reuse existing backup records, settings and job history. Add metadata only for proven gaps in recovery-set identity, retention or durable scheduling.
- **06-05:** require an actual query plan, measured dataset and before/after comparison before adding indexes. Do not move authorization filtering after paging.
- Any approved migration must preserve stable IDs, FK relationships, events and prior revisions, verify the previous installation on a disposable copy, and have a tested recovery set and compatible application digest. Any unresolved financial or access interpretation goes to the owner, not the migration.
