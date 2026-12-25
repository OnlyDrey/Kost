# Backup and restore (target)

- Consistent SQLite backup using appropriate database backup mechanism and integrity validation; include uploaded assets and required application state/config and authentication secrets securely. Do not copy live database files blindly.
- Daily scheduled backup, configurable timing and retention; manual UI download, pre-migration and pre-critical DB operations. Optional password-encrypted export; external backup of persistent storage supported. Avoid secrets and personal data in CI or public repo; verify backup accessibility permissions. Retention changes and failures logged, dashboard/status reports last successful backup.
- Restore UI or CLI; validate supported versions, archive contents, integrity, size and authentication. Admin re-auth and explicit confirmation, maintenance mode, reject invalid archive; backup current state before critical change. Preserve recoverability on failure and roll back safely; no partial restore, no concurrent app writes. Audit restore, revoke stale sessions when necessary. CLI admin account/2FA recovery with operator filesystem restrictions and documented command only after implemented.
- Verify backup → restore and migration upgrade in ephemeral test DB, corruption, wrong password, missing data, old format, failed migration and interrupted jobs. Real Docker smoke required. No restore procedure or scripts are claimed available yet.

See [Docker](docker.md) and [test strategy](../testing/test-strategy.md).

## Interrupted restore (implemented behaviour)

Both the in-app restore and `cli:restore` prepare a staged copy first: sessions and setup credentials are revoked and maintenance mode is cleared before one rename makes it the live database. At any instant the live file is therefore either the complete prior database or a safe restored one.

- The in-app restore keeps the signed-in administrator's own session if the archive contains it.
- A failed restore returns `RESTORE_FAILED_ROLLED_BACK` and leaves current data in place. The pre-restore safety backup remains in the backup directory.
- A killed process can leave `.kost-restore-swap-*` or `.kost-restore-check-*` directories beside the database. They contain database copies: confirm the application starts with the expected data, then remove them.
- `cli:restore` keeps the replaced database in `.kost-restore-<id>/previous-<name>`. Remove it only after verifying the restore.
- Not covered: uploaded files are not part of in-app backup or restore, and a real process kill on deployment volumes has not been rehearsed.

## Scheduled backup (implemented behaviour)

- The API writes one backup per day after the household's scheduled local time (`backupScheduleCron`, daily form `minute hour * * *`, default 03:00). The scheduler checks every 15 minutes, so a time missed while the service was down is caught up after it starts. It needs `SCHEDULER_ENABLED=true`.
- Each backup is a `VACUUM INTO` snapshot that is verified (header, integrity, migrations, checksum) before it is recorded, with a copy of the uploads in `<file>.uploads/` beside it.
- Retention (`backupRetentionDays`, default 30) removes only backups the job wrote itself, only after a new one succeeded, and never the newest intact one. Manual and pre-migration backups are not removed.
- A failure is recorded as a failed `backup` job, notifies administrators once per day and is retried at the next check. Administrators see the last successful backup in the system status.
- **Not encrypted:** the job holds no password. Restrict access to the backup volume.
- **Not covered:** an off-host copy, and the encryption key and deployment configuration, which the operator must keep separately. Restoring through the application restores the database only; copy the matching `<file>.uploads/` folder into the upload directory yourself.

