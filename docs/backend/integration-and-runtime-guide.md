# Kost v3.0.0 — Backend Integration, Runtime & Operations Guide

> **Branch**: `v3.0.0` (local integration validated)  
> **Architecture**: React/Vite (`@kost/web`) + NestJS/Prisma/SQLite modular monolith (`@kost/api`)  
> **Same-origin proxy**: Frontend (`:5173`) proxies `/api/*` → Backend (`127.0.0.1:3001`)  
> **External domain**: `https://kost.akio.no` (reverse proxy → port `5173` in local test mode; single container or reverse proxy in production)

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
- Backend: [`apps/api/.env.example`](../../apps/api/.env.example)
- Frontend: [`apps/web/.env.example`](../../apps/web/.env.example)

### Key backend variables (`apps/api/.env`)

| Variable | Example / Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind loopback in local dev so the backend port is never directly internet-exposed. |
| `PORT` | `3001` | Internal NestJS port. |
| `DATABASE_URL` | `file:./data/kost-integration.db` | Persistent SQLite database path (isolated from tests and production). |
| `BACKUP_DIR` | `./data/backups` | Persistent directory for WAL-safe SQLite backups. |
| `APP_ENCRYPTION_KEY` | 64 hex chars (32 random bytes) | Required AES-256-GCM key for encrypting TOTP secrets and encrypted backups. Never use placeholder values. |
| `SETUP_BOOTSTRAP_TOKEN` | 32–64 random hex chars | When set, `POST /api/v1/setup/initialize` requires a matching `X-Setup-Token` header (timing-safe comparison). Prevents unauthorized claiming of an uninitialized instance exposed behind `https://kost.akio.no`. |
| `TRUST_PROXY` | `true` | Enables reading `X-Forwarded-Proto` from the reverse proxy so session cookies automatically set `Secure` over HTTPS while remaining usable over local HTTP. |
| `CORS_ORIGINS` | `http://localhost:5173,https://kost.akio.no` | Strict allowlist; no wildcard `*`. |
| `STATIC_WEB_DIR` | *(unset in dev; `/app/public` in Docker)* | When set, NestJS serves the built frontend SPA directly alongside `/api/v1/*` (no Vite dev server in production). |

### Key frontend variables (`apps/web/.env.local`)

| Variable | Example | Purpose |
|---|---|---|
| `VITE_KOST_API_MODE` | `real` or `mock` | Selects active frontend data mode. **Never place secrets in `VITE_*` variables.** |
| `VITE_KOST_API_BASE_URL` | `/api` | Same-origin API prefix (normalized to `/api/v1`). |
| `KOST_API_PORT` | `3001` | Target loopback port for the Vite `/api` development proxy. |
| `KOST_EXTERNAL_DOMAIN` | `kost.akio.no` | Added to Vite `server.allowedHosts` (also supports existing `$env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS`). |

---

## 3. Same-Origin Proxy & Reverse Proxy Flow

### Local integration & external testing (`https://kost.akio.no`)

```text
Browser / PWA (https://kost.akio.no)
    |
    | HTTPS (reverse proxy terminates TLS, sends X-Forwarded-Proto: https)
    v
Vite frontend (port 5173, VITE_KOST_API_MODE=real)
    |
    | Same-origin /api/* proxy (xfwd: true, changeOrigin: false)
    v
NestJS API (127.0.0.1:3001, TRUST_PROXY=true)
    |
    v
SQLite database (WAL mode, foreign_keys=ON)
```

- Same-origin cookies (`kost_session`, `kost_csrf`) work without cross-site cookie issues or CORS relaxation.
- All `/api/*` responses include `Cache-Control: no-store, private, max-age=0` and `Pragma: no-cache` so financial responses are never cached by browsers, service workers, or intermediate proxies.
- `GET /api/v1/health` (liveness) and `GET /api/v1/ready` (readiness + DB ping + `initialized` flag) expose operational health without leaking secrets or financial records.

### Production deployment (Docker / Portainer)

In production, Vite's dev server is **not** used. The multi-stage [`apps/api/Dockerfile`](../../apps/api/Dockerfile) builds both `@kost/web` (with `VITE_KOST_API_MODE=real`) and `@kost/api`, and serves the static SPA via `STATIC_WEB_DIR=/app/public` on port `3001` behind your reverse proxy (TLS termination). Ready-to-use templates live at:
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

# Start both backend (127.0.0.1:3001) and real-mode frontend (0.0.0.0:5173, kost.akio.no allowed)
# Verifies health, readiness, and same-origin /api proxy before reporting success
.\scripts\kost-local.ps1 start

# Inspect live PIDs, ports, DB status, health, readiness, and API proxy status
.\scripts\kost-local.ps1 status

# View separate backend/frontend logs (.kost-runtime\*.log, ignored by Git)
.\scripts\kost-local.ps1 logs
.\scripts\kost-local.ps1 logs -Service backend -Tail 80

# Stop and restart both managed services cleanly
.\scripts\kost-local.ps1 restart

# Gracefully stop both managed services (never terminates unrelated processes)
.\scripts\kost-local.ps1 stop
```

### Individual & utility commands (preserved)

```powershell
# Run backend in foreground watch mode (tsc --watch + node --watch dist/main.js with full emitDecoratorMetadata)
.\scripts\kost-local.ps1 start-api

# Run real-mode frontend in foreground (port 5173, allows kost.akio.no)
.\scripts\kost-local.ps1 start-web-real

# Start isolated MOCK demo frontend on port 5173 (no backend/DB required)
.\scripts\kost-local.ps1 start-mock

# Create an encrypted WAL-safe SQLite backup
.\scripts\kost-local.ps1 backup

# Run full automated validation (lint, typecheck, production builds, web/domain/mock/backend tests)
.\scripts\kost-local.ps1 test-all
```

> **Runtime Note**: `@kost/api` must always run via TypeScript (`tsc -p tsconfig.build.json` → `node dist/main.js` or `pnpm api:dev`), never via `tsx`/esbuild, because esbuild strips `emitDecoratorMetadata` (`design:paramtypes`) required by NestJS dependency injection. `src/main.ts` fails fast at startup if decorator metadata is missing.


### First-Run Setup Procedure
1. Open `http://localhost:5173/` (or `https://kost.akio.no/`).
2. Enter the `SETUP_BOOTSTRAP_TOKEN` from your local `apps/api/.env` (required when set).
3. Create the household, initial administrator account (minimum 15 characters for password-only login per `PD-14`), currency symbol, language, and initial period (`YYYY-MM`).
4. After initialization completes, `POST /api/v1/setup/initialize` is permanently locked (`409 ALREADY_INITIALIZED`), and you may remove `SETUP_BOOTSTRAP_TOKEN` from `apps/api/.env`.
5. No demo data is seeded automatically — the household starts clean. For optional synthetic demo seeding in a disposable dev DB, run `pnpm api:db:seed`.

### Database Separation
1. **Automated tests**: Ephemeral OS temp SQLite files created per test file and deleted on teardown (`apps/api/test/test-app.ts`).
2. **Local integration/acceptance**: `apps/api/data/kost-integration.db` (ignored by Git).
3. **Production**: Dedicated Docker named volume `/data/kost.db` and `/backups` (never inside the repository).

---

## 5. Backup & Restore Runbook

- **UI Backup (Admin)**: `Settings → Data & system → Create backup` (`POST /api/v1/backups`), uses SQLite `VACUUM INTO` for WAL-safe consistent snapshots and optional AES-256-GCM encryption.
- **CLI Backup**: `pnpm api:backup` (or `.\scripts\kost-local.ps1 backup`).
- **CLI Restore**: `pnpm api:restore -- --file <path-to-backup> [--password <passphrase>]` (stop the API process before replacing the live DB file, then restart and verify `/api/v1/ready`).
- **Automated Verification**: Real backup creation, tampering detection, and restore integrity are continuously verified in `apps/api/test/backup-import-ops.spec.ts`.

---

## 6. Acceptance Gate Summary (Gates A–E)

| Gate | Scope | Status | Evidence |
|---|---|---|---|
| **Gate A — Foundation** | Backend startup, Prisma migrations, `/health` & `/ready`, `.env` & `.gitignore` secret hygiene, `mock` & `real` modes, same-origin `/api` proxy | **PASS** | `pnpm api:build`, `pnpm build`, live `/api/v1/health` & `/api/v1/ready` (`200 OK`), `git check-ignore` verified, `real-integration.test.tsx` (4/4) |
| **Gate B — Auth & Isolation** | `SETUP_BOOTSTRAP_TOKEN` setup protection, login, 2FA TOTP & recovery codes, active sessions, logout, RBAC, cross-user private salary & audit isolation | **PASS** | `auth.spec.ts`, `household-authz.spec.ts`, `security-and-auth-hardening.spec.ts`, `three-month-acceptance.spec.ts`, live browser setup/login/session/logout |
| **Gate C — Financial & Persistence** | 3-month multi-user synthetic household scenario, `PD-01`..`PD-14` invariants, exact minor-unit reconciliation, real OS-process restart persistence, SQLite backup | **PASS** | `three-month-acceptance.spec.ts` (in-process restart) + live browser E2E across OS-process kill/restart (`PID 15188` → `PID 15332`) + `pd-financial-regression.spec.ts` |
| **Gate D — Quality & Compatibility** | Lint, strict TypeScript (`web` + `api`), production builds, mock-mode regression preservation, explicit no-mock-fallback when backend is down | **PASS** | `pnpm lint`, `pnpm typecheck`, `pnpm api:typecheck`, `pnpm build`, `pnpm api:build`, 86/86 web/package tests, 70/70 backend tests (incl. `bootstrap-runtime.spec.ts`), live PS 5.1 lifecycle verified |
| **Gate E — Docker Runtime** | Multi-stage integrated Dockerfile (`@kost/web` + `@kost/api`), `deploy/docker-compose.yml`, `deploy/portainer-stack.yml` | **BLOCKED (Host CLI)** | Static Docker/Compose/Portainer configs upgraded and reviewed; **Docker CLI is not installed on this Windows host**, so live container build/runtime smoke remains deferred to a Linux AMD64 Docker host (see [`docker-validation-procedure.md`](./docker-validation-procedure.md)). |

---

## 7. Troubleshooting

- **`422 Unprocessable Entity` on `Inntektsbasert` (Income-based) allocation in a new household**: Expected per `PD-05`. Register each participating adult's gross salary under `Income → Salary` first, or select `Equal split` (`Lik fordeling`) / `Percentage` / `Fixed` allocation.
- **`Kan ikke koble til serveren` in real mode**: Ensure the backend is running on `127.0.0.1:3001` (`.\scripts\kost-local.ps1 start-api`) and `KOST_API_PORT` matches `PORT`.
- **Cookies not persisting over `https://kost.akio.no`**: Confirm `TRUST_PROXY=true` in `apps/api/.env` and that your reverse proxy forwards `X-Forwarded-Proto: https` and `Host: kost.akio.no`.
- **Vite blocks `https://kost.akio.no`**: Set `$env:KOST_EXTERNAL_DOMAIN = "kost.akio.no"` (or `$env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = "kost.akio.no"`), both handled automatically by `scripts/kost-local.ps1 start-web-real`.
