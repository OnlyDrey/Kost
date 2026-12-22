# Docker Compose & Portainer Deployment Guide

> **Platform status:** Multi-stage `linux/amd64` Dockerfile, Docker Compose, and Portainer stack manifests are implemented and statically verified. Live container build and runtime smoke testing remains **pending execution on a Linux AMD64 host with Docker CLI installed** (see [Docker validation procedure](../backend/docker-validation-procedure.md)). Do not claim ARM64 or iOS PWA installation validated before real testing.

## Architecture

[`app/apps/api/Dockerfile`](../../app/apps/api/Dockerfile) builds a single non-root (`uid=1001`, `gid=1001`, `cap_drop: [ALL]`, `no-new-privileges:true`) production image containing:

- Static production `@kost/web` PWA built with `VITE_KOST_API_MODE=real` and `VITE_KOST_API_BASE_URL=/api/v1` (served by NestJS via `STATIC_WEB_DIR=/app/public` — no Vite dev server in production).
- Compiled NestJS `@kost/api` backend (`tsc -p tsconfig.build.json`) and Prisma SQLite runtime with automatic `prisma migrate deploy` on startup.
- Shared `/usr/local/bin/kost` administration CLI executable available directly inside the container for both Docker Compose and Portainer consoles.
- Persistent named volumes for SQLite (`/data`) and encrypted backups (`/backups`).

External HTTPS/TLS termination should be handled by your reverse proxy (setting `X-Forwarded-Proto: https` with `TRUST_PROXY=true` and `COOKIE_SECURE=true`).

---

## Quick start — Docker Compose (Interactive activation, default)

1. Generate a 64-character hex encryption key (`APP_ENCRYPTION_KEY`) and configure your domain in your local Compose `.env` (never commit secrets):

   ```bash
   openssl rand -hex 32
   ```

2. Start Kost from the repository's `deploy/` directory (or using `-f deploy/docker-compose.yml`):

   ```bash
   docker compose -f deploy/docker-compose.yml up -d
   ```

3. Wait for the container healthcheck (`GET /api/v1/health`) to report `healthy`, then generate a temporary single-use 6-digit activation code:

   ```bash
   docker compose -f deploy/docker-compose.yml exec kost kost setup-code
   ```

4. Open Kost in your browser, enter the 6-digit code (valid 15 minutes, max 5 failed attempts globally), and complete the three-step onboarding wizard.

---

## Quick start — Portainer

1. Create a new Stack using [`deploy/portainer-stack.yml`](../../deploy/portainer-stack.yml) and set `APP_ENCRYPTION_KEY` (64 hex chars) and `CORS_ORIGINS` (e.g. `https://kost.example.com`) in Portainer's stack environment variables.
2. Deploy the stack and wait until container `kost-app` (service `kost`) is `healthy`.
3. Open the **Console** of the `kost` container in Portainer and run:

   ```bash
   kost setup-code
   ```

4. Enter the displayed 6-digit code in the browser activation screen and complete onboarding.

---

## Advanced: Unattended Bootstrap Mode

For automated or scripted provisioning where interactive CLI access is not used, explicitly enable bootstrap mode:

```env
KOST_SETUP_MODE=bootstrap
SETUP_BOOTSTRAP_TOKEN=<32-to-64-random-chars>
```

- Setting `SETUP_BOOTSTRAP_TOKEN` alone does **not** activate bootstrap mode; `KOST_SETUP_MODE=bootstrap` must be explicitly configured.
- Setting `KOST_SETUP_MODE=bootstrap` without a valid `SETUP_BOOTSTRAP_TOKEN` (minimum 16 characters) fails safely at startup.
- Existing initialized installations are unaffected by setup mode changes and reject all further setup or activation attempts (`409 ALREADY_INITIALIZED`).

## Operational CLI inside the container

- Generate first-run activation code: `kost setup-code`
- Inspect setup status: `kost setup-status`
- Run backup/restore: see [Backup and restore](backup-and-restore.md) and [Backend integration & runtime guide](../backend/integration-and-runtime-guide.md).
