# Kost v3.0.0 — Backend Implementation Tracker

## Baseline record (WP-00)

| Item | Recorded value |
| --- | --- |
| Branch | `v3.0.0` (tracking `origin/v3.0.0`) |
| Starting commit | `372f9947610e59ecbe3526bef716626dcc29bfba` (`fix(ui): stabilize sidebar and responsive expense register layout`) |
| Starting working tree | Clean (no uncommitted changes) |
| Node / pnpm | Node.js `v24.22.3`, pnpm `11.25.0` |
| Docker CLI on host | Not installed / not on PATH (container build/runtime smoke deferred to Linux AMD64 Docker host) |
| Existing frontend baseline | `pnpm typecheck` PASS, `pnpm lint` PASS, `pnpm build` PASS, `pnpm test` 70/71 PASS (1 pre-existing 5000ms jsdom timeout flake in `apps/web/src/workflows.test.tsx > creates, edits, pays, reverses, duplicates and creates a template`) |

## Strict isolation boundary

- All production backend code resides under `apps/api` (`@kost/api`), with isolated Docker/Portainer configs under `deploy/`.
- Protected frontend & mock directories are **100% unmodified**:
  - `apps/web/**` (0 changes)
  - `packages/ui/**` (0 changes)
  - `packages/contracts/**` (0 changes)
  - `packages/domain/**` (0 changes)
  - `packages/mock-api/**` (0 changes)
- Existing frontend startup (`pnpm dev`), build (`pnpm build`), and check (`pnpm check`) remain mock-backed and require neither SQLite nor `@kost/api`.

## Shared-file modifications log

| File | Change | Reason |
| --- | --- | --- |
| `tsconfig.json` | Added `"exclude": ["apps/api/**"]` | Keeps root frontend `pnpm typecheck` isolated from NestJS decorator/Node compiler settings |
| `vitest.config.ts` | Added minimal root config excluding `apps/api/**` | Keeps root `pnpm test` running only frontend/package tests without backend DB setup |
| `eslint.config.js` | Added `'**/generated/**'` to ignores | Prevents linting generated Prisma/OpenAPI files while still linting all `apps/api/src/**` |
| `package.json` | Added `api:*` convenience scripts | Runs backend tasks from root while preserving existing frontend scripts verbatim |
| `pnpm-workspace.yaml` | Added Prisma/SWC/NestJS `allowBuilds` policies | Reproducible deterministic `pnpm install` (telemetry script `@scarf/scarf` explicitly disabled) |
| `pnpm-lock.yaml` | Updated lockfile with `@kost/api` dependencies | Reproducible dependency installation |

## Work package status

| WP | Scope | Status | Notes |
| --- | --- | --- | --- |
| WP-00 | Discovery, baseline, traceability, compatibility matrix, ADRs | Completed | Committed at `8f055b0` |
| WP-01 | NestJS foundation, Prisma schema (51 models), initial SQLite migration, logging, OpenAPI, health | Completed | Committed at `3c491a1` |
| WP-02 | Setup wizard, auth, sessions, CSRF, TOTP, recovery codes, invitations, CLI admin recovery | Completed | Committed at `3c491a1` |
| WP-03 | RBAC, explicit DENY precedence, private isolation, temp admin access, households, groups, settings | Completed | Committed at `3c491a1` |
| WP-04 | Pure financial engines (dates/recurrence, salary, allocation, loans, reconciliation) + Registers + artwork upload | Completed | 12 domain invariant tests + registers |
| WP-05 | Salaries/versions/actuals, expenses/lines, recurring templates, subscriptions | Completed | E2E validated |
| WP-06 | Loans, schedules, rate/deferral/extra-repayment/reconciliation, refinancing, credit cards, private loans | Completed | Unit + E2E validated |
| WP-07 | Allocation rule precedence (explicit > category > group), 8 methods, largest-remainder tie-break, privacy | Completed | Unit + E2E validated |
| WP-08 | Idempotent payments, reversals, loan principal posting, contributions, coverage attributions, settlements, adjustments, repayment plans | Completed | E2E validated |
| WP-09 | Periods open/idempotent generation, close checklist, immutable revisions, admin reopen + freeze, post-close corrections | Completed | E2E validated |
| WP-10 | Scoped dashboard, reports, comparisons, CSV export, saved configs, 12–60m expense & debt forecasts, scoped search | Completed | E2E + perf validated |
| WP-11 | Central audit history, security events, notifications (no amounts), push subscriptions, idempotent background scheduler | Completed | E2E validated |
| WP-12 | Own-format export/import preview+apply, WAL-safe `VACUUM INTO` encrypted backup/restore, CLI tools, Docker & Portainer configs | Completed (Docker runtime verification deferred — no Docker CLI on host) | Backup/restore/restart validated |
| WP-13 | Full automated regression, OpenAPI generation (122 paths / 149 ops), security & perf baseline, frontend compatibility verification | Completed | All API suites passing |
| WP-14 | Final compatibility matrix, integration readiness, cutover & rollback plan, final report | Completed | Frontend cutover explicitly deferred |

## Companion documentation

- [Requirements traceability matrix](requirements-traceability.md)
- [API compatibility matrix](api-compatibility-matrix.md)
- [OpenAPI 3.0 specification (generated)](openapi.json)
- [Financial calculations & precision](financial-calculations.md)
- [Security & threat model](security-and-threat-model.md)
- [Operations, deployment, backup & restore](operations-and-deployment.md)
- [Frontend integration readiness & cutover plan](integration-readiness.md)
- [ADR 0002 — Backend isolation, persistence and security](../architecture/decisions/0002-backend-isolation-and-persistence.md)
