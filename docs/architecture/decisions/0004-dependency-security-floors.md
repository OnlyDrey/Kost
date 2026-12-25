# ADR 0004: Security floors for transitive dependencies

**Date:** 2026-12-25. **Status:** accepted, reversible.

## Context

`prisma@6.19.3` pins `effect@3.21.0` (GHSA-7589-6fvf-x4pw) and `deepmerge-ts@7.1.5` (GHSA-ggr8-5vv4-36mx) through `@prisma/config`. No newer 6.x release exists. Both ship with the container for startup migrations. Vitest 3.2.4 and its `tinypool` carried critical development advisories.

## Decision

- Add `pnpm` overrides in `app/pnpm-workspace.yaml`: `effect >=3.22.1 <4` (same major) and `deepmerge-ts >=8.0.2 <9`. The latter crosses a major version; Prisma 7's own `@prisma/config` uses `deepmerge-ts` 8 through the same `deepmerge` import.
- Upgrade `vitest` and `@vitest/coverage-v8` to 4.1.12.

## Consequences

- These are combinations Prisma 6 does not publish. Any Prisma change must re-run generation, migration deployment, the API suite and the upgrade rehearsal, and drop the overrides once upstream is fixed.
- Container startup migration with this dependency set still needs the Docker acceptance run.
- To revert, remove the two overrides and reinstall; the advisories return.
