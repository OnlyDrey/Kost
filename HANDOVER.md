# Development handover

Branch: `v3.0.0` (independent root history). Version: `3.0.0-alpha.1`.

## Current phase

WP-00 foundation and initial WP-01–WP-05 frontend implementation; **WP-06 review checkpoint reached, acceptance pending**. Do not mark all requirements complete. No backend or stable release. The product owner requested work through phase 6, then handoff to Antigravity.

The starting commit was the user's `8083281a6f2cbd88177c9febb51a5ae8649b4c5c`. Existing branches must not be modified. Approved D4/S5 visual assets are retained exactly.

## Run locally

```powershell
pnpm install --frozen-lockfile
pnpm dev
pnpm check
```

The demo is served at http://localhost:5173. Settings → Data & system → Reset demo restores fictional fixtures. The local storage is a development convenience and is not a backup or a secure persistence mechanism.

## Frontend review refinements

The product-owner feedback batch consolidates registration form layouts, dashboard reordering, category artwork, translated role names and mobile header navigation. Targeted validation passed: `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run apps/web/src/app.test.tsx packages/mock-api/src/mock.test.ts` (16 tests), and `pnpm build`. The expense register, payment picker and notifications reuse single-artwork rows with vendor-first fallback, and mobile inputs use 16px text to avoid Safari focus zoom. Automatic artwork replaces registry display modes; existing fictional data and exports are normalized, and missing categories use name initials. Explicit artwork now supports full HEX/Auto/Transparent background choices, contrasting foreground and dual-theme preview. Actual mobile/desktop browser acceptance remains pending. See the frontend handoff for the detailed changes.

## UI review batch

Local changes: shared expense row side padding; five-item register pagination; personal profile entry on mobile and desktop with fictional name/email/avatar and salary editing; clearly unavailable authentication controls; logo-to-home navigation; dd.MM.yyyy display/entry with canonical ISO data and unchanged YYYY-MM period; flexible mobile financial rows; dynamic dark surfaces. Targeted UI/mock tests passed (20 tests), typecheck, lint and production frontend build passed. Calculated muted/active accent text contrast exceeds 4.5:1 on the three tinted dark surfaces for all eight existing palette colors (not a full accessibility audit). Actual visual browser validation could not run: the installed Chromium wrapper has no browser executable and Playwright's bundled browsers are absent. Real mobile acceptance remains pending. The product owner authorized publishing this review batch to the development branch.

## Local workflow validation

The local mock transport now generates record IDs on insecure LAN HTTP as well as HTTPS/localhost, using Web Crypto random bytes when randomUUID is unavailable. Monetary forms accept comma or dot decimals, validate exact minor units, dates and numeric ranges, and keep invalid forms open. Expense edits preserve payment history; duplicates remove existing payments and closed-period allocations. The mock rejects edits to closed-period records even if their target period is changed. Private loan creation preserves the selected lending direction.

Targeted regression coverage includes 17 workflow tests (successful saves and API state assertions), 17 shell tests and four mock-boundary tests. Typecheck, lint and frontend build passed. These are jsdom and mock tests, not real browser/device acceptance. The acceptance checkpoint remains open: production authentication, permissions, automatic payment scheduling, complete loan and settlement logic, historical corrections, and backed-up durable storage are not implemented.

## Mobile registration review batch

Registration dialogs use explicitly paired fields, full-width isolated amount fields, vertically aligned controls, responsive select stacking, a vertical-only form scroll region, bounded native calendar controls, and a shared payment summary. New expenses, recurring templates and subscriptions have an optional category stored as null. The category chart includes uncategorized expenses. Targeted validation: 20 workflow tests and 17 shell tests passed, then five mock-boundary tests passed after the nullable-category normalization was added. Typecheck, lint and production build passed. Device-level Safari verification remains necessary; do not claim geometry acceptance from jsdom. Publication was approved by the product owner together with the desktop layout and dropdown review.

## Desktop layout and themed dropdown review

Local product-owner review: profile grouping and salary emphasis; equal-height settings/dashboard cards; three independent registry panels on wide desktops and a compact registry selector otherwise; paired contribution/settlement, month settlement, report and refinance cards; bounded single-column lists; period actions in the month heading; loan forecast milestone cards; expandable audit rows with chevrons; and a desktop floating registration action. Application choices use a shared themed combobox with keyboard selection, selected-item feedback and viewport-aware placement. Native date and file pickers remain unchanged. Existing financial logic and mock boundaries are retained. `pnpm check` passed (typecheck, ESLint, all 54 tests and production frontend build). Real desktop and mobile browser geometry, touch and assistive-technology acceptance remain pending. The product owner approved publishing this review batch to the v3.0.0 development branch. Host allowlist configuration is untouched.

## Upcoming dashboard payment artwork correction

Fixed an overly broad plain-row flex rule from `9471cbd` that stretched both the artwork wrapper and its inner square on the dashboard. Only the description grows; artwork remains a non-growing 36 × 36px tile. Added a jsdom computed-style regression test. `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run apps/web/src/app.test.tsx` (24 tests), and `pnpm build` passed. Actual browser geometry remains unverified. This change is included in the accumulated product-owner-approved review batch.

## History card width correction

Salary, settlement and report history now reuse the compact card layout: half of the available content grid at viewport widths of 1200px and above, bounded at intermediate widths and full-width on mobile. Removed the separate 900px history width. Four targeted history tests (including the three routes), typecheck, lint and build passed. Browser geometry remains unverified; included in the accumulated product-owner-approved review batch.

## Year-grouped loan schedules and themed scrollbars

The loan detail drawer uses a 780px maximum width on desktop and full-height mobile layout with a single scrolling body, fixed header and edit footer. Illustrative installments are grouped by calendar year and expandable month rows, with month count/range, cumulative term number, annual interest/principal/fee totals and closing balance. The first group starts expanded; others start collapsed. Because the demo has no dated balance snapshot or explicit next due date, the first projected month is estimated from the configured due day on or after the fixed demo reference date (clamped to the end of that month). This is presentation only; the existing schedule amounts are unchanged. Scrollbar thumb/track use shared theme and accent tokens with forced-colors override and a WebKit fallback. Added tests for partial calendar years, unchanged schedule amounts, zero balance, month-end due day, annual expansion and removal of nested scrolling. `pnpm check` passed (60 tests, typecheck, lint, build); changed source files also pass Prettier. Browser/device geometry and native scrollbar rendering are not yet verified. Included in the accumulated product-owner-approved review batch.

## Independent navigation and anchored desktop registration

Desktop sidebar labels/leading icons navigate; independent 40px trailing chevrons toggle each submenu without route/filter changes. Active destination expands on navigation, can be collapsed explicitly, and other expanded menus retain their state. Mobile More behavior is unchanged. Quick registration retains the FAB origin through subsequent selection and form dialogs, including the payment picker and payment editor. Desktop panels stay anchored near the lower-right action; bounded scroll is retained, and mobile/direct-page dialogs retain their existing layouts. Closing quick registration clears its origin. Added regression coverage for active/inactive submenu toggles, navigation, collapse/reopen, quick payment selection and subsequent form, and direct versus quick dialogs. `pnpm check` passed (all 61 tests, typecheck, lint and build). Browser geometry and touch/assistive-technology acceptance remain pending. The product owner approved publishing the accumulated layout corrections from this and the preceding review batches to the development branch; host allowlist configuration remains unchanged.

## Register columns, central settings and history review

The shared expense register now uses stable grid tracks and column sorting (name, due, status, amount), combined search/vendor/date/status/amount filters and equivalent compact controls. Default sorting remains ascending due date. Sidebar rows explicitly allocate a 40px chevron column without changing independent navigation behavior. Expense detail ellipsis opens a local popover instead of replacing the dialog. Personal theme/accent/language controls are inline on the profile; system currency and IANA time zone live in a separate household setting, with legacy demo currency migration and Europe/Oslo default. UTC event instants and all local date-only values are preserved. Settings access is UI-gated by fictional role: administrator sees all tabs, Group Manager sees access/registers (user/group grant mutations remain read-only pending real permissions), other users see no settings menu. This is not backend authorization. History is one destination with text, type, object and actor filters and old route compatibility; stable actor and collection IDs are present for new demo events. The payment list remains transactional detail, not a separate audit page. Full pnpm check passed (69 tests, typecheck, lint and production build). Real browser/mobile geometry is still unverified. Host allowlist unchanged. The product owner approved publishing this review batch to v3.0.0.

## Sidebar and register layout hotfix

The product owner's desktop screenshot showed unstyled column controls and independent chevrons below their parents. This is consistent with stale or incomplete layout CSS; the exact browser/cache cause could not be reproduced here. A directly imported register layout stylesheet, explicit sidebar grid placements, and shared inline column tracks for the desktop header and rows eliminate the conflicting responsive rules. The register observes actual content width: at 600px and above it renders only column controls, otherwise only compact selectors. Sort/filter state is retained across resizing. The register can grow to a workable width on intermediate desktops while maintaining the half-width intent on large desktops. Existing picker/notification rows remain unchanged. Full pnpm check passed (71 tests); the regression tests verify the identical tracks, same-row chevrons, and conditional controls across width changes. Vite development HTTP responses and production CSS contain the new layout. Browser geometry remains unverified in this environment; restart the dev server and hard refresh the client before retesting. Host allowlist unchanged. The product owner authorized this fix and commit.

## Compact filter, time-zone search and temporary navigation review

Desktop expense column filters now open compact popovers at the filter icon without shifting register rows. Vendor/status filters offer direct selectable options; date/amount ranges retain live filtering, column reset and dismissal. Compact-width register controls remain available. The shared Select component supports optional search with keyboard selection and empty results; time zones use that mode, with a non-scrolling search field and theme-matched option scrollbars. WebKit-compatible scrollbar styling now uses the explicit themed track/thumb and removes native arrows; other engines retain standard scrollbar tokens and forced-color support. Desktop and mobile More submenus open only from independent chevrons, one at a time, and reset on navigation/dismissal. Single-view destinations no longer render redundant submenu chevrons or tabs. Functional tests cover explicit submenu opening/dismissal, single-view navigation, anchored filtering, and time-zone text search/selection. Typecheck, lint and the production frontend build passed. All 71 tests passed across the validation runs; a 5-second timeout in an existing registration workflow during the final parallel run passed on a separate repeat (21/21 workflow tests). Browser geometry and native scrollbar rendering are pending; the Chromium wrapper has no executable. The product owner approved publishing this review batch to v3.0.0 and starting backend development in parallel. Keep the existing mock transport and frontend demo operational until the real API is ready and integration is approved. Backend work starts at WP-07; do not replace the mock or silently resolve outstanding business decisions. Browser acceptance remains pending.

## iOS launcher icon follow-up

The product owner reported a generic green tile with K when adding Kost to the iOS home screen. The existing approved PNGs are present in the repository and built output, so the exact device-side cause is not confirmed. The Apple touch link now declares the 180px size and points to the conventional root path /apple-touch-icon.png, serving a byte-identical copy of the approved S5 icon; the original branding paths and manifest icons remain intact. A PNG favicon fallback is also declared. Two targeted asset regression tests, typecheck, lint and production build passed. Local Vite preview returned HTTP 200 with the correct image/manifest content types for the root Apple icon and both manifest icons; the downloaded Apple icon matched canonical bytes. Real iOS installation remains unverified. The product owner approved publishing this follow-up together with the dashboard interaction changes; parallel backend work remains separate.

## Dashboard interaction and card review

Category charts now navigate to Month → Expenses with exact category-ID filters, including uncategorized expenses, and the existing scope and period. Cancelled expenses are excluded consistently with the chart totals. The deep link and visible filter support reload and reset. Settlement and upcoming payments use separate cards; the settlement Details button is a secondary button, and category/upcoming rows have visible theme-aware hover and focus styling. Upcoming payments reuse the chronologically sorted, outstanding notification data for the selected scope/period and open a dedicated centered detail modal while other expense detail drawers remain unchanged. Added targeted category drill-down/reset, deep-link/cancelled-expense and centered-modal/card separation tests. Typecheck, lint and 44 targeted frontend/branding tests passed across the validation runs, including a separate repeat of the existing artwork computed-style test after correcting a CSS shorthand interaction in jsdom. Production build passed. Actual browser/iOS visual acceptance is pending. The product owner approved publishing the dashboard changes together with the iOS icon follow-up; backend and mock data contracts are unchanged.

## Read next

- [Backend implementation tracker & readiness docs](docs/backend/README.md) — complete WP-00–WP-14 backend implementation status, OpenAPI contract, security threat model, and deferred integration plan
- [Frontend handoff and acceptance evidence](docs/development/frontend-handoff.md) — exact scope, known gaps and AI instructions
- [Implementation plan](docs/development/implementation-plan.md)
- [Business rules](docs/requirements/business-rules.md)
- [Decision register](docs/requirements/decision-register.md)
- [AGENTS.md](AGENTS.md)

## Production backend implementation (isolated alongside mock frontend)

A complete local production backend (`apps/api`, `@kost/api`) has been implemented on `v3.0.0` alongside the untouched frontend and mock backend:

- **Strict isolation preserved**: zero files modified in `apps/web/**`, `packages/ui/**`, `packages/contracts/**`, `packages/domain/**`, or `packages/mock-api/**`. Existing frontend startup (`pnpm dev`), build (`pnpm build`), and mock defaults remain unchanged.
- **Scope delivered**: NestJS modular monolith, 51-model Prisma SQLite schema + initial migration (`20261221120000_init`) with PostgreSQL portability, 122 REST endpoints / 149 OpenAPI 3.0 operations (`docs/backend/openapi.json`), setup wizard, local auth (`scrypt`), server sessions + CSRF, TOTP + single-use recovery codes, deny-by-default RBAC with explicit DENY precedence & private isolation + time-limited re-authenticated temporary admin access, pure `BigInt` + `decimal.js` financial domain engines, full income/expenses/templates/subscriptions/loans/refinancing/credit-cards/private-loans/payments/contributions/settlements/periods/dashboard/reports/forecast/search/audit/notifications/jobs/backup-restore workflows, operator CLI tools, and isolated Docker/Portainer configs (`apps/api/Dockerfile`, `deploy/`).
- **Commands**: `pnpm api:typecheck`, `pnpm api:build`, `pnpm api:test`, `pnpm api:db:migrate`, `pnpm api:db:seed`, `pnpm api:dev`, `pnpm --filter @kost/api openapi:generate`.
- **Status distinction**: Backend implementation complete & backend integration ready. Frontend cutover has NOT been performed, Docker container build/runtime smoke requires a host with Docker CLI installed, and `BR-OPEN-01`..`BR-OPEN-07` policy sign-offs remain documented for owner review. No remote push or merge was performed.

Do not import the source Excel or previous codebases. Track remaining frontend acceptance gaps and obtain product-owner approval before switching the frontend from the mock transport to the real API.
