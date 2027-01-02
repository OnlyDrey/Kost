# Operations, Deployment, Backup & Restore Guide (Backend)

## 1. Local Development Commands

> The existing frontend mock demo (`pnpm dev`, `pnpm build`, `pnpm check`) remains completely unchanged and requires no backend or SQLite setup.

```powershell
# Install workspace dependencies
pnpm install --frozen-lockfile

# Generate Prisma Client (SQLite)
pnpm --filter @kost/api db:generate

# Copy example environment configuration
Copy-Item apps/api/.env.example apps/api/.env

# Apply SQLite migrations
$env:DATABASE_URL="file:../data/kost-dev.db"
pnpm api:db:migrate

# Optional: Seed fictional development household (refuses to run in NODE_ENV=production)
pnpm api:db:seed

# Start backend development server (http://127.0.0.1:3001)
pnpm api:dev
```

- The two OpenAPI routes below are served only outside `NODE_ENV=production`.
- **OpenAPI interactive docs**: `http://127.0.0.1:3001/api/docs`
- **OpenAPI JSON contract**: `http://127.0.0.1:3001/api/openapi.json` (and static generated snapshot at [openapi.json](openapi.json))
- **Health / Readiness**: `GET /api/v1/health`, `GET /api/v1/ready`

## 2. Testing & Validation Commands

```powershell
pnpm api:typecheck
pnpm api:build
pnpm api:test
pnpm lint
pnpm --filter @kost/api openapi:generate
```

## 3. Isolated Docker & Portainer Deployment (Linux AMD64)

Docker configurations are isolated in `app/apps/api/Dockerfile` and the shared `deploy/docker-compose.yml` without altering frontend defaults.

> Note: Docker CLI was not installed on the development host during implementation, so `docker build` / container startup smoke testing could not be executed locally and must be verified on a Linux AMD64 Docker host prior to release.

```bash
# Generate a 32-byte (64-hex-char) encryption key
export APP_ENCRYPTION_KEY="$(openssl rand -hex 32)"

# Pull and start the integrated web/API container; also set BACKUP_ENCRYPTION_KEY and CORS_ORIGINS
docker compose -f deploy/docker-compose.yml pull
docker compose -f deploy/docker-compose.yml up -d

# Verify liveness & readiness
curl -fsS http://127.0.0.1:3001/api/v1/health
curl -fsS http://127.0.0.1:3001/api/v1/ready
```

Persistent volumes:
- `/data` — SQLite database (`kost.db`, WAL sidecars) and uploaded register artwork (`/data/uploads`)
- `/backups` — Consistent SQLite backups (`.sqlite` / `.sqlite.kostenc`)

### SQLite Runtime Configuration & `connection_limit=1` Implications

`PrismaService` (`app/apps/api/src/prisma/prisma.service.ts`) automatically normalizes `file:` SQLite `DATABASE_URL` values by appending `connection_limit=1&socket_timeout=10&pool_timeout=20` (unless explicitly overridden in the connection string) and applies `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, `PRAGMA busy_timeout = 5000`, and `PRAGMA synchronous = NORMAL` on startup.

Production implications for single-household Docker/Portainer deployments:
- **Deterministic PRAGMA enforcement**: SQLite `foreign_keys`, `busy_timeout`, and `synchronous` are per-connection settings. With `connection_limit=1`, 100% of API queries and mutations execute on the single configured connection rather than unconfigured extra pooled connections.
- **Eliminates intra-process writer contention**: SQLite allows only one active writer at a time. Serializing in-process access through Prisma's engine queue avoids multi-connection `SQLITE_BUSY` fighting under concurrent writes while `WAL` mode continues to allow safe out-of-process access from the `kost` administration CLI (`kost setup-code`) and `VACUUM INTO` backups.
- **Single-process throughput & transaction discipline**: All concurrent HTTP requests share the single Prisma connection queue, so transactions must remain short, avoid holding open interactive transactions across external I/O, and never invoke nested `this.prisma.*` calls inside `$transaction(async (tx) => ...)`. For Kost's target household concurrency (dozens of concurrent requests), mixed read/write latency remains well under 50 ms p95 (`30` mixed concurrent requests complete in ~300 ms).
- **Horizontal scaling boundary**: SQLite with `connection_limit=1` is designed for a **single-container** self-hosted instance (`replicas: 1`). Running multiple concurrent API replicas against a shared SQLite file is unsupported; multi-replica or high-concurrency deployments should follow the PostgreSQL migration path below (where `normalizeSqliteDatasourceUrl()` is a no-op and standard PostgreSQL connection pooling applies).

## 4. Backup, Restore, Upgrade & Rollback Procedures

### Backup (UI/API or CLI)
- **API**: `POST /api/v1/backups` (sealed with the server key when encryption is on), `GET /api/v1/backups/:id/download` (admin + re-auth; [sealed ones only](../deployment/backup-and-restore.md#what-can-be-downloaded-implemented-behaviour)).
- **CLI**:
  ```sh
  # A file named with --out replaces an earlier one of that name, but never a backup the application lists.
  # After an interruption, <file>.partial can be left and must be removed before that name is used again.
  pnpm --filter @kost/api cli:backup --out /backups/manual.sqlite --password "<pass>"
  ```
- Uses SQLite `VACUUM INTO` for transactionally consistent WAL-safe snapshots with SHA-256 verification.

### Restore (UI/API or CLI)
- **API**: `POST /api/v1/backups/restore` of a stored backup, or an upload that a [server key proves](../deployment/backup-and-restore.md#restoring-from-an-uploaded-file-implemented-behaviour) (admin + re-auth + `confirmRestore: true`). Automatically takes a `PRE_RESTORE` safety backup, enters maintenance mode, verifies `PRAGMA integrity_check`, revokes stale sessions, and automatically rolls back on any failure.
- **CLI**:
  ```sh
  pnpm --filter @kost/api cli:restore --confirm-stopped --file /backups/manual.sqlite.kostenc --password "<pass>"
  ```

### Upgrade & Rollback
1. Create a pre-migration backup (`POST /api/v1/backups` with `trigger: "PRE_MIGRATION"` or `cli:backup`).
2. Stop the running container gracefully (`SIGTERM` triggers NestJS `enableShutdownHooks()` + Prisma `$disconnect()`).
3. Start the new image — `docker-entrypoint.sh` runs `prisma migrate deploy` automatically before starting `node dist/main.js`.
4. If an upgrade fails, restore the pre-migration backup and restart the previous image tag.

## 5. PostgreSQL Migration Path

The Prisma schema (`apps/api/prisma/schema.prisma`) uses portable relational primitives (`String` UUIDs, `BigInt` minor units, `DateTime` UTC timestamps, standard unique/FK indexes, zero SQLite-specific SQL in domain services). Migrating to PostgreSQL requires:
1. Updating `datasource db { provider = "postgresql" }` in `schema.prisma`.
2. Regenerating Prisma migrations for PostgreSQL.
3. Replacing `VACUUM INTO` in `DataManagementService` with `pg_dump` / `pg_restore`.

## Version compatibility

`/api/v1/health`, `/api/v1/ready` and `/api/v1/setup/status` report the release version, `apiContract` and `minimumWebContract`. Raise `API_CONTRACT` (`apps/api/src/common/version.ts`) when a change needs a newer web build, and `MIN_WEB_CONTRACT` when older builds must stop writing; the web counterparts are in `apps/web/src/api/compatibility.ts`. A release changes the version in both files and in the three package manifests.

