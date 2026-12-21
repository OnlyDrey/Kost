# Frontend Integration Readiness & Cutover Plan (WP-14)

> **Status**: Backend implementation complete & backend integration ready. **Frontend integration and cutover have NOT been performed** per assignment isolation rules. The existing mock backend remains active by default and zero frontend files have been modified.

## 1. Existing Frontend Isolation Verification

- Modified files in `apps/web/**`: **0**
- Modified files in `packages/ui/**`: **0**
- Modified files in `packages/contracts/**`: **0**
- Modified files in `packages/domain/**`: **0**
- Modified files in `packages/mock-api/**`: **0**

## 2. Shared Files Modified (Reconciliation Checklist on Future Frontend Pull)

| File | Modification | Merge Conflict Risk |
| --- | --- | --- |
| `tsconfig.json` | Added `"exclude": ["apps/api/**"]` | Low — 1-line addition |
| `vitest.config.ts` | New root config excluding `apps/api/**` | Low — check if frontend added a root `vitest.config.ts` |
| `eslint.config.js` | Added `'**/generated/**'` to ignores | Low — single ignore entry |
| `package.json` | Added `api:*` scripts (existing scripts untouched) | Low — review scripts block on merge |
| `pnpm-workspace.yaml` | Added Prisma/SWC/NestJS `allowBuilds` entries | Low — preserve both sets of build policies |
| `pnpm-lock.yaml` | Added `@kost/api` dependency graph | Medium — regenerate cleanly with `pnpm install` after merging frontend changes |

## 3. Required Future Frontend Integration Changes (Deferred)

1. **Async HTTP Transport Adapter**: Implement a REST client targeting `/api/v1` (with `credentials: "include"` and `X-CSRF-Token` read from `kost_csrf` cookie) while keeping mock transport available behind an explicit dev flag (`VITE_USE_MOCK_API`).
2. **Setup Wizard & Authentication Screens**: Wire `GET /api/v1/setup/status`, `POST /api/v1/setup/initialize`, `POST /api/v1/auth/login` (with TOTP/recovery prompt on `401 TOTP_REQUIRED`), `/auth/logout`, `/auth/reauthenticate`, session management, and invitation acceptance.
3. **Money Wire Adapter**: Parse/serialize `MoneyMinor` signed decimal strings (`"125050"`) from/to display formatters (`BigInt`-safe).
4. **Optimistic Concurrency & Idempotency**: Pass `version` on `PATCH` calls, handle `409 VERSION_CONFLICT` with reload/review UX, and send `Idempotency-Key` UUIDs on financial `POST` mutations (payments, contributions, settlements).
5. **Server-Authoritative Views & Capabilities**: Consume server-computed `derivedStatus`, `allocations`, `reconciliation`, `dashboard`, `reports`, and `capabilities` instead of recomputing authoritative state in the browser.
6. **Localized Error Code Mapping**: Map stable backend `code` values (`PERIOD_CLOSED`, `REAUTH_REQUIRED`, `ALLOCATION_MISSING_INCOME_BASIS`, `PARTIAL_LOAN_PRINCIPAL_REQUIRED`, etc.) to Norwegian Bokmål (`nb`) and English (`en`) UI copy.

## 4. Controlled Cutover & Rollback Plan (When Owner Authorizes)

### Cutover sequence
1. Synchronize remote frontend updates on `v3.0.0` (only after explicit owner authorization) and resolve any lockfile/root-config diffs.
2. Introduce feature-flagged REST transport adapter alongside mock adapter.
3. Migrate module-by-module: Setup/Auth → Household/Registers → Salaries/Rules → Expenses/Templates/Subscriptions → Payments/Contributions/Settlements/Periods → Loans/Cards/Private Loans → Dashboard/Reports/Audit/Backup.
4. Run full end-to-end Playwright + API contract suite against real SQLite backend + built frontend.
5. Verify Docker image serving both built web assets and `/api/v1` on target Linux AMD64 (and ARM64 if declared).

### Rollback plan
- Before production cutover: toggle frontend transport back to mock mode for local UI work; backend remains isolated under `apps/api`.
- After production deployment: restore pre-upgrade SQLite backup (`cli:restore` or `POST /api/v1/backups/restore`) and redeploy prior container image tag.
