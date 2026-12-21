# WP-06 frontend review and Antigravity handoff

## Status

The first executable v3 frontend is ready for local inspection. It is not a finished, accepted frontend or a release. WP-01 tooling, WP-02 design shell, WP-03 core screens, WP-04 shared-finance screens and WP-05 support screens have initial implementations. WP-06 has reached the review checkpoint; the product owner and browser/device acceptance are pending. Do not advance to WP-07 until the product owner authorizes it.

## Implementation map

| Area | Location |
| --- | --- |
| React shell, route/hash navigation and initial feature views | apps/web/src/App.tsx |
| Shared control primitives | packages/ui/src/index.tsx |
| Responsive theme/component tokens | apps/web/src/styles.css |
| Demo contracts | packages/contracts/src/index.ts |
| Pure calculation examples | packages/domain/src/index.ts |
| Mock data and mutation boundary | packages/mock-api/src/index.ts |
| Approved exact app and brand assets | assets/branding and apps/web/public/branding |
| Automated checks | .github/workflows/frontend.yml |

The mock API is synchronous and deliberately small; the actual asynchronous REST contract must be designed around the approved API plan, not inferred from the mock implementation. Use static fixture identifiers for readability; production uses UUIDs. All dates are fictional, with reference date 2026-12-20. The demo uses safe integer minor units; actual server contracts and decimal operations need comprehensive audit.

## Review matrix

| Work package | Implemented examples | Remaining work before full acceptance |
| --- | --- | --- |
| WP-01 | pnpm workspace, lockfile, strict TS, lint, build, tests, CI | dependency/security/release CI, API schema and module boundary checks |
| WP-02 | approved brand asset, local Inter, accent, light/dark/system, responsive shell, mobile central plus, tabs, shared primitives, manual date entry, English/Norwegian controls | complete locale dictionaries (some fictional labels and history remain English/Norwegian), component catalog, formal accessibility tests, real device QA |
| WP-03 | dynamic summary, custom widgets, expense editing/duplicate/template, payment/reversal, group/period, rules, salary edit, expected vs final amounts | complete recurring configuration and automatic processing, invoice line editor, payroll components/history/effective dates and actual pay, reports with full filters, comprehensive form validation; no financial engine claim |
| WP-04 | contributions separated from invoice payments, illustrative peer settlement, partial settlements, closed-period lock and captured allocation, loan cards/term plan, private lending split, illustrative refinance inputs | formal carry-forward and pooled funding, authorization/approval, reconciliation and final correction flows, complete loan payment and principal engine, separate refinancing allocation persistence, extra repayment and rate history |
| WP-05 | register editor, searchable five-item pages, group and participant editing, artwork icons/initials/image, JSON demo import/export, CSV, monthly report, notices | complete Lucide icon catalog, data validation/import security, matrix/access workflows, all reports/exports, actual notifications and backups |
| WP-06 | targeted unit/mock/component tests and written handoff | desktop/mobile screenshot verification, Safari/iOS, responsive visual sign-off, broad E2E and accessibility acceptance |

Explicitly unresolved rules remain in the decision register. The peer matching and loan/refinance calculations are limited illustrations. The sample amounts are not a source of truth for accounting. Historical snapshot/correction and loan/payment workflows are incomplete. The demo has no real authentication/authorization; even the scope selector is a display filter, not a security boundary. Do not use real data.

The current App.tsx is a large initial feature assembly; split into dedicated feature modules with typed view models, shared forms and route-level tests before adding substantial backend integration. The initial translations use a two-language helper; move strings to locale resources during that refactor. This is a documented implementation deviation, not a change to product requirements.

## Verification and commands

Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`. Targeted domain, mock and component tests cover cent allocation, matching deficits/surpluses, anchored dates, zero/unknown, one open period, closed expense edits, dashboard debt and basic navigation/theme/expense details.

Browser rendering is not verified in the execution environment: Chromium's executable is absent and Vite's all-interface bind encountered a host network-interface enumeration error. The app typechecks, builds and renders in jsdom. Perform desktop and mobile review locally, including 320/390/768/1440px, before declaring WP-06 passed. No physical iOS or Safari validation has occurred.

## Antigravity starting prompt

```text
Work exclusively on OnlyDrey/Kost branch v3.0.0. Read AGENTS.md and HANDOVER.md, then docs/development/frontend-handoff.md, the requirements, decision register, architecture, API plan and acceptance criteria. The v3 branch is independent; never merge or import old code wholesale.

First inspect the existing frontend, run targeted checks, and inventory the remaining WP-06 gaps against approved requirements. Preserve the approved D4/S5 artwork, Nordic Finance design, mobile navigation and register interactions. Do not treat illustrative local mock calculations as production accounting or scope filtering as authorization. Report gaps and propose a small dependency-ordered plan. Obtain explicit approval before changing financial decisions or beginning WP-07. Once approved, develop the NestJS/Prisma/SQLite backend as specified, enforce server-side permissions, audit history, exact monetary calculation, period snapshots, validated migrations and reproducible tests. Replace mock transport only as the real contracts are implemented. Do not release, publish images or merge branches without authorization. Keep docs and tests in sync. Use English source/docs and Norwegian/English UI resources.
```

## Product-owner review refinements

- Shared registration form layout: centered on desktop, bottom sheet on mobile for short forms, full-screen on mobile for longer forms. Keep headers and actions visible while the field body scrolls. Global quick actions and page actions open the same editor; cancellation preserves the route.
- Dashboard widgets can be reordered in either direction, enabled/disabled and reset; changes are applied on Save. Category charts reuse configured register artwork and retain readable category labels.
- Notifications belong in the global header; the month and economic scope share a context row on mobile. Do not duplicate notifications in the More menu.
- Translate built-in role display names without changing their stable underlying identifiers. Use meaningful icons on action buttons, with leading icons for actions and trailing chevrons for forward navigation.
- Registry search remains above the list. Use a five-item page size.
- These refinements are frontend-only; they do not resolve any outstanding financial or permission rules. Validate the resulting layouts on narrow mobile and desktop screens before sign-off.
- The quick payment picker and notification panel reuse the expense register row, including a single vendor-first illustration (category artwork, neutral category glyph or initials when no known glyph/category is available), plain vendor subtitle, full dd.MM.yyyy due date, status and remaining amount (estimated when the final amount is unknown). Payment selection excludes expenses without a confirmed outstanding balance.
- Editable controls use at least 16px text on narrow or primary touch-pointer devices to prevent Safari's automatic focus zoom; intentional user zoom remains enabled. Verify on physical iOS Safari.

- The separate registry text/image/both preference has been retired. Auto replaces None; legacy demo storage and exported demo data are normalized without altering economic records. No category and no usable vendor artwork falls back to the first two letters of the expense name. Registry, chart, template, payment method and lender visuals share automatic fallback.

- Explicit register artwork supports Auto, Transparent and full custom six-digit HEX backgrounds with native color picker, preset palette, contrasting generated ink and separate light/dark previews. Existing HEX values remain valid. Uploaded images retain aspect ratio with small padding. Real browser and on-device visual review remain pending.

- Profile shortcut at the bottom of mobile More and desktop sidebar leads to a separate profile page. Name and email editing, fictional avatar selection/removal and the existing personal salary editor work through local demo state. Password changes, TOTP and sessions are disabled until the authentication backend exists. The profile layout groups identity and picture controls, prioritizes expected monthly net pay, provides inline appearance and language preferences, and displays readable locked security rows. The profile uses two columns on wide screens and a single column at 1050px or below; email and long names wrap. Never enter real credentials or upload real personal information.
- All calendar date displays and manual form inputs use dd.MM.yyyy in both languages, with validated ISO date conversion for the mock API and native calendar. Period selector stays YYYY-MM. Recurring templates without a concrete date display their actual interval and anchor day, not an invented due date.
- Mobile expense rows at narrow widths, recurring templates, private loans, contributions and related lists use more flexible grid rows: long object/counterparty names have room above monetary amounts and actions; date tokens never split. Expense selection and notification rows have internal side padding.
- Clicking either Kost logo returns to Dashboard. Dark surfaces tint dynamically with the selected personal accent, while semantic statuses retain independent colors.

### Local workflow regression checks

Local UI actions must work independently of the production backend. Accessing the development server via a plain HTTP LAN IP must not prevent record creation; the mock ID generator uses Web Crypto random bytes if randomUUID is unavailable. Money entry accepts either decimal separator and converts directly to integer minor units. Invalid inputs keep the form open, and edits cannot bypass closed-period restrictions by changing a record's period.

Use `pnpm exec vitest run apps/web/src/workflows.test.tsx apps/web/src/app.test.tsx packages/mock-api/src/mock.test.ts` for targeted verification. The workflow suite submits real forms for expenses, quick payments, template creation, subscriptions, contributions, settlements, allocation rules, loans, refinancing, credit cards, private loans, participants, groups, registry entries, profile and salary, and closes/opens periods. It asserts the persisted mock state, including payment reversals and duplication. A separate mock test recreates the API from local storage with randomUUID unavailable. This is not production financial or browser acceptance; unresolved domain rules, automatic payment scheduling and production authentication remain outside the current local demo implementation.

### Mobile registration correction

All registration forms use explicit pairs rather than global field-name width rules. Single monetary fields occupy the complete row, paired loan and expense amounts align even with wrapping labels, long dropdowns stack on compact screens, and all fields stack at 350px or less. The form body scrolls vertically only, with an anchored header and actions; the date control has a bounded native calendar hit area and symmetric text padding. Payment registration shows a single-artwork expense summary. Category is optional for expenses, templates and subscriptions; new records default to null, and category charts include uncategorized expenses. This is a product-owner UI refinement and does not implement new financial logic.

Retest physically on iOS Safari at narrow widths (320–430 CSS pixels): open payment/contribution/expense/loan forms, scroll to the last field, try horizontal swipes, type a date and use the native picker, verify long supplier names and validation, and return to the previous scroll position. jsdom cannot validate geometry or Safari's native date picker.


### Desktop and shared interaction review

The personal profile is grouped around the avatar with compact security rows and net salary hierarchy. The desktop layout uses paired cards where applicable, independent three-column registries on wide screens and a single dropdown on narrower screens. Short lists and forms have bounded widths, with expense rows adapting to the card width. Dedicated settlements combine contributions and settlement; month settlement retains its separate tab and shows balance and records side by side. Old settlement routes remain functional. Period actions moved to the month heading; the close confirmation is unchanged. Refinancing inputs and the existing illustrative result have separate cards; loan forecast cards show the existing annual milestones and current balance; no domain calculations are added. The dashboard has equal-height summary cards, separated upcoming payments and a desktop lower-right quick action, while mobile retains the central plus. The shared themed combobox replaces native selects for all application choices, with no changes to canonical values or date picker behavior. History rows retain the underlying audit data and display timestamp and actor even when snapshots are absent.

Test the new dropdown placement (including near viewport edges and inside scrollable dialogs), keyboard/focus and touch, and actual desktop/mobile card geometry before WP-06 acceptance. No production authentication, calculation or authorization claim is made.


### Central controls review

The two expense-register routes use fixed column tracks, sortable headers and combined filters at wide card sizes, with equivalent compact selectors on smaller cards; payment and notification rows retain their previous layout. Parent navigation labels and independent chevrons occupy a single fixed grid row. Detail overflow uses an anchored popover that leaves the detail dialog open. System settings hold currency and an IANA time zone (Europe/Oslo by default); existing demo exports migrate the old display currency without changing amounts. UTC audit instants render in the selected zone, while date-only and period values are unchanged. Profile owns personal preferences. Administrator and Group Manager share access/register navigation; system settings are administrator-only. The mock Group Manager access view previews groups of which the demo identity is a member and is read-only for user roles/group grants, since authoritative group assignments and permissions require WP-07. This UI gating is not production authorization. History is one destination with text, event, object and actor filters and legacy route compatibility; new mock events have stable actor and collection metadata. The product owner approved publishing this review batch to v3.0.0. Full pnpm check passed (69 tests); real browser geometry remains unverified.

Desktop expense filters now use icon-anchored popovers rather than expanding the header; narrow cards retain compact filter controls. Time-zone selection has optional shared combobox search, keyboard selection and themed scrolling. Sidebar and More submenus are transient and explicit, one at a time; single-view pages omit navigation toggles and tabs. The product owner approved publishing these changes and starting WP-07 in parallel. Preserve the existing mock transport and demo until the new API is ready and integration is approved. Browser acceptance remains pending.
