# Docker Compose deployment

Use [`deploy/docker-compose.yml`](../../deploy/docker-compose.yml) with Docker Compose or paste the same file into a Portainer Stack. It downloads the integrated web/API image; no source checkout, build or separate database is needed.

The default image is `ghcr.io/onlydrey/kost:beta`, the latest successfully published beta. A beta is for isolated testing under the existing risk policy. Exact versions and digests remain available for reproducible installs. The moving alias is created by the first publication using the updated workflow. Until then, set `KOST_IMAGE=ghcr.io/onlydrey/kost:3.0.0-beta.2` to use the already published image.

## Minimal setup

Save the Compose file as `docker-compose.yml` in its own directory. Create a private `.env` next to it, or supply these three values through Portainer's Stack environment fields:

```dotenv
APP_ENCRYPTION_KEY=<64 hexadecimal characters>
BACKUP_ENCRYPTION_KEY=<a different 64-character hexadecimal key>
CORS_ORIGINS=https://kost.example.com
```

Generate each key separately with `openssl rand -hex 32`. Keep the keys unchanged across container updates, store recovery copies separately, and never commit them. New installations require the backup key to make their encrypted backups.

The image already supplies the database, data/upload/backup paths, production mode, scheduler, port and interactive setup defaults. The Compose file adds secure cookies, proxy trust, persistent storage, readiness, rotated logs and the existing container hardening. These settings do not need to be copied into the environment form.

Run:

```bash
docker compose pull
docker compose up -d
docker compose exec kost kost setup-code
```

Open your configured HTTPS address and complete activation using the temporary code. In Portainer, run `kost setup-code` in the container console. No separate Portainer YAML is needed.

The default host binding is `127.0.0.1:3001`, for an HTTPS reverse proxy on the same host. `TRUST_PROXY=true` is safe here only when that proxy controls access to the published port. For a remote proxy, use the advanced settings below and restrict access to the proxy. For a proxy on a Docker network, connect both services to the same network and remove the host port mapping.

## Updates and version selection

`beta` is a moving image tag, not an instruction to update a running container automatically. Update explicitly:

```bash
docker compose pull
docker compose up -d
```

The image is not rebuilt. Publication assigns the channel tag to the same tested digest as the exact version. An older repeated publication cannot downgrade the channel. Stable `latest` remains separate and is not enabled by these changes.

The Compose file accepts three optional host-side values without editing YAML:

| Value | Default | Use |
|---|---|---|
| `KOST_IMAGE` | `ghcr.io/onlydrey/kost:beta` | Pin `ghcr.io/onlydrey/kost:3.0.0-beta.2` or `ghcr.io/onlydrey/kost@sha256:...`; choose alpha only if that channel is published and approved for your testing |
| `KOST_PORT` | `3001` | Change the host port; the container remains on 3001 |
| `KOST_BIND_ADDRESS` | `127.0.0.1` | Address reachable by the reverse proxy; protect a non-loopback binding with firewall rules |

Keep the previous digest and a verified backup before an update. Never run `docker compose down -v` on an installation whose data you want to keep. Named volumes persist through ordinary recreation. Existing volume names and container name remain unchanged by this simplification.

## Advanced application settings

When moving from an older template, retain any custom environment entries you use, especially previous encryption keys. The simplified file no longer forwards optional values merely because they exist in your `.env`.

The following options remain supported. Add only the values you actually need under `services.kost.environment` in your own Compose file. Setting a name in `.env` alone does not pass it into the container unless the Compose file references it. Portainer follows the same rule. Avoid empty values unless explicitly supported.

| Setting | Default in the image/application | Purpose |
|---|---|---|
| `APP_ENCRYPTION_PREVIOUS_KEYS` | Empty | Comma-separated old app keys during planned key rotation |
| `BACKUP_ENCRYPTION_PREVIOUS_KEYS` | Empty | Old backup keys needed to open existing backups |
| `KOST_SETUP_MODE` | `interactive` | Use `bootstrap` only for unattended provisioning |
| `SETUP_BOOTSTRAP_TOKEN` | Empty | Required in bootstrap mode, at least 16 characters; interactive setup needs none |
| `COOKIE_SECURE` | `true` in Compose | Keep true for HTTPS. Plain loopback HTTP testing needs an explicit false override |
| `COOKIE_SAME_SITE` | `lax` | Cookie policy: strict, lax or none; none requires secure cookies |
| `TRUST_PROXY` | `true` in Compose | Restrict to known proxy IPs/CIDRs when the port is reachable by other machines, or false for direct access |
| `LOG_LEVEL` | `info` | debug, info, warn or error |
| `SCHEDULER_ENABLED` | `true` | Background jobs; disable only deliberately |
| `RECOVERY_RETENTION_DAYS` | `30` | Cleanup of old upgrade/restore copies; 0 keeps them all |
| `BACKUP_UPLOAD_LIMIT` | `250mb` | Maximum uploaded restore file size |
| `JSON_BODY_LIMIT` | `2mb` | JSON request size limit |
| `RATE_LIMIT_TTL_MS` / `RATE_LIMIT_MAX` | `60000` / `120` | Request limiting window and maximum |
| `DATA_DIR` / `DATABASE_URL` | `/data` / `file:/data/kost.db` | Keep consistent with persistent mounts when customizing storage |
| `UPLOAD_DIR` / `BACKUP_DIR` | `/data/uploads` / `/backups` | Persistent uploaded files and backups |
| `STATIC_WEB_DIR` | `/app/public` | Built frontend location; changing it can prevent startup |
| `NODE_ENV` / `HOST` / `PORT` | `production` / `0.0.0.0` / `3001` | Internal runtime settings; changing PORT also requires updating health checks and port mapping |

For example, add these directly to your copied Compose file only when needed:

```yaml
environment:
  # Keep the three required entries and the existing cookie setting.
  TRUST_PROXY: "192.0.2.10/32"
  RECOVERY_RETENTION_DAYS: "60"
  BACKUP_UPLOAD_LIMIT: "500mb"
```

Custom bind mounts must be writable by UID/GID 1001 and preserve both data and backups. Resource limits, networks, custom logging and reverse-proxy labels are ordinary Compose options; the default file deliberately omits optional integration examples.

## Building from source

Advanced developers can build locally without another deployment file:

```bash
docker build --platform linux/amd64 -t kost-local -f app/apps/api/Dockerfile .
KOST_IMAGE=kost-local docker compose -f deploy/docker-compose.yml up -d --pull never
```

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

For restoring a real backup to test it, use the [stack and procedure for that](../testing/restore-acceptance.md). Otherwise use a disposable host or separate isolated stack with no access to household volumes. Do not run the integrated Compose smoke with the production project name or container name. [Full validation](../development/validation.md) builds from the repository root with `docker build --platform linux/amd64 -f app/apps/api/Dockerfile .`, runs the [container checks](../../scripts/test-container.mjs) on disposable volumes (with `-DisposableDockerHost` also Compose, the same Compose file through Portainer and a reference HTTPS proxy) and publishes nothing. The server started and wrote a backup within 256 MB of memory there. The table below is what remains for your own host.

| Preconditions | Action | Expected result | If it fails |
|---|---|---|---|
| Candidate image digest, synthetic volumes and a separate test origin | Validate the Compose environment locally, then use the same digest in the same Compose file imported by Portainer. Set a fresh secret through the environment store, not the stack document. | Container starts non-root and can write only required mounted paths; `/api/v1/ready` reports 200. | Retain the disposable logs and inspect ownership, schema and mounts. Do not reuse actual volumes. |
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

