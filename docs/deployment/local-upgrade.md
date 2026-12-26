# Upgrading a local Windows installation

For the operator of an installation run with `scripts\kost-local.ps1`. Run every command in Windows PowerShell 5.1 from the repository root. Nothing here has been run against a household installation; the upgrade and rollback steps are exercised against synthetic data by `scripts\test-upgrade-recovery.ps1`.

**Until you have upgraded, do not restart the backend on its own.** The code in the working copy expects new database columns. A frontend dev server running from this folder already serves the new screens, which an old backend refuses.

## What changes

| | Before | After |
|---|---|---|
| Database migrations | ends at `20261223070000_participant_names_role_pending_notifications` | adds `20261226000000_payment_accounting_period` and `20261226010000_backup_encryption_setting` |
| Dependencies | earlier lock file | changed; install again |
| Backup encryption | none | available, off until you turn it on |
| Debts between people | dropped out of view after a month closed | read from all records; see [after the upgrade](#after-the-upgrade) |

The "before" column is what an installation from 23 December 2026 has. The dry run in step 3 shows what yours actually has.

## 1. Stop the application

```powershell
git log -1 --oneline
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 stop
Get-NetTCPConnection -State Listen -LocalPort 3001,5173 -ErrorAction SilentlyContinue
```

The script no longer has a built-in external host name. If you reach Kost through your own domain, keep its `https` address in `CORS_ORIGINS`, or set `KOST_EXTERNAL_DOMAIN`.

`stop` ends only the processes the script started. If you started the backend or frontend yourself, press Ctrl+C in those windows. The last command must print nothing.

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

## 5. Check earlier automatic loan payments

Before this version, an automatic installment payment was recorded without reducing the loan. This read-only check lists affected records on the recovery copy:

```powershell
$backupId = '<backup ID from step 4>'
$copy = (Resolve-Path ".\app\apps\api\data\backups\$backupId\kost-vacuum.sqlite").Path
Set-Location .\app
pnpm.cmd --silent --filter '@kost/api' cli:verify-db --file $copy --financial
Set-Location ..
```

If `BACKUP_DIR` in your configuration points elsewhere, use the `Backup path` printed in step 4. `unpostedAutoInstallments` above 0 means `affectedAutoPayments` lists payment, loan and month. Nothing is repaired automatically; compare each with the lender's statement and record a reconciliation for the loan where the balance is wrong.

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

## 7. Start and check

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 start
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 status
Invoke-RestMethod http://127.0.0.1:3001/api/v1/ready
```

Reload open browser tabs with Ctrl+F5 and sign in. The app refuses to load if the backend and frontend versions do not fit each other. Compare a closed month, the open month, loan balances and a few uploads with what you saw before.

## After the upgrade

- A debt that was never recorded as settled appears again in the open month. If money was in fact handed over, record a settlement for it.
- A payment corrected earlier now also counts in what its bill shows as paid.
- A bill in a closed month can be paid from its detail view; it is booked in the open month.

## Rollback

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 backup-list
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 rollback -BackupId '<backup ID>' -ConfirmRollback
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 status
```

Rollback copies the current database, configuration and uploads to a `failed-upgrade-*` folder first, then restores the recovery set, keeping your current backup keys. Because the restored database is older than the code, it creates a `Kost-rollback-<commit>` folder beside the repository and runs the application from there; this working copy is left as it is. **Anything entered after the upgrade is no longer in the live database.**

## Recovery copies

`upgrade-*` folders (one per upgrade) and `failed-upgrade-*` folders (one per rollback) each hold an **unencrypted** database, configuration and uploads.

- **Access.** Each folder stops inheriting permissions and allows only your Windows account and SYSTEM; an administrator of the computer can still take ownership. A rollback only warns if it cannot restrict its `failed-upgrade-*` folder, so that recovery is not blocked: read its output.
- **Retention.** Nothing removes these folders. The scheduled backup retention deletes only files it wrote itself. Keep the newest set until you have accepted the upgrade and a later backup exists; after 30 days, remove what you no longer need.
- **Cleanup.** List them, then remove one folder at a time by its exact name. Removal cannot be undone.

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

## Containers

Docker and Portainer installations migrate at startup after writing a verified recovery set; see [Docker](docker.md). `CORS_ORIGINS` must name the address you open, and new installations need `BACKUP_ENCRYPTION_KEY`. No container upgrade has been run yet.

Container `pre-migration-*` sets are directories only the container user can open. They are encrypted when backup encryption is on, and they are not removed automatically either.
