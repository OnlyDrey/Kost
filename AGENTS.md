# Kost v3 — repository instructions for all development agents

## Read before changing code

1. Read [README.md](README.md) and [docs/development/HANDOVER.md](docs/development/HANDOVER.md). The pnpm application workspace lives in `app/`.
2. Read the relevant requirements, business rules, design system, API contract and ADRs. `docs/requirements/decision-register.md` records questions and decisions that are not approved.
3. Read the current work package, acceptance criteria and test strategy. Do not implement a later phase merely because a screen resembles the prototype.

## Boundaries

- This is an independent clean-room implementation on `v3.0.0` with an independent root commit. Do not copy previous application code, database schema or old migrations wholesale. The approved visual assets may be used verbatim.
- Do not change approved requirements, branding, architecture or release scope without explicit product-owner approval. Document smaller reversible technical choices as ADRs. Do not silently resolve a financial, privacy or access-control ambiguity.
- Keep production logic separate from UI and transport. Mock transport is for fictional local data only; no pretend authentication or fake production features. Backend security is authoritative; hide-only UI is not authorization.
- Use integer minor units for persisted monetary amounts, high-precision decimal calculations, deterministic allocation remainders, local calendar dates and UTC event timestamps. Avoid JavaScript floating-point money arithmetic. Preserve closed-period snapshots and revision history. All mutations must be validated and atomic on the backend.
- Never commit customer/household files, credentials, tokens, private financial values, local databases, backups, logs or real test identities. No telemetry by default. No secrets in logs.
- English source code, database identifiers and technical docs; Norwegian Bokmål and English translated UI. No hard-coded localized UI text in feature components. Use stable IDs, not display names as references.
- React + TypeScript strict mode + Vite, Tailwind/shadcn, Lucide, Inter; pnpm workspaces; modular monolith NestJS, Prisma and SQLite with a PostgreSQL migration path. Choose stable compatible versions when implementing; lock dependencies. Avoid unnecessary libraries and unbounded `any`. use shared component and API conventions.
- Follow the user-approved design system, including 40px desktop and 44px mobile controls, theme and keyboard focus, 7-character period, local searches, no horizontal page overflow. Reuse existing component contracts.

## Work and quality

- Use small, dependency-ordered work packages and Conventional Commits. Update relevant docs and tests in the same change. Branch name `v3.0.0`, versions `3.0.0-alpha.N`, beta, rc, then stable once all required scope is verified.
- Run targeted tests for the change; report commands and results accurately. Do not run the entire suite for every commit; run broader validation at milestones and Full validation before release acceptance, all locally with `scripts/validate.ps1` ([validation](docs/development/validation.md)). Report a missing prerequisite as BLOCKED, never as passed. GitHub Actions runs only when started by hand with the owner's approval. Do not weaken tests to conceal defects. Require regression tests for confirmed defects when practical.
- Perform independent code review of your own changes; check security, permissions, responsive behavior, error states, calculation invariants and compatibility. Do not claim real mobile, ARM64, install or production acceptance without verification.
- Update HANDOVER with completed work, known gaps, next work package, exact commands and blockers. Never merge, tag a release or publish an image without explicit release authorization.
- Do not substitute plans, screenshots or placeholders for implementation. Clearly identify incomplete functionality and illustrative behavior.

See [work packages](docs/development/implementation-plan.md) and [acceptance criteria](docs/testing/acceptance-criteria.md).
