# Docker Static Audit & Reproducible Linux AMD64 Smoke Procedure (QA-09 / Gate E)

> **Validation Status:** **Static verification PASSED; live container build & runtime smoke test BLOCKED / DEFERRED** because the Docker CLI (`docker`) is not installed on the local Windows development host. CI has since built the image and run a shorter smoke test (passed on `07bef46`); the procedure below has not been run. Per project integrity rules, Docker runtime validation is **NOT** claimed as passed until executed on a host with Docker installed.

## 1. Static Verification Audit

Audited files:
- `app/apps/api/Dockerfile`
- `app/apps/api/docker-entrypoint.sh`
- `.dockerignore`
- `.gitattributes`
- `deploy/docker-compose.yml` (integrated service `kost`)
- The same file imported by Portainer (service `kost`)

| Check | Result | Verification Evidence |
|---|---|---|
| Multi-stage integrated build (`builder` → `runner`) | **Pass** | `node:24-bookworm-slim` for both stages; builds `@kost/api` (`tsc -p tsconfig.build.json`) and `@kost/web` (`VITE_KOST_API_MODE=real`, `VITE_KOST_API_BASE_URL=/api/v1`) and serves `/app/public` directly from NestJS (`STATIC_WEB_DIR=/app/public`, no Vite dev server). |
| Reproducible workspace install | **Pass** | Copies `app/package.json`, `app/pnpm-lock.yaml`, `app/pnpm-workspace.yaml`, `app/tsconfig.json`, and all `app/` workspace `package.json` manifests; runs `pnpm install --frozen-lockfile`. Root `.dockerignore` excludes `.git`, `node_modules`, `app/node_modules`, legacy `apps/`, `.kost-runtime`, `.env*`, and `*.db*`. |
| Prisma Client & SQLite OpenSSL runtime compatibility | **Pass** | Installs `openssl` and `ca-certificates` in both `builder` and `runner`; runs `pnpm --filter @kost/api db:generate` before `build` and copies `apps/api/prisma` (schema + all 3 additive migrations: `20261221120000_init`, `20261221150000_pd_owner_decisions`, `20261221223000_setup_activation`). |
| Shared `/usr/local/bin/kost` CLI executable | **Pass** | Installed in `runner` with `chmod 0755` (`cd /app/apps/api && exec node /app/apps/api/dist/cli/kost.js "$@"`), executable by non-root `kost` user for `docker compose exec kost kost setup-code` and Portainer console `kost setup-code`. |
| Interactive setup mode default | **Pass** | `ENV KOST_SETUP_MODE="interactive"` in `Dockerfile`, `KOST_SETUP_MODE: "${KOST_SETUP_MODE:-interactive}"` in `deploy/docker-compose.yml`, with defaults inherited from the image; never auto-generates activation codes at startup. |
| Linux AMD64 platform target | **Pass** | `platform: linux/amd64` declared in `deploy/docker-compose.yml`. |
| Non-root runtime execution | **Pass** | Creates system group/user `kost` (`uid=1001`, `gid=1001`), owns `/app`, `/data`, `/backups`, drops all Linux capabilities (`cap_drop: [ALL]`), enables `no-new-privileges:true`, switches to `USER kost`. |
| Entrypoint LF endings & PID 1 signal handling | **Pass** | `.gitattributes` enforces `*.sh text eol=lf`, `Dockerfile` strips any `\r` via `sed -i 's/\r$//' /app/docker-entrypoint.sh`, runs `prisma migrate deploy`, and `exec node dist/main.js` ensures `SIGTERM`/`SIGINT` reach NestJS `enableShutdownHooks()`. |
| Healthcheck configuration | **Pass** | `Dockerfile` and `docker-compose.yml` probe `http://127.0.0.1:${PORT:-3001}/api/v1/health` via Node 24 `fetch` (no `curl` needed). |
| Persistent database & backup storage | **Pass** | Named volumes `kost_data:/data` and `kost_backups:/backups`; `DATABASE_URL="file:/data/kost.db"`, `UPLOAD_DIR="/data/uploads"`. |

## 2. Reproducible Linux AMD64 Runtime Smoke-Test Procedure

Run the following procedure on a Linux AMD64 (or Docker Desktop) host to complete live Gate E Docker runtime acceptance.

**Use a host with no Kost installation.** The last step runs `down -v`, which deletes the data and backup volumes of the Compose project. The separate project name below keeps the test apart, and the check stops if a `kost-app` container already exists.

```bash
#!/usr/bin/env bash
set -euo pipefail

# 0. Never run beside a real installation
export COMPOSE_PROJECT_NAME=kost-smoke
if docker inspect kost-app >/dev/null 2>&1; then echo "A kost-app container exists; stop here."; exit 1; fi

# 1. Generate test 64-hex encryption keys (they must differ)
export BACKUP_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export APP_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export KOST_PORT=3001
export COOKIE_SECURE=false
export CORS_ORIGINS="http://127.0.0.1:3001"

# 2. Build the integrated Linux AMD64 image (do NOT push)
docker build --platform linux/amd64 -t kost-local -f app/apps/api/Dockerfile .
export KOST_IMAGE=kost-local

# 3. Start container and wait for HEALTHCHECK to report healthy
docker compose -f deploy/docker-compose.yml up -d
for i in $(seq 1 30); do
  STATUS="$(docker inspect --format='{{.State.Health.Status}}' kost-app 2>/dev/null || echo starting)"
  echo "Health status ($i/30): $STATUS"
  if [ "$STATUS" = "healthy" ]; then break; fi
  sleep 2
done
[ "$STATUS" = "healthy" ]

# 4. Verify non-root execution (uid=1001), health/readiness, and interactive setup state
docker compose -f deploy/docker-compose.yml exec -T kost id
curl -fsS "http://127.0.0.1:${KOST_PORT}/api/v1/health"
curl -fsS "http://127.0.0.1:${KOST_PORT}/api/v1/ready"
curl -fsS "http://127.0.0.1:${KOST_PORT}/api/v1/setup/status" | grep -q '"state":"ACTIVATION_REQUIRED"'

# 5. Verify no activation code was auto-generated in container logs
! docker compose -f deploy/docker-compose.yml logs kost | grep -q "Activation code:"

# 6. Generate one-time 6-digit activation code via shared CLI inside container
CLI_OUT="$(docker compose -f deploy/docker-compose.yml exec -T kost kost setup-code)"
echo "$CLI_OUT"
CODE="$(echo "$CLI_OUT" | sed -n 's/^Activation code: \([0-9]\{3\}\) \([0-9]\{3\}\)$/\1\2/p')"
[ "${#CODE}" -eq 6 ]

# 7. Activate and initialize using restricted setup session + CSRF cookies
COOKIE_JAR="$(mktemp)"
curl -fsS -c "$COOKIE_JAR" -X POST "http://127.0.0.1:${KOST_PORT}/api/v1/setup/activate" \
  -H "Content-Type: application/json" \
  -d "{\"code\":\"${CODE}\"}" > /dev/null
SETUP_CSRF="$(awk '$6=="kost_setup_csrf"{print $7}' "$COOKIE_JAR")"

INIT_RESP="$(curl -fsS -b "$COOKIE_JAR" -c "$COOKIE_JAR" -X POST "http://127.0.0.1:${KOST_PORT}/api/v1/setup/initialize" \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: ${SETUP_CSRF}" \
  -d '{"householdName":"Docker Smoke Household","adminDisplayName":"Admin","adminUsername":"smokeadmin","adminPassword":"DockerSmokePassphrase2026","initialPeriodKey":"2026-12"}')"
echo "$INIT_RESP" | grep -q '"householdId"'

# 8. Confirm CLI refuses code generation after initialization
! docker compose -f deploy/docker-compose.yml exec -T kost kost setup-code

# 9. Verify concurrent read/write WAL stability & transaction integrity inside container
ACCESS_TOKEN="$(echo "$INIT_RESP" | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); process.stdout.write(d.accessToken || "");')"
GROUP_ID="$(echo "$INIT_RESP" | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); process.stdout.write(d.sharedGroupId || "");')"
node -e '
  const base = "http://127.0.0.1:" + (process.env.KOST_PORT || "3001") + "/api/v1";
  const token = process.argv[1], groupId = process.argv[2];
  (async () => {
    const reqs = Array.from({ length: 30 }, (_, i) =>
      i % 5 === 0
        ? fetch(base + "/expenses", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
            body: JSON.stringify({ name: "Docker Conc #" + i, groupId, dueDate: "2026-12-20", finalAmountMinor: "12500" }),
          })
        : fetch(base + (i % 2 === 0 ? "/expenses?periodKey=2026-12" : "/dashboard?periodKey=2026-12"), {
            headers: { Authorization: "Bearer " + token },
          })
    );
    const res = await Promise.all(reqs);
    const bad = res.filter((r) => !r.ok).map((r) => r.status);
    if (bad.length > 0) { console.error("Concurrent Docker requests failed:", bad); process.exit(1); }
    const list = await (await fetch(base + "/expenses?periodKey=2026-12", { headers: { Authorization: "Bearer " + token } })).json();
    const written = (list.items || []).filter((e) => String(e.name).startsWith("Docker Conc #")).length;
    if (written !== 6) { console.error("Expected 6 persisted concurrent writes, got", written); process.exit(1); }
    console.log("Docker 30-request mixed read/write WAL concurrency PASSED (6/6 writes persisted, 0 errors).");
  })().catch((e) => { console.error(e); process.exit(1); });
' "$ACCESS_TOKEN" "$GROUP_ID"

# 10. Restart container and verify SQLite WAL persistence across restart
docker compose -f deploy/docker-compose.yml restart kost
sleep 3
curl -fsS "http://127.0.0.1:${KOST_PORT}/api/v1/setup/status" | grep -q '"initialized":true'
curl -fsS -b "$COOKIE_JAR" "http://127.0.0.1:${KOST_PORT}/api/v1/household" | grep -q "Docker Smoke Household"
curl -fsS -H "Authorization: Bearer ${ACCESS_TOKEN}" "http://127.0.0.1:${KOST_PORT}/api/v1/expenses?periodKey=2026-12" | grep -q "Docker Conc #0"

# 11. Verify graceful shutdown and cleanup
rm -f "$COOKIE_JAR"
docker compose -f deploy/docker-compose.yml down -v
echo "Docker Linux AMD64 runtime smoke test PASSED."
```

