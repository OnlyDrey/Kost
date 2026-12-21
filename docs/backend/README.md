# Kost v3.0.0 — Backend Implementation & QA Tracker

## Baseline record (WP-00 & QA-01)

| Item | Recorded value |
| --- | --- |
| Branch | `v3.0.0` (local only; zero remote pushes or merges performed) |
| Original frontend baseline | `372f9947610e59ecbe3526bef716626dcc29bfba` (`fix(ui): stabilize sidebar and responsive expense register layout`) |
| Initial backend completion baseline | `da1d5ad` (51 Prisma models, 122 paths, 40 tests) |
| Node / pnpm | Node.js `v24.22.3`, pnpm `11.25.0` |
| Docker CLI on host | Not installed / not on PATH (static audit complete; container build/runtime smoke deferred to Linux AMD64 Docker host via [docker-validation-procedure.md](docker-validation-procedure.md)) |
| Existing frontend baseline | `pnpm typecheck` PASS, `pnpm lint` PASS, `pnpm build` PASS, `apps/web` + `packages` 100% unmodified (`workflows.test.tsx:64` confirmed pre-existing 5000ms Windows jsdom timeout; passes 21/21 with `--testTimeout=15000`) |

## Strict isolation boundary

- All production backend code resides under `apps/api` (`@kost/api`), with isolated Docker/Portainer configs under `deploy/`.
- Protected frontend & mock directories are **100% unmodified** since `372f994`:
  - `apps/web/**` (0 changes)
  - `packages/ui/**` (0 changes)
  - `packages/contracts/**` (0 changes)
  - `packages/domain/**` (0 changes)
  - `packages/mock-api/**` (0 changes)
- Existing frontend startup (`pnpm dev`), build (`pnpm build`), and check (`pnpm check`) remain mock-backed and require neither SQLite nor `@kost/api`.

## Shared-file modifications log

| File | Change | Reason |
| --- | --- | --- |
| `.gitattributes` | Added `*.sh text eol=lf` | Prevents CRLF failure on Linux `/bin/sh` container entrypoint (`DEF-013`) |
| `tsconfig.json` | Added `"exclude": ["apps/api/**"]` | Keeps root frontend `pnpm typecheck` isolated from NestJS decorator/Node compiler settings |
| `vitest.config.ts` | Added minimal root config excluding `apps/api/**` | Keeps root `pnpm test` running only frontend/package tests without backend DB setup |
| `eslint.config.js` | Added `'**/generated/**'` to ignores | Prevents linting generated Prisma/OpenAPI files while still linting all `apps/api/src/**` |
| `package.json` | Added `api:*` convenience scripts | Runs backend tasks from root while preserving existing frontend scripts verbatim |
| `pnpm-workspace.yaml` | Added Prisma/SWC/NestJS `allowBuilds` policies | Reproducible deterministic `pnpm install` (telemetry script `@scarf/scarf` explicitly disabled) |
| `pnpm-lock.yaml` | Updated lockfile with `@kost/api` dependencies + `@vitest/coverage-v8@3.2.4` | Reproducible dependency installation & V8 coverage instrumentation |

## Implementation & QA Work Package Status

| Phase | Scope | Status | Notes |
| --- | --- | --- | --- |
| **WP-00 – WP-14** | Full NestJS modular monolith, Prisma SQLite schema, auth/RBAC, financial domain engines, REST API, OpenAPI, CLI, Docker/Portainer configs | Completed | Committed through `da1d5ad` |
| **QA-01** | Independent requirements & code review; identified `DEF-001`..`DEF-015` | Completed | All 15 defects resolved & regression-tested (`defect-register.md`) |
| **PD-01 – PD-14** | Owner-approved product decisions (`BR-OPEN-01`..`07`, `INFERRED-01`..`07`), additive migration `20261221150000_pd_owner_decisions` (53 models), 129 OpenAPI paths | Completed | Committed in `868cea1`, `c5b3f5a`, plus full regression suites |
| **QA-02** | V8 coverage instrumentation & gap analysis | Completed | **85.26% overall Stmts**, **90.70% `src/domain` Branch**, **92.74% `src/modules/authorization` Branch** |
| **QA-03** | Complete API contract & endpoint verification (129 paths) | Completed | `api-verification-matrix.md` + `api-and-lifecycle-integrity.spec.ts` |
| **QA-04** | Independent financial calculation verification & invariants | Completed | `financial-verification.spec.ts` + `pd-financial-regression.spec.ts` |
| **QA-05** | Financial lifecycle, concurrency, rollback & migration upgrade integrity | Completed | Atomic period open, loan payment, `DEF-015` CAS lock, init → PD migration test |
| **QA-06** | Authorization, privacy, audit & auth security hardening | Completed | `security-and-auth-hardening.spec.ts` + `authorization.service.spec.ts` |
| **QA-07** | Dependency vulnerability assessment (`effect`, `deepmerge-ts`) | Completed | `dependency-advisory-assessment.md` (all 3 build-time only, unreachable in runtime) |
| **QA-08** | 36-month multi-year performance, concurrency & stability benchmarks | Completed | `performance.spec.ts` (0 errors on 30 mixed concurrent WAL requests, p50 26.7ms) |
| **QA-09** | Docker & Portainer static readiness + runtime smoke procedure | Completed (Runtime deferred) | `docker-validation-procedure.md` (`DEF-013`, `DEF-014` fixed; no Docker CLI on host) |
| **QA-10** | Open business rule owner decision record & formal requirement amendments | Completed | All 14 approved & closed in `decision-register.md` and `owner-decisions-br-open.md` |
| **QA-11** | Full regression, frontend isolation check & integration readiness report | Completed | `verification-report.md` & `integration-readiness.md` |

## Companion Documentation

- [Consolidated Backend Verification Report (QA-01..QA-11 & PD-01..PD-14)](verification-report.md)
- [Defect & Remediation Register (`DEF-001`..`DEF-015`)](defect-register.md)
- [Approved Product Decisions Resolution Record (`PD-01`..`PD-14`)](owner-decisions-br-open.md)
- [Requirements Traceability Matrix](requirements-traceability.md)
- [API Verification Matrix (129 paths)](api-verification-matrix.md)
- [API Compatibility Matrix](api-compatibility-matrix.md)
- [OpenAPI 3.0 Specification (generated)](openapi.json)
- [Financial Calculations & Precision](financial-calculations.md)
- [Security & Threat Model](security-and-threat-model.md)
- [Dependency Advisory Assessment](dependency-advisory-assessment.md)
- [Docker & Operational Validation Procedure](docker-validation-procedure.md)
- [Operations, Deployment, Backup & Restore](operations-and-deployment.md)
- [Frontend Integration Readiness & Cutover Plan](integration-readiness.md)
- [ADR 0002 — Backend Isolation, Persistence & Security](../architecture/decisions/0002-backend-isolation-and-persistence.md)
