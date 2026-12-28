# Upgrading a local Windows installation

For the operator of an installation run with `scripts\kost-local.ps1`. Run every command in Windows PowerShell 5.1 from the repository root. Nothing here has been run against a household installation; the upgrade and rollback steps are exercised against synthetic data by `scripts\test-upgrade-recovery.ps1`.

**Close outside access first.** Versions before this one ran the web app with a development server that is not meant to be reachable by others. If yours could be reached through a reverse proxy or from other machines, take that route offline now, and open it again only after the checks in [running Kost safely on Windows](windows-production.md#check-the-result).

**Until you have upgraded, do not restart Kost.** The code in the working copy expects new database columns.

## What changes

| | Before | After |
|---|---|---|
| Database migrations | ends at `20261223070000_participant_names_role_pending_notifications` | [eleven more](#the-new-migrations) |
| Forgotten password | an administrator chose a new one | the person chooses it with a one-time code; see [account recovery](../backend/security-and-threat-model.md#account-recovery) |
| Shared allocation rules | every member of a group could change them | needs a permission given for it |
| Covers between two other people | counted at once | count when both have confirmed |
| Taking a cover back | not possible | when both have confirmed |
| An administrator seeing somebody's private finances | reading at once, changing when anybody else approved; salaries of people without an account always | when that person [approves it](../backend/access-rules.md#temporary-access). For somebody who never had an account, with a reason and an end |
| Dependencies | earlier lock file | changed; install again |
| Backup encryption | none | available, off until you turn it on |
| Two-factor codes | a code could be used again while it was valid | each code signs in once |
| Web server | a development server on port 5173 and the API on 3001 | one production server on port 5173; nothing on 3001 |
| Who can reach it | every machine on the network | this machine only, unless `KOST_WEB_HOST` says otherwise |
| Debts between people | dropped out of view after a month closed | read from all records; see [after the upgrade](#after-the-upgrade) |

The "before" column is what an installation from 23 December 2026 has. The dry run in step 3 shows what yours actually has.

### The new migrations

All run in order in step 4, after the recovery set is written. None changes an amount, a share, a payment or a closed month.

| Migration | What it does to existing records |
|---|---|
| `20261226000000_payment_accounting_period` | Adds an empty field for the month a payment is booked in; empty means the month of its bill |
| `20261226010000_backup_encryption_setting` | Adds the setting, off |
| `20261226020000_totp_last_used_step` | Adds an empty field |
| `20261228100000_allocation_rule_permission` | **Removes** the right to change allocation rules from the built-in Member role. Roles you made and grants to one person stay |
| `20261228110000_auth_throttles` | Moves failed sign-ins and locks in force to a table of their own, then drops the two old columns |
| `20261228120000_account_recovery` | **Ends** password-reset links that are still open. Activation links stay |
| `20261228130000_cover_proposals` | Adds an empty table. Covers already recorded stay as they are |
| `20261228140000_recovered_bills` | Adds two empty fields for bills recorded later than their month |
| `20261228150000_independent_recovery` | **Ends** account recoveries that are still open, drops the two fields of the earlier waiting period and adds a mark for recoveries made on the server. Passwords, two-factor secrets and recovery codes stay |
| `20261228160000_cover_reversals` | Adds an empty field to the table of proposed covers. Covers, and covers already taken back, stay as they are |
| `20261228170000_owner_approved_access` | **Ends** all temporary access to private finances, also what somebody approved, since the records do not show that the approval meets the new rule. The records stay, and each ending is in the history. Marks who is known never to have had an account: only people without one whose history starts with their registration, names no account, and was never replaced by a restore. For everybody else without an account, nobody can open their finances until they get one |

The migrations cannot be undone one by one. Going back means [rollback](#rollback) to the recovery set, which has the old database. An older version cannot read the upgraded database, because it expects the dropped columns.

## Check a fresh copy first

Optional, and worth doing: it shows what the integrity check finds before anything is changed. An existing backup may be old, so make a new copy. **Never copy the database file in Explorer or with `Copy-Item` while Kost runs**: the latest changes are in a file beside it, and the copy can be incomplete or damaged. The command below lets SQLite write one consistent copy, checks it, and leaves the database as it is. Kost may run meanwhile.

`Active DB` is the path that `upgrade -DryRun` prints. Run this in the folder that holds the new version, after its [dependencies](#2-install-dependencies) are installed:

```powershell
$database = '<Active DB>'
$work = "$env:USERPROFILE\Kost-check-$(Get-Date -Format yyyyMMdd-HHmmss)"
if (-not (Test-Path -LiteralPath $database -PathType Leaf)) { throw 'No such database. Copy the path from Active DB.' }
New-Item -ItemType Directory -Path $work | Out-Null
icacls $work /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'The folder could not be restricted to you. Stop here.' }
$copy = "$work\kost-copy.sqlite"
Push-Location .\app
$env:DATABASE_URL = 'file:' + ($database -replace '\\', '/')
try {
  pnpm.cmd --silent --filter '@kost/api' cli:backup --out $copy --database-only --plaintext --verify
  $made = $LASTEXITCODE
} finally { Remove-Item Env:DATABASE_URL }
if ($made -ne 0) { Pop-Location; throw 'No verified copy was made. Do not use what is in the folder.' }
pnpm.cmd --silent --filter '@kost/api' cli:verify-db --file $copy --financial
pnpm.cmd --silent --filter '@kost/api' cli:verify-db --file $copy --financial --details | Out-File "$work\details.json" -Encoding utf8
Pop-Location
```

It works if the first line says `Backup created`. The rest is explained in [step 5](#5-check-earlier-bills-and-loans). The upgrade makes its own recovery set later; this copy does not replace it.

**The folder holds your whole household, unencrypted.** Keep it off cloud sync and shared drives, and delete it when you have read the answer:

```powershell
Remove-Item -LiteralPath $work -Recurse -Force
Test-Path -LiteralPath $work
```

The last line must print `False`. Deleting does not erase the blocks on the disk. Only disk encryption such as BitLocker protects against somebody who gets hold of the disk.

## 1. Stop the application

```powershell
git log -1 --oneline
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 stop
Get-NetTCPConnection -State Listen -LocalPort 3001,5173 -ErrorAction SilentlyContinue
```

`stop` ends only the processes the script started. If you started the backend or frontend yourself, press Ctrl+C in those windows. The last command must print nothing.

Then check the settings in `app\apps\api\.env` against [the table](windows-production.md#settings). `CORS_ORIGINS` must hold every address you open Kost from. If your reverse proxy runs on another machine, add `KOST_WEB_HOST` and set `TRUST_PROXY` to the proxy's address; otherwise set `TRUST_PROXY=loopback`. The upgrade checks the required settings before it changes anything.

## 2. Install dependencies

```powershell
Set-Location .\app
pnpm.cmd install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw 'Install failed.' }
pnpm.cmd --filter '@kost/api' db:generate
if ($LASTEXITCODE -ne 0) { throw 'Client generation failed. Is the backend still running?' }
Set-Location ..
```

## 3. Dry run

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 upgrade -DryRun
```

It changes nothing. Continue only if `Active DB` is your database, `Pending migrations` matches the table above, and `Rollback commit` differs from `Current HEAD`.

## 4. Upgrade, without starting

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 upgrade -NoStart
if ($LASTEXITCODE -ne 0) { throw 'Upgrade failed. Do not start; see Rollback.' }
```

This writes a verified recovery set (database, configuration and uploads), then migrates. Note the backup ID it prints. The set is **not encrypted** and holds your configuration, including `APP_ENCRYPTION_KEY`; see [recovery copies](#recovery-copies). It does not include `BACKUP_ENCRYPTION_KEY`. If the folder cannot be restricted to you, the upgrade stops before copying anything.

## 5. Check earlier bills and loans

Earlier versions could leave out bills, plan loans wrongly and record automatic loan payments without reducing the debt. This check reads the recovery copy and changes nothing:

```powershell
$backupId = '<backup ID from step 4>'
$copy = (Resolve-Path ".\app\apps\api\data\backups\$backupId\kost-vacuum.sqlite").Path
Set-Location .\app
pnpm.cmd --silent --filter '@kost/api' cli:verify-db --file $copy --financial
Set-Location ..
```

If `BACKUP_DIR` in your configuration points elsewhere, use the `Backup path` printed in step 4.

The answer holds only counts, no names or amounts:

- `violations`: the records contradict each other, or a bill that should exist does not.
- `warnings`: figures that are probably wrong.
- `review`: the records alone cannot decide; a person has to look.

Add `--details` after `--financial` to see which month, loan or template each count is about, with the expected amount. That output is private: keep it on your machine.

The commands are the same as before, but this version checks more: covers, repayments, corrections and the statements of closed months. A copy that had no violations earlier can therefore show some now. [What each count proves, and what it cannot tell](../development/financial-verification.md).

Nothing is repaired automatically. For a loan, compare with the lender's statement and record a reconciliation where the balance is wrong.

Also confirm that this copy could be restored by the new version, which accepts only the schema its own migrations make:

```powershell
Set-Location .\app
pnpm.cmd --silent --filter '@kost/api' cli:verify-db --file $copy --restorable
if ($LASTEXITCODE -ne 0) { Write-Warning 'This database would be refused by a restore. Keep the recovery set and report the message.' }
Set-Location ..
```

A refusal means the database differs from what Kost creates, for example through a change made by hand. The application runs, but its backups could not be restored by upload or by ID until that is resolved.

## 6. Backups

The scheduled backup runs daily at 03:00 household time and keeps 30 days, while the application is running with `SCHEDULER_ENABLED=true`:

```powershell
Select-String -LiteralPath .\app\apps\api\.env -Pattern '^(SCHEDULER_ENABLED|BACKUP_DIR)='
```

To encrypt backups (recommended), add a key now. The command does nothing if one is already set:

```powershell
$envFile = '.\app\apps\api\.env'
if (-not (Select-String -LiteralPath $envFile -Pattern '^BACKUP_ENCRYPTION_KEY=' -Quiet)) {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes); $rng.Dispose()
  $key = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
  Add-Content -LiteralPath $envFile -Encoding UTF8 -Value "`r`nBACKUP_ENCRYPTION_KEY=`"$key`""
  Write-Host "Save this key in a password manager, away from the backups: $key"
  Remove-Variable key, bytes
}
```

Then, after step 7, turn encryption on under Settings, System. See [keys and recovery](backup-and-restore.md#encryption-and-keys-implemented-behaviour).

**If others could reach the earlier version,** replace the keys now, before you start: `.\scripts\kost-local.ps1 rotate-keys`. Everyone then changes password and sets up two-factor sign-in again while outside access is still closed ([how and why](backup-and-restore.md#encryption-and-keys-implemented-behaviour), [checking who has](windows-production.md#see-who-has-signed-in)).

## 7. Start and check

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 start
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 status
Invoke-RestMethod http://127.0.0.1:5173/api/v1/ready
```

`start` builds the web app first, which takes about a minute. If you set `KOST_WEB_HOST`, use that address in the last command. Complete the [checks](windows-production.md#check-the-result) before you open the reverse proxy again.

Reload open browser tabs with Ctrl+F5 and sign in. The app refuses to load if the backend and frontend versions do not fit each other. Compare a closed month, the open month, loan balances and a few uploads with what you saw before.

## After the upgrade

- Members can no longer change shared allocation rules. Give the right to those who should have it under Settings, Household and access ([who may](../backend/access-rules.md#changing-how-costs-are-shared)).
- Password-reset links made before the upgrade no longer work. Start a recovery instead.
- **Everyone must make new recovery codes** on the profile page, with or without two-factor sign-in. Codes from before the upgrade no longer recover an account, and an account without codes or two-factor sign-in cannot be recovered in the app ([why](../backend/security-and-threat-model.md#account-recovery)). The overview reminds each person until it is done.
- A restore in the app keeps the present passwords, codes, roles and access, and refuses a backup that lacks an account in use ([accounts and restores](backup-and-restore.md#accounts-and-restores)). A file sent to the app must be sealed or signed with a key of this server; others take `cli:restore`.
- **Only encrypted backups can be downloaded.** Until you turn encryption on (step 6), copies for another device must be fetched from the backup folder on the server. Earlier unencrypted backups stay there, unchanged ([what can be downloaded](backup-and-restore.md#what-can-be-downloaded-implemented-behaviour)).
- Private shares from somebody whose account is deactivated count for nothing, and end for good when the account is activated again. The app has no page for these shares yet; the [access report](windows-production.md#see-who-has-signed-in) lists them under `grants` ([what ends with an account](../backend/access-rules.md#when-an-account-is-closed)).
- An activation link lasts 72 hours at most. One made to last longer by an earlier version keeps its time: replace it. [How to deliver a link](../backend/security-and-threat-model.md#activation-links).
- Waits after failed sign-ins now last through a restart. Restarting Kost no longer lets somebody in sooner; a completed recovery does.
- A cover that a third person records, and taking any cover back, waits under Settlements until both people have confirmed it. So does a cover against an existing debt between the two. Closing a month warns about those still waiting.
- A missed bill is shared as its own month would have shared it. When the records cannot tell, you are asked for the shares ([rules](../requirements/business-rules.md#the-shares-of-a-missed-bill)).
- Backups are checked more strictly and signed. A `.kostset` downloaded from an earlier development build restores only with `cli:restore --accept-unauthenticated`, and one whose images are gone only with `--database-only` ([backup and restore](backup-and-restore.md#what-proves-a-backup-unchanged-implemented-behaviour)).
- Saving your own name from two places now shows a conflict in the second instead of overwriting the first.
- `BACKUP_UPLOAD_LIMIT` (default `250mb`) may be set in `apps/api/.env`; nothing needs to change.
- A debt that was never recorded as settled appears again in the open month. If money was in fact handed over, record a settlement for it.
- A payment corrected earlier now also counts in what its bill shows as paid.
- A bill in a closed month can be paid from its detail view; it is booked in the open month.
- A two-factor code works once. To sign in again within half a minute, wait for the next code.
- Some accent colours look slightly darker in the light theme, for readable text. The default colour is unchanged.

## Rollback

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 backup-list
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 rollback -BackupId '<backup ID>' -ConfirmRollback
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 status
```

Rollback copies the current database, configuration and uploads to a `failed-upgrade-*` folder first, then restores the recovery set, keeping your current backup keys. Because the restored database is older than the code, it creates a `Kost-rollback-<commit>` folder beside the repository and runs the application from there; this working copy is left as it is. The older version listens on this machine only: **do not open it to others**, because it lacks security fixes. Private shares, roles and links that ended after the upgrade count again there, and backups can be downloaded readable: let nobody but yourself use it. **Anything entered after the upgrade is no longer in the live database.**

## Recovery copies

`upgrade-*` folders (one per upgrade) and `failed-upgrade-*` folders (one per rollback) each hold an **unencrypted** database, configuration and uploads.

- **Access.** Each folder stops inheriting permissions and allows only your Windows account and SYSTEM; an administrator of the computer can still take ownership. A rollback only warns if it cannot restrict its `failed-upgrade-*` folder, so that recovery is not blocked: read its output.
- **Retention.** The running application removes old copies after 30 days (below). The newest verified copy of each kind stays at any age.
- **Manual cleanup.** To remove a copy sooner, list them, then remove one folder at a time by its exact name. Removal cannot be undone.

```powershell
$backups = (Resolve-Path ".\app\apps\api\data\backups").Path
Get-ChildItem -LiteralPath $backups -Directory |
  Where-Object Name -match '^(upgrade|failed-upgrade)-' |
  Select-Object Name, CreationTime
```

```powershell
$name = '<folder name from the list>'
if ($name -notmatch '^(failed-)?upgrade-\d{8}-\d{6}-[0-9a-f]{4}$') { throw 'Type the exact folder name.' }
Remove-Item -LiteralPath (Join-Path $backups $name) -Recurse -Force
```

If `BACKUP_DIR` points elsewhere, use that folder. It must be on an NTFS volume.

### Automatic cleanup

Set `RECOVERY_RETENTION_DAYS` in `apps/api/.env` (containers: the stack or Compose environment) and restart. The default is `30`; `0` keeps everything. The cleanup runs with the scheduled jobs, so it needs `SCHEDULER_ENABLED=true` and a running application.

| Folder | Written by | Counts as verified when |
|---|---|---|
| `upgrade-*` | local upgrade | the manifest and every checksum in it match, as for a rollback |
| `failed-upgrade-*` | local rollback | it holds a SQLite database |
| `pre-migration-*`, `.staging-*` | container startup | the database matches the manifest checksum (`.staging-*` is an unfinished set and never does) |
| `.kost-restore-<id>` beside the database | `cli:restore` | it holds the replaced SQLite database |

A folder is removed only when it is older than the period **and** older than the newest verified copy of its kind. So:

- the newest verified copy stays, and so does anything newer than it, including an unfinished or damaged one;
- if no copy of a kind verifies, none of that kind is removed;
- a folder with any other content, a link or junction, a `.kost-restore-swap-*` folder (left by a restore that could not undo itself) and every file in the backup directory are left alone.

**Unfinished operations.** Before it migrates or restores, the tool writes `.recovery-operation` in the backup directory and removes it on success. While that file exists nothing is removed. If an upgrade or rollback stopped and you have since resolved it, check that the application shows the expected data, then delete the file. You can also create it yourself to hold the cleanup.

**Failures.** A folder that cannot be removed is reported by name in the server log and in the system status as a failed `recovery-retention` job, and is tried again at the next run. File permissions are not changed.

Existing copies are covered too: 30 days after they were made, older ones are removed once you run this version.

## Containers

Docker and Portainer installations migrate at startup after writing a verified recovery set; see [Docker](docker.md). `CORS_ORIGINS` must name the address you open, and new installations need `BACKUP_ENCRYPTION_KEY`. No container upgrade has been run yet.

Container `pre-migration-*` sets are directories only the container user can open. They are encrypted when backup encryption is on, and they [expire](#automatic-cleanup) in the same way.
