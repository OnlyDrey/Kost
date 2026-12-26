# Developer guide

## Workflow and versions

Clone/check out `v3.0.0` (independent root). Do not merge old branches. Feature branches may fork from this version branch; PR against version branch. Keep Conventional Commits, English technical docs/source, GPL-3.0. Tag only reviewed release; branch target v3.0.0, alpha/beta/RC develop before stable. No old migrations/obsolete docs copied as source. Pick stable mutually compatible versions at implementation, lock with pnpm; document runtime version and engine constraints in project metadata when added. Dependabot/Renovate review with tests; no unnecessary deps.

## Commands

Install with `pnpm install --frozen-lockfile` in `app/`. Validate with [`scripts/validate.ps1`](validation.md): Quick before a commit, Standard at a milestone, Full before release acceptance. It calls the package scripts in [`app/package.json`](../../app/package.json), which can also be run one by one. Routine validation is local; no workflow starts by itself. Do not provide unsupported install instructions.

## API client and fixtures

Build feature view models and typed public contract; do not directly import backend DB DTOs. Use synthetic deterministic fixtures covering ordinary/missing/overpaid/partial/unpaid, multi-person, authorized/denied scopes and genuinely balanced peer debt. Do not use source Excel or household private numbers. Mocks simulate backend statuses and errors, persist only isolated development data if needed, never default production. Document parity gaps. No real auth in mock; show illustrative user context.

## Code and review

Strict TypeScript, ESLint, Prettier, conventional commits, automated module boundary and contract checks, standard API errors. No unrestricted any, avoid cycles. Components are small, accessible, localized and responsive. Use package-level tests for pure domain logic and UI; preserve existing tests. Add regression cases for confirmed bugs. Update relevant docs, handover and acceptance status alongside code. Independently review all changes. No merge or publish without approval.
