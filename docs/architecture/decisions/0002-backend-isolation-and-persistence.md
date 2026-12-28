# ADR 0002 — Backend Workspace Isolation, Persistence, Monetary Precision, and Security

Status: Accepted for backend implementation on `v3.0.0`.

## Context

Frontend development continues independently against the local mock backend (`apps/web`, `packages/ui`, `packages/contracts`, `packages/domain`, `packages/mock-api`). The production backend must be implemented completely without disturbing frontend files, startup commands, or mock defaults, while meeting all approved financial correctness, security, and operational requirements.

## Decisions

1. **Workspace isolation (`apps/api`)**:
   - Implement the NestJS modular monolith entirely inside `apps/api` (`@kost/api`), including pure financial domain engines (`apps/api/src/domain`) and validated REST/OpenAPI DTOs.
   - Leave `apps/web/**` and `packages/**` untouched. Exclude `apps/api/**` from root `tsconfig.json` and root `vitest.config.ts` so existing frontend `pnpm check` runs identically without requiring Prisma generation or SQLite.
   - Run `@kost/api` on default port `3001` (`PORT` env var) with prefix `/api/v1`.

2. **Persistence & PostgreSQL portability**:
   - Use Prisma ORM v6 with SQLite (WAL mode, `foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`).
   - All tables and columns use English `snake_case` via Prisma `@map`/`@@map`.
   - Public identifiers are UUID v4 strings; timestamps are UTC ISO-8601 (`DateTime`); calendar dates are ISO date-only strings (`YYYY-MM-DD`); financial periods are `YYYY-MM`.
   - Avoid SQLite-only SQL inside domain services so migrating Prisma datasource from `sqlite` to `postgresql` requires only schema provider/migration regeneration and backup driver swap.
   - Never use destructive cascades on financial history or audit records.

3. **Monetary representation & deterministic calculations**:
   - Persist all monetary amounts as 64-bit signed integer minor units (`BigInt` in Prisma → `INTEGER` in SQLite, `BIGINT` in PostgreSQL), avoiding 32-bit integer overflow on large mortgages and eliminating IEEE 754 floating-point drift.
   - Serialize monetary values in JSON REST APIs as signed integer minor-unit strings (e.g., `"125050"` for `1250.50`).
   - Perform intermediate division, percentage, tax, and amortization math with `decimal.js` configured to high precision (`precision: 28`), rounding only at explicit domain boundaries.
   - Allocation remainder distribution uses deterministic largest-remainder (Hamilton) method with ascending participant UUID tie-breaking, guaranteeing exact sum reconciliation to the last minor unit.

4. **Authentication, sessions, encryption, and authorization**:
   - Hash passwords with Node.js native `crypto.scrypt` (random 16-byte salt, 64-byte derived key, `crypto.timingSafeEqual`). The cost was raised from `N=16384, r=8, p=1` to `N=32768, r=8, p=3` during release hardening; older hashes are replaced at sign-in.
   - Use server-managed opaque sessions (`sessions` table storing SHA-256 hash of 32-byte random token), delivered via `HttpOnly`, `SameSite=Lax`, configurable `Secure` cookie (`kost_session`) with double-submit CSRF protection (`kost_csrf` + `X-CSRF-Token` header). Bearer session token support is allowed for non-cookie API clients while cookie-authenticated mutations always require CSRF validation.
   - Encrypt TOTP secrets at rest with AES-256-GCM using a validated 32-byte `APP_ENCRYPTION_KEY`. Store hashed single-use recovery codes.
   - Enforce deny-by-default global guards, explicit `DENY` precedence over `ALLOW`, resource/group/household boundary checks, strict private data isolation (admin has NO default private access), and re-authenticated time-limited temporary admin access (default 30 min, reasoned, audited).

5. **Consistent SQLite backup & restore**:
   - Never copy live `.db`/`.db-wal` files directly. Use SQLite `VACUUM INTO` to produce a transactionally consistent snapshot, verify with `PRAGMA integrity_check`, bundle manifest/metadata (and optional AES-256-GCM password encryption derived via `scrypt`), and verify integrity before atomic maintenance-mode restore with automatic pre-restore safety backup and rollback on failure.

6. **Handling `BR-OPEN-01`..`BR-OPEN-07`**:
   - Never invent unapproved financial heuristics (e.g., inferring peer debt from simultaneous underfunding, guessing loan principal from partial cash payments, or silently falling back on invalid allocation rules).
   - Implement approved invariants cleanly, expose explicit manual actions (`coverage_attributions`, explicit partial loan principal, explicit allocation rule override, explicit post-close corrections), and flag open policy sign-off items in the traceability matrix.

## Consequences

- Zero merge conflict surface with parallel frontend development in `apps/web` and `packages/*`.
- Production backend can be built, migrated, tested, benchmarked, and containerized completely independently.
- Frontend cutover remains cleanly deferred to a future authorized integration step.
