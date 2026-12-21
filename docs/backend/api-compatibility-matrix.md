# API Compatibility Matrix (Baseline → Production `/api/v1`)

This matrix maps existing mock/frontend operations (`packages/contracts/src/index.ts` and `packages/mock-api/src/index.ts`) to production REST API endpoints under `/api/v1`.

## Key Structural Contract Discrepancies (Mock vs Approved Production API)

| Topic | Mock (`@kost/contracts` / `@kost/mock-api`) | Production Backend (`/api/v1`) | Required Future Frontend Change |
| --- | --- | --- | --- |
| Transport model | Synchronous `KostApi.read()` / `execute(Command)` returning full `Data` blob | Async REST JSON endpoints per resource with pagination & scoped responses | Replace `KostApi` adapter with async REST client |
| Identifiers | Human-readable fixture strings (`"emma"`, `"e1"`) | UUID v4 public IDs | Treat all IDs as opaque strings |
| Money wire format | JS `number` integer minor units | Signed integer minor-unit decimal string (e.g. `"125050"`) to avoid 53-bit overflow | Parse/serialize `MoneyMinor` string at API boundary |
| Authentication & CSRF | None (fictional demo persona) | HttpOnly session cookie + CSRF header (`X-CSRF-Token`), login/2FA/re-auth | Wire auth session bootstrap, login/setup/2FA screens, CSRF header |
| Concurrency & idempotency | None | `version` optimistic locking (`409 CONFLICT`) + `Idempotency-Key` header | Pass `version` on mutations and handle `409` conflict review |
| Error envelope | Thrown `Error(message)` | `{ code, message, fieldErrors?, currentVersion?, requestId }` | Map stable error codes to localized nb/en messages |
| Scope & permissions | Client-side UI filter | Server-side deny-by-default RBAC + `capabilities` hints | Remove client-side authorization assumptions; rely on server capabilities |
| Financial calculations | Computed in browser via `@kost/domain` | Authoritative server-side calculations & snapshots | Render authoritative server-computed shares, balances, schedules, dashboard metrics |

## Endpoint Mapping

| Module | Mock / Frontend Operation | Production Endpoint | HTTP | Auth / Scope | Status | Compatibility |
| --- | --- | --- | --- | --- | --- | --- |
| System / Health | N/A | `/api/v1/health`, `/api/v1/ready` | GET | Public | Planned (WP-01) | New |
| Setup | Implicit demo fixtures | `/api/v1/setup/status`, `/api/v1/setup/initialize` | GET, POST | Public (until initialized) | Planned (WP-02) | New |
| Auth | Locked UI rows | `/api/v1/auth/login`, `/logout`, `/logout-all`, `/me`, `/reauthenticate`, `/password`, `/password-reset/*`, `/totp/*`, `/recovery-codes/*` | POST, GET | Public (login/reset) / Authenticated | Planned (WP-02) | New |
| Sessions | Locked UI rows | `/api/v1/sessions`, `/api/v1/sessions/:id` | GET, DELETE | Authenticated (self or admin) | Planned (WP-02) | New |
| Invitations | N/A | `/api/v1/invitations`, `/api/v1/invitations/accept`, `/api/v1/invitations/:id/revoke` | GET, POST | Admin / Public (accept) | Planned (WP-02) | New |
| Users & Participants | `save(people)` | `/api/v1/participants`, `/api/v1/participants/:id`, `/api/v1/users`, `/api/v1/users/:id/status` | GET, POST, PATCH, DELETE | Scoped / Admin | Planned (WP-03) | Divergent (User vs Participant separated) |
| Groups | `save(groups)` | `/api/v1/groups`, `/api/v1/groups/:id`, `/api/v1/groups/:id/members` | GET, POST, PATCH, DELETE | Group member / Manager / Admin | Planned (WP-03) | Compatible with richer membership fields |
| Roles & Access | UI preview only | `/api/v1/roles`, `/api/v1/access/grants`, `/api/v1/access/requests`, `/api/v1/access/effective`, `/api/v1/access/temporary-admin` | GET, POST, PATCH, DELETE | Admin / Group Manager / Self | Planned (WP-03) | New |
| Settings & Preferences | `preferences`, `systemSettings` | `/api/v1/me/preferences`, `/api/v1/household/settings`, `/api/v1/system/status` | GET, PATCH | Authenticated / Admin | Planned (WP-03) | Compatible (extended with operational settings) |
| Registers | `save(categories/vendors/methods)` | `/api/v1/registers/:type`, `/api/v1/registers/:type/:id`, `/api/v1/registers/:type/:id/artwork` | GET, POST, PATCH, DELETE | Household member / Manager / Admin | Planned (WP-04) | Compatible (paginated, default 5) |
| Salaries | `save(people)` (salary/tax/components) | `/api/v1/salaries`, `/api/v1/salaries/:participantId`, `/versions`, `/actuals` | GET, POST, PATCH | Self / Authorized / Temp Admin | Planned (WP-05) | Divergent (versioned history + actual net) |
| Allocation Rules | `save(rules)` | `/api/v1/allocation-rules`, `/api/v1/allocation-rules/:id`, `/versions`, `/preview` | GET, POST, PATCH | Authorized group scope | Planned (WP-07) | Extended (versioned + fixed+remainder + combined) |
| Expenses | `save(expenses)` | `/api/v1/expenses`, `/api/v1/expenses/:id`, `/duplicate`, `/create-template`, `/cancel`, `/bulk-status` | GET, POST, PATCH | Group/private scope | Planned (WP-05) | Extended (versioning, lines, nullable category, capabilities) |
| Recurring Templates | `save(templates)` | `/api/v1/recurring-templates`, `/api/v1/recurring-templates/:id`, `/pause`, `/resume` | GET, POST, PATCH | Group/private scope | Planned (WP-05) | Extended (all recurrence units, count/end date) |
| Subscriptions | `save(templates)` (`subscription: true`) | `/api/v1/subscriptions`, `/api/v1/subscriptions/:id`, `/price-versions`, `/cancel` | GET, POST, PATCH | Group/private scope | Planned (WP-05) | Extended (dedicated entity linked to template) |
| Payments | Embedded in `save(expenses)` | `/api/v1/expenses/:id/payments`, `/api/v1/expenses/:id/payments/:paymentId/reverse` | GET, POST | Group/private scope | Planned (WP-08) | Divergent (explicit payment & reversal endpoints) |
| Contributions | `save(contributions)` | `/api/v1/contributions`, `/api/v1/contributions/:id`, `/api/v1/contributions/coverage` | GET, POST, PATCH, DELETE | Group scope | Planned (WP-08) | Extended (explicit coverage attributions) |
| Settlements | `save(settlements)` | `/api/v1/settlements`, `/api/v1/settlements/:id/approve`, `/reject`, `/api/v1/balance-adjustments`, `/api/v1/repayment-plans` | GET, POST, PATCH | Group scope + receiver approval | Planned (WP-08) | Extended (workflow & proxy approval) |
| Periods | `open`, `close` | `/api/v1/periods`, `/active`, `/:periodKey`, `/open`, `/close-checklist`, `/close`, `/reopen`, `/corrections`, `/revisions` | GET, POST | Member (view) / Authorized (open/close) / Admin+Reauth (reopen) | Planned (WP-09) | Extended (checklist, revisions, corrections, reopen) |
| Loans | `save(loans)` | `/api/v1/loans`, `/:id`, `/schedule`, `/rate-change`, `/deferral`, `/extra-repayment`, `/reconcile`, `/close` | GET, POST, PATCH | Group/private scope | Planned (WP-06) | Extended (full amortization & lifecycle) |
| Refinancing | Local illustrative calculation | `/api/v1/loans/refinance/preview`, `/api/v1/loans/refinance` | POST | Group/private scope | Planned (WP-06) | New persistent refinancing workflow |
| Credit Cards | `save(cards)` | `/api/v1/credit-cards`, `/:id`, `/invoices`, `/debt-repayments` | GET, POST, PATCH | Owner / Group scope | Planned (WP-06) | Extended (invoice vs carried debt separation) |
| Private Loans | `save(privateLoans)` | `/api/v1/private-loans`, `/:id`, `/repayments` | GET, POST, PATCH | Owner scope | Planned (WP-06) | Extended (lent/borrowed repayments) |
| Dashboard | Client-computed summary | `/api/v1/dashboard` | GET | Scoped (personal/household/group) | Planned (WP-10) | Authoritative server aggregation |
| Reports & Forecast | Client-computed reports | `/api/v1/reports/*`, `/api/v1/reports/saved`, `/api/v1/forecast/expenses`, `/api/v1/forecast/debt`, `/api/v1/search` | GET, POST, DELETE | Scoped | Planned (WP-10) | Extended (CSV/JSON/XLSX exports, comparisons) |
| Audit & Security | `Data.history` | `/api/v1/audit`, `/api/v1/security-events` | GET | Scoped / Admin | Planned (WP-11) | Extended (separate security & financial audit) |
| Notifications & Jobs | Local derived reminders | `/api/v1/notifications`, `/:id/read`, `/preferences`, `/push-subscriptions`, `/api/v1/jobs` | GET, POST, PATCH, DELETE | Self / Admin (jobs) | Planned (WP-11) | New persistent notifications & scheduler |
| Data Export / Import / Backup | Demo JSON restore | `/api/v1/data/export`, `/api/v1/data/import/preview`, `/api/v1/data/import/apply`, `/api/v1/backups`, `/download`, `/restore` | GET, POST | Scoped / Admin + Re-auth | Planned (WP-12) | Production SQLite backup & versioned export |
