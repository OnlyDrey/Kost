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

## Read next

- [Frontend handoff and acceptance evidence](docs/development/frontend-handoff.md) — exact scope, known gaps and AI instructions
- [Implementation plan](docs/development/implementation-plan.md)
- [Business rules](docs/requirements/business-rules.md)
- [Decision register](docs/requirements/decision-register.md)
- [AGENTS.md](AGENTS.md)

Do not import the source Excel or previous codebases. Before WP-07, obtain product-owner approval of the frontend review and agree on unimplemented frontend gaps. Production backend, authenticating sessions, permissions, encryption, testing, official Docker images and releases are not part of this demo.
