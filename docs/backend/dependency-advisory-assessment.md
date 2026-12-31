# Dependency Vulnerability Assessment (QA-07 & Security Hardening)

**Date:** 2026-12-22  
**Scope:** Monorepo production & dev dependencies (`apps/web/package.json`, `apps/api/package.json`, `pnpm-lock.yaml`)  
**Tooling:** `pnpm audit --prod`, `pnpm audit`, and `pnpm why -r` lockfile verification

---

## Container image findings

**2026-12-26. The owner decided ([O1](../testing/manual-acceptance.md#o-decisions)): keep the Debian base, remove unnecessary set-user-ID and set-group-ID permissions and unused packages by supported methods, and document what remains. The findings themselves are not accepted and nothing is suppressed.**

The figures below are the scan of the image **before** that change. The hardened image has **not been built or scanned**. The first run of the [manual workflow](../deployment/release.md#publishing-a-controlled-beta) does both.

**2026-12-31. The gate is stricter:** any critical finding fails, with or without a fix, and so does a high one that has a fix. A high finding without a fix fails too, unless the [risk policy](../deployment/release.md#the-risk-policy) names it (`PD-REL-12`). The first policy names the findings below, except those of the `mount` package, which is no longer in the image. **The owner approved it on 31 December 2026, for betas and isolated testing only; it expires on 31 March 2027** (`PD-REL-13`). Nothing is accepted for a household or a stable release. The tables below are its reasons.

CI inventoried the built image (the same scan now runs in [Full validation](../development/validation.md)) and failed on any high or critical finding that has a fix; there was none. It reported 267 packages, no critical finding and **61 High findings without a fix** (one per package and CVE; 19 different CVEs). "High" is the scanner's (Grype) rating; the Debian tracker pages read on this date show no severity, and no fix for Debian 13 (trixie) for any of the 19. Low, Medium and Negligible findings are not assessed here.

### All 61 findings

| Source | Packages in the image | CVEs | Findings | Used while serving | Exploitable in Kost |
|---|---|---|---:|---|---|
| util-linux | `bsdutils`, `libblkid1`, `liblastlog2-2`, `libmount1`, `libsmartcols1`, `libuuid1`, `login`, `mount`, `util-linux` | 2026-76642, -78408, -78409, -78410 | 36 | No | No known path |
| sqlite3 | `libsqlite3-0` | 2026-119373, -119374, -119379, -119586, -154739, -154740, -159452 | 7 | No (see [bundled SQLite](#beyond-the-61)) | No known path |
| gcc | `gcc-14-base`, `libgcc-s1`, `libstdc++6` | 2026-102010, -95619 | 6 | Yes | No path known; not proven |
| glibc | `libc6`, `libc-bin` | 2026-146837, -146838 | 4 | Yes | No known path |
| openssl | `libssl3t64`, `openssl`, `openssl-provider-legacy` | 2026-120664 | 3 | Library loaded by the database engine | No known path |
| ncurses | `libtinfo6`, `ncurses-base`, `ncurses-bin` | 2025-69720 | 3 | No | No known path |
| acl | `libacl1` | 2026-54369, -54370 | 2 | No | No known path |
| | **20 packages** | **19** | **61** | | |

### What each flaw needs

| CVE | Flaw | What an attacker needs | In Kost | Fixed upstream in Debian |
|---|---|---|---|---|
| 2026-76642 | `mount` runs post-mount hooks although the helper failed; privilege escalation | A local user allowed to mount with such hooks | Nothing mounts; Kost adds no `fstab` entry | unstable |
| 2026-78408 | `nsenter --join-cgroup` leaks a root file descriptor | A privileged operator running it into an attacker's process | Nothing runs `nsenter` | unstable |
| 2026-78409 | `X-mount.subdir` follows symlinks | A local user with an `fstab` entry using it | No such entry | unstable |
| 2026-78410 | Restricted bind mount source can be swapped | A local user with a permitted `fstab` bind mount and set-user-ID `mount` | No such entry | unstable |
| 2026-54369 | `libacl` path functions follow symlinks | A privileged program working on the attacker's paths | Not loaded; nothing privileged runs | testing |
| 2026-54370 | Race in `getfacl`, `setfacl`, `chacl` | The same | Not run | testing |
| 2026-102010 | Use after free in one `libstdc++` container operation | Making the program perform that operation | No request is known to; native code was not audited | testing |
| 2026-95619 | Integer overflow in aligned `operator new` | Choosing a huge allocation size | Request bodies are size-limited; native code was not audited | testing |
| 2026-146837 | `catopen` loads a message file from a path in `LANG` | Setting `LANG` for a program that calls it | No request sets the environment | unstable |
| 2026-146838 | Buffer overflow converting to CP1255 | Conversion in the `yi_US` locale | No such locale is configured | unstable |
| 2026-119373 | FTS5 prefix merge overflow | A crafted FTS5 table and query | System library not loaded | testing |
| 2026-119374 | FTS5 secure-delete overflow | A corrupted FTS5 index and a delete | Not loaded | testing |
| 2026-119379 | Session extension changeset overflow | A crafted changeset | Not loaded | testing |
| 2026-119586 | `sqlite3` shell `.recover` can emit commands | An operator piping its output back into the shell | The `sqlite3` shell is not in the image | testing |
| 2026-154739 | FTS5 `NEAR` overflow | Running chosen SQL | Not loaded | none |
| 2026-154740 | FTS5 prefix merge overflow | A crafted database or SQL | Not loaded | none |
| 2026-159452 | FTS5 position list memory corruption | A crafted database and query | Not loaded | testing |
| 2026-120664 | CPU exhaustion validating a crafted certificate chain | A program validating it that accepts errors | Kost serves HTTP behind your proxy, validates no certificate and connects nowhere | none |
| 2025-69720 | Overflow in the `infocmp` tool | Running it on chosen input | Not run | testing |

"testing" is Debian's next release (forky); "unstable" only its development branch. Neither is a fix for this image.

### CVE-2026-72896, added 1 January 2027

Published on 29 December 2026 and found by the first scan of the hardened image ([run 53049631276](https://github.com/OnlyDrey/Kost/actions/runs/53049631276)). **The owner accepted it on 1 January 2027 for betas and isolated testing only, until 31 March 2027** (`PD-REL-15`). It is not accepted for a household or a stable release.

| CVE | Flaw | What an attacker needs | In Kost | Fixed upstream in Debian |
|---|---|---|---|---|
| 2026-72896 | A nonce for AES, ARIA or SM4 in CCM mode is cut short without an error, so that two messages can share a keystream | A program that sets the key before the parameters, and the messages it encrypts | Kost's own code encrypts with AES-GCM; TLS sets the parameters first | none |

- **Packages:** `libssl3t64`, `openssl` and `openssl-provider-legacy`, version `3.5.10-1~deb13u1`.
- **Severity:** high to the scanner, from a score of 7.5 listed by [NVD](https://nvd.nist.gov/vuln/detail/CVE-2026-72896); low to [OpenSSL](https://openssl-library.org/news/secadv/20261229.txt).
- **No fix:** on 1 January 2027 [Debian](https://security-tracker.debian.org/tracker/CVE-2026-72896) listed every release as vulnerable and had postponed the fix for Debian 13. OpenSSL plans its fixed releases for 26 January 2027. When Debian has a fix, the gate refuses an image without it, policy or not.
- **Not removable:** `coreutils`, which is essential, and the database engine need `libssl3t64`, which needs `openssl-provider-legacy`.
- **Limit of this judgement:** the native code of Node and the database engine was not audited.

### What the decision changes

In the [Dockerfile](../../app/apps/api/Dockerfile) ([ADR 0006](../architecture/decisions/0006-runtime-image-hardening.md)):

- No set-user-ID or set-group-ID bit is left. Before, `chage`, `chfn`, `chsh`, `expiry`, `gpasswd`, `mount`, `newgrp`, `passwd`, `su`, `umount` and `unix_chkpwd` had one.
- `mount`, `adduser`, `passwd`, `apt`, `libapt-pkg7.0`, `sqv` and `debian-archive-keyring` are purged with `dpkg`, without force.

Expected effect, from Debian's package index and **not yet measured**: the four findings of the `mount` package go, leaving **57**. The other removed packages had none. More would need essential or protected packages (`util-linux`, `bsdutils`, `login`, ncurses) to be forced out, which the decision excludes.

### Exposure and mitigations

- **Way in.** One HTTP port behind your reverse proxy. The server starts no other program and makes no outbound connection; only the container's start script runs other programs, before the port opens and without request input.
- **Loaded code.** The container checks read the running server's memory map and the link lists of Node, OpenSSL and the database engines: glibc, `libstdc++`, `libgcc_s`, OpenSSL, zlib and zstd, and nothing from util-linux, ACL, ncurses or the system SQLite ([check](../../scripts/test-container.mjs)).
- **Privilege.** The server runs as user 1001. The shipped Compose and Portainer files drop all capabilities and set `no-new-privileges`, and the image itself holds no program that could raise privilege.

### Residual risk, for the owner

| Findings | Source | Why they remain | Risk that stays |
|---:|---|---|---|
| 32 | util-linux | `util-linux`, `bsdutils`, `login` and their libraries are essential or protected | Low: the flaws need someone already running programs inside the container, and no privileged program is left to abuse |
| 7 | system SQLite | A dependency of `util-linux` | Low: not loaded by the server |
| 6 | gcc runtime | Node is built on it | Unproven: loaded; no request is known to reach the flawed operations, and the native code was not audited |
| 4 | glibc | The C library | Low: needs a controlled `LANG` or a locale that is not configured |
| 3 | OpenSSL | Loaded by the database engine | Low: Kost validates no certificate and connects nowhere |
| 3 | ncurses | Essential packages | Low: the flawed tool is not run |
| 2 | ACL library | A dependency of `coreutils` | Low: not loaded |

- The judgement that no request reaches the loaded code rests on what each flaw needs, not on an audit of Node or the database engine.
- These statements age. A new exploit, a new feature that runs a program or connects out, or a new scan can change them.

**Before a household uses the image, the gcc findings must be assessed again** (condition of `PD-REL-13`): whether a fix exists, and whether anything Kost runs can reach the flawed operations in `libstdc++`. "No path known" was enough for a beta, not for that.

**Acceptance:** for betas, given with the [risk policy](../../scripts/image-risk-policy.json). For a stable release it is still needed from the owner, after the image has passed the container checks and been scanned: accept what remains with a date to review it, or choose another option below. Until then that gate is open.

### Beyond the 61

Node and Prisma carry their own copies of SQLite (and Node its own OpenSSL), which this scan does not inventory, so it says nothing about them. They do open an uploaded database during a restore. That database must have exactly the schema Kost's migrations produce, so it cannot bring triggers or FTS5 tables; its pages and rows are still parsed by those copies of SQLite. It takes an administrator who signs in again. See the [review point](../testing/security-review.md#points-to-judge).

### Options weighed before the decision

Measured by a temporary CI step on `2fd8cd9` ([run 51952936492](https://github.com/OnlyDrey/Kost/actions/runs/51952936492)); the step has since been removed. A base-image figure is for the base image alone, without Kost on it. The decision is B, the part of C that needs no force, and later F.

| Option | High findings left | What was tested | Cost and risk |
|---|---:|---|---|
| **A.** Change nothing and rebuild when Debian ships fixes | 61 | The candidate as it is: 119 of 119 container checks | None now. The set-user-ID programs stay |
| **B.** Remove all set-user-ID and set-group-ID bits in the Dockerfile | 61 | Not tried | One line. Removes the path to root even without the recommended container settings. The scan does not change |
| **C.** Also remove the unused packages (`mount`, `util-linux`, `bsdutils` and their libraries, ncurses, `bash`, the system SQLite) | 19 | A trial image: server ready, `kost` command works. Not the full container checks | Forced removal of essential packages, which Debian does not support; Perl was already removed this way ([ADR 0005](../architecture/decisions/0005-runtime-image-without-perl.md)). `dpkg` refused to remove `login`, and the `bash` removal ended with a script error to deal with |
| **D.** Distroless Node 24 base (Debian 13) | 11 | Base image scanned only | No shell: the start script and the `kost` command must be rewritten, and the database engine checked again |
| **E.** Alpine Node 24 base | 1, plus 31 that have a fix | Base image scanned only | Different C library, so the database engine and all checks must be redone. The 31 (npm's `tar`, BusyBox) would fail the CI gate until removed or upgraded |
| **F.** Accept what remains, with a review date | unchanged | — | Only you can do this |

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
