# Dependency Vulnerability Assessment (QA-07)

**Date:** 2026-12-21  
**Workspace Package:** `@kost/api` (`apps/api/package.json`, `pnpm-lock.yaml`)  
**Tooling:** `pnpm audit` + direct lockfile dependency graph verification

## 1. Executive Summary

Production runtime dependencies of `@kost/api` (`@nestjs/*`, `express`, `decimal.js`, `otpauth`, `zod`, `helmet`, `cookie-parser`, `class-validator`, `@prisma/client` query engine) have **0 critical vulnerabilities** and **0 reachable runtime high vulnerabilities**.

Three **high-severity** advisories remain in `pnpm audit` for `@kost/api`, all strictly inside the **build/migration-time Prisma CLI** transitive subtree (`prisma@6.19.1` → `@prisma/config@6.19.1`):

| # | Affected Package | Installed Version | Patched Version | Advisory Summary | Dependency Path | Reachable in Production HTTP Runtime? |
|---|---|---|---|---|---|---|
| 1 | `effect` | `3.18.4` | `>= 3.20.0` (AsyncLocalStorage) / `> 3.22.0` (ReDoS) | AsyncLocalStorage context leak across concurrent fibers (`< 3.20.0`) | `@kost/api` → `prisma@6.19.1` → `@prisma/config@6.19.1` → `effect@3.18.4` | **No** — `@prisma/config` is loaded solely by the `prisma` CLI during build (`prisma generate`) and startup migration (`prisma migrate deploy`). Never imported by `dist/main.js`. |
| 2 | `effect` | `3.18.4` | `> 3.22.0` | Regular expression denial of service (ReDoS) in specific `effect` string/schema utilities (`<= 3.22.0`) | `@kost/api` → `prisma@6.19.1` → `@prisma/config@6.19.1` → `effect@3.18.4` | **No** — CLI-only, operates strictly on local operator-controlled `prisma/schema.prisma`, never on untrusted HTTP input. |
| 3 | `deepmerge-ts` | `7.1.5` | `>= 8.0.0` | Stack exhaustion via deeply nested untrusted objects (`< 8.0.0`) | `@kost/api` → `prisma@6.19.1` → `@prisma/config@6.19.1` → `deepmerge-ts@7.1.5` | **No** — CLI-only (`@prisma/config` config merging), never exposed to external HTTP payloads. |

## 2. Upgrade & Remediation Analysis

1. **Checked latest Prisma 6.x release**: `prisma@6.19.1` / `@prisma/client@6.19.1` is the latest stable 6.x version available on npm (only `6.20.0-integration-*` prereleases exist in 6.x).
2. **Checked Prisma 7.x**: Prisma 7 is a breaking major release requiring driver adapters (`@prisma/adapter-better-sqlite3`), new `prisma.config.ts` configuration format, and altered generated client architecture. Upgrading blindly during stabilization violates controlled dependency risk management.
3. **Why blind `pnpm.overrides` was NOT forced**:
   - Overriding `deepmerge-ts` from `7.1.5` to `8.x` crosses a major breaking boundary (`deepmerge-ts` v8 drops legacy exports/signatures expected by `@prisma/config@6.19.1`).
   - Overriding `effect` across minor/major versions inside `@prisma/config@6.19.1` is an unsupported upstream combination and risks breaking `prisma migrate deploy` in production containers.
4. **Already remediated runtime advisories**: During Phase 1, vulnerable runtime transitive packages (`minimatch`, `glob`, `tar`, `path-to-regexp`, `qs`, etc.) were kept on patched versions in `pnpm-lock.yaml`, and `@kost/api` uses native Node.js `crypto.scrypt`, `crypto.createCipheriv("aes-256-gcm")`, and `otpauth` rather than unmaintained crypto packages.

## 3. Recommended Mitigation & Owner Decision

- **Current risk rating for production HTTP runtime**: **Low (Non-Reachable CLI-Only)**. Neither `effect` nor `deepmerge-ts` is imported by `@kost/api`'s NestJS HTTP server (`node dist/main.js`).
- **Operational hardening already in place**:
  - `apps/api/docker-entrypoint.sh` executes `prisma migrate deploy` once at startup against bundled read-only `prisma/migrations` before exec-ing `node dist/main.js`.
  - No untrusted user input ever reaches `prisma` CLI commands.
- **Supported remediation path (for release / post-alpha milestone)**:
  - Track Prisma `6.20.x` stable release (if published with updated `@prisma/config`) or schedule a dedicated, tested Prisma 7.x migration work package prior to final `v3.0.0` stable release (`NFR-09` high-advisory release gate).
- **Owner decision needed before final `v3.0.0` stable tag**: Approve either (a) upgrading to Prisma 7.x in a dedicated pre-release WP, or (b) documenting a temporary CI audit exception strictly scoped to build-time `@prisma/config` until Prisma ships a patched 6.x/7.x target.
