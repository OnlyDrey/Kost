# Backup and restore (target)

- Consistent SQLite backup using appropriate database backup mechanism and integrity validation; include uploaded assets and required application state/config and authentication secrets securely. Do not copy live database files blindly.
- Daily scheduled backup, configurable timing and retention; manual UI download, pre-migration and pre-critical DB operations. Optional encryption; external backup of persistent storage supported. Avoid secrets and personal data in CI or public repo; verify backup accessibility permissions. Retention changes and failures logged, dashboard/status reports last successful backup.
- Restore UI or CLI; validate supported versions, archive contents, integrity, size and authentication. Admin re-auth and explicit confirmation, maintenance mode, reject invalid archive; backup current state before critical change. Preserve recoverability on failure and roll back safely; no partial restore, no concurrent app writes. Audit restore, revoke stale sessions when necessary. CLI admin account/2FA recovery with operator filesystem restrictions and documented command only after implemented.
- Verify backup → restore and migration upgrade in ephemeral test DB, corruption, wrong password, missing data, old format, failed migration and interrupted jobs. Real Docker smoke required. What is implemented is described below.

See [Docker](docker.md) and [test strategy](../testing/test-strategy.md).

## What a backup holds (implemented behaviour)

Every ordinary backup holds the database and the uploaded images: manual (in the app and `cli:backup`), scheduled, and the safety copy taken before a restore.

- On the server it is the database file, `<file>.uploads/` with the images, and `<file>.uploads.sha256.json`, a signed manifest of all of them. Database and images are sealed the same way: with the backup key, with the password of a password backup (`cli:backup --password`), or not at all. A database-only copy (`cli:backup --database-only`, and the upgrade recovery sets) is the database file alone.
- A download is one file when the backup has images: `<file>.kostset`, holding the manifest, the database and the images as they are kept on the server, so an encrypted backup stays encrypted. A backup without images downloads as the database file alone. [Only encrypted ones can be downloaded](#what-can-be-downloaded-implemented-behaviour).
- Each backup carries its own copy of the images, so the backup volume grows with them. Manual and pre-restore backups are not removed automatically.
- Backups made before this hold what they held then: scheduled ones their `.uploads/` folder, manual and pre-restore ones the database only. They restore as before.
- Not part of a backup: the deployment configuration and keys, which the operator keeps separately.
- Upgrade recovery copies (`kost-local.ps1 upgrade`, the container's pre-migration set) are separate. They keep their own database and `uploads` copy and follow [their own retention](local-upgrade.md#automatic-cleanup).

## What can be downloaded (implemented behaviour)

Two questions are kept apart (`PD-IPA-22` to `PD-IPA-24`): how a backup is stored on the server, and whether Kost hands it out.

- **Download:** only a backup whose database and every saved image are sealed with a key the server holds, now or as a previous key. Kost opens every part each time to find out. The setting, the file name and the record are not trusted.
- **Everything else stays on the server** and answers `BACKUP_SERVER_ONLY`: unencrypted files, files sealed with a password, and sets where one part is readable. The attempt is in the security events. The app marks them "on the server only".
- **Turning encryption off** never makes a file downloadable. New backups are then stored readable on the server, and only whoever runs it can fetch them.
- **Earlier unencrypted backups** are left as they are, with their usual retention. They can still be restored in the app by choosing them from the list. Kost does not convert them. To have a copy that can be downloaded, turn encryption on and make a new backup.
- **Password-protected copies** are made with `cli:backup --password` on the server. The app no longer makes them, because the administrator who chose the password could open the file.

| Need | Way |
|---|---|
| An encrypted copy on another device | Download it in Kost (through the API; the app has no button for it yet), or copy the file and its `.uploads` folder from the server |
| A readable copy | `cli:backup --plaintext` or `cli:decrypt-backup`, on the server |
| An earlier unencrypted backup | Copy it from the backup folder on the server |

An administrator who also has the server's key can open what they download. The key is therefore for whoever runs the server only ([administrator and server operator](../backend/security-and-threat-model.md#administrator-and-server-operator)).

## What proves a backup unchanged (implemented behaviour)

The manifest names every part in order with its size and checksum, and carries an HMAC-SHA256 made with the password of a password backup, otherwise with `BACKUP_ENCRYPTION_KEY`, otherwise (encryption off and no backup key) with `APP_ENCRYPTION_KEY`. A part that is missing, replaced, moved or added is refused, whether the set is restored from the server or from a file. The manifest is not encrypted: it shows sizes, checksums and the server's own file names, nothing from the household.

- **Another installation.** A `.kostset` can only be proven with the key that signed it. Set the same keys on the new server. Without them it answers `BACKUP_KEY_UNKNOWN` for a backup key, or `BACKUP_UNAUTHENTICATED` for the application key; `cli:restore --accept-unauthenticated` restores it anyway, on your judgement. A manifest that can be checked and does not match is never accepted.
- **Saved images lost on the server.** A restore refuses a backup whose manifest lists images that are gone. `cli:restore --database-only` restores the data without them.
- **A database file on its own** (no `.kostset`) is proven by its seal when encrypted. An unencrypted one cannot be proven unchanged. It is accepted from the backup folder on the server and by `cli:restore`, but not when it is [sent to the app](#restoring-from-an-uploaded-file-implemented-behaviour).
- **Earlier backups.** Sets on the server from before signed manifests are checked against their checksums only and restore as before; downloading an encrypted one signs it as it is then. The unsigned `.kostset` of development builds before this one restores only with `cli:restore --accept-unauthenticated`.

## What a restore accepts (implemented behaviour)

A database offered for restore is treated as untrusted, whether it came from the backup directory or was uploaded. Before any of its rows are used, and before anything is changed, both the in-app restore and `cli:restore` require that:

- its migration history is an unbroken run of the migrations this version ships, each finished once and with the checksum of the shipped file;
- its tables, columns, constraints and indexes are exactly what those migrations produce, with no view, trigger, virtual table or anything else added, removed or redefined;
- SQLite's integrity and reference checks pass.

A file that fails is refused and the installation is left as it was. The in-app restore additionally requires the same migrations as installed, as does `cli:restore` over an existing database. Onto an empty volume, `cli:restore` also takes a backup from an earlier version, which the next start upgrades.

A database changed by hand, for example by adding an index or running `ANALYZE`, is refused too.

## Interrupted restore (implemented behaviour)

Both the in-app restore and `cli:restore` prepare a staged copy first: sessions and setup credentials are revoked and maintenance mode is cleared before one rename makes it the live database. At any instant the live file is therefore either the complete prior database or a safe restored one.

- The in-app restore keeps the signed-in administrator's own session if the archive contains the account.
- A failed restore returns `RESTORE_FAILED_ROLLED_BACK` and leaves current data in place. The pre-restore safety backup remains in the backup directory.
- A killed process can leave `.kost-restore-swap-*` or `.kost-restore-check-*` directories beside the database. They contain database copies: confirm the application starts with the expected data, then remove them. They are never removed automatically.
- `.kost-restore-upload-*` and `.kost-restore-incoming-*` hold only the uploaded file and readable copies of it. They are removed when the restore ends, however it ends, and after a killed process when the application next starts.
- `cli:restore` keeps the replaced database in `.kost-restore-<id>/previous-<name>`. Remove it only after verifying the restore. Older ones expire under [recovery copy retention](local-upgrade.md#automatic-cleanup); the newest stays.
- Images saved with a backup are restored with it, both in the app and by `cli:restore`, from `<file>.uploads/` or from a downloaded `.kostset` file. Before anything changes, the files are checked against their checksums and every sealed file is opened; a missing, changed or unopenable file refuses the restore. To restore the data of a backup on the server anyway, move its `.uploads` folder away first. Sets written before the checksum file have none to check. Files that are missing or differ are put back, and nothing is removed.
- The restore reports how many images the restored data names that exist neither in the backup nor on the server (`uploads.missing` from the API, a warning from the command line, and in the security event). It does not refuse for this: a missing picture should not block the recovery of financial data.
- `cli:restore` restores files only when `UPLOAD_DIR` is set in the environment (it is in the container image). It never takes it from a local `.env`.

## Accounts and restores

An administrator can restore a file they have changed themselves, so an in-app restore takes the household's data from the file but not the means to sign in (PD-IPA-15):

- Every account in use keeps the password, status, two-factor secret and recovery codes it has now. An older backup therefore no longer brings back an old password or a used code, or opens a closed account.
- Open recovery links in the file end. Only the session that started the restore goes on.
- An account that only the file knows, for example one that has been deleted since, comes back closed.
- A file that lacks an account in use, or ties it to another person, is refused with `RESTORE_ACCOUNTS_DIFFER`. This also happens with an honest backup from before a member got an account. A file that would leave nobody with the administrator role able to sign in, which can happen on a new installation, is refused with `RESTORE_WITHOUT_ADMIN`. Nothing changes in either case.
- On a new installation, where only the person who set it up has an account, the accounts come from the file. That is how a household is moved or rebuilt.

### Access and restores

An older backup does not know what has ended since. Who may see and do what is therefore decided by the installation as it is now, read from its own database, which no file can replace (`PD-IPA-26`):

| | Restore in the app | `cli:restore` over an existing database |
|---|---|---|
| Roles, grants, members of shared groups | as they are now; a grant only the file knows is ended | as in the file |
| Private shares | open only if open now, and the owner's account is in use | the same |
| Temporary access | ended | ended |
| Requests that wait for an answer | cancelled; ask again | the same |
| Activation links, invitations, recovery links | ended; make new ones | the same |
| History of access and accounts, security events | that of now is kept and joined with the file's | that of the file |

- On another installation, such as a new server, every private share ends, since nothing there shows that it is still wanted. The owners share again.
- The household's figures are those of the backup. A record that has been moved to a private group since is back where it was, and is then seen by the members of that group.
- Going back to a recovery set with `kost-local.ps1 rollback` is not a restore: it puts the old database back whole, with the access of that time, under the older version. See [after a rollback](local-upgrade.md#rollback).
- What the installation has now is only as right as it was before this version. Look through it once after the upgrade, with the [access report](windows-production.md#see-who-has-signed-in).

Temporary access to private finances always ends at a restore, in the app and with `cli:restore`. A file cannot make somebody a person who [never had an account](../backend/access-rules.md#temporary-access): the installation being replaced must know it too. After a restore to a new server that is therefore true of nobody, and people without an account need one before their private finances can be opened.

`cli:restore` takes the accounts as they are in the file, since it is run by somebody who already controls the database. It ends all sessions and open recovery links. Use it for a backup that the app refuses. After such a restore the passwords and codes are those from when the backup was made, so everybody should check that they can sign in and make new codes.

## Restoring from an uploaded file (implemented behaviour)

`POST /api/v1/backups/restore/upload` takes `multipart/form-data` with the file in `backup` and `confirmRestore=true`. It needs an administrator who has recently confirmed their password. There is no screen for it in the app yet.

A sent file is accepted only when a key of this server proves it: a file sealed with the backup key, or a `.kostset` signed with the backup or application key, also an unencrypted one downloaded from an earlier version. Anything an administrator could have put together, that is a plain database file or anything sealed or signed with a password, answers `BACKUP_NOT_FROM_SERVER` and is in the security events. Whoever runs the server restores those with `cli:restore`.

- The file is written to the data volume as it arrives and is never held in memory whole.
- `BACKUP_UPLOAD_LIMIT` (default `250mb`) is its largest size. Ordinary requests keep `JSON_BODY_LIMIT` (default 2 MB), which also bounds the older `archiveBase64` form of `/backups/restore`.
- A reverse proxy in front of Kost has its own body limit; raise it to match.
- Leave free space on the data volume of about three times the file while it restores: the upload, its readable copy and the safety backup.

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
| `cli:backup --password` | Sealed with the password (`KOSTENC1`), whatever the setting. Stays [on the server](#what-can-be-downloaded-implemented-behaviour). |
| Off | New files are readable to whoever reaches the backup folder. They cannot be downloaded in Kost. Earlier files are not changed. |

Turning encryption off needs an administrator, a recent password confirmation and an explicit acknowledgement, and is audited. The app never shows the key itself, and cannot set, replace or export it. A restore keeps the current setting, not the one stored in the restored data.

**Key setup.** `BACKUP_ENCRYPTION_KEY` is 64 hex characters, different from `APP_ENCRYPTION_KEY`, supplied through the environment (`apps/api/.env` locally, the stack or Compose environment in containers). `kost-local.ps1 init-env` generates one for a new local installation. To make one in Windows PowerShell 5.1:

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
```

**Keep a copy of the key away from the backups**, for example in a password manager. Kost never writes it into a backup, a log or the backup directory, and there is no way to open a sealed backup without it. The system page shows a short key ID so you can tell which key a server holds.

**Rotation.** Set the new key in `BACKUP_ENCRYPTION_KEY`, move the old one to `BACKUP_ENCRYPTION_PREVIOUS_KEYS` (comma separated) and restart. New backups use the new key and earlier files stay readable. They are not re-encrypted: remove an old key only when no backup sealed with it is still needed. If a key may have leaked, treat every backup it sealed as readable and delete the copies you control.

**Changing the application key too.** `APP_ENCRYPTION_KEY` seals two-factor secrets and signs backups made without a backup key. Its old values go in `APP_ENCRYPTION_PREVIOUS_KEYS`, which keeps two-factor sign-in and older backup signatures working.

- **Windows:** stop Kost, then run `.\scripts\kost-local.ps1 rotate-keys` (add `-DryRun` first to see which keys it would replace). It replaces the application key, and the backup key where there is one, in the settings file; keeps the old ones as previous keys; seals the two-factor secrets with the new key; and ends every session and unused invitation or password link. If the database step fails, sign-in still works and the command can be run again.
- **Containers:** set the new key and add the old one to `APP_ENCRYPTION_PREVIOUS_KEYS` in the stack or Compose environment, redeploy, then run `kost reseal-secrets` in the container.
- A secret that somebody has already read stays known to them. After a possible disclosure each member must also change password and set up two-factor sign-in again, which gives new recovery codes.
- A rollback to a copy from before the change brings back the old key, and the sessions of that time. The command warns; rotate again before Kost can be reached from outside.
- Keep the old application key as a previous key while a backup without a backup key, or a database from before the change, may still be restored.

**Recovery on a new server.** The operator moves two things, kept and sent apart from each other: the encrypted backup, and the keys. Install the same application version, set both keys (`APP_ENCRYPTION_KEY` for two-factor secrets, the backup key for the files), stop the application, then from `app/`:

```powershell
$env:DATABASE_URL = 'file:C:/path/to/kost.db'
$env:UPLOAD_DIR = 'C:/path/to/uploads'
pnpm.cmd --filter '@kost/api' cli:restore --confirm-stopped --file 'C:\path\to\kost-backup-....sqlite.kostenc.kostset'
```

To look inside without restoring, `cli:decrypt-backup --in <file.kostset> --out <new folder>` writes `database.sqlite` and `uploads/` as readable copies.

In a container the same tools are `node dist/cli/restore.js` and `node dist/cli/decrypt-backup.js`. Restore needs an archive with the same database migrations as the installed version, so a backup from before an upgrade is restored with the earlier version and then upgraded.

**Failed sign-ins.** Restoring over an existing database keeps the [waits after failed sign-ins](../backend/security-and-threat-model.md#failed-sign-ins) that apply at the time. A restore to a new server starts without them, so do it before the server can be reached from outside.

**Not encrypted:** the live database and upload directory, the local upgrade recovery sets written by `kost-local.ps1 upgrade` (they stay beside the live database, hold no backup key, and [expire](local-upgrade.md#automatic-cleanup) after 30 days except the newest), JSON exports, and anything written with `cli:backup --plaintext`.

**Interrupted writes.** A backup appears under its final name only when complete and, if sealed, read back successfully. A killed process can leave `*.partial` files or a `.kost-backup-staging-*` directory (a plaintext copy) beside the database; the next backup removes those older than an hour.
