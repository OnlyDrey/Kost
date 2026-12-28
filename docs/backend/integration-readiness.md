# Frontend Integration Readiness & Cutover Plan (WP-14 & `PD-01`..`PD-14`)

> **Status**: Backend implementation complete, QA-hardened, and backend integration ready (**53 Prisma models, 129 REST paths, 67/67 tests passing**). **Frontend integration and cutover have NOT been performed** per assignment isolation rules. The existing mock backend remains active by default and zero frontend files have been modified.

## 1. Existing Frontend Isolation Verification

Verified via `git diff --name-only 372f994..HEAD -- apps/web packages`:
- Modified files in `apps/web/**`: **0**
- Modified files in `packages/ui/**`: **0**
- Modified files in `packages/contracts/**`: **0**
- Modified files in `packages/domain/**`: **0**
- Modified files in `packages/mock-api/**`: **0**

## 2. Shared Files Modified (Reconciliation Checklist on Future Frontend Pull)

| File | Modification | Merge Conflict Risk |
| --- | --- | --- |
| `.gitattributes` | Added `*.sh text eol=lf` for Linux container entrypoint compatibility (`DEF-013`) | Low — additive rule |
| `tsconfig.json` | Added `"exclude": ["apps/api/**"]` | Low — 1-line addition |
| `vitest.config.ts` | New root config excluding `apps/api/**` | Low — check if frontend added a root `vitest.config.ts` |
| `eslint.config.js` | Added `'**/generated/**'` to ignores | Low — single ignore entry |
| `package.json` | Added `api:*` scripts (existing scripts untouched) | Low — review scripts block on merge |
| `pnpm-workspace.yaml` | Added Prisma/SWC/NestJS `allowBuilds` entries | Low — preserve both sets of build policies |
| `pnpm-lock.yaml` | Added `@kost/api` dependency graph (`@vitest/coverage-v8@3.2.4` dev dep) | Medium — regenerate cleanly with `pnpm install` after merging frontend changes |

## 3. Required Future Frontend Integration Changes (Deferred)

### Core Transport & Contract Wiring
1. **Async HTTP Transport Adapter**: Implement a REST client targeting `/api/v1` (with `credentials: "include"` and `X-CSRF-Token` read from `kost_csrf` cookie) while keeping mock transport available behind an explicit dev flag (`VITE_USE_MOCK_API`).
2. **Setup Wizard & Authentication Screens**: Wire `GET /api/v1/setup/status`, `POST /api/v1/setup/initialize`, `POST /api/v1/auth/login` (with TOTP/recovery prompt on `401 TOTP_REQUIRED`), `/auth/logout`, `/auth/reauthenticate`, session management, and invitation acceptance.
3. **Money Wire Adapter**: Parse/serialize `MoneyMinor` signed decimal strings (`"125050"`) from/to display formatters (`BigInt`-safe).
4. **Optimistic Concurrency & Idempotency**: Pass `version` on `PATCH` calls, handle `409 VERSION_CONFLICT` with reload/review UX, and send `Idempotency-Key` UUIDs on financial `POST` mutations (payments, contributions, coverage, settlements, balance adjustments, repayment plans, expenses and their copies, templates, subscriptions and price changes, loans and loan events, cards and card invoices, private loans, period and transaction corrections). Repeating a key with the same request returns the first record; a different request under it is refused with `409 IDEMPOTENCY_KEY_REUSED`. Keys are scoped to the household and user, checked after current authorization, and do not expire. The header is optional so that older clients keep working; without it every call records anew.
5. **Server-Authoritative Views & Capabilities**: Consume server-computed `derivedStatus`, `allocations`, `reconciliation`, `dashboard`, `reports`, and `capabilities` instead of recomputing authoritative state in the browser.
6. **Localized Error Code Mapping**: Map stable backend `code` values to Norwegian Bokmål (`nb`) and English (`en`) UI copy.

### New UI Workflows Required by Approved Product Decisions (`PD-01`..`PD-14`)
7. **Linked Payment + Contribution Checkbox (`PD-01`)**: Add opt-in checkbox (`creditAsContribution: true`, default unchecked) in the shared-expense payment dialog, showing the linked contribution indicator and noting atomic reversal if the payment is reversed.
8. **Informational Settlement Suggestions (`PD-02`)**: Display `settlementSuggestions` returned by `GET /api/v1/groups/:id/reconciliation` as a non-mutating callout with a one-click shortcut to open the pre-filled Settlement form (requiring normal recipient confirmation).
9. **Partial Loan Payment Breakdown & Overpayment Notice (`PD-03`)**: When registering a partial payment on a loan installment, require explicit `loanPrincipalMinor` (and optional `loanInterestMinor`, `loanFeeMinor` validated to equal `amountMinor` when all three are provided). When `overpaymentMinor > 0`, show `overpaymentNotice` with a shortcut to register a separate extra repayment.
10. **Expired Employment Warning & Basis Confirmation (`PD-04`)**: Handle `422 SALARY_EMPLOYMENT_EXPIRED` (`details.expiredParticipants`) in income-allocation flows by surfacing a banner/modal offering (a) update `activeTo`, (b) add new salary version, (c) `POST /api/v1/salaries/:participantId/confirm-basis`, or (d) select a non-income rule.
11. **Closed-Period Corrections Ledger (`PD-06`)**: Add UI on closed periods to submit `POST /api/v1/periods/:periodKey/corrections` (with optional group/expense/shares or compensating reversal `reversesCorrectionId`) and show `correctionsMinor` in the active period reconciliation view.
12. **Private Resource Sharing, Scoped Temp Admin & Former-Member History (`PD-07`, `PD-12`)**:
    - Owner UI for `GET/POST/DELETE /api/v1/access/private-shares` (`PRIVATE_GROUP`, `SALARY`, `CREDIT_CARD`, `PRIVATE_LOAN`, `PRIVATE_AUDIT`).
    - Built: asking for, answering and ending temporary access ([rules](access-rules.md#temporary-access)), through `/api/v1/access/temporary-admin` and `POST /api/v1/access/temporary-admin/:id/review`.
    - Read-only historical badge/view for former group members (`INACTIVE` memberships).
13. **Explicit Responsible Payer for Auto-Pay (`PD-08`)**: Require selecting an active group member as `responsiblePayerId` before enabling `autoMarkPaid`, and surface `AUTO_PAY_PAYER_INVALID` notification warnings.
14. **Allocation Revision History on Salary Changes (`PD-09`)**: Display `allocationRevisions` on expense details when an open-period salary update recalculated shares of a paid or unpaid bill, clearly separating recalculated responsibility from untouched payment records.
15. **Refinancing Atomic Closure & Overlap Warning (`PD-10`)**: Add explicit opt-in checkbox (`closeOldLoans: true`, default unchecked) in the refinancing confirmation dialog, and display `REFINANCING_POTENTIAL_DOUBLE_COUNT` / `overlappingDebtMinor` banners on Loans, Dashboard, and Debt Forecast whenever old refinanced loans remain active.
16. **Independent Subscription Renewal & Cancellation Reminder Settings (`PD-13`)**: Expose `PATCH /api/v1/subscriptions/:id` controls (`renewalReminderEnabled`, `renewalLeadDays`, `cancellationReminderEnabled`, `cancellationLeadDays`, `reminderRecipientParticipantIds`) and household `subscriptionCancellationLeadDays` default.
17. **Conditional 15/8 Password Policy & Global Auth Security Policy (`PD-14`)**: Update password validation hints (min 15 chars without TOTP, min 8 chars with active TOTP; no arbitrary symbol requirements), prompt for `newPassword >= 15` on `400 PASSWORD_UPGRADE_REQUIRED` when disabling TOTP, and wire Admin Security Settings to `GET/PATCH /api/v1/auth/security-policy`.

## 4. Controlled Cutover & Rollback Plan (When Owner Authorizes)

### Cutover sequence
1. Synchronize remote frontend updates on `v3.0.0` (only after explicit owner authorization) and resolve any lockfile/root-config diffs.
2. Introduce feature-flagged REST transport adapter alongside mock adapter.
3. Migrate module-by-module: Setup/Auth → Household/Registers/Access → Salaries/Rules → Expenses/Templates/Subscriptions → Payments/Contributions/Settlements/Periods → Loans/Cards/Private Loans → Dashboard/Reports/Audit/Backup.
4. Run full end-to-end Playwright + API contract suite against real SQLite backend + built frontend.
5. Verify Docker image serving both built web assets and `/api/v1` on target Linux AMD64 using [docker-validation-procedure.md](docker-validation-procedure.md).

### Rollback plan
- Before production cutover: toggle frontend transport back to mock mode for local UI work; backend remains isolated under `apps/api`.
- After production deployment: restore pre-upgrade SQLite backup (`cli:restore` or `POST /api/v1/backups/restore`) and redeploy prior container image tag.
