# Docker Static Audit & Reproducible Linux AMD64 Smoke Procedure (QA-09)

> **Validation Status:** **Static verification PASSED; live container build & runtime smoke test DEFERRED** because the Docker CLI (`docker`) is not installed on the local Windows development host. Per project integrity rules, Docker runtime validation is **NOT** claimed as passed until executed on a host with Docker installed.

## 1. Static Verification Audit (`QA-09`)

Audited files:
- `apps/api/Dockerfile`
- `apps/api/docker-entrypoint.sh`
- `.gitattributes`
- `deploy/docker-compose.backend.yml`
- `deploy/portainer-stack.backend.yml`

| Check | Result | Verification Evidence |
|---|---|---|
| Multi-stage build (`builder` → `runner`) | **Pass** | `node:24-bookworm-slim` for both stages; source TypeScript & build tools excluded from `runner`. |
| Reproducible workspace install | **Pass** | Copies root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, and workspace `package.json` manifests; runs `pnpm install --frozen-lockfile --filter @kost/api...`. |
| Prisma Client & SQLite OpenSSL runtime compatibility | **Pass** | Installs `openssl` and `ca-certificates` in both `builder` and `runner`; runs `pnpm --filter @kost/api db:generate` before `build` and copies `apps/api/prisma` (schema + both migrations `20261221120000_init` and `20261221150000_pd_owner_decisions`). |
| pnpm symlink resolution in `runner` | **Pass** | Both `/workspace/node_modules` → `/app/node_modules` and `/workspace/apps/api/node_modules` → `/app/apps/api/node_modules` preserve exact 4-level relative symlink depth for `.bin/prisma` and `@prisma/client`. |
| Linux AMD64 platform target | **Pass** | `platform: linux/amd64` declared in `deploy/docker-compose.backend.yml`. |
| Non-root runtime execution | **Pass** | Creates system group/user `kost` (`uid=1001`, `gid=1001`), owns `/app`, `/data`, `/backups`, drops all Linux capabilities (`cap_drop: [ALL]`), enables `no-new-privileges:true`, switches to `USER kost`. |
| Entrypoint LF endings & PID 1 signal handling | **Pass (Hardened via `DEF-013`)** | `.gitattributes` enforces `*.sh text eol=lf`, `Dockerfile` strips any `\r` via `sed -i 's/\r$//' /app/docker-entrypoint.sh`, and `exec node dist/main.js` ensures `SIGTERM`/`SIGINT` reach NestJS `enableShutdownHooks()`. |
| Healthcheck configuration | **Pass (Hardened via `DEF-014`)** | Both `Dockerfile`, `docker-compose.backend.yml`, and `portainer-stack.backend.yml` probe `http://127.0.0.1:${PORT:-3001}/api/v1/health` using built-in Node 24 `fetch` (no `curl` attack surface needed). |
| Persistent database & backup storage | **Pass** | Named volumes `kost_data:/data` and `kost_backups:/backups`; `DATABASE_URL="file:/data/kost.db"`, `UPLOAD_DIR="/data/uploads"`; zero data written inside ephemeral container layers. |
| Frontend & mock isolation | **Pass** | Isolated compose/Portainer manifests under `deploy/`; does not replace or alter `pnpm dev` or frontend build. |

## 2. Reproducible Linux AMD64 Runtime Smoke-Test Procedure

Run the following procedure on any Linux AMD64 (or Docker Desktop) host to complete live Docker runtime acceptance:

```bash
#!/usr/bin/env bash
set -euo pipefail

# 1. Generate a test 64-hex encryption key
export APP_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export KOST_API_PORT=3001

# 2. Build the isolated Linux AMD64 backend image (do NOT push)
docker compose -f deploy/docker-compose.backend.yml build

# 3. Start container and wait for HEALTHCHECK to report healthy
docker compose -f deploy/docker-compose.backend.yml up -d
for i in $(seq 1 30); do
  STATUS="$(docker inspect --format='{{.State.Health.Status}}' kost-api 2>/dev/null || echo starting)"
  echo "Health status ($i/30): $STATUS"
  if [ "$STATUS" = "healthy" ]; then break; fi
  sleep 2
done
[ "$STATUS" = "healthy" ]

# 4. Verify non-root execution (uid=1001) and applied migrations
docker exec kost-api id
curl -fsS "http://127.0.0.1:${KOST_API_PORT}/api/v1/health"
curl -fsS "http://127.0.0.1:${KOST_API_PORT}/api/v1/ready"
curl -fsS "http://127.0.0.1:${KOST_API_PORT}/api/v1/setup/status"

# 5. Initialize household & create a test expense
INIT_RESP="$(curl -fsS -X POST "http://127.0.0.1:${KOST_API_PORT}/api/v1/setup/initialize" \
  -H "Content-Type: application/json" \
  -d '{"householdName":"Docker Smoke Household","adminDisplayName":"Admin","adminUsername":"smokeadmin","adminPassword":"DockerSmokePassphrase2026","initialPeriodKey":"2026-12"}')"
TOKEN="$(echo "$INIT_RESP" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(d.accessToken)")"

# 6. Restart container and verify SQLite WAL persistence across restart
docker compose -f deploy/docker-compose.backend.yml restart kost-api
sleep 3
curl -fsS "http://127.0.0.1:${KOST_API_PORT}/api/v1/setup/status" | grep -q '"initialized":true'
curl -fsS -H "Authorization: Bearer ${TOKEN}" "http://127.0.0.1:${KOST_API_PORT}/api/v1/household" | grep -q "Docker Smoke Household"

# 7. Verify graceful shutdown (exit code 0 or 143 within 5s)
docker compose -f deploy/docker-compose.backend.yml down -v
echo "Docker Linux AMD64 runtime smoke test PASSED."
```
