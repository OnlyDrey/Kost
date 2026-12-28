# API Compatibility Matrix (Final WP-14 — 122 Paths / 149 Operations)

Machine-readable OpenAPI 3.0 contract generated from the live NestJS implementation: [openapi.json](openapi.json).

## Key Structural Discrepancies (Mock vs Production `/api/v1`)

| Area | Existing Mock (`@kost/mock-api`) | Production Backend (`/api/v1`) | Deferred Frontend Change |
| --- | --- | --- | --- |
| Transport | Synchronous `read()` / `execute(Command)` returning entire `Data` object | Async REST endpoints per resource with pagination, filtering, and scoped payloads | Implement async REST client adapter |
| Identifiers | Fixture strings (`"emma"`, `"e1"`) | UUID v4 strings | Treat all entity IDs as opaque strings |
| Money wire format | JS `number` minor units | Signed integer minor-unit decimal string (`"125050"`) | Parse/serialize `BigInt` minor-unit strings |
| Auth & CSRF | None (demo persona switcher) | HttpOnly `kost_session` cookie + `X-CSRF-Token` header, login/2FA/re-auth | Wire auth/setup/2FA/re-auth UI |
| Concurrency & Idempotency | None | Optimistic `version` (`409 VERSION_CONFLICT`) + `Idempotency-Key` header | Send `version` on PATCH & `Idempotency-Key` on financial POSTs |
| Errors | Thrown JS `Error` | `{ code, message, fieldErrors?, currentVersion?, requestId }` | Map stable error codes to localized nb/en UI text |
| Authorization & Calculations | Client-side UI gating & `@kost/domain` | Server-side deny-by-default RBAC, private isolation, authoritative derived status & totals | Trust server capabilities & aggregates |

## Endpoint Coverage Matrix

| Module | Mock Operation | Production Endpoints (`/api/v1/...`) | Methods | Status | Compatibility |
| --- | --- | --- | --- | --- | --- |
| Health | N/A | `health`, `ready` | GET | Implemented | New |
| Setup | Implicit fixtures | `setup/status`, `setup/initialize` | GET, POST | Implemented | New |
| Auth & Sessions | Locked UI rows | `auth/login`, `auth/logout`, `auth/logout-all`, `auth/me`, `auth/reauthenticate`, `auth/password`, `auth/password-reset/issue`, `auth/password-reset/confirm`, `auth/totp/setup`, `auth/totp/enable`, `auth/totp/disable`, `auth/recovery-codes/regenerate`, `sessions`, `sessions/:id`, `invitations`, `invitations/accept`, `invitations/:id/revoke` | GET, POST, DELETE | Implemented | New |
| Household & Settings | `preferences`, `systemSettings` | `household`, `household/settings`, `me/preferences`, `me/profile` | GET, PATCH | Implemented | Compatible (extended) |
| Participants & Users | `save(people)` | `participants`, `participants/:id`, `participants/:id/archive`, `users`, `users/:id/status`, `users/:id/roles` | GET, POST, PATCH, PUT, DELETE | Implemented | Divergent (User/Participant separated) |
| Financial Groups | `save(groups)` | `groups`, `groups/:id`, `groups/:id/members` | GET, POST, PATCH | Implemented | Compatible (extended) |
| Roles & Access | Read-only preview | `roles`, `access/grants`, `access/grants/:id`, `access/requests`, `access/requests/:id/review`, `access/effective`, `access/temporary-admin`, `access/temporary-admin/:id`, `access/temporary-admin/:id/review` (replaces `review-write`; asking now needs `durationMinutes`) | GET, POST, DELETE | Implemented | New |
| Registers | `save(categories/vendors/methods)` | `registers/:type`, `registers/:type/:id`, `registers/:type/:id/artwork` | GET, POST, PATCH | Implemented | Compatible (paginated, default 5) |
| Salaries | `save(people)` | `salaries/me`, `salaries/:participantId`, `salaries/:participantId/profile`, `salaries/:participantId/versions`, `salaries/:participantId/actuals` | GET, PATCH, POST | Implemented | Divergent (versioned history + actuals) |
| Allocation Rules | `save(rules)` | `allocation-rules`, `allocation-rules/:id/versions`, `allocation-rules/preview` | GET, POST | Implemented | Extended (8 methods, versioned, privacy-safe preview) |
| Expenses | `save(expenses)` | `expenses`, `expenses/:id`, `expenses/:id/cancel`, `expenses/:id/duplicate`, `expenses/:id/create-template`, `expenses/bulk-status` | GET, POST, PATCH | Implemented | Extended (derived status, lines, capabilities) |
| Recurring Templates | `save(templates)` | `recurring-templates`, `recurring-templates/:id`, `recurring-templates/:id/pause`, `resume`, `stop` | GET, POST, PATCH | Implemented | Extended (DAY/WEEK/MONTH/YEAR, count/end) |
| Subscriptions | `save(templates)` | `subscriptions`, `subscriptions/:id/price-versions`, `subscriptions/:id/cancel` | GET, POST | Implemented | Extended (dedicated linked entity) |
| Loans & Refinancing | `save(loans)` | `loans`, `loans/:id`, `loans/:id/rate-change`, `deferral`, `extra-repayment`, `reconcile`, `close`, `loans/refinance/preview`, `loans/refinance` | GET, POST | Implemented | Extended (full schedule & lifecycle) |
| Credit Cards & Private Loans | `save(cards)`, `save(privateLoans)` | `credit-cards`, `credit-cards/:id/debt-repayments`, `private-loans`, `private-loans/:id/repayments` | GET, POST | Implemented | Extended (carried debt & repayment separation) |
| Payments & Settlements | Embedded in expenses / `save(contributions/settlements)` | `expenses/:id/payments`, `expenses/:id/payments/:paymentId/reverse`, `contributions`, `contributions/coverage`, `contributions/coverage/proposals`, `settlements`, `settlements/:id/approve`, `reject`, `balance-adjustments`, `repayment-plans`, `groups/:groupId/reconciliation` | GET, POST | Implemented | Divergent (explicit payment, coverage & approval workflows) |
| Periods | `open`, `close` | `periods`, `periods/active`, `periods/:periodKey`, `periods/open`, `periods/:periodKey/close-checklist`, `close`, `reopen`, `corrections` | GET, POST | Implemented | Extended (checklist, revisions, reopen, corrections) |
| Dashboard, Reports, Forecast, Search | Client-computed | `dashboard`, `reports/summary`, `reports/export.csv`, `reports/saved`, `reports/saved/:id`, `forecast/expenses`, `forecast/debt`, `search` | GET, POST, DELETE | Implemented | Authoritative server aggregations |
| Audit, Security, Notifications & Jobs | `Data.history` / local notices | `audit`, `security-events`, `notifications`, `notifications/:id/read`, `notifications/read-all`, `notifications/push-subscriptions`, `notifications/push-subscriptions/:id`, `jobs`, `jobs/run` | GET, POST, DELETE | Implemented | Extended (immutable history + idempotent jobs) |
| Data, Backups & System | Demo JSON restore | `data/export`, `data/import/preview`, `data/import/apply`, `backups`, `backups/:id/download`, `backups/restore`, `system/status` | GET, POST | Implemented | Production WAL-safe encrypted SQLite backup/restore |
