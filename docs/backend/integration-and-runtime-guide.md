# Kost v3.0.0 — Backend Integration, Runtime & Operations Guide

> **Branch**: `v3.0.0` (local integration validated)  
> **Architecture**: React/Vite (`@kost/web`) + NestJS/Prisma/SQLite modular monolith (`@kost/api`)  
> **Same origin**: one production server serves the built web app and `/api/v1`, on Windows (port `5173`) and in the container (port `3001`)  
> **External access**: only through an HTTPS reverse proxy; see [Windows](../deployment/windows-production.md) and [Docker](../deployment/docker.md)

---

## 1. API Mode Architecture (`mock` vs `real`)

Kost ships one unified frontend (`apps/web`) supporting two explicit API modes resolved in `apps/web/src/api/config.ts`:

| Mode | Configuration | Behavior |
|---|---|---|
| **`mock`** (dev/demo/test default) | `VITE_KOST_API_MODE=mock` (or unset in `vite dev` / Vitest) | Uses `@kost/mock-api` with fictional local data. Zero backend or database dependency. |
| **`real`** (integrated backend) | `VITE_KOST_API_MODE=real` (required in production builds) | Uses `RealBackendClient` (`apps/web/src/api/real-adapter.ts`) over same-origin `/api/v1/*` with HttpOnly session cookies, CSRF (`X-CSRF-Token`), and `Idempotency-Key` headers. |

### Safety guarantees
- **No silent fallback**: In `real` mode, if the backend is unreachable or returns `502`/`503`/`500` proxy errors, Kost displays `BackendUnavailableScreen` (*"Kan ikke koble til serveren"*) with a Retry action and **never** loads mock demo data.
- **Production build guard**: `resolveApiMode()` refuses `mock` mode when `import.meta.env.PROD === true` unless explicitly overridden with `VITE_KOST_ALLOW_MOCK_IN_PROD=true` for an isolated preview build.
- **Visible mode indicator**: The sidebar footer pill explicitly shows `Backend API` in real mode vs `Fiktive demodata` in mock mode.

---

## 2. Environment Configuration & Secret Hygiene

**Never commit `.env`, `.env.local`, `apps/api/.env`, `apps/web/.env.local`, SQLite `.db` / `-wal` / `-shm` / `-journal` files, or `.enc` backups.** All of these are ignored in `.gitignore` (verified via `git check-ignore`).

Safe placeholder templates live at:
- Root: [`.env.example`](../../.env.example)
- Backend: [`app/apps/api/.env.example`](../../app/apps/api/.env.example)
- Frontend: [`app/apps/web/.env.example`](../../app/apps/web/.env.example)

### Key backend variables (`apps/api/.env`)

| Variable | Example / Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind loopback in local dev so the backend port is never directly internet-exposed. |
| `PORT` | `3001` | Internal NestJS port. |
| `DATABASE_URL` | `file:./data/kost-integration.db` | Persistent SQLite database path (isolated from tests and production). |
| `BACKUP_DIR` | `./data/backups` | Persistent directory for WAL-safe SQLite backups. |
| `APP_ENCRYPTION_KEY` | 64 hex chars (32 random bytes) | Required AES-256-GCM key for encrypting TOTP secrets, encrypted backups, and deriving the keyed HMAC-SHA256 activation-code verification key. Never use placeholder values. |
| `APP_ENCRYPTION_PREVIOUS_KEYS` | empty | Older application keys, comma separated: they open what was sealed or signed before [a key change](../deployment/backup-and-restore.md#encryption-and-keys-implemented-behaviour). |
| `KOST_SETUP_MODE` | `interactive` *(default)* or `bootstrap` | Selects first-run activation mode. `interactive` requires a temporary single-use 6-digit code generated via the `kost setup-code` CLI. `bootstrap` is an explicit advanced opt-in for unattended automation requiring `SETUP_BOOTSTRAP_TOKEN`. |
| `SETUP_BOOTSTRAP_TOKEN` | Optional (min 16 chars; required only if `KOST_SETUP_MODE=bootstrap`) | Ignored in `interactive` mode (a legacy token never silently enables bootstrap mode). When `KOST_SETUP_MODE=bootstrap` is explicitly set, `POST /api/v1/setup/initialize` enforces a timing-safe `X-Setup-Token` check. |
| `KOST_WEB_HOST` | `127.0.0.1` | Windows only: the address the installation listens on. |
| `TRUST_PROXY` | `loopback` | Whose `X-Forwarded-*` headers count: `false`, or the proxy's address (comma separated). `true` believes whoever connects and is only for a port nothing but the proxy can reach. Session cookies are `Secure` for HTTPS requests that arrive through a trusted proxy. |
| `CORS_ORIGINS` | `http://localhost:5173,https://kost.example.com` | Strict allowlist; no wildcard `*`. |
| `STATIC_WEB_DIR` | *(unset in dev; `/app/public` in Docker)* | When set, NestJS serves the built frontend SPA directly alongside `/api/v1/*` (no Vite dev server in production). |

### Key frontend variables (`apps/web/.env.local`)

| Variable | Example | Purpose |
|---|---|---|
| `VITE_KOST_API_MODE` | `real` or `mock` | Selects active frontend data mode. **Never place secrets in `VITE_*` variables.** |
| `VITE_KOST_API_BASE_URL` | `/api` | Same-origin API prefix (normalized to `/api/v1`). |
| `KOST_API_PORT` | `3001` | Target loopback port for the Vite `/api` development proxy. |

---

## 3. Same-Origin Proxy & Reverse Proxy Flow

### Windows installation

```text
Browser / PWA (https://kost.example.com)
    |
    | HTTPS (reverse proxy terminates TLS, sends X-Forwarded-Proto: https)
    v
Kost server (port 5173: built web app and /api/v1, one production process)
    |
    v
SQLite database (WAL mode, foreign_keys=ON)
```

`kost-local.ps1 start` runs this. The Vite development server is for `start-mock` and `start-web-real` only, listens on this machine only, and must never be reachable through a proxy. See [running Kost safely on Windows](../deployment/windows-production.md).

- Same-origin cookies (`kost_session`, `kost_csrf`) work without cross-site cookie issues or CORS relaxation.
- All `/api/*` responses include `Cache-Control: no-store, private, max-age=0` and `Pragma: no-cache` so financial responses are never cached by browsers, service workers, or intermediate proxies.
- `GET /api/v1/health` (liveness) and `GET /api/v1/ready` (readiness + DB ping + `initialized` flag) expose operational health without leaking secrets or financial records.

### Production deployment (Docker / Portainer)

In production, Vite's dev server is **not** used. The multi-stage [`app/apps/api/Dockerfile`](../../app/apps/api/Dockerfile) builds both `@kost/web` (with `VITE_KOST_API_MODE=real`) and `@kost/api`, and serves the static SPA via `STATIC_WEB_DIR=/app/public` on port `3001` behind your reverse proxy (TLS termination). Ready-to-use templates live at:
- [`deploy/docker-compose.yml`](../../deploy/docker-compose.yml)
- [`deploy/portainer-stack.yml`](../../deploy/portainer-stack.yml)

---

## 4. PowerShell Developer & Unified Local Lifecycle Workflow

Helper script (Windows PowerShell 5.1 compatible): [`scripts/kost-local.ps1`](../../scripts/kost-local.ps1)

### Unified single-command lifecycle (recommended)

```powershell
# First-time only: create ignored local env files (UTF-8 without BOM) & apply Prisma migrations
.\scripts\kost-local.ps1 init-env
.\scripts\kost-local.ps1 migrate

# Build and start the production server (web app and API) on 127.0.0.1:5173
# Verifies health, readiness and that nothing but the built app is served
.\scripts\kost-local.ps1 start

# First-time only (while awaiting activation): generate a single-use 6-digit activation code
.\scripts\kost-local.ps1 setup-code

# Inspect the running server: address, database, health, readiness and exposed files
.\scripts\kost-local.ps1 status

# View the logs (.kost-runtime\*.log, ignored by Git)
.\scripts\kost-local.ps1 logs
.\scripts\kost-local.ps1 logs -Service backend -Tail 80

# Stop and start again
.\scripts\kost-local.ps1 restart

# Stop the processes the script started (never terminates unrelated ones)
.\scripts\kost-local.ps1 stop
```

### Log files

`start` runs the server through [a log runner](../../scripts/log-runner.mjs) that writes `.kost-runtime\backend.stdout.log` and `backend.stderr.log`. `frontend.*` logs are from versions that ran a separate web server. Set the limits in `app/apps/api/.env`; a restart applies them.

| Setting | Default | Meaning |
|---|---|---|
| `KOST_LOG_MAX_MB` | 10 | A file is rotated before it passes this size (1 MB is 1024 × 1024 bytes). |
| `KOST_LOG_FILES` | 5 | Rotated files kept for each log, `name.1.log` being the newest. |
| `KOST_LOG_RETENTION_DAYS` | 30 | A rotated file is removed this long after its last line. |

- Each start moves the previous run's output to `name.1.log`. `logs` shows the current files.
- The file being written is never removed. Old files are removed at start, after a rotation and hourly, so a stopped installation keeps its files until it next starts.
- If another program holds a log so that it cannot be renamed, output keeps going into it, past the limit, and the error log names the file. Rotation is retried and resumes when the file is released. A file that cannot be removed is retried the same way.
- The runner adds nothing to the logs but those notices. What the server logs, and what it redacts, is unchanged.
- `start` limits `.kost-runtime` to your account and the system, so other accounts on the computer cannot read the logs.
- `backend.runner.*.log` holds the runner's own output and is empty unless it fails.

A container logs to its runtime, which rotates there; these settings do not apply to it.

### Development and utility commands

```powershell
# Run backend in foreground watch mode (tsc --watch + node --watch dist/main.js with full emitDecoratorMetadata)
.\scripts\kost-local.ps1 start-api

# DEVELOPMENT ONLY: real-mode frontend with Vite (port 5173, this machine only)
.\scripts\kost-local.ps1 start-web-real

# Start isolated MOCK demo frontend on port 5173 (no backend/DB required)
.\scripts\kost-local.ps1 start-mock

# Create an encrypted WAL-safe SQLite backup
.\scripts\kost-local.ps1 backup

# Run full automated validation (lint, typecheck, production builds, web/domain/mock/backend tests)
.\scripts\kost-local.ps1 test-all
```

> **Runtime Note**: `@kost/api` must always run via TypeScript (`tsc -p tsconfig.build.json` → `node dist/main.js` or `pnpm api:dev`), never via `tsx`/esbuild, because esbuild strips `emitDecoratorMetadata` (`design:paramtypes`) required by NestJS dependency injection. `src/main.ts` fails fast at startup if decorator metadata is missing.


### First-Run Activation & Setup Procedure (Interactive mode — default)
1. Start Kost (`docker compose -f deploy/docker-compose.yml up -d`, Portainer stack, or `.\scripts\kost-local.ps1 start`).
2. Generate a temporary, single-use 6-digit activation code using the shared CLI (never generated automatically at startup, never persisted in plaintext):
   - **Docker Compose**: `docker compose exec kost kost setup-code`
   - **Portainer console**: `kost setup-code`
   - **Windows PowerShell**: `.\scripts\kost-local.ps1 setup-code`
3. Open `http://localhost:5173/` (or `https://kost.example.com/`). Enter the 6-digit activation code (valid 15 minutes; global 5-attempt lockout; leading zeros preserved).
4. After activation succeeds, Kost issues a restricted 30-minute HttpOnly `kost_setup_session` cookie (scoped strictly to `/api/v1/setup` with CSRF protection) and opens the three-step onboarding wizard (**Step 1: Household**, **Step 2: Administrator account**, **Step 3: Preferences**).
5. On completion, Kost atomically initializes the household and administrator, invalidates all activation codes and setup sessions, locks further setup permanently (`409 ALREADY_INITIALIZED`), and starts a normal authenticated administrator session.
6. No demo data is seeded automatically — the household starts clean. For optional synthetic demo seeding in a disposable dev DB, run `pnpm api:db:seed`.

### Advanced: Unattended Bootstrap Mode
To automate setup without interactive CLI access, set `KOST_SETUP_MODE=bootstrap` and `SETUP_BOOTSTRAP_TOKEN=<min-16-char-secret>` in `apps/api/.env` (or container environment), then supply the token in the `X-Setup-Token` header on `POST /api/v1/setup/initialize`. A legacy `SETUP_BOOTSTRAP_TOKEN` in `.env` does **not** silently enable bootstrap mode while `KOST_SETUP_MODE` is `interactive` or unset.

### Database Separation
1. **Automated tests**: Ephemeral OS temp SQLite files created per test file and deleted on teardown (`apps/api/test/test-app.ts`).
2. **Local integration/acceptance**: `apps/api/data/kost-integration.db` (ignored by Git).
3. **Production**: Dedicated Docker named volume `/data/kost.db` and `/backups` (never inside the repository).

---

## 5. Backup & Restore Runbook

- **UI Backup (Admin)**: `Settings → System and data → Create backup` (`POST /api/v1/backups`), uses SQLite `VACUUM INTO` for WAL-safe consistent snapshots and optional AES-256-GCM encryption.
- **CLI Backup**: `pnpm api:backup` (or `.\scripts\kost-local.ps1 backup`).
- **CLI Restore**: `pnpm api:restore -- --file <path-to-backup> [--password <passphrase>]` (stop the API process before replacing the live DB file, then restart and verify `/api/v1/ready`).
- **Automated Verification**: Real backup creation, tampering detection, and restore integrity are continuously verified in `apps/api/test/backup-import-ops.spec.ts`.

---

## 6. Acceptance Gate Summary (Gates A–E)

| Gate | Scope | Status | Evidence |
|---|---|---|---|
| **Gate A — Foundation** | Backend startup, Prisma migrations (3 additive migrations), `/health` & `/ready`, `.env` & `.gitignore` secret hygiene, `mock` & `real` modes, same-origin `/api` proxy | **PASS** | `pnpm api:build`, `pnpm build`, additive migration verified on both empty and pre-activation DB copies, live `/api/v1/health` & `/api/v1/ready` (`200 OK`), `git check-ignore` verified, `real-integration.test.tsx` (9/9) |
| **Gate B — Auth & Isolation** | Unified interactive 6-digit activation (`kost setup-code`), keyed HMAC, 15m TTL, global 5-attempt lockout, restricted 30m setup session + CSRF, explicit bootstrap opt-in, login, 2FA TOTP & recovery codes, active sessions, logout, RBAC, private isolation | **PASS** | `setup-activation.spec.ts` (4/4), `bootstrap-runtime.spec.ts` (2/2), `auth.spec.ts`, `household-authz.spec.ts`, `security-and-auth-hardening.spec.ts`, `three-month-acceptance.spec.ts`, live browser interactive activation + 3-step wizard + replay refusal |
| **Gate C — Financial & Persistence** | 3-month multi-user synthetic household scenario, `PD-01`..`PD-14` invariants, exact minor-unit reconciliation, real OS-process restart persistence, SQLite backup/restore setup-artifact invalidation | **PASS** | `three-month-acceptance.spec.ts` + live Windows `start` → `restart` → post-restart login → `stop` + `pd-financial-regression.spec.ts` |
| **Gate D — Quality & Compatibility** | Lint, strict TypeScript (`web` + `api`), production builds, mock-mode regression preservation, explicit no-mock-fallback when backend is down, full process-tree shutdown & Prisma DLL release | **PASS** | `pnpm lint`, `pnpm typecheck`, `pnpm api:typecheck`, `pnpm build`, `pnpm api:build`, **91/91** web/package tests, **74/74** backend tests, OpenAPI (130 paths), live PS 5.1 lifecycle + `stop` → immediate `prisma generate` verified |
| **Gate E — Docker Runtime** | Multi-stage integrated Dockerfile (`@kost/web` + `@kost/api` + `/usr/local/bin/kost`), `deploy/docker-compose.yml`, `deploy/portainer-stack.yml` | **BLOCKED (Host CLI)** | Static Docker/Compose/Portainer configs upgraded and audited; **Docker CLI is not installed on this Windows host**, so live container build/runtime smoke remains deferred to a Linux AMD64 Docker host (see [`docker-validation-procedure.md`](./docker-validation-procedure.md)). |

---

## 7. Troubleshooting

- **`422 Unprocessable Entity` on `Inntektsbasert` (Income-based) allocation in a new household**: Expected per `PD-05`. Register each participating adult's gross salary under `Income → Salary` first, or select `Equal split` (`Lik fordeling`) / `Percentage` / `Fixed` allocation.
- **`Kan ikke koble til serveren` in real mode**: Run `.\scripts\kost-local.ps1 status`. In development, start the backend with `start-api` and check that `KOST_API_PORT` matches `PORT`.
- **Cookies not persisting over `https://kost.example.com`**: Confirm that `TRUST_PROXY` in `apps/api/.env` names your reverse proxy and that your reverse proxy forwards `X-Forwarded-Proto: https` and `Host: kost.example.com`.
- **The reverse proxy no longer reaches Kost**: The server listens on `127.0.0.1` unless `KOST_WEB_HOST` says otherwise. See [running Kost safely on Windows](../deployment/windows-production.md).
