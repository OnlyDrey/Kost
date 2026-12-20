# Backup and restore (target)

- Consistent SQLite backup using appropriate database backup mechanism and integrity validation; include uploaded assets and required application state/config and authentication secrets securely. Do not copy live database files blindly.
- Daily scheduled backup, configurable timing and retention; manual UI download, pre-migration and pre-critical DB operations. Optional password-encrypted export; external backup of persistent storage supported. Avoid secrets and personal data in CI or public repo; verify backup accessibility permissions. Retention changes and failures logged, dashboard/status reports last successful backup.
- Restore UI or CLI; validate supported versions, archive contents, integrity, size and authentication. Admin re-auth and explicit confirmation, maintenance mode, reject invalid archive; backup current state before critical change. Preserve recoverability on failure and roll back safely; no partial restore, no concurrent app writes. Audit restore, revoke stale sessions when necessary. CLI admin account/2FA recovery with operator filesystem restrictions and documented command only after implemented.
- Verify backup → restore and migration upgrade in ephemeral test DB, corruption, wrong password, missing data, old format, failed migration and interrupted jobs. Real Docker smoke required. No restore procedure or scripts are claimed available yet.

See [Docker](docker.md) and [test strategy](../testing/test-strategy.md).
