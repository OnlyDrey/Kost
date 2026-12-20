# Implementation plan

Implement in dependency order. Review and approval between phases, per user. Each work package has acceptance gates, documentation and tests. No full production claim from frontend mocks.

| WP | Phase / dependencies | Deliverable | Gate |
| --- | --- | --- | --- |
| WP-00 | Foundation | Consolidated product, requirements/decision register, design/assets, architecture/data model/contracts draft, handover | Review against rounds 1–9 and feedback; evidence of independent branch, assets exact |
| WP-01 | Foundation ← 00 | pnpm workspace, root tooling/scripts/lockfile, React+TS/Vite web, packages ui/domain/contracts/mock-api, lint/type/format/tests, CI fast checks | deterministic install/build, no legacy imports, separate contract boundary |
| WP-02 | Design ← 01 | theme tokens, Inter licensed local, D4/S5, component library incl. forms/tables/dates/registration/search, shell/mobile/desktop, i18n, storybook/catalog, mock session context | visual review, accessibility/keyboard, theme/locale, mobile no overflow |
| WP-03 | Frontend core ← 02 | dashboard/period/scope, expense/recurrence/subscription, salary/allocations, detail/payment/edit/history and status workflows | mock contract, consistent fixtures, registration/validation, period limits |
| WP-04 | Frontend shared finances ← 03 | contributions/settlements/approval, reconciliation warnings, history and close flow; loan/credit card/refinance/private loan/schedules | coherent fictional scenarios, open accounting questions kept explicit |
| WP-05 | Frontend support ← 04 | reports/forecast/search, registers/artwork, household/roles/profile/permissions, system/backup/import-export interfaces and alerts | working local examples only; clearly distinguish mock or later backend action; visual consistency |
| WP-06 | Frontend acceptance ← 05 | cross-screen/manual responsive review, targeted automated tests, component docs, finalized preliminary client contracts and handover | product-owner approval; no real deployment/security claims; report unresolved gaps |
| WP-07 | Backend foundation ← 06 | NestJS boundaries, Prisma schema + migrations/seeds, runtime config, real session/TOTP/authorization/audit, env and setup wizard, security review | approved physical schema/ERD+contracts OpenAPI; protected data and role tests |
| WP-08 | Domain/period/payroll/expenses ← 07 | audited precise money/recurrence/period/salary/allocations/payment engines, transaction idempotency | settle BR-OPEN-04/05/06; properties/closed history/invalid basis; server contracts |
| WP-09 | Funding and debt ← 08 | approved funding/settlement/loan/refinance engines, histories, corrections/approval | close BR-OPEN-01/02/03; verify accounting invariants, no double counting |
| WP-10 | Backend support ← 09 | reports/exports/search, notifications/jobs, own-file import, settings, backup and restore | scoped exports, permission/backups/jobs tests |
| WP-11 | Integration and operations ← 10 | wire web to real API, no deployed mock, migrate/reconcile, container health and persistent paths, GH Actions release, Docker docs | verified AMD64/ARM64 before claiming support, install/upgrade/restore, no sensitive cache |
| WP-12 | Release ← 11 | alpha/beta/RC progression, complete functions and non-functions, full quality/security/manual release validation | no blockers or known high/critical; approved docs and UX; stable 3.0.0 only with user authorization |

For each WP read AGENTS.md, identify relevant FR/NFR, implement incremental tests, review for flaws, report and update HANDOVER, commit to version branch. Do not implement speculative rules as settled. Phase approval required before moving into subsequent phase; if user provides UI feedback, correct targeted requirements then continue.
