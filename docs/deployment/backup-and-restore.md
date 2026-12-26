# Backup and restore (target)

- Consistent SQLite backup using appropriate database backup mechanism and integrity validation; include uploaded assets and required application state/config and authentication secrets securely. Do not copy live database files blindly.
- Daily scheduled backup, configurable timing and retention; manual UI download, pre-migration and pre-critical DB operations. Optional encryption; external backup of persistent storage supported. Avoid secrets and personal data in CI or public repo; verify backup accessibility permissions. Retention changes and failures logged, dashboard/status reports last successful backup.
- Restore UI or CLI; validate supported versions, archive contents, integrity, size and authentication. Admin re-auth and explicit confirmation, maintenance mode, reject invalid archive; backup current state before critical change. Preserve recoverability on failure and roll back safely; no partial restore, no concurrent app writes. Audit restore, revoke stale sessions when necessary. CLI admin account/2FA recovery with operator filesystem restrictions and documented command only after implemented.
- Verify backup → restore and migration upgrade in ephemeral test DB, corruption, wrong password, missing data, old format, failed migration and interrupted jobs. Real Docker smoke required. What is implemented is described below.

See [Docker](docker.md) and [test strategy](../testing/test-strategy.md).

## What a backup holds (implemented behaviour)

Every ordinary backup holds the database and the uploaded images: manual (in the app and `cli:backup`), scheduled, and the safety copy taken before a restore.

- On the server it is the database file and, beside it, `<file>.uploads/` with its checksums in `<file>.uploads.sha256.json`. Both are sealed the same way: with the backup key, with the password of a password backup, or not at all.
- A download is one file when the backup has images: `<file>.kostset`, holding the database and the images as they are kept on the server, so an encrypted backup stays encrypted. Each part is checksummed and, when sealed, authenticated on its own. The list of parts and their file names is readable; it holds nothing from the household. A backup without images downloads as the database file alone.
- Each backup carries its own copy of the images, so the backup volume grows with them. Manual and pre-restore backups are not removed automatically.
- Backups made before this hold what they held then: scheduled ones their `.uploads/` folder, manual and pre-restore ones the database only. They restore as before.
- Not part of a backup: the deployment configuration and keys, which the operator keeps separately.
- Upgrade recovery copies (`kost-local.ps1 upgrade`, the container's pre-migration set) are separate. They keep their own database and `uploads` copy and follow [their own retention](local-upgrade.md#automatic-cleanup).

## What a restore accepts (implemented behaviour)

A database offered for restore is treated as untrusted, whether it came from the backup directory or was uploaded. Before any of its rows are used, and before anything is changed, both the in-app restore and `cli:restore` require that:

- its migration history is an unbroken run of the migrations this version ships, each finished once and with the checksum of the shipped file;
- its tables, columns, constraints and indexes are exactly what those migrations produce, with no view, trigger, virtual table or anything else added, removed or redefined;
- SQLite's integrity and reference checks pass.

A file that fails is refused and the installation is left as it was. The in-app restore additionally requires the same migrations as installed, as does `cli:restore` over an existing database. Onto an empty volume, `cli:restore` also takes a backup from an earlier version, which the next start upgrades.

A database changed by hand, for example by adding an index or running `ANALYZE`, is refused too.

## Interrupted restore (implemented behaviour)

Both the in-app restore and `cli:restore` prepare a staged copy first: sessions and setup credentials are revoked and maintenance mode is cleared before one rename makes it the live database. At any instant the live file is therefore either the complete prior database or a safe restored one.

- The in-app restore keeps the signed-in administrator's own session if the archive contains it.
- A failed restore returns `RESTORE_FAILED_ROLLED_BACK` and leaves current data in place. The pre-restore safety backup remains in the backup directory.
- A killed process can leave `.kost-restore-swap-*` or `.kost-restore-check-*` directories beside the database. They contain database copies: confirm the application starts with the expected data, then remove them. They are never removed automatically.
- `cli:restore` keeps the replaced database in `.kost-restore-<id>/previous-<name>`. Remove it only after verifying the restore. Older ones expire under [recovery copy retention](local-upgrade.md#automatic-cleanup); the newest stays.
- Images saved with a backup are restored with it, both in the app and by `cli:restore`, from `<file>.uploads/` or from a downloaded `.kostset` file. Before anything changes, the files are checked against their checksums and every sealed file is opened; a missing, changed or unopenable file refuses the restore. To restore the data of a backup on the server anyway, move its `.uploads` folder away first. Sets written before the checksum file have none to check. Files that are missing or differ are put back, and nothing is removed.
- The restore reports how many images the restored data names that exist neither in the backup nor on the server (`uploads.missing` from the API, a warning from the command line, and in the security event). It does not refuse for this: a missing picture should not block the recovery of financial data.
- `cli:restore` restores files only when `UPLOAD_DIR` is set in the environment (it is in the container image). It never takes it from a local `.env`.
- The app accepts an uploaded backup file up to `JSON_BODY_LIMIT` (default 2 MB, base64 included). Restore a larger one by its backup ID on the server, or with `cli:restore`.

## Scheduled backup (implemented behaviour)

- The API writes one backup per day after the household's scheduled local time (`backupScheduleCron`, daily form `minute hour * * *`, default 03:00). The scheduler checks every 15 minutes, so a time missed while the service was down is caught up after it starts. It needs `SCHEDULER_ENABLED=true`.
- Each backup is a `VACUUM INTO` snapshot that is verified (header, integrity, migrations, checksum) before it is recorded, with [its images](#what-a-backup-holds-implemented-behaviour). With encryption on, both are sealed (below).
- Retention (`backupRetentionDays`, default 30) removes only backups the job wrote itself, only after a new one succeeded, and never the newest intact one. Manual, pre-restore and `cli:backup` files are not removed. Upgrade, rollback, pre-migration and restore copies have [their own retention](local-upgrade.md#automatic-cleanup).
- A failure is recorded as a failed `backup` job, notifies administrators once per day and is retried at the next check. Administrators see the last successful backup in the system status.
- **Not covered:** an off-host copy, and the deployment configuration and keys, which the operator must keep separately.

## Encryption and keys (implemented behaviour)

| Situation | Result |
|---|---|
| New installation | Encryption is on. |
| Installation upgraded from an earlier version | Stays off. An administrator turns it on under Settings, System. Existing files are not changed. |
| On, key configured | Scheduled, manual, pre-restore, pre-migration and `cli:backup` output is `KOSTENC2` (`*.kostenc`): AES-256-GCM from Node's crypto library. |
| On, key missing or invalid | No backup is written. Manual backup answers `BACKUP_ENCRYPTION_KEY_MISSING`, the scheduled job records a failure and notifies administrators, and a container upgrade stops before migrating. |
| Manual backup with a password | Sealed with the password (`KOSTENC1`), whatever the setting. |

Turning encryption off needs an administrator, a recent password confirmation and an explicit acknowledgement, and is audited. A restore keeps the current setting, not the one stored in the restored data.

**Key setup.** `BACKUP_ENCRYPTION_KEY` is 64 hex characters, different from `APP_ENCRYPTION_KEY`, supplied through the environment (`apps/api/.env` locally, the stack or Compose environment in containers). `kost-local.ps1 init-env` generates one for a new local installation. To make one in Windows PowerShell 5.1:

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
```

**Keep a copy of the key away from the backups**, for example in a password manager. Kost never writes it into a backup, a log or the backup directory, and there is no way to open a sealed backup without it. The system page shows a short key ID so you can tell which key a server holds.

**Rotation.** Set the new key in `BACKUP_ENCRYPTION_KEY`, move the old one to `BACKUP_ENCRYPTION_PREVIOUS_KEYS` (comma separated) and restart. New backups use the new key and earlier files stay readable. They are not re-encrypted: remove an old key only when no backup sealed with it is still needed. If a key may have leaked, treat every backup it sealed as readable and delete the copies you control.

**Recovery on a new server.** Install the same application version, set both keys (`APP_ENCRYPTION_KEY` for two-factor secrets, the backup key for the files), stop the application, then from `app/`:

```powershell
$env:DATABASE_URL = 'file:C:/path/to/kost.db'
$env:UPLOAD_DIR = 'C:/path/to/uploads'
pnpm.cmd --filter '@kost/api' cli:restore --confirm-stopped --file 'C:\path\to\kost-backup-....sqlite.kostenc.kostset'
```

To look inside without restoring, `cli:decrypt-backup --in <file.kostset> --out <new folder>` writes `database.sqlite` and `uploads/` as readable copies.

In a container the same tools are `node dist/cli/restore.js` and `node dist/cli/decrypt-backup.js`. Restore needs an archive with the same database migrations as the installed version, so a backup from before an upgrade is restored with the earlier version and then upgraded.

**Not encrypted:** the live database and upload directory, the local upgrade recovery sets written by `kost-local.ps1 upgrade` (they stay beside the live database, hold no backup key, and [expire](local-upgrade.md#automatic-cleanup) after 30 days except the newest), JSON exports, and anything written with `cli:backup --plaintext`.

**Interrupted writes.** A backup appears under its final name only when complete and, if sealed, read back successfully. A killed process can leave `*.partial` files or a `.kost-backup-staging-*` directory (a plaintext copy) beside the database; the next backup removes those older than an hour.
