# Architecture

## Agreed stack

| Layer | Target |
| --- | --- |
| Web | React, Vite, TypeScript strict, Tailwind CSS + shadcn/ui, Lucide, local Inter, UI i18n |
| Shared UI | reusable primitives, tokens, component catalog (Storybook or equivalent), responsive and accessible patterns |
| Domain | pure TypeScript engines isolated from UI, I/O and DB; precision money/date libraries after review |
| Contracts | typed versioned REST/OpenAPI schemas, validation, stable generated/checked client boundary |
| API | NestJS modular monolith on Node; modules grouped by domain, application services orchestrate commands; auth/authorization at boundary and data-scoped queries |
| Data | Prisma + SQLite (one live instance), migration path to PostgreSQL; explicit transaction boundaries/constraints |
| Operations | single self-contained Docker image, frontend served by app; scheduled jobs internally; backups on persistent storage |
| Repo | pnpm workspaces, GPL-3.0, public GitHub, version branches; English tech docs |

```mermaid
flowchart TD
  Web[React web UI] --> Client[Typed API client]
  Client --> Contract[Versioned contract schemas]
  Contract --> Mock[Mock transport - development only]
  Contract --> Rest[NestJS REST - production]
  Rest --> Auth[Authentication and scope authorization]
  Auth --> Services[Application services / commands]
  Services --> Domain[Pure domain calculations]
  Services --> DB[Prisma repositories]
  DB --> SQLite[(SQLite)]
  Services --> Audit[Audit and snapshots]
  Jobs[Scheduled jobs] --> Services
```

## Repository layout to implement

```text
apps/web/          # production-oriented UI, no embedded backend
apps/api/          # added in backend phase
packages/ui/       # reusable visual components, design tokens
packages/domain/   # pure domain invariants and engines
packages/contracts/# DTO and validation contracts, no DB imports
packages/mock-api/ # synthetic fixtures + transport (development only)
assets/branding/   # approved canonical source/PNG icons
docs/              # canonical requirements, ADR and handover
.github/           # CI/CD workflow, no release publication until approved
```

No copied legacy application tree or migration history. Shared contract and domain packages cannot import web or API. UI pages depend on composable features and transport interface; mock adapter implements contract, production adapter calls REST. Server takes sole authority for current state, authorization, calculated values and closed-history. Frontend may preview illustrative values but not persist unauthorized calculated state.

## Modules

Identity and sessions; household/participant/groups; registers; compensation; allocation; recurrence; expense/payment; periods and snapshots; contribution/settlement; debts/credit cards/private loans; subscription; reports/exports; notifications/jobs; backup/system; audit. Use explicit public module ports and internal dependency policy to avoid cycles. Direct cross-module writes forbidden; orchestration in service and transactional commands. Use typed domain events/outbox if justified by recovery needs; do not add external message brokers without approved need.

## Design review gates

API and logical model here are preliminary contract design until frontend review and backend acceptance. Production calculations requiring unresolved rules remain illustrative mocks only. Enforce access rules server-side on every aggregate, report/export, lookup, reference and query. Authenticated cache scoped to identity and cleared on logout/permission changes; no production offline financial cache.
