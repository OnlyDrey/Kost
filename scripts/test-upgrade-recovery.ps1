<#
.SYNOPSIS
  Isolated synthetic verification suite for Kost v3.0.0 automated local upgrade, backup-list & rollback.
  Never touches the owner's actual .env, database, or running Kost instance.
#>
$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$ScriptPath = Join-Path $RepoRoot "scripts\kost-local.ps1"
$ApiDir = Join-Path $RepoRoot "app\apps\api"
$PrismaBin = Join-Path $ApiDir "node_modules\.bin\prisma.cmd"

$TestRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("kost-upgrade-synth-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
$SynthData = Join-Path $TestRoot "data"
$SynthUploads = Join-Path $SynthData "uploads"
$SynthBackups = Join-Path $SynthData "backups"
# Named as in a real installation: an older server refuses to serve from a folder that starts with a dot.
$SynthRuntime = Join-Path $TestRoot ".kost-runtime"
$SynthDb = Join-Path $SynthData "kost-synth.db"
$SynthApiEnv = Join-Path $TestRoot "api.env"
$SynthWebEnv = Join-Path $TestRoot "web.env.local"
$RollbackWt = Join-Path $TestRoot "wt-rollback"
$CreatedRollbackBranches = @()

$TestApiPort = 3191
$TestWebPort = 5191

function Assert-True([bool]$Cond, [string]$Message) {
  if (-not $Cond) {
    throw "ASSERTION FAILED: $Message"
  }
  Write-Host "  [PASS] $Message" -ForegroundColor Green
}

# The running installation listens on this machine only, runs no development server, and hands out
# nothing but the built web app: marked files are placed where an attacker would look for them.
function Test-ProductionServer([string]$Who, [switch]$OlderVersion) {
  $addresses = @(Get-NetTCPConnection -LocalPort $TestWebPort -State Listen | ForEach-Object { $_.LocalAddress } | Select-Object -Unique)
  Assert-True ($addresses.Count -eq 1 -and $addresses[0] -eq "127.0.0.1") "$Who listens on 127.0.0.1 only"
  Assert-True ($null -eq (Get-NetTCPConnection -LocalPort $TestApiPort -State Listen -ErrorAction SilentlyContinue)) "$Who opens no second port"
  $servers = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match "vite" -and $_.CommandLine -match "$TestWebPort" })
  Assert-True ($servers.Count -eq 0) "$Who runs no development server"
  $page = Invoke-WebRequest "http://127.0.0.1:$TestWebPort/" -UseBasicParsing
  # The older version has neither a build ID nor a page policy, and answers unknown addresses with its page.
  Assert-True ($page.Content -match '<div id="root"') "$Who serves the built app"
  if (-not $OlderVersion) {
    Assert-True ($page.Content -match "kost-build-id" -and $page.Headers["Content-Security-Policy"] -match "default-src 'self'") "$Who has a build ID and a content security policy"
  }

  $canary = "SYNTHETIC-CANARY-" + [guid]::NewGuid().ToString("N")
  $marked = @((Join-Path $SynthData "canary.db"), (Join-Path $SynthBackups "canary-set\config\api.env"), (Join-Path $SynthUploads "canary.png"), (Join-Path $SynthRuntime "canary.json"))
  $probes = @("/api/docs", "/api/openapi.json", "/.env", "/package.json", "/@fs/$($ApiDir -replace '\\', '/')/package.json", "/src/main.tsx", "/@vite/client")
  foreach ($file in $marked) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $file) -Force | Out-Null
    [System.IO.File]::WriteAllText($file, $canary)
    $forward = $file -replace '\\', '/'
    $relative = $forward.Substring($TestRoot.Length + 1)
    $probes += @("/@fs/$forward", "/@fs/$forward`?raw", "/@fs/$forward`?import&raw", "/@fs/$forward`?url", "/$forward", "/..%2f..%2f$relative", "/..%5c..%5c$($relative -replace '/', '%5c')", "/%2e%2e/%2e%2e/$relative", "/$relative")
  }
  $leaks = @()
  foreach ($probe in $probes) {
    $request = [System.Net.WebRequest]::Create("http://127.0.0.1:$TestWebPort$probe")
    try {
      $response = $request.GetResponse()
      $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
      $body = $reader.ReadToEnd()
      if ($body -match $canary -or -not $OlderVersion) { $leaks += "$probe answered $([int]$response.StatusCode)$(if ($body -match $canary) { ' WITH THE FILE' })" }
      $response.Close()
    } catch [System.Net.WebException] {
      if ([int]$_.Exception.Response.StatusCode -ne 404) { $leaks += "$probe answered $([int]$_.Exception.Response.StatusCode)" }
    }
  }
  foreach ($file in $marked) { Remove-Item -LiteralPath $file -Force }
  Remove-Item -LiteralPath (Join-Path $SynthBackups "canary-set") -Recurse -Force
  Assert-True ($leaks.Count -eq 0) "$Who gives nothing away on $($probes.Count) requests for files outside the web app $($leaks -join '; ')"
}

function Invoke-ScriptCapture([string[]]$ArgsList) {
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $ScriptPath @ArgsList 2>&1
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEap
  }
  return [PSCustomObject]@{ ExitCode = $code; Output = ($out -join "`n") }
}

function Seed-PreUpgradeDb([string]$TargetDb) {
  $preDir = Join-Path $TestRoot ("pre-prisma-" + [guid]::NewGuid().ToString("N").Substring(0, 6))
  $preMig = Join-Path $preDir "migrations"
  New-Item -ItemType Directory -Path $preMig -Force | Out-Null
  Copy-Item (Join-Path $ApiDir "prisma\migrations\migration_lock.toml") (Join-Path $preMig "migration_lock.toml")
  foreach ($m in @("20261221120000_init", "20261221150000_pd_owner_decisions", "20261221223000_setup_activation")) {
    Copy-Item (Join-Path $ApiDir "prisma\migrations\$m") (Join-Path $preMig $m) -Recurse
  }
  Copy-Item (Join-Path $ApiDir "prisma\schema.prisma") (Join-Path $preDir "schema.prisma")
  $savedDb = $env:DATABASE_URL
  $env:DATABASE_URL = "file:" + ($TargetDb -replace '\\', '/')
  try {
    & $PrismaBin migrate deploy --schema (Join-Path $preDir "schema.prisma") | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Failed to deploy pre-upgrade migrations to $TargetDb" }
  } finally {
    $env:DATABASE_URL = $savedDb
  }
}

# Records the security migrations change: a permission nobody gave, a lock in force and an open reset link.
function Add-PreUpgradeRecords([string]$TargetDb) {
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $sql = @"
INSERT INTO households (id, name, updated_at) VALUES ('h', 'Synthetic', $now);
INSERT INTO installation_state (id, household_id, initialized_at) VALUES ('singleton', 'h', $now);
INSERT INTO household_settings (id, household_id, setup_completed_at, updated_at) VALUES ('s', 'h', $now, $now);
INSERT INTO roles (id, household_id, key, name, is_system, updated_at) VALUES ('r', 'h', 'member', 'Member', 1, $now);
INSERT INTO role_grants (id, role_id, module, action, scope_type, effect) VALUES ('g', 'r', 'allocation_rules', 'write', 'GROUP', 'ALLOW');
INSERT INTO participants (id, household_id, display_name, updated_at) VALUES ('p', 'h', 'Synthetic', $now);
INSERT INTO users (id, participant_id, username, username_norm, password_hash, failed_login_count, locked_until, updated_at) VALUES ('u', 'p', 'synthetic', 'synthetic', 'none', 5, $($now + 86400000), $now);
INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at) VALUES ('t', 'u', 'synthetic', $($now + 86400000), $now);
INSERT INTO participants (id, household_id, display_name, updated_at) VALUES ('q', 'h', 'Synthetic two', $now);
INSERT INTO financial_groups (id, household_id, name, description, type, updated_at) VALUES ('f', 'h', 'Synthetic', '', 'SHARED', $now);
INSERT INTO periods (id, household_id, period_key, status, updated_at) VALUES ('m', 'h', '2026-12', 'OPEN', $now);
INSERT INTO coverage_attributions (id, household_id, group_id, period_id, period_key, covered_by_participant_id, covered_for_participant_id, amount_minor, created_by_user_id, created_at) VALUES ('c', 'h', 'f', 'm', '2026-12', 'p', 'q', 5000, 'u', $now);
INSERT INTO temporary_admin_access (id, household_id, admin_user_id, target_participant_id, reason, expires_at, created_at) VALUES ('a', 'h', 'u', 'q', 'Synthetic', $($now + 86400000), $now);
"@
  $savedDb = $env:DATABASE_URL
  $env:DATABASE_URL = "file:" + ($TargetDb -replace '\\', '/')
  try {
    $sql | & $PrismaBin db execute --stdin --schema (Join-Path $ApiDir "prisma\schema.prisma") | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Failed to add synthetic records" }
  } finally {
    $env:DATABASE_URL = $savedDb
  }
}

function Get-SynthCount([string]$Sql) {
  $reader = Join-Path $TestRoot "count.cjs"
  if (-not (Test-Path -LiteralPath $reader)) {
    [System.IO.File]::WriteAllText($reader, "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.env.KOST_CHECK_DB, { readOnly: true }); console.log(db.prepare(process.env.KOST_CHECK_SQL).all().length);")
  }
  $env:KOST_CHECK_DB = $SynthDb
  $env:KOST_CHECK_SQL = $Sql
  try { return [int](& node --no-warnings $reader) } finally { Remove-Item Env:KOST_CHECK_DB, Env:KOST_CHECK_SQL }
}

try {
  New-Item -ItemType Directory -Path $SynthUploads, $SynthBackups, $SynthRuntime -Force | Out-Null
  Set-Content -Path (Join-Path $SynthUploads "avatar-test.txt") -Value "synthetic-upload-content" -Encoding UTF8

  Seed-PreUpgradeDb $SynthDb
  Add-PreUpgradeRecords $SynthDb

  $dbUrlForward = "file:" + ($SynthDb -replace '\\', '/')
  $encKey = "5e" * 32
  @"
NODE_ENV=development
PORT=$TestApiPort
HOST=127.0.0.1
DATABASE_URL="$dbUrlForward"
DATA_DIR="$($SynthData -replace '\\', '/')"
BACKUP_DIR="$($SynthBackups -replace '\\', '/')"
UPLOAD_DIR="$($SynthUploads -replace '\\', '/')"
APP_ENCRYPTION_KEY="$encKey"
KOST_SETUP_MODE="interactive"
CORS_ORIGINS="http://localhost:$TestWebPort"
COOKIE_SECURE=false
COOKIE_SAME_SITE="lax"
TRUST_PROXY=true
LOG_LEVEL="info"
SCHEDULER_ENABLED=false
"@ | Set-Content -Path $SynthApiEnv -Encoding UTF8
  @"
VITE_KOST_API_MODE=real
VITE_KOST_API_BASE_URL=/api/v1
"@ | Set-Content -Path $SynthWebEnv -Encoding UTF8

  $commonArgs = @{
    ApiPort           = $TestApiPort
    WebPort           = $TestWebPort
    DatabaseUrl       = $dbUrlForward
    RuntimeDirPath    = $SynthRuntime
    BackupDirOverride = $SynthBackups
    ApiEnvOverride    = $SynthApiEnv
    WebEnvOverride    = $SynthWebEnv
  }

  # 1. Dry-run upgrade (zero changes)
  Write-Host "`n[1/8] Testing upgrade -DryRun..." -ForegroundColor Cyan
  $preHash = (Get-FileHash -Path $SynthDb -Algorithm SHA256).Hash
  & $ScriptPath upgrade -DryRun @commonArgs
  Assert-True ($LASTEXITCODE -eq 0) "upgrade -DryRun exited 0"
  Assert-True (((Get-FileHash -Path $SynthDb -Algorithm SHA256).Hash) -eq $preHash) "upgrade -DryRun did not modify DB"
  Assert-True ((Get-ChildItem $SynthBackups -Directory -ErrorAction SilentlyContinue | Measure-Object).Count -eq 0) "upgrade -DryRun created zero backups"

  # 2. Full successful upgrade (ce95478 schema -> c4df78f schema + live start + health/ready/proxy)
  Write-Host "`n[2/8] Testing full upgrade + live startup + backup-list + NTFS ACLs..." -ForegroundColor Cyan
  & $ScriptPath upgrade -SkipGenerate @commonArgs
  Assert-True ($LASTEXITCODE -eq 0) "Full upgrade succeeded and started Kost on isolated ports $TestApiPort/$TestWebPort"

  $h = Invoke-RestMethod "http://127.0.0.1:$TestWebPort/api/v1/health"
  $r = Invoke-RestMethod "http://127.0.0.1:$TestWebPort/api/v1/ready"
  Assert-True ($h.status -eq "ok" -and $r.status -eq "ready" -and $r.database -eq "ok") "Health and readiness verified OK"
  Test-ProductionServer "The upgraded installation"
  Assert-True ((Get-SynthCount "SELECT id FROM role_grants WHERE module='allocation_rules'") -eq 0) "Belonging to a group no longer allows changing shared rules"
  Assert-True ((Get-SynthCount "SELECT key FROM auth_throttles WHERE key='account:u' AND blocked_until > $([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())") -eq 1) "A lock in force survives the upgrade"
  Assert-True ((Get-SynthCount "SELECT id FROM password_reset_tokens WHERE used_at IS NULL") -eq 0) "Reset links from before the upgrade have ended"
  Assert-True ((Get-SynthCount "SELECT id FROM cover_proposals") -eq 0 -and (Get-SynthCount "SELECT name FROM pragma_table_info('expenses') WHERE name IN ('original_period_key','allocation_basis')") -eq 2) "The tables for proposed covers and recovered bills are in place"

  Assert-True ((Get-SynthCount "SELECT id FROM coverage_attributions WHERE id='c' AND amount_minor=5000") -eq 1 -and (Get-SynthCount "SELECT name FROM pragma_table_info('cover_proposals') WHERE name='reverses_cover_id'") -eq 1) "A cover from before stands, and taking one back has its place for both confirmations"
  Assert-True ((Get-SynthCount "SELECT id FROM temporary_admin_access WHERE revoked_at IS NULL") -eq 0 -and (Get-SynthCount "SELECT id FROM temporary_admin_access WHERE id='a' AND ended_reason='POLICY_CHANGED' AND reason='Synthetic'") -eq 1) "Temporary access from before the upgrade has ended, and its record stands"
  Assert-True ((Get-SynthCount "SELECT id FROM participants") -eq 2 -and (Get-SynthCount "SELECT id FROM participants WHERE never_had_account=1") -eq 0) "Nobody without a known history counts as never having had an account"
  Assert-True ((Get-SynthCount "SELECT name FROM pragma_table_info('password_reset_tokens') WHERE name IN ('opens_at','code_expires_at')") -eq 0 -and (Get-SynthCount "SELECT name FROM pragma_table_info('password_reset_tokens') WHERE name='from_server'") -eq 1) "The waiting period of account recovery is gone"

  # The running services write their logs through the log runner.
  $tracked = Get-Content -LiteralPath (Join-Path $SynthRuntime "state.json") -Raw | ConvertFrom-Json
  $trackedCommand = (Get-CimInstance Win32_Process -Filter "ProcessId=$($tracked.backend.pid)").CommandLine
  Assert-True ($trackedCommand -match "log-runner\.mjs") "The tracked backend process is the log runner"
  Assert-True ((Get-Item -LiteralPath (Join-Path $SynthRuntime "backend.stdout.log")).Length -gt 0) "The backend's output reaches its log"
  Assert-True ((Get-Item -LiteralPath (Join-Path $SynthRuntime "backend.runner.stderr.log")).Length -eq 0) "The log runner reported no error"

  $allowed = @("S-1-5-18", [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
  $readers = @((Get-Acl (Join-Path $SynthRuntime "backend.stdout.log")).Access |
    ForEach-Object { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } |
    Where-Object { $allowed -notcontains $_ })
  Assert-True ((Get-Acl $SynthRuntime).AreAccessRulesProtected -and $readers.Count -eq 0) "Only the installing account and the system can read the logs"

  # Check backup-list & NTFS ACLs
  $listOut = (& $ScriptPath backup-list @commonArgs 6>&1) -join "`n"
  Assert-True ($LASTEXITCODE -eq 0 -and $listOut -match "VERIFIED") "backup-list reports VERIFIED backup"
  $bundleDir = (Get-ChildItem $SynthBackups -Directory -Filter "upgrade-*" | Sort-Object Name -Descending | Select-Object -First 1).FullName
  $backupId = Split-Path -Leaf $bundleDir
  $acl = Get-Acl $bundleDir
  Assert-True ($acl.AreAccessRulesProtected) "Backup directory disables broad inherited NTFS permissions"

  # Retention (PD-20) must accept the set exactly as this script wrote it, or nothing would ever expire.
  $hold = Join-Path $SynthBackups ".recovery-operation"
  Assert-True (-not (Test-Path -LiteralPath $hold)) "A successful upgrade leaves no retention hold"
  $retentionDir = Join-Path $TestRoot "retention-check"
  New-Item -ItemType Directory -Path $retentionDir -Force | Out-Null
  Copy-Item -LiteralPath $bundleDir -Destination $retentionDir -Recurse
  $olderId = "upgrade-20000101-000000-0000"
  $olderDir = Join-Path $retentionDir $olderId
  Copy-Item -LiteralPath $bundleDir -Destination $olderDir -Recurse
  $olderManifest = Join-Path $olderDir "manifest.json"
  $m = Get-Content -LiteralPath $olderManifest -Raw -Encoding UTF8 | ConvertFrom-Json
  $m.backupId = $olderId
  $m.createdAtUtc = "2000-01-01T00:00:00Z"
  [System.IO.File]::WriteAllText($olderManifest, ($m | ConvertTo-Json -Depth 6))
  $checkScript = Join-Path $TestRoot "retention-check.cts"
  $modulePath = (Join-Path $ApiDir "src\modules\data\recovery-retention") -replace '\\', '/'
  [System.IO.File]::WriteAllText($checkScript, "import { pruneRecoveryCopies } from '$modulePath';`nconsole.log(JSON.stringify(pruneRecoveryCopies({ backupDir: process.env.KOST_CHECK_DIR!, databaseFile: null, retentionDays: 30, now: new Date(Date.now() + 40 * 864e5) })));`n")
  $env:KOST_CHECK_DIR = $retentionDir
  Push-Location $ApiDir
  try {
    $checkOut = (& (Join-Path $ApiDir "node_modules\.bin\tsx.cmd") $checkScript) -join "`n"
  } finally {
    Pop-Location
    Remove-Item Env:KOST_CHECK_DIR
  }
  Assert-True ($checkOut -match [regex]::Escape("`"removed`":[`"$olderId`"]") -and (Test-Path -LiteralPath (Join-Path $retentionDir $backupId))) "Retention removes an expired older set and keeps the newest verified one (result: $checkOut)"

  # Stop synthetic instance cleanly
  & $ScriptPath stop @commonArgs
  Assert-True ($LASTEXITCODE -eq 0) "Synthetic upgraded instance stopped cleanly"

  # A setting that production needs is checked before anything is stopped or built.
  $noOrigins = Join-Path $TestRoot "no-origins.env"
  [System.IO.File]::WriteAllText($noOrigins, ((Get-Content -LiteralPath $SynthApiEnv | Where-Object { $_ -notmatch "^CORS_ORIGINS" }) -join "`r`n"))
  $rCfg = Invoke-ScriptCapture @("start", "-WebPort", "$TestWebPort", "-DatabaseUrl", $dbUrlForward, "-RuntimeDirPath", $SynthRuntime, "-ApiEnvOverride", $noOrigins)
  Assert-True ($rCfg.ExitCode -ne 0 -and $rCfg.Output -match "CORS_ORIGINS is missing" -and $rCfg.Output -notmatch "Building") "Start refuses incomplete production settings before doing anything"

  # 3. Failed backup scenario (corrupt source DB -> aborts cleanly before migrate/start)
  Write-Host "`n[3/8] Testing failed backup scenario..." -ForegroundColor Cyan
  $badDb = Join-Path $TestRoot "corrupt-source.db"
  Set-Content -Path $badDb -Value "corrupt-not-sqlite" -Encoding ASCII
  $r3 = Invoke-ScriptCapture @(
    "upgrade", "-SkipGenerate", "-NoStart",
    "-ApiPort", "$TestApiPort", "-WebPort", "$TestWebPort",
    "-DatabaseUrl", ("file:" + ($badDb -replace '\\', '/')),
    "-RuntimeDirPath", $SynthRuntime, "-BackupDirOverride", $SynthBackups,
    "-ApiEnvOverride", $SynthApiEnv, "-WebEnvOverride", $SynthWebEnv
  )
  Assert-True ($r3.ExitCode -ne 0) "Upgrade aborted cleanly on corrupt source DB"

  # 4. Failed migration scenario (pre-existing conflicting column -> backup preserved, migration fails, app NOT started!)
  Write-Host "`n[4/8] Testing failed migration scenario (never starts app)..." -ForegroundColor Cyan
  $failMigDb = Join-Path $TestRoot "fail-mig.db"
  Seed-PreUpgradeDb $failMigDb
  # Inject duplicate column first_name so 20261223070000 ALTER TABLE fails cleanly
  $savedDb = $env:DATABASE_URL
  $env:DATABASE_URL = "file:" + ($failMigDb -replace '\\', '/')
  try {
    'ALTER TABLE "participants" ADD COLUMN "first_name" TEXT NOT NULL DEFAULT '''';' | & $PrismaBin db execute --stdin --schema (Join-Path $ApiDir "prisma\schema.prisma") | Out-Null
  } finally {
    $env:DATABASE_URL = $savedDb
  }
  $r4 = Invoke-ScriptCapture @(
    "upgrade", "-SkipGenerate",
    "-ApiPort", "$TestApiPort", "-WebPort", "$TestWebPort",
    "-DatabaseUrl", ("file:" + ($failMigDb -replace '\\', '/')),
    "-RuntimeDirPath", $SynthRuntime, "-BackupDirOverride", $SynthBackups,
    "-ApiEnvOverride", $SynthApiEnv, "-WebEnvOverride", $SynthWebEnv
  )
  Assert-True ($r4.ExitCode -ne 0 -and $r4.Output -match "Application was NOT started") "Upgrade aborted on failed migration with clear recovery instructions"
  $portStillClosed = ($null -eq (Get-NetTCPConnection -LocalPort $TestApiPort -State Listen -ErrorAction SilentlyContinue))
  Assert-True $portStillClosed "Application was NEVER started after failed migration"
  Assert-True (Test-Path -LiteralPath $hold) "An interrupted upgrade leaves the retention hold in place"

  # 5. Failed startup scenario (port conflict on TestApiPort -> upgrade aborts & preserves backup)
  Write-Host "`n[5/8] Testing failed startup (port conflict)..." -ForegroundColor Cyan
  $blocker = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $TestApiPort)
  $blocker.Start()
  try {
    $r5 = Invoke-ScriptCapture @(
      "upgrade", "-SkipGenerate",
      "-ApiPort", "$TestApiPort", "-WebPort", "$TestWebPort",
      "-DatabaseUrl", $dbUrlForward,
      "-RuntimeDirPath", $SynthRuntime, "-BackupDirOverride", $SynthBackups,
      "-ApiEnvOverride", $SynthApiEnv, "-WebEnvOverride", $SynthWebEnv
    )
    Assert-True ($r5.ExitCode -ne 0) "Upgrade aborted cleanly when startup port is occupied"
  } finally {
    $blocker.Stop()
  }

  # 6. Invalid backup checksum scenario (tampered backup strictly rejected before modifying active DB)
  Write-Host "`n[6/8] Testing invalid backup checksum rejection..." -ForegroundColor Cyan
  $tamperDir = Join-Path $SynthBackups "upgrade-tampered-test"
  Copy-Item -Path $bundleDir -Destination $tamperDir -Recurse -Force
  $tamperManifestPath = Join-Path $tamperDir "manifest.json"
  $tm = Get-Content $tamperManifestPath -Raw | ConvertFrom-Json
  $tm.backupId = "upgrade-tampered-test"
  $tm | ConvertTo-Json -Depth 6 | Set-Content -Path $tamperManifestPath -Encoding UTF8
  Add-Content -Path (Join-Path $tamperDir "kost-vacuum.sqlite") -Value "TAMPER"
  $dbHashBeforeTamperRollback = (Get-FileHash -Path $SynthDb -Algorithm SHA256).Hash
  $r6 = Invoke-ScriptCapture @(
    "rollback", "-BackupId", "upgrade-tampered-test", "-ConfirmRollback",
    "-RollbackWorktree", $RollbackWt, "-NoStart",
    "-ApiPort", "$TestApiPort", "-WebPort", "$TestWebPort",
    "-DatabaseUrl", $dbUrlForward,
    "-RuntimeDirPath", $SynthRuntime, "-BackupDirOverride", $SynthBackups,
    "-ApiEnvOverride", $SynthApiEnv, "-WebEnvOverride", $SynthWebEnv
  )
  Assert-True ($r6.ExitCode -ne 0 -and $r6.Output -match "checksum mismatch") "Rollback rejected tampered backup checksum"
  Assert-True (((Get-FileHash -Path $SynthDb -Algorithm SHA256).Hash) -eq $dbHashBeforeTamperRollback) "Active DB remained untouched after checksum rejection"

  # 7. Existing invalid rollback worktree rejection + valid worktree rollback + worktree reuse!
  Write-Host "`n[7/8] Testing rollback worktree validation, full recovery & worktree reuse..." -ForegroundColor Cyan
  $badWt = Join-Path $TestRoot "not-a-worktree"
  New-Item -ItemType Directory -Path $badWt -Force | Out-Null
  $r7bad = Invoke-ScriptCapture @(
    "rollback", "-BackupId", $backupId, "-ConfirmRollback",
    "-RollbackWorktree", $badWt, "-NoStart",
    "-ApiPort", "$TestApiPort", "-WebPort", "$TestWebPort",
    "-DatabaseUrl", $dbUrlForward,
    "-RuntimeDirPath", $SynthRuntime, "-BackupDirOverride", $SynthBackups,
    "-ApiEnvOverride", $SynthApiEnv, "-WebEnvOverride", $SynthWebEnv
  )
  Assert-True ($r7bad.ExitCode -ne 0 -and $r7bad.Output -match "NOT a registered Git worktree") "Rollback refused invalid non-worktree existing directory"

  # Now perform real rollback using verified backup (creates validated worktree at 600d23f, preserves failed DB, restores 3-migration DB, generates client & boots!)
  # Do not capture a live startup through a child PowerShell pipe: the two
  # long-lived servers inherit its handles and prevent end-of-stream on Windows.
  & $ScriptPath rollback -BackupId $backupId -ConfirmRollback -RollbackWorktree $RollbackWt @commonArgs
  Assert-True ($LASTEXITCODE -eq 0) "Rollback succeeded non-destructively using validated Git worktree and started 600d23f"
  $rbHealth = Invoke-RestMethod "http://127.0.0.1:$TestWebPort/api/v1/health"
  $rbReady = Invoke-RestMethod "http://127.0.0.1:$TestWebPort/api/v1/ready"
  Assert-True ($rbHealth.status -eq "ok" -and $rbReady.status -eq "ready" -and $rbReady.database -eq "ok") "Rolled-back 600d23f instance passes health and readiness checks"
  Test-ProductionServer "The rolled-back older version" -OlderVersion
  Assert-True ((Get-SynthCount "SELECT id FROM users WHERE failed_login_count=5 AND locked_until IS NOT NULL") -eq 1 -and (Get-SynthCount "SELECT name FROM sqlite_master WHERE name='auth_throttles'") -eq 0) "The rolled-back database has its own columns and records again"
  Assert-True ((Get-SynthCount "SELECT id FROM coverage_attributions WHERE id='c' AND amount_minor=5000") -eq 1 -and (Get-SynthCount "SELECT name FROM sqlite_master WHERE name='cover_proposals'") -eq 0) "The cover is as it was before the upgrade"
  Assert-True ((Get-SynthCount "SELECT id FROM temporary_admin_access WHERE id='a' AND revoked_at IS NULL") -eq 1 -and (Get-SynthCount "SELECT name FROM pragma_table_info('participants') WHERE name='never_had_account'") -eq 0) "The older version has its temporary access back as it was"
  $failedCopies = @(Get-ChildItem $SynthBackups -Directory -Filter "failed-upgrade-*")
  Assert-True ($failedCopies.Count -ge 1) "Failed upgraded database was preserved in failed-upgrade-* before restore"
  Assert-True (-not (Test-Path -LiteralPath $hold)) "A completed rollback removes the retention hold"
  $wtHead = (& git -C $RollbackWt rev-parse --short HEAD).Trim()
  Assert-True ($wtHead -eq "600d23f") "Rollback worktree checked out exact compatible commit 600d23f (HEAD on v3.0.0 untouched)"
  $wtBranch = (& git -C $RollbackWt rev-parse --abbrev-ref HEAD).Trim()
  if ($wtBranch -and $wtBranch.StartsWith("rollback/")) { $CreatedRollbackBranches += $wtBranch }

  # Stop rolled-back instance cleanly, then verify second rollback reuses the validated existing worktree!
  & $ScriptPath stop -RuntimeDirPath $SynthRuntime
  Assert-True ($LASTEXITCODE -eq 0) "Rolled-back instance stopped cleanly"
  $r7reuse = Invoke-ScriptCapture @(
    "rollback", "-BackupId", $backupId, "-ConfirmRollback",
    "-RollbackWorktree", $RollbackWt, "-SkipGenerate", "-NoStart",
    "-ApiPort", "$TestApiPort", "-WebPort", "$TestWebPort",
    "-DatabaseUrl", $dbUrlForward,
    "-RuntimeDirPath", $SynthRuntime, "-BackupDirOverride", $SynthBackups,
    "-ApiEnvOverride", $SynthApiEnv, "-WebEnvOverride", $SynthWebEnv
  )
  Assert-True ($r7reuse.ExitCode -eq 0 -and $r7reuse.Output -match "Reusing validated rollback worktree") "Rollback safely reused existing validated clean rollback worktree"

  # 8. A recovery folder whose access cannot be restricted gets no unencrypted copy.
  Write-Host "`n[8/8] Testing upgrade refusal when the recovery folder cannot be protected..." -ForegroundColor Cyan
  $openDir = Join-Path $TestRoot "unprotectable-backups"
  New-Item -ItemType Directory -Path $openDir -Force | Out-Null
  # "Owner rights" limited to Modify takes away the right to change permissions, including on new subfolders.
  $rules = New-Object System.Security.AccessControl.DirectorySecurity
  $rules.SetAccessRuleProtection($true, $false)
  foreach ($sid in @([System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value, "S-1-3-4")) {
    $rules.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule(
      (New-Object System.Security.Principal.SecurityIdentifier($sid)), "Modify", "ContainerInherit,ObjectInherit", "None", "Allow")))
  }
  [System.IO.Directory]::SetAccessControl($openDir, $rules)
  $openDb = Join-Path $TestRoot "unprotectable.db"
  Seed-PreUpgradeDb $openDb
  $openHash = (Get-FileHash -Path $openDb -Algorithm SHA256).Hash
  $r8 = Invoke-ScriptCapture @(
    "upgrade", "-SkipGenerate", "-NoStart",
    "-ApiPort", "$TestApiPort", "-WebPort", "$TestWebPort",
    "-DatabaseUrl", ("file:" + ($openDb -replace '\\', '/')),
    "-RuntimeDirPath", $SynthRuntime, "-BackupDirOverride", $openDir,
    "-ApiEnvOverride", $SynthApiEnv, "-WebEnvOverride", $SynthWebEnv
  )
  Assert-True ($r8.ExitCode -ne 0 -and $r8.Output -match "could not be restricted") "Upgrade aborted when the recovery folder cannot be protected"
  Assert-True (@(Get-ChildItem -LiteralPath $openDir -Recurse -Force).Count -eq 0) "No database, configuration or upload copy was written"
  Assert-True (((Get-FileHash -Path $openDb -Algorithm SHA256).Hash) -eq $openHash) "The database was not migrated"

  Write-Host "`nALL 8 SYNTHETIC UPGRADE & ROLLBACK SCENARIOS PASSED!" -ForegroundColor Green
} finally {
  $ErrorActionPreference = "Continue"
  # Clean up synthetic instance, worktree, branch & temp directory (never touches main v3.0.0 or owner's DB)
  & $ScriptPath stop -RuntimeDirPath $SynthRuntime 2>&1 | Out-Null
  if (Test-Path $TestRoot) {
    $resolved = (Resolve-Path -LiteralPath $TestRoot).Path
    if ((Split-Path -Parent $resolved) -ne [IO.Path]::GetTempPath().TrimEnd('\') -or (Split-Path -Leaf $resolved) -notmatch '^kost-upgrade-synth-[0-9a-f]{8}$') {throw "Unexpected test directory"}
    if (Test-Path -LiteralPath $RollbackWt) {
      $owned = (Resolve-Path -LiteralPath $RollbackWt).Path
      if ($owned -ne (Join-Path $resolved 'wt-rollback')) {throw "Unexpected rollback path"}
      # Also when a check failed before the branch was noted above.
      $leftBranch = "$(& git -C $owned rev-parse --abbrev-ref HEAD 2>$null)".Trim()
      if ($leftBranch.StartsWith("rollback/")) { $CreatedRollbackBranches += $leftBranch }
      & git -c core.longpaths=true worktree remove --force $owned
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
  Push-Location $RepoRoot
  try {
    foreach ($br in ($CreatedRollbackBranches | Select-Object -Unique)) {
      & git branch -D $br 2>&1 | Out-Null
    }
  } finally {
    Pop-Location
  }
}
