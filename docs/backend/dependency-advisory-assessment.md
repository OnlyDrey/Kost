# Dependency Vulnerability Assessment (QA-07 & Security Hardening)

**Date:** 2026-12-22  
**Scope:** Monorepo production & dev dependencies (`apps/web/package.json`, `apps/api/package.json`, `pnpm-lock.yaml`)  
**Tooling:** `pnpm audit --prod`, `pnpm audit`, and `pnpm why -r` lockfile verification

---

## Container image findings

**2026-12-26.** CI inventories the built image and fails on any high or critical finding that has a fix; there is none. What remains has no fix in Debian 13 (trixie). Descriptions and trixie status below were read from the Debian security tracker on this date; it showed no fix for trixie and no severity rating. The scanner rated two of them critical, both in `perl-base`, which the image no longer contains ([ADR 0005](../architecture/decisions/0005-runtime-image-without-perl.md)). On `35c42c3` ([run 51935928919](https://github.com/OnlyDrey/Kost/actions/runs/51935928919)): 267 packages, no critical finding, 61 high findings without a fix (one per package and CVE).

What limits exposure: the server runs as user 1001 with all capabilities dropped and `no-new-privileges`, starts no other program while serving, and makes no outbound connections. CI reads the running server's memory map: it loads glibc, `libstdc++`, `libgcc_s`, OpenSSL (`libssl`, `libcrypto`), zlib, zstd and the Prisma engine, and nothing from util-linux, ACL, ncurses or the system SQLite ([check](../../scripts/test-container.mjs)).

| Package (source) | CVE | What it needs | Judgement for Kost |
|---|---|---|---|
| util-linux (`mount`, `login`, `bsdutils` and its libraries) | 2026-76642, -78408, -78409, -78410 | `mount` hooks, `nsenter` or `fstab` entries, run by or for a local user | Not run by the server. The setuid path is closed by `no-new-privileges` and the dropped capabilities |
| acl (`libacl1`) | 2026-54369, -54370 | A privileged program following an attacker's symlinks | Not loaded; nothing runs privileged |
| sqlite3 (`libsqlite3-0`) | 2026-119373, -119374, -119379, -119586, -154739, -154740, -159452 | Crafted FTS5 tables or changesets, or the `sqlite3` shell | Not loaded. Kost has no FTS tables, changesets or shell. It uses the SQLite built into Node and Prisma, which this scan does not inventory; see the [review point](../testing/security-review.md#points-to-judge) |
| ncurses (`libtinfo6`, `ncurses-*`) | 2025-69720 | Running `infocmp` | Not run |
| glibc (`libc6`, `libc-bin`) | 2026-146837, -146838 | Control of `LANG` for a program that calls `catopen`, or the `yi_US` locale | Loaded. No request reaches either; no such locale is configured |
| gcc (`libstdc++6`, `libgcc-s1`) | 2026-102010, -95619 | A particular container operation, or an attacker-chosen allocation size | Loaded. No path from a request is known; request bodies are size-limited. This is a judgement, not a proof |
| openssl (`libssl3t64`, `openssl`) | 2026-120664 | Validating a crafted certificate chain with errors accepted | Loaded by the database engine for a local file only; no certificates are validated |
| perl (`perl-base`) | 2026-148636, -151128, -151129, -82560, -9538 | Perl code handling attacker input | Removed from the image |

**Disposition:** for the owner ([decision O1](../testing/manual-acceptance.md#o-decisions)). Recommended: accept for this release, and scan the published image again, since a fix may have appeared.

## Current state, 2026-12-25

`pnpm audit --prod` reports no known vulnerabilities; this supersedes the "2 high remaining" findings below, which are kept as history. The two Prisma-path advisories are resolved by version floors and Vitest is upgraded to 4.1.12, per [ADR 0004](../architecture/decisions/0004-dependency-security-floors.md). On 2026-12-25 the full audit listed 2 moderate `minimatch` advisories in lint tooling; upgrading `typescript-eslint` on 2026-12-26 cleared them. The image scan and SBOM are described above.

---

## 1. Before-and-After Summary (`pnpm audit --prod`)

| Metric | Before (`vite@7.2.2`, `prisma@6.19.1`) | After (`vite@7.3.8`, `prisma@6.19.3`) | Delta |
|---|---:|---:|---:|
| **Critical** | 1 | **0** | **−1 (100% resolved)** |
| **High** | 6 | **2** | **−4** |
| **Moderate** | 6 | **0** | **−6 (100% resolved)** |
| **Low** | 1 | **0** | **−1 (100% resolved)** |
| **Total (`--prod`)** | **14** | **2** | **−12** |

- **All 11 Vite advisories** (1 critical, 3 high, 6 moderate, 1 low) are **resolved** by upgrading `vite` from `7.2.2` → `7.3.8` (single resolved version across `@kost/web`, `@tailwindcss/vite@4.1.17`, `@vitejs/plugin-react@5.1.1`, and `vitest@3.2.4`).
- **1 of 3 Prisma CLI advisories** (`GHSA-38f7-945m-qr2g` — `effect < 3.20.0` `AsyncLocalStorage` context leak) is **resolved** via the official non-major patch upgrade `prisma@6.19.1` / `@prisma/client@6.19.1` → `6.19.3` (which updates `@prisma/config@6.19.3` → `effect@3.21.0`).
- **2 high-severity advisories remain** in `pnpm audit --prod`, both strictly inside the build/migration-time Prisma CLI subtree (`prisma@6.19.3` → `@prisma/config@6.19.3`) and unreachable in the production NestJS HTTP runtime.

---

## 2. Resolved Vite Advisories (`7.2.2` → `7.3.8`)

Because the local integration server is externally accessible behind `https://kost.example.com`, upgrading Vite to `7.3.8` (the latest security-patched Vite 7.x release, satisfying all patched ranges) was mandatory:

| # | Advisory ID | Severity | Vulnerable Range | Patched Version | Summary | Status |
|---|---|---|---|---|---|---|
| 1 | `GHSA-p4f5-76q4-ffq7` | **Critical** | `>=7.0.0 <7.3.8` | `>=7.3.8` | Network-exposed Vite dev server permits remote code execution | **Resolved (`7.3.8`)** |
| 2 | `GHSA-v2wj-q39q-566r` | High | `>=7.1.0 <=7.3.1` | `>=7.3.2` | `server.fs.deny` bypassed with queries | **Resolved (`7.3.8`)** |
| 3 | `GHSA-p9ff-h696-f583` | High | `>=7.0.0 <=7.3.1` | `>=7.3.2` | Arbitrary file read via Vite dev server WebSocket | **Resolved (`7.3.8`)** |
| 4 | `GHSA-587h-7wmj-h5pm` | High | `>=7.0.0 <=7.3.6` | `>=7.3.7` | `launch-editor`: `fs.existsSync()` bypass on Windows | **Resolved (`7.3.8`)** |
| 5 | `GHSA-4w7w-66w2-5vf9` | Moderate | `>=7.0.0 <=7.3.1` | `>=7.3.2` | Path traversal in optimized deps `.map` handling | **Resolved (`7.3.8`)** |
| 6 | `GHSA-v6wh-96g9-6wx3` | Moderate | `>=7.0.0 <=7.3.4` | `>=7.3.5` | `launch-editor`: NTLMv2 hash disclosure via UNC path on Windows | **Resolved (`7.3.8`)** |
| 7 | `GHSA-fx2h-pf6j-xcff` | Moderate | `>=7.0.0 <=7.3.4` | `>=7.3.5` | `server.fs.deny` bypass on Windows alternate paths | **Resolved (`7.3.8`)** |
| 8 | `GHSA-698v-4r3x-3vcv` | Moderate | `>=7.0.0 <=7.3.6` | `>=7.3.7` | `launch-editor`: `escapeCmdArgs()` omits `%` escaping on Windows | **Resolved (`7.3.8`)** |
| 9 | `GHSA-r825-w8mm-5pxw` | Moderate | `>=7.0.0 <=7.3.6` | `>=7.3.7` | `launch-editor`: editor CLI flag misinterpretation / command execution | **Resolved (`7.3.8`)** |
| 10 | `GHSA-rq7h-c2jc-7f22` | Moderate | `>=7.0.0 <=7.3.6` | `>=7.3.7` | Files outside `server.fs.allow` served when paths match system paths | **Resolved (`7.3.8`)** |
| 11 | `GHSA-9jrq-w75r-8gcw` | Low | `>=7.0.0 <=7.3.6` | `>=7.3.7` | Cross-origin script execution through Vite custom middleware | **Resolved (`7.3.8`)** |

**Security controls preserved on `vite@7.3.8`**:
- `server.allowedHosts` remains strictly enforced (verified live: `Host: kost.example.com` → `HTTP 200`; `Host: evil.example.com` → `HTTP 403`).
- Same-origin `/api` proxy (`xfwd: true`, `changeOrigin: false`) and default Vite filesystem restrictions remain intact.
- Production Docker Compose and Portainer deployments serve static built files from NestJS (`STATIC_WEB_DIR=/app/public`) and **do not run Vite at runtime**.

---

## 3. Prisma Dependency Security (`prisma@6.19.3` / `@prisma/client@6.19.3`)

**Remediation continuation, 2026-12-25:** A registry-backed `pnpm audit --prod --audit-level high` completed with exit 1 and confirmed the two existing high findings below. The initial sandbox-only query was denied network access; it is not the scan result. The unchanged `app/pnpm-lock.yaml` SHA-256 is `ee1ee8cc9ffac956ee36af18df7f6cf3e4a7b77f20f84941e0dccab6483a9007`. Both affected copies are pinned through the Prisma config/CLI path. They are still shipped for startup migrations, so the application endpoint reachability analysis is not a blanket container exemption. No unsupported override or advisory bypass was added. A verified compatible upstream upgrade, verified isolation of a patched migration image/toolchain, or an explicit recorded release decision is required. The new read-only CI dependency audit is unrun until a candidate is submitted to CI.

Public npm manifests confirmed that the newest stable 6.x config available in the checked registry is 6.19.3. At the same check the 7.10.1 latest tag points to `deepmerge-ts@8.0.2` (above the fixed floor) but `effect@3.20.0` (still below the fixed floor). A blind Prisma major bump would not resolve both findings. Recheck before selecting a patch, and verify client generation, SQLite migrations, backup, restore and the Docker entrypoint on that exact dependency set.

### Resolved in this pass
- **`GHSA-38f7-945m-qr2g`** (`effect < 3.20.0`, High — `AsyncLocalStorage` context leak): **Resolved** by upgrading `prisma` and `@prisma/client` from `6.19.1` → `6.19.3`, which officially updates `@prisma/config@6.19.3` → `effect@3.21.0`.

### Remaining Unresolved Production Advisories (2 High, CLI-Only / Non-Reachable)

| # | Affected Package | Installed Version | Patched Version | Advisory ID | Dependency Path | Reachable in Production HTTP Runtime? |
|---|---|---|---|---|---|---|
| 1 | `effect` | `3.21.0` | `>=3.22.1` | `GHSA-7589-6fvf-x4pw` | `@kost/api` → `@prisma/client@6.19.3` / `prisma@6.19.3` → `@prisma/config@6.19.3` → `effect@3.21.0` | **No** — `@prisma/config` is invoked exclusively by the `prisma` CLI during build (`prisma generate`) and startup migration (`prisma migrate deploy`). Never imported by `dist/main.js` or `dist/cli/kost.js`. |
| 2 | `deepmerge-ts` | `7.1.5` | `>=8.0.0` | `GHSA-ggr8-5vv4-36mx` | `@kost/api` → `@prisma/client@6.19.3` / `prisma@6.19.3` → `@prisma/config@6.19.3` → `deepmerge-ts@7.1.5` | **No** — CLI-only config merging in `@prisma/config` operating strictly on local operator-controlled `prisma/schema.prisma`, never on untrusted HTTP input. |

### Why unsupported overrides or Prisma 7.x were NOT forced
1. **`prisma@6.19.3` is the latest stable 6.x release** on npm (`6.19.3` pins exact `"effect": "3.21.0"` and `"deepmerge-ts": "7.1.5"` inside `@prisma/config@6.19.3`).
2. **Unsupported `pnpm.overrides` rejected**:
   - Forcing `deepmerge-ts@8.x` crosses a breaking major boundary expected to break `@prisma/config@6.19.3` exports/signatures.
   - Forcing `effect@>=3.22.1` inside `@prisma/config@6.19.3` is an untested upstream override that risks breaking `prisma migrate deploy` during production container startup.
3. **Prisma 7.x major upgrade deferred**: Prisma 7 introduces breaking changes (driver adapters such as `@prisma/adapter-better-sqlite3`, new `prisma.config.ts` configuration, changed client runtime architecture) and should be scheduled as a dedicated, fully tested pre-release work package rather than bundled into a security patch pass.

### Mitigations & Recommended Remediation
- **Actual exposure**: **Low (Non-Reachable CLI-Only)**. Neither `effect` nor `deepmerge-ts` is loaded by NestJS (`dist/main.js`) or exposed to network payloads; `apps/api/docker-entrypoint.sh` executes `prisma migrate deploy` strictly against bundled read-only migrations before `exec node dist/main.js`.
- **Recommended remediation**: Track a future Prisma `6.19.x`/`6.20.x` patch updating `@prisma/config`, or execute a dedicated Prisma 7.x migration work package before tagging `v3.0.0` stable.

---

## 4. Dev-Only Advisories (`pnpm audit` including `devDependencies`)

For completeness, running full `pnpm audit` (including test/dev tooling not shipped in production containers) reports 9 additional dev-only advisories alongside the 2 Prisma CLI advisories (11 total, down from 23 before the Vite & Prisma upgrades):
- `vitest@3.2.4` / `@vitest/mocker@3.2.4` / `tinypool` (test runner devDependency only; patched in Vitest 3.2.6 / 4.1.x major — not included in production builds or container runtime).
- `minimatch` / `glob` (ESLint / TypeScript dev tooling only).
