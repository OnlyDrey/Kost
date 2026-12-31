# Docker Compose & Portainer Deployment Guide

> **Platform status:** Multi-stage `linux/amd64` Dockerfile, Docker Compose, and Portainer stack manifests are implemented and statically verified. The container checks of [validation](../development/validation.md) build the AMD64 image and check it on disposable volumes; their last complete run is recorded in the [handover](../development/HANDOVER.md). Setup, persistent volumes, Compose, Portainer and the full smoke procedure remain **pending on a host with Docker** (see [Docker validation procedure](../backend/docker-validation-procedure.md)). Do not claim ARM64 or iOS PWA installation validated before real testing.

## Architecture

[`app/apps/api/Dockerfile`](../../app/apps/api/Dockerfile) builds a single non-root (`uid=1001`, `gid=1001`, `cap_drop: [ALL]`, `no-new-privileges:true`) production image containing:

- Static production `@kost/web` PWA built with `VITE_KOST_API_MODE=real` and `VITE_KOST_API_BASE_URL=/api/v1` (served by NestJS via `STATIC_WEB_DIR=/app/public` — no Vite dev server in production).
- Compiled NestJS `@kost/api` backend (`tsc -p tsconfig.build.json`) and Prisma SQLite runtime with automatic `prisma migrate deploy` on startup.
- Shared `/usr/local/bin/kost` administration CLI executable available directly inside the container for both Docker Compose and Portainer consoles.
- Persistent named volumes for SQLite (`/data`) and encrypted backups (`/backups`).

External HTTPS/TLS termination should be handled by your reverse proxy (setting `X-Forwarded-Proto: https`, with `COOKIE_SECURE=true`).

The templates publish the port on `127.0.0.1`, for a proxy on the same machine. If the proxy is on another machine, set `KOST_BIND_ADDRESS` to this machine's LAN address and `TRUST_PROXY` to the proxy's address, and let only the proxy through the firewall. If the proxy runs in Docker, put it on the same network and remove `ports`. `TRUST_PROXY=true`, the default here, believes whoever can reach the port.

---

## Quick start — Docker Compose (Interactive activation, default)

1. Generate a 64-character hex encryption key (`APP_ENCRYPTION_KEY`) and configure your domain in your local Compose `.env` (never commit secrets). Also set `BACKUP_ENCRYPTION_KEY`, a different 64-hex key: new installations encrypt backups and write none without it ([keys and recovery](backup-and-restore.md#encryption-and-keys-implemented-behaviour)):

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

1. Create a new Stack using [`deploy/portainer-stack.yml`](../../deploy/portainer-stack.yml) and set `APP_ENCRYPTION_KEY` (64 hex chars) and `CORS_ORIGINS` (the exact origin the app is opened from, e.g. `https://kost.example.com`) in Portainer's stack environment variables. Both are required: the templates have no default and the server refuses to start in production without them. An installation that relied on an earlier template default must set `CORS_ORIGINS` before upgrading. Also set `BACKUP_ENCRYPTION_KEY` (a different 64-hex key): new installations encrypt backups and write none without it. See [keys and recovery](backup-and-restore.md#encryption-and-keys-implemented-behaviour).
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

## Candidate upgrade safeguards

The integrated entrypoint checks an existing SQLite schema before deploying migrations. If migrations are pending, it stages a restricted recovery directory under the backup volume with a verified SQLite snapshot, uploads and a manifest. A staging failure aborts the migration. Save the previous image digest, deployment configuration and encryption key separately, and protect access to the backup volumes. Older sets are removed after `RECOVERY_RETENTION_DAYS` (default 30) once a newer one verifies ([rules](local-upgrade.md#automatic-cleanup)). This set is not an off-host backup or a certified restore. Rehearse recovery with disposable volumes and the previous image before using this workflow with household data.

### Rolling back a container upgrade

Use this when the new image does not start after an upgrade, or must be abandoned before anyone records data in it. **Anything recorded after the upgrade is lost.** `<data>` and `<backups>` are the two volume names (`docker volume ls`), `<image>` the new image and `<previous>` the image you ran before.

1. Stop and remove the container; keep both volumes.
2. Find the set: the newest `pre-migration-*` directory on the backup volume. Its `manifest.json` says whether it is encrypted.

   ```bash
   docker run --rm -v <backups>:/backups --entrypoint sh <image> -c 'ls -d /backups/pre-migration-* && cat /backups/pre-migration-*/manifest.json'
   ```

3. Put its database in place. The migrated database is renamed, not deleted. For an encrypted set, pass `BACKUP_ENCRYPTION_KEY` from your secret store and decrypt instead of copying:

   ```bash
   docker run --rm -v <data>:/data -v <backups>:/backups -e BACKUP_ENCRYPTION_KEY --entrypoint sh <image> -c '
     set -eu; set=/backups/pre-migration-XXXXXX
     for f in /data/kost.db /data/kost.db-wal /data/kost.db-shm; do [ ! -e "$f" ] || mv "$f" "$f.failed"; done
     if [ -e "$set/database.sqlite" ]; then cp "$set/database.sqlite" /data/kost.db
     else node /app/apps/api/dist/cli/decrypt-backup.js --in "$set/database.sqlite.kostenc" --out /data/kost.db; fi'
   ```

4. Start `<previous>` with the same volumes and settings, check `/api/v1/ready`, sign in and check the data. Then delete the `.failed` files. Uploaded images are not changed by a migration; the set's `uploads` directory holds a copy (decrypt it the same way when encrypted).

The container checks rehearse this with disposable volumes: an upgrade from an earlier release, the rollback, and a migration that fails part-way ([script](../../scripts/test-container.mjs)). It does not replace a rehearsal on your own host.

### Isolated Compose and Portainer acceptance

For restoring a real backup to test it, use the [stack and procedure for that](../testing/restore-acceptance.md). Otherwise use a disposable host or separate isolated stack with no access to household volumes. Do not run the integrated Compose smoke with the production project name or container name. [Full validation](../development/validation.md) builds from the repository root with `docker build --platform linux/amd64 -f app/apps/api/Dockerfile .`, runs the [container checks](../../scripts/test-container.mjs) on disposable volumes (with `-DisposableDockerHost` also Compose, a Portainer stack and a reference HTTPS proxy) and publishes nothing. The server started and wrote a backup within 256 MB of memory there. The table below is what remains for your own host.

| Preconditions | Action | Expected result | If it fails |
|---|---|---|---|
| Candidate image digest, synthetic volumes and a separate test origin | Validate the Compose environment locally, then use the same digest in the Portainer stack template. Set a fresh secret through the environment store, not the stack document. | Container starts non-root and can write only required mounted paths; `/api/v1/ready` reports 200. | Retain the disposable logs and inspect ownership, schema and mounts. Do not reuse actual volumes. |
| A private HTTPS test ingress forwarding only the required origin | Complete setup with a synthetic admin, sign in and create a test expense. Use the intended CORS origin and secure cookie settings. | Financial requests work same-origin and the built shell and hashed assets load without CSP errors. | Check ingress trust and cookie attributes before changing app settings; never disable them to make production pass. |
| Verified synthetic pre-upgrade bundle plus previous image digest and uploads | Recreate the container with the same named test volumes. Rehearse interrupted migration and then restore into a stopped compatible stack. | Original receipt, user ID, period and uploads survive; restore invalidates old sessions. During maintenance readiness returns 503. | Keep the failed volume and restore into a new test volume with the previous compatible digest. Treat missing data or an unusable verification result as a release blocker. |

## Health and readiness

`/api/v1/health` answers while the process runs. `/api/v1/ready` answers 503 when the database cannot be reached, a migration started and never finished, the web app files are missing or maintenance is on. Before first setup it answers 200 with `initialized: false`. The Compose and Portainer health checks use readiness. A failed scheduled backup raises a notification for administrators.

### Background jobs

A background job that fails never changes readiness. Alerts, automatic payments, cleanup, scheduled backups and the removal of old recovery copies each commit their work atomically, so a failure leaves something undone rather than something wrong, and restarting a healthy server would not help. Administrators see it instead: a warning on the overview, and under **System and data**, Background jobs, each job with its status and its last successful run. A job is shown as *failed* when its latest finished run failed, *stalled* when a run has not finished after an hour, and *overdue* when none has succeeded for two days on a server that has been up for more than an hour. A failed scheduled backup also raises a notification. Act on a backup warning: until it clears, no new automatic backup is being made.

## Operational CLI inside the container

- Generate first-run activation code: `kost setup-code`
- Inspect setup status: `kost setup-status`
- Run backup/restore: see [Backup and restore](backup-and-restore.md) and [Backend integration & runtime guide](../backend/integration-and-runtime-guide.md).
