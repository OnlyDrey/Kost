# Changelog

## 3.0.0-alpha.1 — not released

First version of the independent v3 rewrite: household expenses and income, allocation between members, settlements and contributions, loans, credit cards and private debts, subscriptions, reports, encrypted backups and restore, two-factor sign-in, Norwegian Bokmål and English.

### Changed during release hardening

- A two-factor code is accepted only once. Signing in again within the same half minute needs the next code.
- Muted text and avatar initials are slightly darker, and a chosen accent colour is darkened where needed for readable contrast. The default green is unchanged.
- The container image holds only production packages.
- Old upgrade and restore copies are removed after 30 days by default (`RECOVERY_RETENTION_DAYS`); the newest verified copy of each kind is kept.

### Upgrade notes

- Database migrations run at container start, after a pre-migration recovery set is written to the backup volume. New installations encrypt backups and need `BACKUP_ENCRYPTION_KEY`.
- Returning to an earlier image needs that recovery set; see [rolling back](docs/deployment/docker.md#rolling-back-a-container-upgrade).

### Known limitations

- Not yet accepted on a physical iPhone, behind the real reverse proxy, with a screen reader or on a Portainer host.
- Independent security review is outstanding.
- ARM64 is not built or verified.
- One server process per database; no offline financial writes.
