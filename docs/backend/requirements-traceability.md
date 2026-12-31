# Requirements Traceability Matrix (Backend — Post-QA & Approved `PD-01`..`PD-14`)

Status legend:
- **Implemented**: Production backend implemented, integrated into `@kost/api`, and validated by automated tests (including all owner-approved decisions `PD-01`..`PD-14`).
- **Blocked**: Blocked on missing host runtime tool (Docker CLI absent on Windows dev host; static validation passed, reproducible Linux AMD64 smoke script prepared).
- **Out of scope**: Explicitly excluded from Kost v3.0.0 or deferred to frontend cutover.

## Functional Requirements

| ID | Summary | Status | Evidence / Notes |
| --- | --- | --- | --- |
| FR-001 | Single household, arbitrary participants (login/non-login), private & shared groups | Implemented | `HouseholdModule`, `household-authz.spec.ts`, `security-and-auth-hardening.spec.ts` |
| FR-002 | Local username/email auth, admin create/one-time invite, TOTP, recovery codes, account recovery with an independent factor (PD-IPA-08, PD-IPA-15), CLI admin recovery, conditional 15/8 password policy & configurable global lockout (`PD-14`) | Implemented | `AuthModule`, `src/cli/recover-admin.ts`, `auth.spec.ts`, `security-and-auth-hardening.spec.ts` |
| FR-003 | Profile, password, 2FA, personal preferences, sessions, remembered device, remote revoke, security history | Implemented | `AuthModule`, `HouseholdModule`, `auth.spec.ts` |
| FR-004 | Built-in + custom roles, explicit DENY precedence, per-group/user/module/action/object/field grants | Implemented | `AuthorizationService`, `household-authz.spec.ts`, `authorization.service.spec.ts`, `security-and-auth-hardening.spec.ts` |
| FR-005 | Group membership editing, access requests/approvals, expiry, effective permissions, owner-controlled read-only private sharing & former-member historical read isolation (`PD-07`) | Implemented | `AuthorizationService`, `HouseholdModule`, `ExpensesService`, `PaymentsService`, `security-and-auth-hardening.spec.ts` |
| FR-006 | Admin no default private access, re-auth reasoned time-limited scoped temporary admin access (`READ` default; approved by the affected person, `PD-IPA-17` to `PD-IPA-21`), last admin protection, re-auth deletion (`PD-07`) | Implemented | `AuthorizationService`, `TemporaryAccessService`, `HouseholdModule`, `security-and-auth-hardening.spec.ts`, `temporary-access-policy.spec.ts` |
| FR-007 | Role matrix, memberships, effective rights, approval requests, sessions, security history, visibility-scoped aggregates | Implemented | `HouseholdModule`, `ReportsModule`, `AuditController` |
| FR-010 | One employment per participant, gross annual/monthly, flat tax %, per-component `PRE_TAX`/`POST_TAX` (default `POST_TAX`), expected & actual net, expired employment validation & confirmation (`PD-04`) | Implemented | `SalariesModule`, `domain/salary.ts`, `financial-verification.spec.ts`, `pd-financial-regression.spec.ts` |
| FR-011 | Effective-dated salary/tax/component history, automatic % change, backward-applying first salary | Implemented | `SalariesModule`, `domain/salary.ts`, `domain.spec.ts` |
| FR-012 | Versioned allocation rules (explicit > category > group), 8 methods, strict validation without fallback, deterministic rounding (`PD-05`), transactional open-period recalculation on salary change including paid bills (`PD-09`) | Implemented | `AllocationRulesModule`, `SalariesService`, `domain/allocation.ts`, `financial-verification.spec.ts`, `pd-financial-regression.spec.ts` |
| FR-013 | Hide private gross salary in allocation views, indirect inference notice, separate loan debt vs term rules, exact cent sum | Implemented | `AllocationRulesModule`, `LoansModule`, `e2e-workflow.spec.ts` |
| FR-020 | Expenses with unknown/estimate/final, due date, group/owner, nullable category, vendor, rule, method, payer, auto-summing lines | Implemented | `ExpensesModule`, `e2e-workflow.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-021 | Recurring templates (DAY/WEEK/MONTH/YEAR, arbitrary interval, anchor day, start/end/maxOccurrences, pause/stop, generate once) | Implemented | `domain/dates.ts`, `ExpensesModule`, `PeriodsModule`, `financial-verification.spec.ts` |
| FR-022 | Template amount edit updates open unpaid + future; paid unchanged; pause preserves generated; unknown vs confirmed zero | Implemented | `ExpensesModule`, `domain.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-023 | Due date -> period; actual payment date; full derived statuses + overpaid; multi-payer; separate from contributions with opt-in atomic linked contribution (`PD-01`) | Implemented | `domain/expenses-and-settlements.ts`, `PaymentsModule`, `pd-financial-regression.spec.ts` |
| FR-024 | User-configured auto-mark paid requiring explicit active group-authorized `responsiblePayerId` (`PD-08`), late confirmation manual, reversals with reason (reversing linked contributions), edit paid bill preserves payments | Implemented | `ExpensesModule`, `PaymentsModule`, `NotificationsAndJobsService`, `pd-financial-regression.spec.ts` |
| FR-025 | Expense filters/search/sort (dueDate asc default, min/max amount, status sort `DEF-007`), detail + allocations/payments, duplicate (`DEF-011`), template-from-bill, bulk actions | Implemented | `ExpensesModule`, `api-and-lifecycle-integrity.spec.ts` |
| FR-030 | Subscriptions linked to expense templates, price history, independent configurable renewal & cancellation deadline alerts with authorized recipients & rescheduling (`PD-13`), cancel | Implemented | `ExpensesModule`, `NotificationsAndJobsService`, `pd-financial-regression.spec.ts` |
| FR-031 | Reusable categories (with default rule), vendors, payment methods, descriptions, archive | Implemented | `RegistersModule`, `api-and-lifecycle-integrity.spec.ts` |
| FR-032 | Artwork metadata (auto/icon/text<=2/image), validated background (auto/transparent/#RRGGBB), magic-byte image upload | Implemented | `RegistersModule`, `e2e-workflow.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-033 | Paginated searchable registers (default 5 per page, search all records incl. archived filter) | Implemented | `RegistersModule`, `api-and-lifecycle-integrity.spec.ts` |
| FR-040 | Independent group contributions per participant/group/period; share, prior balance, paid, shortfall, recommended contribution | Implemented | `PaymentsModule`, `pd-financial-regression.spec.ts` |
| FR-041 | Distinguish group shortfall from genuine peer debt; explicit coverage attributions; opt-in linked payment+contribution (`PD-01`); raw overpayment unmatched group funding (`PD-11`) | Implemented | `PaymentsModule`, `domain/expenses-and-settlements.ts`, `financial-verification.spec.ts`, `pd-financial-regression.spec.ts` |
| FR-042 | Partial direct settlements, sender-pending / receiver-auto-approved, proxy approval with reason for non-login recipients | Implemented | `PaymentsModule`, `e2e-workflow.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-043 | Group-first carry-forward priority (deficit -> current share -> credit), non-mutating settlement suggestions (`PD-02`), repayment plans, reasoned manual balance adjustments | Implemented | `PaymentsModule`, `domain/expenses-and-settlements.ts`, `financial-verification.spec.ts` |
| FR-044 | One active open month per household (atomic concurrency safe `DEF-009a`), idempotent template & loan installment generation | Implemented | `PeriodsModule`, `e2e-workflow.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-045 | Manual close with warning checklist, immutable snapshot revisions, active-period reconciled post-close corrections & compensating reversals (`PD-06`), admin re-auth reopen freezing active month | Implemented | `PeriodsModule`, `PaymentsModule`, `pd-financial-regression.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-050 | All approved loan types & repayment models, borrowers, separate term & debt rules, `TERM_PAYMENT_BELOW_INTEREST` guard (`DEF-004`) | Implemented | `LoansModule`, `domain/loans.ts`, `financial-verification.spec.ts` |
| FR-051 | Full amortization schedule, expected vs actual balance, full payment posts scheduled principal once, partial requires explicit principal & sum/cap validation, overpayments separate from principal (`PD-03`) | Implemented | `LoansModule`, `PaymentsModule`, `pd-financial-regression.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-052 | Effective-dated rate/fee history, manual reconciliation, extra repayment linked expense, deferrals (interest-only / capitalized), transactional schedule regeneration (`DEF-004`) | Implemented | `LoansModule`, `domain.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-053 | Refinancing preview (`DEF-002` authz) & execution creating independent loan + weighted debt rule, default manual old-loan closure with overlap warning + opt-in atomic `closeOldLoans: true` (`PD-10`) | Implemented | `LoansModule`, `domain/loans.ts`, `pd-financial-regression.spec.ts` |
| FR-054 | Credit cards separating carried principal debt from monthly variable invoice (`POST /credit-cards/:id/invoices`, `DEF-004`) | Implemented | `LoansModule`, `api-and-lifecycle-integrity.spec.ts` |
| FR-055 | Private loans separating LENT vs BORROWED, irregular repayments, incoming reduces receivable not salary | Implemented | `LoansModule`, `e2e-workflow.spec.ts` |
| FR-056 | Full remaining debt forecast (with refinancing overlap warnings `PD-10`); 12–60 month expense forecast with estimated markers; no speculative simulation | Implemented | `ReportsModule`, `performance.spec.ts`, `pd-financial-regression.spec.ts` |
| FR-060 | Scoped dashboard metrics (personal/household/group) + refinancing overlap warnings + widget layout persistence | Implemented | `ReportsModule`, `HouseholdModule`, `pd-financial-regression.spec.ts` |
| FR-061 | Monthly/yearly/category(incl. uncategorized)/allocation reports, comparisons, formula-safe CSV export, shareable saved configs (`DEF-001`) | Implemented | `ReportsModule`, `security-and-auth-hardening.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-062 | Forecasts, authorization-scoped global search, saved filters & table layouts | Implemented | `ReportsModule`, `HouseholdModule`, `security-and-auth-hardening.spec.ts` |
| FR-063 | Central immutable audit history API with text/module/entity/actor filters, UTC timestamps, static actor names, strict pre-pagination private audit filtering (`PD-12`, `DEF-003`) | Implemented | `AuditModule`, `AuditController`, `security-and-auth-hardening.spec.ts` |
| FR-064 | Upcoming due/overdue/independent renewal & cancellation deadline alerts (`PD-13`), notification center, push subscription storage (`DEF-001`), zero amounts in payloads | Implemented | `NotificationsModule`, `pd-financial-regression.spec.ts`, `api-and-lifecycle-integrity.spec.ts` |
| FR-065 | Versioned own-format export/import (admin-only dry-run preview `DEF-006` + atomic apply), full SQLite backup & restore | Implemented | `DataManagementModule`, `backup-import-ops.spec.ts`, `security-and-auth-hardening.spec.ts` |
| FR-070–072 | Responsive UI, navigation, D4/S5 branding, i18n | Out of scope | Preserved untouched in `apps/web` |
| FR-073 | Env config + web setup wizard API + admin household settings (currency display without conversion, IANA TZ, job/backup/log config) | Implemented | `env.ts`, `AuthModule`, `HouseholdModule` |
| FR-074 | Health/readiness, system status API, consistent SQLite backups (optional AES-256-GCM), maintenance-mode restore, CLI recovery | Implemented | `HealthModule`, `DataManagementModule`, `src/cli/*`, `backup-import-ops.spec.ts` |

## Non-Functional Requirements

| ID | Summary | Status | Notes |
| --- | --- | --- | --- |
| NFR-01 | Modular monolith, pure domain engines, strict TS, ESLint, OpenAPI, zero `any` | Implemented | Verified via `api:typecheck`, `api:build`, `lint`, `openapi:generate` (129 paths) |
| NFR-02 | English `snake_case` schema, FK/unique constraints, transactions, migrations, UUIDs, UTC timestamps, BigInt minor units, PostgreSQL path | Implemented | 53 Prisma models, 2 additive migrations (`20261221120000_init`, `20261221150000_pd_owner_decisions`), upgrade & fresh migration tested in `api-and-lifecycle-integrity.spec.ts` |
| NFR-03 | Server sessions, HttpOnly cookies, CSRF, `scrypt`, rate limiting, AES-256-GCM TOTP, re-auth, conditional 15/8 password policy & configurable global lockout (`PD-14`) | Implemented | Verified in `auth.spec.ts`, `household-authz.spec.ts`, `security-and-auth-hardening.spec.ts` |
| NFR-04 | Persistent storage, encrypted backups, no telemetry or mandatory external dependencies | Implemented | Verified in `backup-import-ops.spec.ts` |
| NFR-05 | Atomic compare-and-swap optimistic locking (`version` + `409`, `DEF-015`), idempotency keys, atomic invariants, append-only audit | Implemented | Verified under concurrency in `api-and-lifecycle-integrity.spec.ts` |
| NFR-06 | Unlimited financial audit history, configurable security log retention, redacted structured logs, no amounts in notifications | Implemented | Verified in `foundation.spec.ts`, `e2e-workflow.spec.ts`, `security-and-auth-hardening.spec.ts` |
| NFR-07 | WCAG 2.2 AA frontend accessibility | Out of scope | Frontend scope |
| NFR-08 | Multi-stage non-root Docker image, graceful shutdown, healthcheck, persistent volumes, internal scheduler | Blocked (runtime check) | Static audit passed (`DEF-013`, `DEF-014` fixed); runtime build/smoke requires Linux AMD64 host with Docker CLI (`docker-validation-procedure.md`) |
| NFR-09 | GHCR / Docker Hub release tags | Prepared, not used | [Beta from the manual workflow, started by the owner](../deployment/release.md); nothing published yet |
| NFR-10 | English code/docs, nb/en preferences, display currency symbol without conversion | Implemented | Verified |
| NFR-11 | GPL-3.0, deterministic synthetic dev seed, isolated test DBs, comprehensive automated suites | Implemented | 12 test files / 67 tests passing; 90.70% domain & 92.74% authz branch coverage |
| NFR-12 | Backend authoritative for permissions, calculations, schedules, transactions, snapshots | Implemented | Verified; frontend cutover deferred |
