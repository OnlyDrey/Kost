# Kost v3.0.0 — Backend Implementation Tracker

## Baseline record (WP-00)

| Item | Recorded value |
| --- | --- |
| Branch | `v3.0.0` (tracking `origin/v3.0.0`) |
| Starting commit | `372f9947610e59ecbe3526bef716626dcc29bfba` (`fix(ui): stabilize sidebar and responsive expense register layout`) |
| Starting working tree | Clean (no uncommitted changes) |
| Node / pnpm | Node.js `v24.22.3`, pnpm `11.25.0` |
| Docker CLI on host | Not installed / not on PATH (checked at baseline) |
| Existing frontend baseline | `pnpm typecheck` PASS, `pnpm lint` PASS, `pnpm build` PASS, `pnpm test` 70/71 PASS (1 pre-existing 5000ms jsdom timeout flake in `apps/web/src/workflows.test.tsx > creates, edits, pays, reverses, duplicates and creates a template`) |

## Strict isolation boundary

- All production backend code resides under `apps/api` (`@kost/api`).
- Protected frontend & mock directories are **never modified**:
  - `apps/web/**`
  - `packages/ui/**`
  - `packages/contracts/**`
  - `packages/domain/**`
  - `packages/mock-api/**`
- Existing frontend startup (`pnpm dev`), build (`pnpm build`), and check (`pnpm check`) remain mock-backed and require neither SQLite nor `@kost/api`.

## Shared-file modifications log

Every root/shared file touched for backend workspace integration is tracked below for future reconciliation when updated frontend work is integrated:

| File | Change | Reason |
| --- | --- | --- |
| `tsconfig.json` | Add `"exclude": ["apps/api/**"]` | Keeps root frontend `pnpm typecheck` isolated from NestJS decorator/NodeNext compiler settings |
| `vitest.config.ts` | New minimal root config excluding `apps/api/**` | Keeps root `pnpm test` running only frontend/package tests without requiring backend DB setup |
| `eslint.config.js` | Ignore `**/generated/**` (if needed) | Prevents linting generated Prisma/OpenAPI files while still linting all `apps/api/src/**` |
| `package.json` | Add `api:*` convenience scripts without altering existing scripts | Allows running backend commands from root while preserving frontend scripts verbatim |
| `pnpm-workspace.yaml` | Add Prisma/SWC packages to `allowBuilds` as needed | Enables deterministic `pnpm install` for Prisma engines on Windows/Linux |
| `pnpm-lock.yaml` | Updated lockfile with `@kost/api` dependencies | Reproducible dependency installation |

## Work package status

| WP | Scope | Status | Commit | Notes |
| --- | --- | --- | --- | --- |
| WP-00 | Discovery, baseline, traceability, compatibility matrix, ADRs | In progress | — | Baseline & docs created |
| WP-01 | NestJS foundation, Prisma schema, migrations, logging, OpenAPI, health | Pending | — | |
| WP-02 | Identity, setup wizard, auth, sessions, TOTP, recovery, security events | Pending | — | |
| WP-03 | Authorization/RBAC, households, participants, groups, settings, preferences | Pending | — | |
| WP-04 | Financial domain primitives, money/date/recurrence engines, registers | Pending | — | |
| WP-05 | Salary/income history, expenses, invoice lines, recurring templates, subscriptions | Pending | — | |
| WP-06 | Loans, amortization schedules, rate/deferral history, credit cards, private loans, refinancing | Pending | — | |
| WP-07 | Allocation engine, rule precedence, versioning, reconciliation | Pending | — | |
| WP-08 | Payments, reversals, contributions, coverage attributions, settlements, balance adjustments | Pending | — | |
| WP-09 | Financial periods, idempotent generation, snapshots, close/reopen, post-close corrections | Pending | — | |
| WP-10 | Scoped dashboard, reports, exports (CSV/JSON/XLSX-compatible), forecasts, global search | Pending | — | |
| WP-11 | Audit history, notifications, background job scheduler, idempotency & restart recovery | Pending | — | |
| WP-12 | Own-format import/export, SQLite consistent backup & encrypted backup/restore, Docker & operational docs | Pending | — | |
| WP-13 | Full regression, financial invariants, security tests, perf benchmarks, frontend compatibility check | Pending | — | |
| WP-14 | Integration readiness, final API compatibility matrix, cutover & rollback plan, final report | Pending | — | |

## Companion documentation

- [Requirements traceability matrix](requirements-traceability.md)
- [API compatibility matrix](api-compatibility-matrix.md)
- [ADR 0002 — Backend isolation, persistence and security](../architecture/decisions/0002-backend-isolation-and-persistence.md)
