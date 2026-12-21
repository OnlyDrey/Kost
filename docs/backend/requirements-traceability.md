# Requirements Traceability Matrix (Backend)

Status legend:
- **Implemented**: Production backend implemented, integrated, and validated by automated tests.
- **Partially implemented**: Core implemented; specific sub-behavior awaits open business decision or frontend cutover.
- **Not implemented**: Scheduled in upcoming work package.
- **Conflicting**: Mock/frontend behavior diverges from approved requirements (documented).
- **Blocked**: Blocked on explicit product-owner business rule approval (`BR-OPEN-*`) or missing host tool.
- **Out of scope**: Explicitly excluded from Kost v3.0.0 or deferred to frontend integration.

## Functional Requirements

| ID | Summary | Target WP | Status | Notes / Discrepancies / Blockers |
| --- | --- | --- | --- | --- |
| FR-001 | Single household, arbitrary participants (with/without login), private & shared groups | WP-03 | Not implemented | |
| FR-002 | Local username/email auth, admin create/one-time invite, TOTP, recovery codes, admin reset, CLI recovery, no public signup | WP-02 | Not implemented | Mock has no real auth |
| FR-003 | Profile, password, 2FA, theme/language/locale/dashboard/notifications prefs, sessions, remembered device, revoke, login history | WP-02, WP-03 | Not implemented | |
| FR-004 | Built-in + custom roles, explicit deny precedence, per-group/user/module/action/object/field rights | WP-03 | Not implemented | Mock uses UI-only role check |
| FR-005 | Group membership editing, access requests/approvals, expiry, effective permissions, deactivated member historic-only scope | WP-03 | Not implemented | Subject to final sign-off on `BR-OPEN-07` |
| FR-006 | Admin no default private access, re-auth reasoned time-limited temporary private access, last admin protection, re-auth deletion | WP-02, WP-03 | Not implemented | Subject to final sign-off on `BR-OPEN-07` |
| FR-007 | Role matrix, memberships, effective rights, approval requests, sessions, security history, scoped aggregates/exports | WP-03, WP-10, WP-11 | Not implemented | |
| FR-010 | One employment per participant, gross annual/monthly salary, flat tax %, named fixed components, expected & actual net | WP-05 | Not implemented | Component pre/post-tax convention tracked in `BR-OPEN-04` |
| FR-011 | Effective-dated salary/tax/component history, automatic % change, backward-applying first salary | WP-05 | Not implemented | Mock stores single current salary only |
| FR-012 | Versioned allocation rules (explicit > category > group), equal/income/percent/fixed/single/weight/fixed+remainder/combined, block invalid | WP-07 | Not implemented | Complex tie/overflow edge cases tracked in `BR-OPEN-05` |
| FR-013 | Hide private gross salary in allocation views, disclose indirect inference, separate loan debt vs term rules, exact cent sum | WP-07 | Not implemented | |
| FR-020 | Independent expenses, unknown/estimate/final, due date, group/private owner, nullable category, vendor, rule, method, payer, invoice lines | WP-05 | Not implemented | |
| FR-021 | Recurring templates (weekly/bi-monthly/quarterly/half-yearly/yearly/custom X d/w/m/y), anchor day, start/end/count, pause, generate once | WP-04, WP-05 | Not implemented | Mock only supports monthly interval N |
| FR-022 | Template amount edit updates open unpaid + future; paid unchanged; pause preserves generated; unknown vs confirmed zero | WP-05 | Not implemented | |
| FR-023 | Due date determines period; payment date actual; statuses unpaid/partial/paid/overdue/awaiting_amount/expected/planned/cancelled + overpaid; multi-payer | WP-05, WP-08 | Not implemented | |
| FR-024 | User-configured auto-mark paid at due date only with confirmed amount; late confirmation requires manual action; reversals with reason; edit paid bill recomputes status | WP-08, WP-11 | Not implemented | |
| FR-025 | Expense filter/search/sort (due asc default), detail + allocations/history/payments, bulk status actions | WP-05 | Not implemented | Date presentation `dd.MM.yyyy` is frontend; API uses ISO `YYYY-MM-DD` |
| FR-030 | Subscriptions linked to expense templates, price history, renewal/binding/cancellation deadlines, alerts, cancel | WP-05, WP-11 | Not implemented | |
| FR-031 | Shared categories, vendors, payment methods with description, archive, category default rule | WP-04 | Not implemented | |
| FR-032 | Register artwork metadata (auto/icon/text/image, validated background auto/transparent/#RRGGBB, safe image upload) | WP-04 | Not implemented | |
| FR-033 | Paginated searchable registers (default 5 per page, search all records incl. archived filter) | WP-04 | Not implemented | |
| FR-040 | Contributions per participant/group/period independent of expense payments, show share/prior balance/paid/missing/recommended | WP-08 | Not implemented | |
| FR-041 | Distinguish group shortfall from genuine peer debt, explicit funding coverage attribution, unmatched group coverage | WP-08 | Not implemented | Pooled-funding policy tracked in `BR-OPEN-01` |
| FR-042 | Partial direct settlements, sender-pending / receiver-auto-approved, proxy approval for non-login recipients | WP-08 | Not implemented | |
| FR-043 | Carry-forward surplus/deficit priority (reduce own deficit first), repayment plans, reasoned manual balance adjustments | WP-08, WP-09 | Not implemented | Full multi-priority ordering tracked in `BR-OPEN-02` |
| FR-044 | One active open month per household, idempotent template generation, period queries | WP-09 | Not implemented | |
| FR-045 | Manual close with consolidated warning checklist, immutable snapshots/revisions, post-close corrections, admin re-auth reopen | WP-09 | Not implemented | Multi-month cascading delta policy tracked in `BR-OPEN-06` |
| FR-050 | Loans (mortgage/car/consumer/refinanced/student/credit_card_debt/private; annuity/serial/interest_free/interest_only/standalone), borrowers, rules | WP-06 | Not implemented | |
| FR-051 | Full term schedule, expected vs actual balance, full payment posts scheduled principal once, partial requires explicit principal | WP-06, WP-08 | Not implemented | Partial term breakdown policy tracked in `BR-OPEN-03` |
| FR-052 | Effective-dated rate/condition history, principal reconciliation, extra repayment linked expense, deferrals | WP-06 | Not implemented | |
| FR-053 | Refinancing new independent loan, manually close old loans, weighted allocation from shared + individual old principal | WP-06 | Not implemented | |
| FR-054 | Credit cards with monthly variable invoice separate from carried principal debt, no double counting | WP-06 | Not implemented | |
| FR-055 | Private loans lent vs borrowed, counterpart (external or participant), irregular repayments, incoming reduces receivable not salary | WP-06 | Not implemented | |
| FR-056 | Full remaining debt forecast; general expense forecast 12–60 months with estimated markers; no speculative simulation | WP-06, WP-10 | Not implemented | |
| FR-060 | Scoped dashboard metrics (personal/household/group), widget layout persistence | WP-10 | Not implemented | |
| FR-061 | Monthly/yearly/category(incl. uncategorized)/allocation/contribution/settlement/salary/debt/subscription reports, comparisons, CSV/JSON/XLSX exports, saved configs | WP-10 | Not implemented | |
| FR-062 | Forecast API, authorization-scoped global search, saved table layouts | WP-10 | Not implemented | |
| FR-063 | Central audit history API with text/type/object/actor filters, immutable UTC records, static actor names | WP-11 | Not implemented | |
| FR-064 | Upcoming/overdue/subscription renewal alerts, notification center API, push subscription storage, no amounts in push payload | WP-11 | Not implemented | |
| FR-065 | Versioned own-format import/export (dry-run preview + atomic apply), full DB backup & restore | WP-12 | Not implemented | |
| FR-070–072 | Responsive UI, navigation, D4/S5 branding, i18n | — | Out of scope (frontend) | Existing frontend preserved untouched; backend stores user preferences & household settings |
| FR-073 | Env tech config + first-time setup wizard API + household UI settings (currency symbol without conversion, IANA TZ, backup/job/log settings) | WP-01, WP-02, WP-03 | Not implemented | |
| FR-074 | Health/readiness endpoints, system status UI API, consistent SQLite backups, encrypted download, maintenance-mode restore, CLI admin recovery | WP-01, WP-02, WP-12 | Not implemented | |

## Non-Functional Requirements

| ID | Summary | Target WP | Status | Notes |
| --- | --- | --- | --- | --- |
| NFR-01 | Modular monolith, strict TS, ESLint/Prettier, standardized errors, OpenAPI, no uncontrolled `any` | WP-01–WP-13 | Not implemented | |
| NFR-02 | English `snake_case` schema, FK/check/unique constraints, transactions, migrations, UUIDs, UTC timestamps, SQLite + PostgreSQL path | WP-01 | Not implemented | |
| NFR-03 | Server sessions, secure cookies, CSRF, adaptive password hashing, rate limiting, encrypted TOTP/recovery, re-auth | WP-02 | Not implemented | |
| NFR-04 | Protected persistent storage, optional password-encrypted backups, no telemetry or mandatory external services | WP-01, WP-12 | Not implemented | |
| NFR-05 | Optimistic concurrency (`version` + `409`), idempotency keys, atomic invariants, tamper-resistant audit | WP-01–WP-11 | Not implemented | |
| NFR-06 | Unlimited financial history, configurable technical/security log retention, structured redacted logs | WP-01, WP-11 | Not implemented | |
| NFR-07 | WCAG 2.2 AA frontend accessibility | — | Out of scope (frontend) | |
| NFR-08 | Multi-stage non-root Docker image, graceful shutdown, healthcheck, internal jobs, persistent mounts | WP-12 | Not implemented | Host Docker runtime verification blocked unless Docker is available |
| NFR-09 | GHCR / Docker Hub release tags | — | Out of scope (no publish/push authorized) | |
| NFR-10 | English code/docs, nb/en locale prefs, household currency symbol without conversion | WP-03 | Not implemented | |
| NFR-11 | GPL-3.0, deterministic synthetic fixtures, separate test DBs, comprehensive automated suites | WP-01–WP-13 | Not implemented | |
| NFR-12 | Backend authoritative for permissions, calculations, schedules, transactions, snapshots; no mock in production | WP-01–WP-13 | Not implemented | |

## Open Business Decisions (`BR-OPEN-*`)

| ID | Decision area | Backend handling strategy |
| --- | --- | --- |
| `BR-OPEN-01` | Funding reconciliation (pooled cash, unmatched coverage) | Implement explicit `coverage_attributions` and surface `unmatchedFundingMinor` explicitly without inferring peer debt; do not fabricate creditors. |
| `BR-OPEN-02` | Carry-forward priority ordering | Implement approved rule: reduce own carried deficit before treating surplus as new credit; keep group shortfall and peer debt separate; expose itemized balance breakdown. |
| `BR-OPEN-03` | Partial loan terms breakdown | Require explicit `principalMinor` (plus optional `interestMinor`/`feeMinor`) on partial loan payments; post scheduled principal once on full payment. |
| `BR-OPEN-04` | Salary component pre-tax vs post-tax treatment | Support explicit `taxTreatment: "PRE_TAX" | "POST_TAX"` per component (defaulting to `POST_TAX` matching existing demo formula) and document for sign-off. |
| `BR-OPEN-05` | Complex allocation validation & ties | Strictly validate all methods (no silent fallback); deterministic largest-remainder with stable participant ID tie-breaking; document combined/fixed+remainder constraints. |
| `BR-OPEN-06` | Multi-month post-close corrections | Preserve immutable `period_revisions`, record explicit `period_corrections`, propagate net delta to active open period; document multi-closed-month cascading policy. |
| `BR-OPEN-07` | Operational permission edge cases | Enforce deny-precedence RBAC, private isolation, deactivated historic-only view, temp admin re-auth + expiry, last-admin protection; document final review points. |
| `BR-OPEN-08` | Brand asset rendering on mobile devices | Frontend/device concern; out of scope for backend. |
