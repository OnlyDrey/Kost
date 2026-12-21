# Requirements Traceability Matrix (Backend — Final WP-14)

Status legend:
- **Implemented**: Production backend implemented, integrated into `@kost/api`, and validated by automated tests.
- **Partially implemented**: Core behavior implemented & tested; specific policy edge cases await product-owner sign-off on `BR-OPEN-*`.
- **Blocked**: Blocked on missing host runtime tool (Docker CLI absent on Windows dev host).
- **Out of scope**: Explicitly excluded from Kost v3.0.0 or deferred to frontend cutover.

## Functional Requirements

| ID | Summary | Status | Evidence / Notes |
| --- | --- | --- | --- |
| FR-001 | Single household, arbitrary participants (login/non-login), private & shared groups | Implemented | `HouseholdModule`, `household-authz.spec.ts` |
| FR-002 | Local username/email auth, admin create/one-time invite, TOTP, recovery codes, admin reset, CLI admin recovery | Implemented | `AuthModule`, `src/cli/recover-admin.ts`, `auth.spec.ts` |
| FR-003 | Profile, password, 2FA, personal preferences, sessions, remembered device, remote revoke, security history | Implemented | `AuthModule`, `HouseholdModule`, `auth.spec.ts` |
| FR-004 | Built-in + custom roles, explicit DENY precedence, per-group/user/module/action/object/field grants | Implemented | `AuthorizationService`, `household-authz.spec.ts` |
| FR-005 | Group membership editing, access requests/approvals, expiry, effective permissions, deactivated historic isolation | Partially implemented | Core implemented; final former-group edge-case policy tracked in `BR-OPEN-07` |
| FR-006 | Admin no default private access, re-auth reasoned time-limited temporary private access, last admin protection, re-auth deletion | Partially implemented | Fully enforced & tested; final sign-off tracked in `BR-OPEN-07` |
| FR-007 | Role matrix, memberships, effective rights, approval requests, sessions, security history, visibility-scoped aggregates | Implemented | `HouseholdModule`, `ReportsModule`, `AuditController` |
| FR-010 | One employment per participant, gross annual/monthly, flat tax %, pre/post-tax named components, expected & actual net | Partially implemented | Supports explicit `PRE_TAX`/`POST_TAX` components; default convention tracked in `BR-OPEN-04` |
| FR-011 | Effective-dated salary/tax/component history, automatic % change, backward-applying first salary | Implemented | `SalariesModule`, `domain/salary.ts`, `domain.spec.ts` |
| FR-012 | Versioned allocation rules (explicit > category > group), 8 methods, block invalid basis without fallback | Partially implemented | All 8 methods implemented & tested; tie/overflow sign-off tracked in `BR-OPEN-05` |
| FR-013 | Hide private gross salary in allocation views, indirect inference notice, separate loan debt vs term rules, exact cent sum | Implemented | `AllocationRulesModule`, `LoansModule`, `e2e-workflow.spec.ts` |
| FR-020 | Expenses with unknown/estimate/final, due date, group/owner, nullable category, vendor, rule, method, payer, auto-summing lines | Implemented | `ExpensesModule`, `e2e-workflow.spec.ts` |
| FR-021 | Recurring templates (DAY/WEEK/MONTH/YEAR, arbitrary interval, anchor day, start/end/maxOccurrences, pause/stop, generate once) | Implemented | `domain/dates.ts`, `ExpensesModule`, `PeriodsModule` |
| FR-022 | Template amount edit updates open unpaid + future; paid unchanged; pause preserves generated; unknown vs confirmed zero | Implemented | `ExpensesModule`, `domain.spec.ts` |
| FR-023 | Due date -> period; actual payment date; full derived statuses + overpaid; multi-payer; separate from contributions | Implemented | `domain/expenses-and-settlements.ts`, `PaymentsModule` |
| FR-024 | User-configured auto-mark paid only when confirmed; late confirmation requires manual action; reversals with reason; edit paid bill preserves payments | Implemented | `ExpensesModule`, `PaymentsModule`, `NotificationsAndJobsService` |
| FR-025 | Expense filters/search/sort (dueDate asc default), detail + allocations/payments, duplicate, template-from-bill, bulk actions | Implemented | `ExpensesModule` |
| FR-030 | Subscriptions linked to expense templates, price history, renewal/binding/cancellation deadlines, alerts, cancel | Implemented | `ExpensesModule`, `NotificationsAndJobsService` |
| FR-031 | Reusable categories (with default rule), vendors, payment methods, descriptions, archive | Implemented | `RegistersModule` |
| FR-032 | Artwork metadata (auto/icon/text<=2/image), validated background (auto/transparent/#RRGGBB), magic-byte image upload | Implemented | `RegistersModule`, `e2e-workflow.spec.ts` |
| FR-033 | Paginated searchable registers (default 5 per page, search all records incl. archived filter) | Implemented | `RegistersModule` |
| FR-040 | Independent group contributions per participant/group/period; share, prior balance, paid, shortfall, recommended contribution | Implemented | `PaymentsModule` |
| FR-041 | Distinguish group shortfall from genuine peer debt; explicit coverage attributions; unmatched group funding | Partially implemented | Approved separation & explicit coverage implemented; pooled-cash policy tracked in `BR-OPEN-01` |
| FR-042 | Partial direct settlements, sender-pending / receiver-auto-approved, proxy approval with reason for non-login recipients | Implemented | `PaymentsModule`, `e2e-workflow.spec.ts` |
| FR-043 | Carry-forward deficit-before-credit priority, repayment plans, reasoned manual balance adjustments | Partially implemented | Approved priority implemented; full multi-bucket ordering tracked in `BR-OPEN-02` |
| FR-044 | One active open month per household, idempotent template & loan installment generation | Implemented | `PeriodsModule`, `e2e-workflow.spec.ts` |
| FR-045 | Manual close with warning checklist, immutable snapshot revisions, post-close corrections, admin re-auth reopen freezing active month | Partially implemented | Core lifecycle implemented & tested; multi-closed-month cascading policy tracked in `BR-OPEN-06` |
| FR-050 | All approved loan types & repayment models, borrowers, separate term & debt rules | Implemented | `LoansModule`, `domain/loans.ts` |
| FR-051 | Full amortization schedule, expected vs actual balance, full payment posts scheduled principal once, partial requires explicit principal | Partially implemented | Enforced strictly (`PARTIAL_LOAN_PRINCIPAL_REQUIRED`); partial fee/interest convention tracked in `BR-OPEN-03` |
| FR-052 | Effective-dated rate/fee history, manual reconciliation, extra repayment linked expense, deferrals (interest-only / capitalized) | Implemented | `LoansModule`, `domain.spec.ts` |
| FR-053 | Refinancing preview & execution creating independent loan + weighted debt rule while preserving old loans | Implemented | `LoansModule`, `domain/loans.ts` |
| FR-054 | Credit cards separating carried principal debt from monthly variable invoice | Implemented | `LoansModule` |
| FR-055 | Private loans separating LENT vs BORROWED, irregular repayments, incoming reduces receivable not salary | Implemented | `LoansModule`, `e2e-workflow.spec.ts` |
| FR-056 | Full remaining debt forecast; 12–60 month expense forecast with estimated markers; no speculative simulation | Implemented | `ReportsModule`, `performance.spec.ts` |
| FR-060 | Scoped dashboard metrics (personal/household/group) + widget layout persistence | Implemented | `ReportsModule`, `HouseholdModule` |
| FR-061 | Monthly/yearly/category(incl. uncategorized)/allocation reports, comparisons, formula-safe CSV export, shareable saved configs | Implemented | `ReportsModule` |
| FR-062 | Forecasts, authorization-scoped global search, saved filters & table layouts | Implemented | `ReportsModule`, `HouseholdModule` |
| FR-063 | Central immutable audit history API with text/module/entity/actor filters, UTC timestamps, static actor names | Implemented | `AuditModule`, `AuditController` |
| FR-064 | Upcoming due/overdue/subscription renewal alerts, notification center, push subscription storage, zero amounts in payloads | Implemented | `NotificationsModule`, `e2e-workflow.spec.ts` |
| FR-065 | Versioned own-format export/import (dry-run preview + atomic apply), full SQLite backup & restore | Implemented | `DataManagementModule`, `backup-import-ops.spec.ts` |
| FR-070–072 | Responsive UI, navigation, D4/S5 branding, i18n | Out of scope | Preserved untouched in `apps/web` |
| FR-073 | Env config + web setup wizard API + admin household settings (currency display without conversion, IANA TZ, job/backup/log config) | Implemented | `env.ts`, `AuthModule`, `HouseholdModule` |
| FR-074 | Health/readiness, system status API, consistent SQLite backups (optional AES-256-GCM), maintenance-mode restore, CLI recovery | Implemented | `HealthModule`, `DataManagementModule`, `src/cli/*` |

## Non-Functional Requirements

| ID | Summary | Status | Notes |
| --- | --- | --- | --- |
| NFR-01 | Modular monolith, pure domain engines, strict TS, ESLint, OpenAPI, zero `any` | Implemented | Verified via `api:typecheck`, `api:build`, `lint`, `openapi:generate` |
| NFR-02 | English `snake_case` schema, FK/unique constraints, transactions, migrations, UUIDs, UTC timestamps, BigInt minor units, PostgreSQL path | Implemented | 51 Prisma models, `20261221120000_init` |
| NFR-03 | Server sessions, HttpOnly cookies, CSRF, `scrypt`, rate limiting, AES-256-GCM TOTP, re-auth | Implemented | Verified in `auth.spec.ts` & `household-authz.spec.ts` |
| NFR-04 | Persistent storage, encrypted backups, no telemetry or mandatory external dependencies | Implemented | Verified in `backup-import-ops.spec.ts` |
| NFR-05 | Optimistic locking (`version` + `409`), idempotency keys, atomic invariants, append-only audit | Implemented | Verified across tests |
| NFR-06 | Unlimited financial audit history, configurable security log retention, redacted structured logs, no amounts in notifications | Implemented | Verified in `foundation.spec.ts`, `e2e-workflow.spec.ts` |
| NFR-07 | WCAG 2.2 AA frontend accessibility | Out of scope | Frontend scope |
| NFR-08 | Multi-stage non-root Docker image, graceful shutdown, healthcheck, persistent volumes, internal scheduler | Blocked (runtime check) | Dockerfile, Compose & Portainer stack authored; runtime Docker build/smoke requires host with Docker CLI |
| NFR-09 | GHCR / Docker Hub release tags | Out of scope | Publishing not authorized |
| NFR-10 | English code/docs, nb/en preferences, display currency symbol without conversion | Implemented | Verified |
| NFR-11 | GPL-3.0, deterministic synthetic dev seed, isolated test DBs, comprehensive automated suites | Implemented | All API test suites pass |
| NFR-12 | Backend authoritative for permissions, calculations, schedules, transactions, snapshots | Implemented | Verified; frontend cutover deferred |
