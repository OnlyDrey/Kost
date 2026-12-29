<#
.SYNOPSIS
  Unified local lifecycle and operations helper for Kost v3.0.0 (Windows PowerShell 5.1 compatible).

.DESCRIPTION
  Manages the full local Kost v3.0.0 stack from C:\Git\Kost without
  requiring administrator privileges or multiple manually opened terminals:
    - start          : Validate settings/DB/port, build the API and the web app, and run them as one production server on port 5173 (this machine only unless KOST_WEB_HOST says otherwise)
    - setup-code     : Generate a temporary single-use 6-digit first-run activation code via the shared Kost CLI
    - rotate-keys    : With Kost stopped: replace the application key and the backup key, keep the old ones for reading, and end all sessions
    - stop           : Gracefully stop the managed server (never kills unrelated processes)
    - restart        : Check the settings, then stop and start the server
    - status         : Show the managed PID, address, and live health/readiness checks
    - logs           : Show backend and/or frontend log output
    - start-mock     : DEVELOPMENT: isolated mock frontend on 127.0.0.1:5173 (no backend/DB required)
    - init-env       : Create apps\api\.env (UTF-8 without BOM) and apps\web\.env.local if absent (never overwrites)
    - migrate        : Run Prisma generate + migrate deploy (non-destructive)
    - start-api      : DEVELOPMENT: backend in foreground watch mode (tsc + node --watch)
    - start-web-real : DEVELOPMENT: Vite development server against a local backend. Never put it behind a
                       reverse proxy: a development server hands out source files to anyone who can reach it.
    - backup         : Create WAL-safe SQLite backup via CLI
    - backup-list    : List available upgrade recovery backups and verify integrity/checksums
    - upgrade        : Safe local upgrade (stop -> VACUUM INTO backup -> verify -> migrate -> start -> verify; supports -DryRun)
    - rollback       : Safe confirmed rollback from a verified backup (preserves failed DB, validates worktree if older schema)
    - test-all       : Run lint, typecheck, production builds, and full web/package/API test suites

.EXAMPLE
  .\scripts\kost-local.ps1 start
  .\scripts\kost-local.ps1 status
  .\scripts\kost-local.ps1 upgrade -DryRun
  .\scripts\kost-local.ps1 upgrade
  .\scripts\kost-local.ps1 backup-list
  .\scripts\kost-local.ps1 rollback
  .\scripts\kost-local.ps1 stop
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet(
    "start",
    "setup-code",
    "stop",
    "restart",
    "status",
    "logs",
    "init-env",
    "migrate",
    "migrate-local",
    "start-mock",
    "start-api",
    "start-web-real",
    "backup",
    "backup-list",
    "upgrade",
    "rollback",
    "rotate-keys",
    "test-all"
  )]
  [string]$Action = "status",

  [string]$ExternalDomain = "",
  [int]$ApiPort = 3001,
  [int]$WebPort = 5173,
  [string]$DatabaseUrl = "",

  [ValidateSet("all", "backend", "frontend")]
  [string]$Service = "all",

  [int]$Tail = 60,
  [switch]$Follow,
  [switch]$DryRun,
  [string]$SourceRoot = "",
  [string]$TargetAppRoot = "",
  [string]$RuntimeDirPath = "",
  [string]$BackupId = "",
  [switch]$ConfirmRollback,
  [string]$RollbackWorktree = "",
  [string]$BackupDirOverride = "",
  [string]$ApiEnvOverride = "",
  [string]$WebEnvOverride = "",
  # Address the server listens on; otherwise KOST_WEB_HOST from the settings, otherwise 127.0.0.1.
  [string]$BindHost = "",
  # Runs the application code of another checkout (used by rollback) with this script's safe start.
  [string]$AppRootOverride = "",
  [switch]$SkipGenerate,
  [switch]$NoStart
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$AppRoot = if ($AppRootOverride) { (Resolve-Path -LiteralPath $AppRootOverride).Path } else { Join-Path $RepoRoot "app" }
$ApiDir = Join-Path $AppRoot "apps\api"
$WebDir = Join-Path $AppRoot "apps\web"
$DataDir = Join-Path $ApiDir "data"
$ApiEnvPath = if ($ApiEnvOverride) { $ApiEnvOverride } else { Join-Path $ApiDir ".env" }
$WebEnvPath = if ($WebEnvOverride) { $WebEnvOverride } else { Join-Path $WebDir ".env.local" }
$LegacyApiEnvPath = Join-Path $RepoRoot "apps\api\.env"
$LegacyWebEnvPath = Join-Path $RepoRoot "apps\web\.env.local"
$LegacyDataDir = Join-Path $RepoRoot "apps\api\data"
$RuntimeDir = if ($RuntimeDirPath) { $RuntimeDirPath } else { Join-Path $RepoRoot ".kost-runtime" }
$StateFile = Join-Path $RuntimeDir "state.json"
$BackendOutLog = Join-Path $RuntimeDir "backend.stdout.log"
$BackendErrLog = Join-Path $RuntimeDir "backend.stderr.log"
$FrontendOutLog = Join-Path $RuntimeDir "frontend.stdout.log"
$FrontendErrLog = Join-Path $RuntimeDir "frontend.stderr.log"
# The web app this installation serves. Built at each start, apart from dist, which tests rebuild.
# An older version gets it in its own folder: its server refuses a path with a folder such as .kost-runtime.
$WebBuildDir = if ($AppRootOverride) { Join-Path $AppRoot "build-output\web" } else { Join-Path $RuntimeDir "web" }
$LogRunner = Join-Path $PSScriptRoot "log-runner.mjs"
# The log runner's own output: empty unless it fails itself; recreated at each start. Both
# streams are redirected so that a long-running server never holds the caller's console open.
$BackendRunnerOut = Join-Path $RuntimeDir "backend.runner.stdout.log"
$BackendRunnerLog = Join-Path $RuntimeDir "backend.runner.stderr.log"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Invoke-PnpmInApp {
  param([string[]]$Arguments)
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  Push-Location $AppRoot
  try {
    & pnpm @Arguments
  } finally {
    Pop-Location
    $ErrorActionPreference = $prevEap
  }
}

function Test-LegacyLocalInstallPending {
  return ((-not (Test-Path $ApiEnvPath)) -and (Test-Path $LegacyApiEnvPath))
}

function Write-Utf8NoBom([string]$Path, [string]$Content) {
  $parent = Split-Path -Parent $Path
  if ($parent -and -not (Test-Path $parent)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
  }
  [System.IO.File]::WriteAllText($Path, $Content, $Utf8NoBom)
}

function New-HexSecret([int]$Bytes = 32) {
  $buf = New-Object byte[] $Bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($buf)
  $rng.Dispose()
  return ([System.BitConverter]::ToString($buf) -replace "-", "").ToLowerInvariant()
}

function Read-DotEnvMap([string]$Path) {
  $map = @{}
  if (-not (Test-Path $Path)) { return $map }
  $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
  if ($raw.Length -gt 0 -and $raw[0] -eq [char]0xFEFF) {
    $raw = $raw.Substring(1)
  }
  foreach ($rawLine in ($raw -split "`r?`n")) {
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith("#")) { continue }
    $eq = $line.IndexOf("=")
    if ($eq -le 0) { continue }
    $k = $line.Substring(0, $eq).Trim()
    $v = $line.Substring($eq + 1).Trim()
    if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
      $v = $v.Substring(1, $v.Length - 2)
    }
    $map[$k] = $v
  }
  return $map
}

function Read-RuntimeState {
  if (-not (Test-Path $StateFile)) { return $null }
  try {
    $raw = [System.IO.File]::ReadAllText($StateFile, [System.Text.Encoding]::UTF8)
    if (-not $raw.Trim()) { return $null }
    $parsed = $raw | ConvertFrom-Json
    if ($null -eq $parsed -or -not ($parsed -is [PSCustomObject])) { return $null }
    return $parsed
  } catch {
    return $null
  }
}

function Test-RuntimeStateCorrupted {
  if (-not (Test-Path $StateFile)) { return $false }
  return ($null -eq (Read-RuntimeState))
}

function Save-RuntimeState($StateObj) {
  if (-not (Test-Path $RuntimeDir)) {
    New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null
  }
  $json = $StateObj | ConvertTo-Json -Depth 5
  Write-Utf8NoBom -Path $StateFile -Content $json
}

function Remove-RuntimeState {
  if (Test-Path $StateFile) {
    Remove-Item -Path $StateFile -Force -ErrorAction SilentlyContinue
  }
}

function Get-TrackedProcessState($Record) {
  if ($null -eq $Record -or $null -eq $Record.pid) { return "Stopped" }
  $targetPid = 0
  try {
    $targetPid = [int]$Record.pid
  } catch {
    return "Stopped"
  }
  if ($targetPid -le 0) { return "Stopped" }
  $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
  if ($null -eq $proc) { return "Stopped" }
  if ($Record.startTimeTicks) {
    $expectedTicks = [int64]0
    try { $expectedTicks = [int64]$Record.startTimeTicks } catch { return "PidReused" }
    try {
      if ($proc.StartTime.ToUniversalTime().Ticks -ne $expectedTicks) {
        return "PidReused"
      }
    } catch {
      # Reading StartTime on a process started in an elevated session throws Access Denied.
      # Never misclassify an elevated live process as stopped.
      $portOwner = $null
      if ($Record.port) {
        try { $portOwner = Get-ListeningPortOwner -Port ([int]$Record.port) } catch { $portOwner = $null }
      }
      if ($portOwner -eq $targetPid -or $proc.ProcessName -eq "node") {
        return "AccessDenied"
      }
      return "PidReused"
    }
  }
  try {
    if ($proc.HasExited) { return "Stopped" }
  } catch {
    return "AccessDenied"
  }
  return "Running"
}

function Test-TrackedProcessRunning($Record) {
  $st = Get-TrackedProcessState $Record
  return ($st -eq "Running" -or $st -eq "AccessDenied")
}

function Get-DescendantProcessIds([int]$RootPid) {
  $allProcs = @()
  try {
    $allProcs = Get-CimInstance Win32_Process -ErrorAction Stop | Select-Object ProcessId, ParentProcessId
  } catch {
    try {
      $allProcs = Get-WmiObject Win32_Process -ErrorAction SilentlyContinue | Select-Object ProcessId, ParentProcessId
    } catch {
      $allProcs = @()
    }
  }
  $childrenByParent = @{}
  foreach ($p in $allProcs) {
    $ppid = [int]$p.ParentProcessId
    if (-not $childrenByParent.ContainsKey($ppid)) {
      $childrenByParent[$ppid] = New-Object System.Collections.ArrayList
    }
    [void]$childrenByParent[$ppid].Add([int]$p.ProcessId)
  }
  $ordered = New-Object System.Collections.ArrayList
  $visited = @{}
  function Visit-Tree([int]$CurrentPid) {
    if ($visited.ContainsKey($CurrentPid)) { return }
    $visited[$CurrentPid] = $true
    if ($childrenByParent.ContainsKey($CurrentPid)) {
      foreach ($childPid in $childrenByParent[$CurrentPid]) {
        Visit-Tree $childPid
      }
    }
    [void]$ordered.Add($CurrentPid)
  }
  Visit-Tree $RootPid
  return @($ordered)
}

function Get-ListeningPortOwner([int]$Port) {
  try {
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($conns) {
      $first = $conns | Select-Object -First 1
      return [int]$first.OwningProcess
    }
  } catch {
    # Fallback below
  }
  return $null
}

function Invoke-HttpProbe([string]$Url, [int]$TimeoutSec = 3) {
  try {
    $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec $TimeoutSec -ErrorAction Stop
    $bodyObj = $null
    try { $bodyObj = $resp.Content | ConvertFrom-Json } catch { $bodyObj = $null }
    return @{
      Ok         = $true
      StatusCode = [int]$resp.StatusCode
      Content    = [string]$resp.Content
      Json       = $bodyObj
      Error      = $null
    }
  } catch {
    $status = 0
    $bodyText = ""
    if ($_.Exception.Response) {
      try { $status = [int]$_.Exception.Response.StatusCode.value__ } catch { $status = 0 }
      try {
        $stream = $_.Exception.Response.GetResponseStream()
        if ($stream) {
          $reader = New-Object System.IO.StreamReader($stream)
          $bodyText = $reader.ReadToEnd()
          $reader.Dispose()
        }
      } catch { }
    }
    return @{
      Ok         = $false
      StatusCode = $status
      Content    = $bodyText
      Json       = $null
      Error      = $_.Exception.Message
    }
  }
}

function Wait-ForProbe([string]$Url, [System.Diagnostics.Process]$Process, [int]$TimeoutSeconds = 25) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $lastResult = $null
  while ((Get-Date) -lt $deadline) {
    if ($null -ne $Process -and $Process.HasExited) {
      return @{
        Ok         = $false
        StatusCode = 0
        Content    = ""
        Json       = $null
        Error      = "Process exited prematurely with exit code $($Process.ExitCode)."
      }
    }
    $probe = Invoke-HttpProbe -Url $Url -TimeoutSec 2
    $lastResult = $probe
    if ($probe.Ok -and $probe.StatusCode -eq 200) {
      return $probe
    }
    Start-Sleep -Milliseconds 400
  }
  if ($null -eq $lastResult) {
    return @{ Ok = $false; StatusCode = 0; Content = ""; Json = $null; Error = "Timed out waiting for $Url" }
  }
  return $lastResult
}

function Stop-TrackedProcess($Record, [string]$Label) {
  $state = Get-TrackedProcessState $Record
  if ($state -eq "Stopped" -or $state -eq "PidReused") {
    return @{ Ok = $true; Stopped = $false; StillRunning = $false; Reason = $state }
  }
  $targetPid = [int]$Record.pid
  if ($state -eq "AccessDenied") {
    Write-Host "Error: cannot stop $Label (PID $targetPid): access denied (started from an elevated PowerShell session)." -ForegroundColor Red
    Write-Host "Run '.\scripts\kost-local.ps1 stop' from that elevated PowerShell session." -ForegroundColor Red
    return @{ Ok = $false; Stopped = $false; StillRunning = $true; Reason = "AccessDenied" }
  }

  # Enumerate full managed process tree (deepest children first, then root PID)
  $treePids = Get-DescendantProcessIds -RootPid $targetPid
  foreach ($pidToStop in $treePids) {
    try {
      Stop-Process -Id $pidToStop -ErrorAction SilentlyContinue
    } catch { }
  }

  $deadline = (Get-Date).AddSeconds(5)
  while ((Get-Date) -lt $deadline) {
    $alive = @()
    foreach ($pidToCheck in $treePids) {
      if (Get-Process -Id $pidToCheck -ErrorAction SilentlyContinue) {
        $alive += $pidToCheck
      }
    }
    if ($alive.Count -eq 0) {
      $childCount = $treePids.Count - 1
      $treeNote = if ($childCount -gt 0) { " (+ $childCount child process(es))" } else { "" }
      Write-Host "Stopped $Label (PID $targetPid$treeNote)." -ForegroundColor Green
      return @{ Ok = $true; Stopped = $true; StillRunning = $false; Reason = "Stopped" }
    }
    Start-Sleep -Milliseconds 200
  }

  # Re-scan descendants in case a child spawned during shutdown, then force-stop tree
  $remainingTree = Get-DescendantProcessIds -RootPid $targetPid
  $allCandidatePids = @($remainingTree + $treePids | Select-Object -Unique)
  $accessErr = $null
  foreach ($pidToKill in $allCandidatePids) {
    if (Get-Process -Id $pidToKill -ErrorAction SilentlyContinue) {
      try {
        Stop-Process -Id $pidToKill -Force -ErrorAction Stop
      } catch {
        $accessErr = $_.Exception.Message
      }
    }
  }

  $forceDeadline = (Get-Date).AddSeconds(3)
  while ((Get-Date) -lt $forceDeadline) {
    $stillAlive = @()
    foreach ($pidToCheck in $allCandidatePids) {
      if (Get-Process -Id $pidToCheck -ErrorAction SilentlyContinue) {
        $stillAlive += $pidToCheck
      }
    }
    if ($stillAlive.Count -eq 0) {
      $childCount = $allCandidatePids.Count - 1
      $treeNote = if ($childCount -gt 0) { " (+ $childCount child process(es))" } else { "" }
      Write-Host "Stopped $Label (PID $targetPid$treeNote)." -ForegroundColor Green
      return @{ Ok = $true; Stopped = $true; StillRunning = $false; Reason = "StoppedForced" }
    }
    Start-Sleep -Milliseconds 200
  }

  $stillAliveFinal = @($allCandidatePids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
  Write-Host "Error: $Label process tree still running (PID(s): $($stillAliveFinal -join ', ')). $accessErr" -ForegroundColor Red
  return @{ Ok = $false; Stopped = $false; StillRunning = $true; Reason = "StillRunning" }
}

function Show-RecentLog([string]$Path, [string]$Heading, [int]$Lines = 25) {
  if (Test-Path $Path) {
    $content = Get-Content -Path $Path -Tail $Lines -ErrorAction SilentlyContinue
    if ($content) {
      Write-Host "--- $Heading ($Path) ---" -ForegroundColor Yellow
      $content | ForEach-Object { Write-Host $_ }
    }
  }
}

function Resolve-SqliteDbPath([string]$DbUrl) {
  if (-not $DbUrl -or -not $DbUrl.StartsWith("file:")) { return $null }
  $rel = $DbUrl.Substring(5)
  $qIdx = $rel.IndexOf("?")
  if ($qIdx -ge 0) { $rel = $rel.Substring(0, $qIdx) }
  if ([System.IO.Path]::IsPathRooted($rel)) { return $rel }
  $prismaDir = Join-Path $ApiDir "prisma"
  return [System.IO.Path]::GetFullPath((Join-Path $prismaDir $rel))
}

function Invoke-StopManaged {
  if (Test-RuntimeStateCorrupted) {
    Write-Host "Warning: .kost-runtime\state.json is corrupted or unreadable. Refusing to terminate any process automatically." -ForegroundColor Yellow
    Remove-RuntimeState
    Write-Host "Removed corrupted state file (.kost-runtime\state.json)." -ForegroundColor Yellow
    return $true
  }
  $state = Read-RuntimeState
  if ($null -eq $state) {
    Write-Host "No managed Kost processes are currently tracked (.kost-runtime\state.json not found)." -ForegroundColor Yellow
    return $true
  }
  $feRes = Stop-TrackedProcess -Record $state.frontend -Label "Frontend"
  $beRes = Stop-TrackedProcess -Record $state.backend -Label "Backend"

  if (-not $feRes.Ok -or -not $beRes.Ok) {
    # Preserve state.json for any still-running managed process so it never becomes an untracked orphan
    $updatedState = @{
      startedAt      = $state.startedAt
      apiMode        = $state.apiMode
      externalDomain = $state.externalDomain
      backend        = if ($beRes.StillRunning) { $state.backend } else { $null }
      frontend       = if ($feRes.StillRunning) { $state.frontend } else { $null }
    }
    Save-RuntimeState $updatedState
    Write-Host "Kost stop incomplete: preserved .kost-runtime\state.json for remaining running managed process(es)." -ForegroundColor Red
    return $false
  }

  Remove-RuntimeState
  if (-not $feRes.Stopped -and -not $beRes.Stopped) {
    Write-Host "Managed Kost processes were already stopped. Cleaned stale state file." -ForegroundColor Yellow
  } else {
    Write-Host "Kost stopped cleanly (all managed process trees exited)." -ForegroundColor Cyan
  }
  return $true
}

# Log limits from apps\api\.env, so they hold across restarts and upgrades.
function Get-LogLimitArguments($EnvMap) {
  $limits = @()
  $settings = @(
    @{ Key = "KOST_LOG_MAX_MB"; Flag = "--max-mb"; Default = "10" },
    @{ Key = "KOST_LOG_FILES"; Flag = "--keep"; Default = "5" },
    @{ Key = "KOST_LOG_RETENTION_DAYS"; Flag = "--max-age-days"; Default = "30" }
  )
  foreach ($setting in $settings) {
    $value = if ($EnvMap.ContainsKey($setting.Key) -and $EnvMap[$setting.Key]) { $EnvMap[$setting.Key] } else { $setting.Default }
    if ($value -notmatch '^[1-9]\d{0,5}$') {
      Write-Error "$($setting.Key) in $ApiEnvPath must be a whole number above zero."
      exit 1
    }
    $limits += @($setting.Flag, $value)
  }
  return $limits
}

function Get-LogRunnerArguments([string]$OutLog, [string]$ErrLog, [string[]]$Limits, [string[]]$Program) {
  # Start-Process joins the arguments with spaces, so paths are quoted here.
  return @("`"$LogRunner`"", "--out", "`"$OutLog`"", "--err", "`"$ErrLog`"") + $Limits + @("--") + $Program
}

# The address to listen on: this machine only, unless the owner names another one.
function Resolve-BindHost($EnvMap) {
  $value = if ($BindHost) { $BindHost } elseif ($env:KOST_WEB_HOST) { $env:KOST_WEB_HOST } else { [string]$EnvMap["KOST_WEB_HOST"] }
  if (-not $value) { return "127.0.0.1" }
  $address = $null
  if (-not [System.Net.IPAddress]::TryParse($value.Trim(), [ref]$address) -or $address.AddressFamily -ne "InterNetwork") {
    throw "KOST_WEB_HOST must be an IPv4 address of this machine, such as 127.0.0.1 or 192.0.2.10 (found '$value')."
  }
  return $address.ToString()
}

function Get-LocalUrl([string]$HostAddress, [int]$Port) {
  $target = if ($HostAddress -eq "0.0.0.0") { "127.0.0.1" } else { $HostAddress }
  return "http://${target}:$Port"
}

# What a production start needs. Checked before anything is stopped, so a missing setting never takes Kost down.
function Get-ProductionProblems($EnvMap) {
  $problems = @()
  $key = if ($env:APP_ENCRYPTION_KEY) { $env:APP_ENCRYPTION_KEY } else { [string]$EnvMap["APP_ENCRYPTION_KEY"] }
  if ($key -notmatch '^[0-9a-fA-F]{64}$' -or $key -eq ("0123456789abcdef" * 4)) {
    $problems += "APP_ENCRYPTION_KEY is missing or is the published example value."
  }
  $origins = if ($env:CORS_ORIGINS) { $env:CORS_ORIGINS } else { [string]$EnvMap["CORS_ORIGINS"] }
  if (-not $origins.Trim()) {
    $problems += "CORS_ORIGINS is missing. List every address Kost is opened from, such as http://localhost:$WebPort,https://kost.example.com"
  }
  try { Resolve-BindHost $EnvMap | Out-Null } catch { $problems += $_.Exception.Message }
  return $problems
}

function Assert-ProductionSettings {
  $problems = @(Get-ProductionProblems (Read-DotEnvMap $ApiEnvPath))
  if ($problems.Count -eq 0) { return }
  Write-Host "Kost cannot run in production mode. Correct $ApiEnvPath and try again; nothing was stopped or changed." -ForegroundColor Red
  foreach ($problem in $problems) { Write-Host "  - $problem" -ForegroundColor Red }
  exit 1
}

function Invoke-StartManaged {
  # 1. Validate local environment and dependencies (never overwrite .env or reset DB)
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js is not available on PATH."
    exit 1
  }
  if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Error "pnpm is not available on PATH."
    exit 1
  }
  if (-not (Test-Path (Join-Path $ApiDir "node_modules")) -or -not (Test-Path (Join-Path $WebDir "node_modules"))) {
    Write-Error "Workspace dependencies are missing in $AppRoot. Run 'Push-Location app; pnpm install --frozen-lockfile; Pop-Location' first."
    exit 1
  }
  if ((Test-LegacyLocalInstallPending) -and -not $DatabaseUrl) {
    Write-Host "Legacy local configuration detected at '$LegacyApiEnvPath', while '$ApiEnvPath' does not exist yet." -ForegroundColor Yellow
    Write-Host "Refusing to start or create an empty database. Migrate your existing local env and database first:" -ForegroundColor Yellow
    Write-Host "  .\scripts\kost-local.ps1 migrate-local" -ForegroundColor Cyan
    exit 1
  }
  if (-not (Test-Path $ApiEnvPath) -and -not $DatabaseUrl) {
    Write-Error "Missing $ApiEnvPath. Run '.\scripts\kost-local.ps1 init-env' and '.\scripts\kost-local.ps1 migrate' first."
    exit 1
  }

  Assert-ProductionSettings
  $envMap = Read-DotEnvMap $ApiEnvPath
  $bindAddress = Resolve-BindHost $envMap
  $effectiveDbUrl = if ($DatabaseUrl) { $DatabaseUrl } elseif ($envMap.ContainsKey("DATABASE_URL")) { $envMap["DATABASE_URL"] } else { "file:../data/kost-integration.db" }
  $resolvedDbPath = Resolve-SqliteDbPath $effectiveDbUrl
  if ($resolvedDbPath -and -not (Test-Path $resolvedDbPath)) {
    Write-Error "SQLite database not found at '$resolvedDbPath'. Run '.\scripts\kost-local.ps1 migrate' first (never auto-reset)."
    exit 1
  }

  $logLimits = Get-LogLimitArguments $envMap

  # 2. Prevent duplicate managed instances
  if (Test-RuntimeStateCorrupted) {
    Write-Host "Warning: .kost-runtime\state.json was corrupted; removed unreadable state file before port checks." -ForegroundColor Yellow
    Remove-RuntimeState
  }
  $existingState = Read-RuntimeState
  if ($null -ne $existingState) {
    if ((Test-TrackedProcessRunning $existingState.backend) -or (Test-TrackedProcessRunning $existingState.frontend)) {
      Write-Host "Kost is already running (PID: $($existingState.backend.pid))." -ForegroundColor Yellow
      Write-Host "Use '.\scripts\kost-local.ps1 status', 'restart', or 'stop'." -ForegroundColor Yellow
      exit 1
    }
    Remove-RuntimeState
  }

  # 3. Check for a port conflict (never terminate unrelated processes)
  $webOwner = Get-ListeningPortOwner $WebPort
  if ($null -ne $webOwner) {
    Write-Host "Port conflict: port $WebPort is already in use by unmanaged PID $webOwner." -ForegroundColor Red
    Write-Host "Refusing to terminate an unrelated process. Stop PID $webOwner manually or pass -WebPort." -ForegroundColor Red
    exit 1
  }

  # Logs, process state and the web build are for this account and the system; files inside inherit the rule.
  Protect-PrivateDirectory $RuntimeDir | Out-Null

  # 4. Build the backend (full tsc, for emitDecoratorMetadata) and the web app
  Write-Host "Building @kost/api..." -ForegroundColor Cyan
  Invoke-PnpmInApp @("--filter", "@kost/api", "build")
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Backend build failed. Startup aborted." -ForegroundColor Red
    exit $LASTEXITCODE
  }
  $mainJs = Join-Path $ApiDir "dist\main.js"
  if (-not (Test-Path $mainJs)) {
    Write-Host "Compiled backend entrypoint missing at $mainJs. Startup aborted." -ForegroundColor Red
    exit 1
  }

  Write-Host "Building the web app..." -ForegroundColor Cyan
  $savedMode = $env:VITE_KOST_API_MODE
  $savedBase = $env:VITE_KOST_API_BASE_URL
  $env:VITE_KOST_API_MODE = "real"
  $env:VITE_KOST_API_BASE_URL = "/api/v1"
  try {
    Invoke-PnpmInApp @("--filter", "@kost/web", "exec", "vite", "build", "--outDir", $WebBuildDir, "--emptyOutDir")
    $webBuildCode = $LASTEXITCODE
  } finally {
    $env:VITE_KOST_API_MODE = $savedMode
    $env:VITE_KOST_API_BASE_URL = $savedBase
  }
  if ($webBuildCode -ne 0 -or -not (Test-Path (Join-Path $WebBuildDir "index.html"))) {
    Write-Host "Web app build failed. Startup aborted; no development server is started instead." -ForegroundColor Red
    exit 1
  }

  # 5. One production process serves the API and the built web app
  $nodeExe = (Get-Command node).Source
  $baseUrl = Get-LocalUrl $bindAddress $WebPort
  Write-Host "Starting Kost in production mode on ${bindAddress}:$WebPort..." -ForegroundColor Cyan
  $overrides = @{ NODE_ENV = "production"; PORT = "$WebPort"; HOST = $bindAddress; STATIC_WEB_DIR = $WebBuildDir }
  if ($DatabaseUrl) { $overrides["DATABASE_URL"] = $DatabaseUrl }
  # The server uses this settings file and no other. Older versions do not know KOST_ENV_FILE, so
  # the values are handed over as well; a variable that is already set still wins.
  $overrides["KOST_ENV_FILE"] = $ApiEnvPath
  foreach ($name in $envMap.Keys) {
    if (-not $overrides.ContainsKey($name) -and -not [Environment]::GetEnvironmentVariable($name)) { $overrides[$name] = [string]$envMap[$name] }
  }
  $saved = @{}
  foreach ($name in $overrides.Keys) {
    $saved[$name] = [Environment]::GetEnvironmentVariable($name)
    [Environment]::SetEnvironmentVariable($name, $overrides[$name])
  }
  try {
    $backendProc = Start-Process -FilePath $nodeExe `
      -ArgumentList (Get-LogRunnerArguments $BackendOutLog $BackendErrLog $logLimits @("dist/main.js")) `
      -WorkingDirectory $ApiDir `
      -RedirectStandardOutput $BackendRunnerOut `
      -RedirectStandardError $BackendRunnerLog `
      -WindowStyle Hidden `
      -PassThru
  } finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name]) }
  }

  $backendRecord = @{
    pid            = $backendProc.Id
    startTimeTicks = $backendProc.StartTime.ToUniversalTime().Ticks
    host           = $bindAddress
    port           = $WebPort
    stdoutLog      = $BackendOutLog
    stderrLog      = $BackendErrLog
  }

  # 6. Health, readiness, the web app itself, and that nothing but the web app is handed out
  $healthRes = Wait-ForProbe -Url "$baseUrl/api/v1/health" -Process $backendProc -TimeoutSeconds 25
  $readyRes = if ($healthRes.Ok) { Wait-ForProbe -Url "$baseUrl/api/v1/ready" -Process $backendProc -TimeoutSeconds 15 } else { $healthRes }
  $failure = ""
  if (-not $healthRes.Ok -or $null -eq $healthRes.Json -or $healthRes.Json.status -ne "ok") {
    $failure = "Health check failed: status=$($healthRes.StatusCode) $($healthRes.Error)"
  } elseif (-not $readyRes.Ok -or $null -eq $readyRes.Json -or $readyRes.Json.status -ne "ready" -or $readyRes.Json.database -ne "ok") {
    $failure = "Readiness check failed: status=$($readyRes.StatusCode) $($readyRes.Error) $($readyRes.Content)"
  } elseif ((Invoke-HttpProbe -Url "$baseUrl/").Content -notmatch '<div id="root"') {
    $failure = "The web app was not served at $baseUrl/."
  } else {
    foreach ($exposed in @(Get-ExposedFiles $baseUrl)) { $failure = "Files outside the web app can be read at $baseUrl$exposed." }
  }
  if ($failure) {
    Write-Host $failure -ForegroundColor Red
    Stop-TrackedProcess -Record $backendRecord -Label "Kost" | Out-Null
    Show-RecentLog -Path $BackendRunnerLog -Heading "Log runner"
    Show-RecentLog -Path $BackendErrLog -Heading "Server stderr"
    Show-RecentLog -Path $BackendOutLog -Heading "Server stdout"
    exit 1
  }

  # 7. Persist runtime state and print verified startup summary
  Save-RuntimeState @{
    startedAt      = (Get-Date).ToUniversalTime().ToString("o")
    apiMode        = "real"
    serverMode     = "production"
    externalDomain = $ExternalDomain
    backend        = $backendRecord
    frontend       = $null
  }

  Write-Host ""
  Write-Host "Kost v3.0.0"
  Write-Host "----------------------------------------"
  Write-Host "Mode        : Production (built web app and API in one server)"
  Write-Host "Database    : Connected"
  Write-Host "Server      : Running (${bindAddress}:$WebPort, PID $($backendProc.Id))"
  Write-Host "Health      : OK"
  Write-Host "Readiness   : OK"
  Write-Host "Web files   : Only the built app is served"
  if ($readyRes.Json -and -not $readyRes.Json.initialized) {
    Write-Host "Setup       : Awaiting activation (run '.\scripts\kost-local.ps1 setup-code')"
  }
  Write-Host "----------------------------------------"
  Write-Host "Local URL   : $($baseUrl -replace '//127\.0\.0\.1:', '//localhost:')"
  if ($ExternalDomain) { Write-Host "External URL: https://$ExternalDomain (configured; external HTTPS not probed locally)" }
  Write-Host "Logs        : .kost-runtime\backend.*.log"
  Write-Host "----------------------------------------"
  if ($bindAddress -eq "127.0.0.1" -and $ExternalDomain) {
    Write-Host "Only this machine can reach the server. If your reverse proxy runs on another machine, set KOST_WEB_HOST and TRUST_PROXY in $ApiEnvPath and allow only the proxy in Windows Firewall (docs\deployment\windows-production.md)." -ForegroundColor Yellow
  } elseif ($bindAddress -ne "127.0.0.1" -and @("", "true", "1") -contains ([string]$envMap["TRUST_PROXY"]).ToLowerInvariant()) {
    Write-Host "Other machines can reach the server directly. Set TRUST_PROXY in $ApiEnvPath to your proxy's address and allow only the proxy in Windows Firewall (docs\deployment\windows-production.md)." -ForegroundColor Yellow
  }
  Write-Host "Application started successfully." -ForegroundColor Green
}

# Asks a running server for files it must never hand out. They hold nothing secret, and nothing read is shown.
function Get-ExposedFiles([string]$BaseUrl) {
  $apiPath = ($ApiDir -replace '\\', '/')
  # Older versions answer an unknown address with the app's own page; that is not a leak.
  $shell = (Invoke-HttpProbe -Url "$BaseUrl/").Content
  $found = @()
  foreach ($path in @("/@fs/$apiPath/package.json", "/@fs/$apiPath/package.json?raw", "/..%2f..%2fpackage.json", "/package.json", "/src/main.tsx", "/@vite/client")) {
    $answer = Invoke-HttpProbe -Url "$BaseUrl$path"
    if ($answer.Ok -and $answer.Content -ne $shell) { $found += $path }
  }
  return $found
}

function Invoke-Status {
  $state = Read-RuntimeState
  $record = if ($null -ne $state) { $state.backend } else { $null }
  $processState = Get-TrackedProcessState $record
  $running = ($processState -eq "Running" -or $processState -eq "AccessDenied")
  # An installation started by an earlier version still has a development server in front.
  $development = ($null -ne $state -and (Test-TrackedProcessRunning $state.frontend))
  $port = if ($record -and $record.port) { [int]$record.port } else { $WebPort }
  $address = if ($record -and $record.host) { [string]$record.host } else { "127.0.0.1" }
  $extHost = if ($null -ne $state -and $state.externalDomain) { [string]$state.externalDomain } else { $ExternalDomain }

  $baseUrl = Get-LocalUrl $address $port
  $healthRes = Invoke-HttpProbe -Url "$baseUrl/api/v1/health" -TimeoutSec 2
  $readyRes = Invoke-HttpProbe -Url "$baseUrl/api/v1/ready" -TimeoutSec 2

  $dbLabel = if ($readyRes.Ok -and $readyRes.Json -and $readyRes.Json.database -eq "ok") {
    $initState = if ($readyRes.Json.initialized) { "initialized" } else { "awaiting setup" }
    "Connected ($initState, $($readyRes.Json.latencyMs) ms)"
  } elseif ($running) {
    "Degraded (HTTP $($readyRes.StatusCode))"
  } else {
    "Not connected (server stopped)"
  }
  $owner = if (-not $running) { Get-ListeningPortOwner -Port $port } else { $null }
  $serverLabel = if ($running) {
    "Running ($(if ($processState -eq 'AccessDenied') { 'elevated, ' })${address}:$port, PID $($record.pid))"
  } elseif ($owner) { "Running (unmanaged, port $port, PID $owner)" } else { "Stopped" }

  Write-Host "Kost v3.0.0 Status"
  Write-Host "----------------------------------------"
  Write-Host "Mode        : $(if ($development) { 'DEVELOPMENT SERVER' } elseif ($running) { 'Production' } else { '-' })"
  Write-Host "Database    : $dbLabel"
  Write-Host "Server      : $serverLabel"
  Write-Host "Health      : $(if ($healthRes.Ok) { 'OK (HTTP 200)' } else { "Unavailable (HTTP $($healthRes.StatusCode))" })"
  Write-Host "Readiness   : $(if ($readyRes.Ok) { 'OK (HTTP 200)' } else { "Unavailable (HTTP $($readyRes.StatusCode))" })"
  if ($running -and $healthRes.Ok -and -not $development) {
    $exposed = @(Get-ExposedFiles $baseUrl)
    Write-Host "Web files   : $(if ($exposed.Count) { 'UNSAFE: files outside the web app can be read' } else { 'Only the built app is served' })" -ForegroundColor $(if ($exposed.Count) { "Red" } else { "Gray" })
  }
  Write-Host "----------------------------------------"
  Write-Host "Local URL   : $($baseUrl -replace '//127\.0\.0\.1:', '//localhost:')"
  if ($extHost) { Write-Host "External URL: https://$extHost (configured)" }
  Write-Host "Logs        : $RuntimeDir"
  if ($development) {
    Write-Host "WARNING: this was started by an earlier version and runs a development server, which can hand out files from this machine. Block its port from other machines and run '.\scripts\kost-local.ps1 restart'." -ForegroundColor Red
  }
}

function Invoke-Logs {
  $files = @()
  if ($Service -eq "all" -or $Service -eq "backend") {
    $files += @(
      @{ Label = "Backend stdout"; Path = $BackendOutLog },
      @{ Label = "Backend stderr"; Path = $BackendErrLog }
    )
  }
  if ($Service -eq "all" -or $Service -eq "frontend") {
    $files += @(
      @{ Label = "Frontend stdout"; Path = $FrontendOutLog },
      @{ Label = "Frontend stderr"; Path = $FrontendErrLog }
    )
  }

  $found = $false
  foreach ($entry in $files) {
    if (Test-Path $entry.Path) {
      $found = $true
      Write-Host "=== $($entry.Label): $($entry.Path) ===" -ForegroundColor Cyan
      Get-Content -Path $entry.Path -Tail $Tail -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_ }
    }
  }
  if (-not $found) {
    Write-Host "No runtime log files found in $RuntimeDir. Start Kost with '.\scripts\kost-local.ps1 start'." -ForegroundColor Yellow
    return
  }

  if ($Follow) {
    $followTarget = if ($Service -eq "frontend") { $FrontendOutLog } else { $BackendOutLog }
    if (Test-Path $followTarget) {
      Write-Host "Following $followTarget (Ctrl+C to exit)..." -ForegroundColor Cyan
      Get-Content -Path $followTarget -Tail 10 -Wait
    }
  }
}

function Copy-FileVerified([string]$Src, [string]$Dst, [switch]$WhatIfMode) {
  if (-not (Test-Path $Src)) { return "missing" }
  $srcHash = (Get-FileHash -Path $Src -Algorithm SHA256).Hash
  if (Test-Path $Dst) {
    $dstHash = (Get-FileHash -Path $Dst -Algorithm SHA256).Hash
    if ($srcHash -eq $dstHash) {
      Write-Host "  [SKIP-IDENTICAL] $Dst (SHA-256 verified)" -ForegroundColor DarkGray
      return "identical"
    }
    Write-Host "  [CONFLICT] Destination already exists with different content:" -ForegroundColor Red
    Write-Host "    Source: $Src ($srcHash)" -ForegroundColor Red
    Write-Host "    Dest  : $Dst ($dstHash)" -ForegroundColor Red
    return "conflict"
  }
  if ($WhatIfMode) {
    Write-Host "  [DRY-RUN COPY] $Src -> $Dst ($srcHash)" -ForegroundColor Cyan
    return "planned"
  }
  $parent = Split-Path -Parent $Dst
  if ($parent -and -not (Test-Path $parent)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
  }
  Copy-Item -Path $Src -Destination $Dst -Force
  $verifyHash = (Get-FileHash -Path $Dst -Algorithm SHA256).Hash
  if ($verifyHash -ne $srcHash) {
    throw "Integrity verification failed after copying '$Src' to '$Dst'!"
  }
  Write-Host "  [MIGRATED] $Src -> $Dst (SHA-256 OK)" -ForegroundColor Green
  return "copied"
}

function Invoke-MigrateLocal {
  $srcRoot = if ($SourceRoot) { (Resolve-Path $SourceRoot).Path } else { $RepoRoot }
  $dstAppRoot = if ($TargetAppRoot) { [System.IO.Path]::GetFullPath($TargetAppRoot) } else { $AppRoot }
  $isRealRepo = ($srcRoot -eq $RepoRoot -and $dstAppRoot -eq $AppRoot)

  # 1. Require managed processes to be stopped before migrating live repo state
  if ($isRealRepo) {
    $existingState = Read-RuntimeState
    if ($null -ne $existingState) {
      if ((Test-TrackedProcessRunning $existingState.backend) -or (Test-TrackedProcessRunning $existingState.frontend)) {
        Write-Host "Kost appears to be running. Stop managed services first: .\scripts\kost-local.ps1 stop" -ForegroundColor Red
        exit 1
      }
    }
    $p3001 = Get-ListeningPortOwner -Port $ApiPort
    $p5173 = Get-ListeningPortOwner -Port $WebPort
    if ($null -ne $p3001 -or $null -ne $p5173) {
      Write-Host "Detected active listener(s) on port $ApiPort (PID $p3001) or $WebPort (PID $p5173). Stop Kost before migrating local files." -ForegroundColor Red
      exit 1
    }
  }

  $srcApiDir = Join-Path $srcRoot "apps\api"
  $srcWebDir = Join-Path $srcRoot "apps\web"
  $dstApiDir = Join-Path $dstAppRoot "apps\api"
  $dstWebDir = Join-Path $dstAppRoot "apps\web"

  $srcApiEnv = Join-Path $srcApiDir ".env"
  $dstApiEnv = Join-Path $dstApiDir ".env"
  $srcWebEnv = Join-Path $srcWebDir ".env.local"
  $dstWebEnv = Join-Path $dstWebDir ".env.local"

  # Build deterministic list of source -> destination files to migrate (preserving legacy originals for rollback)
  $plan = New-Object System.Collections.ArrayList
  if (Test-Path $srcApiEnv) { [void]$plan.Add(@{ Src = $srcApiEnv; Dst = $dstApiEnv }) }
  if (Test-Path $srcWebEnv) { [void]$plan.Add(@{ Src = $srcWebEnv; Dst = $dstWebEnv }) }

  # Resolve configured SQLite database path from legacy apps/api/.env (and include WAL/SHM/journal companions)
  $envMap = Read-DotEnvMap $srcApiEnv
  $dbUrl = if ($envMap.ContainsKey("DATABASE_URL")) { $envMap["DATABASE_URL"] } else { "" }
  if ($dbUrl -and $dbUrl.StartsWith("file:")) {
    $rel = $dbUrl.Substring(5)
    $qIdx = $rel.IndexOf("?")
    if ($qIdx -ge 0) { $rel = $rel.Substring(0, $qIdx) }
    if ([System.IO.Path]::IsPathRooted($rel)) {
      Write-Host "Configured DATABASE_URL uses an absolute path ('$rel'); keeping external database path untouched." -ForegroundColor Cyan
    } else {
      $srcDbFull = [System.IO.Path]::GetFullPath((Join-Path (Join-Path $srcApiDir "prisma") $rel))
      $dstDbFull = [System.IO.Path]::GetFullPath((Join-Path (Join-Path $dstApiDir "prisma") $rel))
      foreach ($suffix in @("", "-wal", "-shm", "-journal")) {
        $s = "$srcDbFull$suffix"
        $d = "$dstDbFull$suffix"
        if (Test-Path $s) {
          [void]$plan.Add(@{ Src = $s; Dst = $d })
        }
      }
    }
  }

  # Also include any additional files under legacy apps/api/data (backups, uploads, secondary DBs)
  $srcDataDir = Join-Path $srcApiDir "data"
  $dstDataDir = Join-Path $dstApiDir "data"
  if (Test-Path $srcDataDir) {
    $alreadyPlanned = @{}
    foreach ($item in $plan) { $alreadyPlanned[$item.Src.ToLowerInvariant()] = $true }
    Get-ChildItem -Path $srcDataDir -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object {
      $key = $_.FullName.ToLowerInvariant()
      if (-not $alreadyPlanned.ContainsKey($key)) {
        $relPath = $_.FullName.Substring($srcDataDir.Length).TrimStart("\")
        [void]$plan.Add(@{ Src = $_.FullName; Dst = (Join-Path $dstDataDir $relPath) })
      }
    }
  }

  if ($plan.Count -eq 0) {
    Write-Host "No legacy local env or database files found under '$srcRoot\apps'." -ForegroundColor Yellow
    return
  }

  Write-Host "Checking $($plan.Count) local file(s) for migration ($srcRoot -> $dstAppRoot)..." -ForegroundColor Cyan

  # Pre-flight conflict scan before copying anything (never leave partial conflicts)
  $conflicts = 0
  foreach ($item in $plan) {
    if (Test-Path $item.Dst) {
      $sh = (Get-FileHash -Path $item.Src -Algorithm SHA256).Hash
      $dh = (Get-FileHash -Path $item.Dst -Algorithm SHA256).Hash
      if ($sh -ne $dh) {
        Write-Host "  [CONFLICT] $($item.Dst) already exists with different content (source SHA=$sh, dest SHA=$dh)." -ForegroundColor Red
        $conflicts += 1
      }
    }
  }
  if ($conflicts -gt 0) {
    Write-Host "Migration aborted: $conflicts conflicting destination file(s) detected. Resolve manually without overwriting data." -ForegroundColor Red
    exit 1
  }

  $copied = 0
  $identical = 0
  foreach ($item in $plan) {
    $res = Copy-FileVerified -Src $item.Src -Dst $item.Dst -WhatIfMode:$DryRun
    if ($res -eq "copied" -or $res -eq "planned") { $copied += 1 }
    elseif ($res -eq "identical") { $identical += 1 }
    elseif ($res -eq "conflict") { exit 1 }
  }

  if ($DryRun) {
    Write-Host "Dry-run complete: $copied file(s) would be copied, $identical already identical. No files were modified." -ForegroundColor Cyan
  } else {
    Write-Host "Local workspace migration complete: $copied file(s) copied & SHA-256 verified, $identical already identical." -ForegroundColor Green
    Write-Host "Original files under '$srcRoot\apps' were preserved intact for safe rollback." -ForegroundColor Cyan
  }
}

# ============================================================================
# AUTOMATED LOCAL UPGRADE, BACKUP VERIFICATION & NON-DESTRUCTIVE ROLLBACK
# ============================================================================

function Protect-PrivateDirectory([string]$DirPath) {
  if (-not (Test-Path $DirPath)) {
    New-Item -ItemType Directory -Path $DirPath -Force | Out-Null
  }
  try {
    # Build a fresh DACL-only DirectorySecurity so non-admin users never hit Set-Acl owner-write errors.
    $ds = New-Object System.Security.AccessControl.DirectorySecurity
    $ds.SetAccessRuleProtection($true, $false)
    $currentUserSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $systemSid = New-Object System.Security.Principal.SecurityIdentifier("S-1-5-18")
    $inheritFlags = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
    $propFlags = [System.Security.AccessControl.PropagationFlags]::None
    $allowType = [System.Security.AccessControl.AccessControlType]::Allow

    $userRule = New-Object System.Security.AccessControl.FileSystemAccessRule(
      $currentUserSid, [System.Security.AccessControl.FileSystemRights]::FullControl, $inheritFlags, $propFlags, $allowType
    )
    $sysRule = New-Object System.Security.AccessControl.FileSystemAccessRule(
      $systemSid, [System.Security.AccessControl.FileSystemRights]::FullControl, $inheritFlags, $propFlags, $allowType
    )
    $ds.AddAccessRule($userRule)
    $ds.AddAccessRule($sysRule)
    [System.IO.Directory]::SetAccessControl($DirPath, $ds)
    # Read back: a volume without NTFS permissions can accept the call and keep nothing.
    if (-not [System.IO.Directory]::GetAccessControl($DirPath).AreAccessRulesProtected) {
      throw "the volume did not keep the access rules"
    }
    return $true
  } catch {
    Write-Host "Warning: Could not apply restricted NTFS ACL to '$DirPath': $($_.Exception.Message)" -ForegroundColor Yellow
    return $false
  }
}

# While this file is in the backup directory the API removes no recovery copy (PD-20).
# It stays behind when an upgrade or rollback does not finish.
function Set-RecoveryHold([string]$BackupRoot, [string]$Note) {
  Write-Utf8NoBom -Path (Join-Path $BackupRoot ".recovery-operation") -Content "$Note`r`n"
}

function Clear-RecoveryHold([string]$BackupRoot) {
  Remove-Item -LiteralPath (Join-Path $BackupRoot ".recovery-operation") -Force -ErrorAction SilentlyContinue
}

function Assert-PathGitIgnored([string]$TargetPath) {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return }
  $fullTarget = [System.IO.Path]::GetFullPath($TargetPath)
  $fullRepo = [System.IO.Path]::GetFullPath($RepoRoot).TrimEnd('\') + '\'
  if (-not $fullTarget.StartsWith($fullRepo, [System.StringComparison]::OrdinalIgnoreCase)) {
    return
  }
  $relPath = $fullTarget.Substring($fullRepo.Length) -replace '\\', '/'
  Push-Location $RepoRoot
  try {
    & git check-ignore -q -- $relPath 2>$null
    $isIgnored = ($LASTEXITCODE -eq 0)
  } finally {
    Pop-Location
  }
  if (-not $isIgnored) {
    throw "Security refusal: Backup path '$TargetPath' is inside the Git repository and is NOT excluded by .gitignore."
  }
}

function Resolve-ConfigPath([string]$RawPath, [string]$BaseDir) {
  if ([System.IO.Path]::IsPathRooted($RawPath)) {
    return [System.IO.Path]::GetFullPath($RawPath)
  }
  return [System.IO.Path]::GetFullPath((Join-Path $BaseDir $RawPath))
}

function Resolve-InstallationConfig {
  if ((Test-LegacyLocalInstallPending) -and -not $DatabaseUrl -and -not $ApiEnvOverride) {
    throw "Legacy local configuration detected at '$LegacyApiEnvPath'. Run '.\scripts\kost-local.ps1 migrate-local' first."
  }
  if (-not (Test-Path $ApiEnvPath)) {
    throw "Active backend environment file not found at '$ApiEnvPath'. Run '.\scripts\kost-local.ps1 init-env' first."
  }
  $envMap = Read-DotEnvMap $ApiEnvPath
  $effectiveDbUrl = if ($DatabaseUrl) {
    $DatabaseUrl
  } elseif ($envMap.ContainsKey("DATABASE_URL") -and $envMap["DATABASE_URL"]) {
    $envMap["DATABASE_URL"]
  } else {
    throw "DATABASE_URL is not configured in '$ApiEnvPath'."
  }
  if (-not $effectiveDbUrl.StartsWith("file:")) {
    throw "Local upgrade/rollback currently supports SQLite 'file:' DATABASE_URL values."
  }
  $resolvedDbPath = Resolve-SqliteDbPath $effectiveDbUrl
  $effectiveApiPort = $ApiPort
  if ($envMap.ContainsKey("PORT") -and $envMap["PORT"] -match '^\d+$' -and -not $PSBoundParameters.ContainsKey("ApiPort")) {
    $effectiveApiPort = [int]$envMap["PORT"]
  }
  $resolvedDataDir = if ($envMap.ContainsKey("DATA_DIR") -and $envMap["DATA_DIR"]) {
    Resolve-ConfigPath $envMap["DATA_DIR"] $ApiDir
  } else {
    Join-Path $ApiDir "data"
  }
  $resolvedUploadDir = if ($envMap.ContainsKey("UPLOAD_DIR") -and $envMap["UPLOAD_DIR"]) {
    Resolve-ConfigPath $envMap["UPLOAD_DIR"] $ApiDir
  } else {
    Join-Path $resolvedDataDir "uploads"
  }
  $resolvedBackupDir = if ($BackupDirOverride) {
    [System.IO.Path]::GetFullPath($BackupDirOverride)
  } elseif ($envMap.ContainsKey("BACKUP_DIR") -and $envMap["BACKUP_DIR"]) {
    Resolve-ConfigPath $envMap["BACKUP_DIR"] $ApiDir
  } else {
    Join-Path $resolvedDataDir "backups"
  }

  return [PSCustomObject]@{
    ApiEnvPath   = $ApiEnvPath
    WebEnvPath   = $WebEnvPath
    DbUrl        = $effectiveDbUrl
    DbPath       = $resolvedDbPath
    ApiPort      = $effectiveApiPort
    WebPort      = $WebPort
    DataDir      = $resolvedDataDir
    UploadDir    = $resolvedUploadDir
    BackupDir    = $resolvedBackupDir
  }
}

function Parse-JsonLineFromOutput([object[]]$Lines) {
  foreach ($line in ($Lines | Where-Object { $_ -ne $null })) {
    $trimmed = ([string]$line).Trim()
    if ($trimmed.StartsWith("{") -and $trimmed.EndsWith("}")) {
      try {
        return ($trimmed | ConvertFrom-Json)
      } catch {
        continue
      }
    }
  }
  return $null
}

function Invoke-ApiDbVerify([string]$SqlitePath) {
  $tsxBin = Join-Path $ApiDir "node_modules\.bin\tsx.cmd"
  $verifyTs = Join-Path $ApiDir "src\cli\verify-db.ts"
  if (-not (Test-Path $verifyTs)) {
    throw "Reusable verifier missing: $verifyTs"
  }
  Push-Location $ApiDir
  try {
    if (Test-Path $tsxBin) {
      $out = & $tsxBin $verifyTs "--file" $SqlitePath "--json" 2>&1
    } else {
      $out = Invoke-PnpmInApp @("--filter", "@kost/api", "cli:verify-db", "--file", $SqlitePath, "--json") 2>&1
    }
    $rc = $LASTEXITCODE
  } finally {
    Pop-Location
  }
  $parsed = Parse-JsonLineFromOutput $out
  if ($null -eq $parsed) {
    return [PSCustomObject]@{
      ok                = $false
      filePath          = $SqlitePath
      sizeBytes         = 0
      sha256            = ""
      integrityCheck    = "parse_error"
      appliedMigrations = @()
      latestMigration   = $null
      failedMigrations  = @()
      error             = "Failed to parse DB verifier output (exit $rc)."
    }
  }
  return $parsed
}

# Backup keys are never written into a directory that holds backups (PD-16).
$BackupKeyLine = '^\s*BACKUP_ENCRYPTION_(KEY|PREVIOUS_KEYS)\s*='

function Copy-ConfigWithoutBackupKeys([string]$Source, [string]$Destination) {
  $lines = @(Get-Content -LiteralPath $Source -Encoding UTF8)
  $kept = @($lines | Where-Object { $_ -notmatch $BackupKeyLine })
  if ($kept.Count -eq $lines.Count) {
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
  } else {
    Write-Utf8NoBom -Path $Destination -Content (($kept -join "`r`n") + "`r`n")
  }
}

# Restoring configuration keeps the keys in use now; the saved copy has none.
function Restore-ConfigKeepingBackupKeys([string]$Source, [string]$Destination) {
  $keys = @()
  if (Test-Path -LiteralPath $Destination) {
    $keys = @(Get-Content -LiteralPath $Destination -Encoding UTF8 | Where-Object { $_ -match $BackupKeyLine })
  }
  if ($keys.Count -eq 0) {
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
    return
  }
  $lines = @(Get-Content -LiteralPath $Source -Encoding UTF8 | Where-Object { $_ -notmatch $BackupKeyLine }) + $keys
  Write-Utf8NoBom -Path $Destination -Content (($lines -join "`r`n") + "`r`n")
}

function Invoke-ApiDbBackup([string]$SourceDbPath, [string]$OutFilePath) {
  $tsxBin = Join-Path $ApiDir "node_modules\.bin\tsx.cmd"
  $backupTs = Join-Path $ApiDir "src\cli\backup.ts"
  if (-not (Test-Path $backupTs)) {
    throw "Reusable backup CLI missing: $backupTs"
  }
  $savedDb = $env:DATABASE_URL
  $env:DATABASE_URL = "file:" + ($SourceDbPath -replace '\\', '/')
  Push-Location $ApiDir
  try {
    if (Test-Path $tsxBin) {
      # Database only: a recovery set keeps its own copy of the uploads, apart from ordinary backups.
      $out = & $tsxBin $backupTs "--out" $OutFilePath "--database-only" "--plaintext" "--verify" "--json" 2>&1
    } else {
      $out = Invoke-PnpmInApp @("--filter", "@kost/api", "cli:backup", "--out", $OutFilePath, "--database-only", "--plaintext", "--verify", "--json") 2>&1
    }
    $rc = $LASTEXITCODE
  } finally {
    Pop-Location
    $env:DATABASE_URL = $savedDb
  }
  $parsed = Parse-JsonLineFromOutput $out
  return [PSCustomObject]@{
    ExitCode = $rc
    Result   = $parsed
    Raw      = ($out -join "`n")
  }
}

function Get-LocalMigrations([string]$TargetApiDir) {
  $migDir = Join-Path $TargetApiDir "prisma\migrations"
  if (-not (Test-Path $migDir)) { return @() }
  return @(
    Get-ChildItem -Path $migDir -Directory |
      Sort-Object Name |
      Select-Object -ExpandProperty Name
  )
}

# The newest migration a commit ships, or $null when it cannot be read.
function Get-CommitLatestMigration([string]$Commit) {
  if (-not $Commit) { return $null }
  foreach ($path in @("app/apps/api/prisma/migrations/", "apps/api/prisma/migrations/")) {
    $names = @(& git ls-tree --name-only $Commit $path 2>$null | ForEach-Object {
      $n = ($_ -split '/')[-1]
      if ($n -and $n -ne "migration_lock.toml") { $n }
    } | Sort-Object)
    if ($names.Count -gt 0) { return $names[$names.Count - 1] }
  }
  return $null
}

# The newest commit that can run a database at this schema, or $null. The current
# code is returned only when it really matches: it is never a silent fallback.
function Resolve-SchemaCompatibleCommit([string]$LatestMigration) {
  Push-Location $RepoRoot
  try {
    $headSha = (& git rev-parse HEAD 2>$null).Trim()
    if (-not $LatestMigration) { return $headSha }
    $localMigs = @(Get-LocalMigrations $ApiDir)
    if ($localMigs.Count -eq 0) { return $null }
    if ($LatestMigration -eq $localMigs[$localMigs.Count - 1]) { return $headSha }

    # That is the commit just before the following migration was added, however long ago.
    $next = $localMigs | Where-Object { [string]::CompareOrdinal($_, $LatestMigration) -gt 0 } | Select-Object -First 1
    if (-not $next) { return $null }
    $added = @(& git log --diff-filter=A --format=%H -- "app/apps/api/prisma/migrations/$next/migration.sql" "apps/api/prisma/migrations/$next/migration.sql" 2>$null)
    if ($added.Count -eq 0) { return $null }
    $parent = & git rev-parse --verify --quiet "$($added[$added.Count - 1].Trim())^" 2>$null
    if (-not $parent -or (Get-CommitLatestMigration $parent.Trim()) -ne $LatestMigration) { return $null }
    return $parent.Trim()
  } finally {
    Pop-Location
  }
}

function Get-DirectoryFileManifest([string]$BaseDir) {
  $entries = @()
  if (-not (Test-Path $BaseDir)) { return $entries }
  $fullBase = [System.IO.Path]::GetFullPath($BaseDir).TrimEnd('\') + '\'
  foreach ($f in (Get-ChildItem -Path $BaseDir -File -Recurse | Sort-Object FullName)) {
    $rel = $f.FullName.Substring($fullBase.Length) -replace '\\', '/'
    $hash = (Get-FileHash -Path $f.FullName -Algorithm SHA256).Hash
    $entries += [PSCustomObject]@{
      relativePath = $rel
      sizeBytes    = $f.Length
      sha256       = $hash
    }
  }
  return $entries
}

function Test-FileManifest([string]$BaseDir, [object[]]$Entries) {
  foreach ($entry in @($Entries)) {
    $relNative = ([string]$entry.relativePath) -replace '/', '\'
    $full = Join-Path $BaseDir $relNative
    if (-not (Test-Path $full)) {
      return [PSCustomObject]@{ Ok = $false; Error = "Missing backed-up file: $($entry.relativePath)" }
    }
    $actualHash = (Get-FileHash -Path $full -Algorithm SHA256).Hash
    if ($actualHash -ne [string]$entry.sha256) {
      return [PSCustomObject]@{ Ok = $false; Error = "Checksum mismatch on '$($entry.relativePath)'." }
    }
  }
  return [PSCustomObject]@{ Ok = $true; Error = $null }
}

function Set-DotEnvKeys([string]$Path, [hashtable]$Updates) {
  $lines = if (Test-Path $Path) {
    ((Get-Content -Path $Path -Raw -Encoding UTF8).TrimStart([char]0xFEFF) -split "`r?`n")
  } else {
    @()
  }
  $seen = @{}
  $outLines = New-Object System.Collections.Generic.List[string]
  foreach ($line in $lines) {
    $trimmed = $line.Trim()
    $handled = $false
    if ($trimmed -and -not $trimmed.StartsWith("#")) {
      $eq = $trimmed.IndexOf("=")
      if ($eq -gt 0) {
        $k = $trimmed.Substring(0, $eq).Trim()
        if ($Updates.ContainsKey($k)) {
          $outLines.Add("$k=`"$($Updates[$k])`"")
          $seen[$k] = $true
          $handled = $true
        }
      }
    }
    if (-not $handled) {
      $outLines.Add($line)
    }
  }
  foreach ($k in $Updates.Keys) {
    if (-not $seen.ContainsKey($k)) {
      $outLines.Add("$k=`"$($Updates[$k])`"")
    }
  }
  Write-Utf8NoBom -Path $Path -Content (($outLines -join "`r`n").TrimEnd() + "`r`n")
}

function Assert-PortsStopped([int[]]$Ports) {
  if (Test-Path $StateFile) {
    $st = Read-RuntimeState
    if ($null -ne $st -and ((Test-TrackedProcessRunning $st.backend) -or (Test-TrackedProcessRunning $st.frontend))) {
      throw "Managed Kost process is still running according to '$StateFile'. Stop it before proceeding."
    }
  }
  foreach ($p in $Ports) {
    $owner = Get-ListeningPortOwner -Port $p
    if ($null -ne $owner) {
      throw "Port $p is still occupied by PID $owner. Refusing to modify database files while a service is active."
    }
  }
}

function Get-AvailableUpgradeBackups([string]$BackupRoot) {
  $results = @()
  if (-not (Test-Path $BackupRoot)) { return $results }
  $dirs = Get-ChildItem -Path $BackupRoot -Directory -Filter "upgrade-*" | Sort-Object Name -Descending
  foreach ($d in $dirs) {
    $manifestPath = Join-Path $d.FullName "manifest.json"
    if (-not (Test-Path $manifestPath)) { continue }
    try {
      $m = Get-Content -Path $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
      $dbFile = Join-Path $d.FullName ([string]$m.database.file)
      $status = "VERIFIED"
      if (-not (Test-Path $dbFile)) {
        $status = "MISSING_DB"
      } else {
        $actualHash = (Get-FileHash -Path $dbFile -Algorithm SHA256).Hash
        if ($actualHash -ne [string]$m.database.sha256) {
          $status = "CHECKSUM_MISMATCH"
        }
      }
      $results += [PSCustomObject]@{
        BackupId               = [string]$m.backupId
        BundleDir              = $d.FullName
        ManifestPath           = $manifestPath
        Manifest               = $m
        CreatedAtUtc           = [string]$m.createdAtUtc
        LatestMigration        = [string]$m.latestMigration
        SchemaCompatibleCommit = [string]$m.schemaCompatibleCommit
        SizeBytes              = [int64]$m.database.sizeBytes
        Status                 = $status
      }
    } catch {
      $results += [PSCustomObject]@{
        BackupId               = $d.Name
        BundleDir              = $d.FullName
        ManifestPath           = $manifestPath
        Manifest               = $null
        CreatedAtUtc           = ""
        LatestMigration        = "unreadable"
        SchemaCompatibleCommit = ""
        SizeBytes              = 0
        Status                 = "INVALID_MANIFEST"
      }
    }
  }
  return $results
}

function Invoke-BackupList {
  $cfg = Resolve-InstallationConfig
  $backups = @(Get-AvailableUpgradeBackups $cfg.BackupDir)
  Write-Host "Kost v3.0.0 Recovery Backups ($($cfg.BackupDir))" -ForegroundColor Cyan
  Write-Host "--------------------------------------------------------------------------------"
  if ($backups.Count -eq 0) {
    Write-Host "No upgrade recovery backups found." -ForegroundColor Yellow
    return
  }
  foreach ($b in $backups) {
    $shortSha = if ($b.SchemaCompatibleCommit.Length -ge 7) { $b.SchemaCompatibleCommit.Substring(0, 7) } else { $b.SchemaCompatibleCommit }
    $sizeKb = [math]::Round($b.SizeBytes / 1024, 1)
    $color = if ($b.Status -eq "VERIFIED") { "Green" } else { "Red" }
    Write-Host ("{0,-28}  {1,-17}  {2,-36}  {3,-8}  {4,8} KB" -f $b.BackupId, $b.Status, $b.LatestMigration, $shortSha, $sizeKb) -ForegroundColor $color
  }
}

function Invoke-Upgrade {
  # 1. Validate repository, dependencies & active runtime configuration
  foreach ($cmd in @("node", "pnpm", "git")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
      Write-Host "Required command '$cmd' is not available on PATH. Upgrade aborted." -ForegroundColor Red
      exit 1
    }
  }
  if (-not (Test-Path (Join-Path $ApiDir "node_modules")) -or -not (Test-Path (Join-Path $WebDir "node_modules"))) {
    Write-Host "Workspace dependencies are missing in '$AppRoot'. Run 'Push-Location app; pnpm install --frozen-lockfile; Pop-Location' first." -ForegroundColor Red
    exit 1
  }

  # 2. Resolve actual database and persistent storage paths
  $cfg = Resolve-InstallationConfig
  if (-not (Test-Path $cfg.DbPath)) {
    Write-Host "Active SQLite database not found at '$($cfg.DbPath)'. Upgrade aborted (never creates an empty database)." -ForegroundColor Red
    exit 1
  }
  Assert-PathGitIgnored $cfg.BackupDir

  # 3. Identify currently installed database schema and compatible application version
  Write-Host "Inspecting active database schema and integrity..." -ForegroundColor Cyan
  $preVerify = Invoke-ApiDbVerify $cfg.DbPath
  if (-not $preVerify.ok) {
    Write-Host "Pre-upgrade database verification failed: $($preVerify.error)" -ForegroundColor Red
    exit 1
  }
  $appliedMigs = @($preVerify.appliedMigrations)
  $localMigs = @(Get-LocalMigrations $ApiDir)
  $pendingMigs = @($localMigs | Where-Object { $appliedMigs -notcontains $_ })
  $headCommit = ""
  Push-Location $RepoRoot
  try {
    $headCommit = (& git rev-parse HEAD 2>$null).Trim()
  } finally {
    Pop-Location
  }
  $compatCommit = Resolve-SchemaCompatibleCommit ([string]$preVerify.latestMigration)
  if (-not $compatCommit) {
    Write-Host "Upgrade aborted: no commit in this repository matches database schema '$($preVerify.latestMigration)', so there would be nothing to roll back to. Nothing was changed." -ForegroundColor Red
    exit 1
  }

  if (-not $NoStart) { Assert-ProductionSettings }

  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $suffixHex = New-HexSecret 2
  $backupId = "upgrade-$stamp-$suffixHex"
  $bundleDir = Join-Path $cfg.BackupDir $backupId

  Write-Host ""
  Write-Host "Kost v3.0.0 Local Upgrade Plan" -ForegroundColor Cyan
  Write-Host "----------------------------------------"
  Write-Host "Active DB         : $($cfg.DbPath)"
  Write-Host "Uploads dir       : $($cfg.UploadDir)"
  Write-Host "Backup target     : $bundleDir"
  Write-Host "Installed schema  : $($preVerify.latestMigration) ($($appliedMigs.Count) applied)"
  Write-Host "Pending migrations: $(if ($pendingMigs.Count -gt 0) { $pendingMigs -join ', ' } else { 'None (schema up to date)' })"
  Write-Host "Current HEAD      : $headCommit"
  Write-Host "Rollback commit   : $compatCommit"
  Write-Host "----------------------------------------"

  if ($DryRun) {
    Write-Host "Dry-run complete: validation succeeded. No processes were stopped and no files were modified." -ForegroundColor Green
    return
  }

  # 4. Stop application gracefully and verify process termination
  Write-Host "Stopping managed Kost services..." -ForegroundColor Cyan
  $stopped = Invoke-StopManaged
  if (-not $stopped) {
    Write-Host "Upgrade aborted: failed to stop managed Kost services." -ForegroundColor Red
    exit 1
  }
  Start-Sleep -Milliseconds 500
  Assert-PortsStopped @($cfg.ApiPort, $cfg.WebPort)

  # 5. Create protected backup bundle and consistent SQLite VACUUM INTO backup
  Protect-PrivateDirectory $cfg.BackupDir | Out-Null
  # The recovery set is an unencrypted copy of the database and api.env: never write it unprotected.
  if (-not (Protect-PrivateDirectory $bundleDir)) {
    Remove-Item -LiteralPath $bundleDir -ErrorAction SilentlyContinue
    Write-Host "Upgrade aborted: access to the recovery folder could not be restricted. Nothing was copied or migrated. Put BACKUP_DIR on an NTFS volume you control." -ForegroundColor Red
    exit 1
  }
  $configBackupDir = Join-Path $bundleDir "config"
  $uploadsBackupDir = Join-Path $bundleDir "uploads"
  New-Item -ItemType Directory -Path $configBackupDir -Force | Out-Null

  $backupDbFile = Join-Path $bundleDir "kost-vacuum.sqlite"
  Write-Host "Creating consistent SQLite VACUUM INTO backup..." -ForegroundColor Cyan
  $backupRes = Invoke-ApiDbBackup -SourceDbPath $cfg.DbPath -OutFilePath $backupDbFile
  if ($backupRes.ExitCode -ne 0 -or $null -eq $backupRes.Result) {
    Write-Host "Upgrade aborted: SQLite backup failed. $($backupRes.Raw)" -ForegroundColor Red
    exit 1
  }

  # 6. Back up configuration and persistent uploads (never log secret contents)
  Copy-ConfigWithoutBackupKeys $cfg.ApiEnvPath (Join-Path $configBackupDir "api.env")
  if (Test-Path $cfg.WebEnvPath) {
    Copy-Item -Path $cfg.WebEnvPath -Destination (Join-Path $configBackupDir "web.env.local") -Force
  }
  if (Test-Path $cfg.UploadDir) {
    Copy-Item -Path $cfg.UploadDir -Destination $uploadsBackupDir -Recurse -Force
  }

  # 7. Verify backup integrity, checksums and completeness
  Write-Host "Verifying backup integrity (PRAGMA integrity_check & SHA-256)..." -ForegroundColor Cyan
  $postBackupVerify = Invoke-ApiDbVerify $backupDbFile
  if (-not $postBackupVerify.ok) {
    Write-Host "Upgrade aborted: backup verification failed ($($postBackupVerify.error))." -ForegroundColor Red
    exit 1
  }
  if ($postBackupVerify.sha256 -ne [string]$backupRes.Result.sha256) {
    Write-Host "Upgrade aborted: backup SHA-256 verification mismatch." -ForegroundColor Red
    exit 1
  }
  $configManifest = @(Get-DirectoryFileManifest $configBackupDir)
  $uploadsManifest = @(Get-DirectoryFileManifest $uploadsBackupDir)
  $cfgCheck = Test-FileManifest $configBackupDir $configManifest
  $upCheck = Test-FileManifest $uploadsBackupDir $uploadsManifest
  if (-not $cfgCheck.Ok -or -not $upCheck.Ok) {
    Write-Host "Upgrade aborted: backup file completeness check failed." -ForegroundColor Red
    exit 1
  }

  # 8. Store recovery manifest
  $manifestObj = @{
    version                = 1
    backupId               = $backupId
    createdAtUtc           = (Get-Date).ToUniversalTime().ToString("o")
    preUpgradeHeadCommit   = $headCommit
    schemaCompatibleCommit = $compatCommit
    appliedMigrations      = @($postBackupVerify.appliedMigrations)
    latestMigration        = $postBackupVerify.latestMigration
    pendingMigrations      = @($pendingMigs)
    sourcePaths            = @{
      dbPath     = $cfg.DbPath
      apiEnvPath = $cfg.ApiEnvPath
      webEnvPath = $cfg.WebEnvPath
      dataDir    = $cfg.DataDir
      uploadDir  = $cfg.UploadDir
      backupDir  = $cfg.BackupDir
    }
    database               = @{
      file           = "kost-vacuum.sqlite"
      sizeBytes      = $postBackupVerify.sizeBytes
      sha256         = $postBackupVerify.sha256
      integrityCheck = $postBackupVerify.integrityCheck
    }
    configFiles            = $configManifest
    uploads                = $uploadsManifest
    verified               = $true
  }
  Write-Utf8NoBom -Path (Join-Path $bundleDir "manifest.json") -Content (($manifestObj | ConvertTo-Json -Depth 6) + "`r`n")
  Write-Host "Recovery backup verified: $backupId (SHA-256: $($postBackupVerify.sha256))" -ForegroundColor Green
  Write-Host "This local recovery set is NOT encrypted. It holds no backup key; older sets are removed after RECOVERY_RETENTION_DAYS (default 30)." -ForegroundColor Yellow

  Set-RecoveryHold $cfg.BackupDir "upgrade $backupId"

  # 9. Generate Prisma client and apply pending migrations
  $savedDb = $env:DATABASE_URL
  $env:DATABASE_URL = "file:" + ($cfg.DbPath -replace '\\', '/')
  try {
    if (-not $SkipGenerate) {
      Write-Host "Generating Prisma client..." -ForegroundColor Cyan
      Invoke-PnpmInApp @("--filter", "@kost/api", "db:generate")
      if ($LASTEXITCODE -ne 0) {
        Write-Host "Upgrade aborted: Prisma client generation failed. Application was NOT started." -ForegroundColor Red
        Write-Host "Recovery backup preserved: $backupId (restore with: .\scripts\kost-local.ps1 rollback -BackupId $backupId)" -ForegroundColor Yellow
        exit 1
      }
    }

    Write-Host "Applying pending Prisma migrations..." -ForegroundColor Cyan
    Invoke-PnpmInApp @("--filter", "@kost/api", "db:migrate")
    if ($LASTEXITCODE -ne 0) {
      Write-Host "Upgrade aborted: database migration FAILED. Application was NOT started." -ForegroundColor Red
      Write-Host "Run rollback to recover safely: .\scripts\kost-local.ps1 rollback -BackupId $backupId" -ForegroundColor Yellow
      exit 1
    }

    Write-Host "Verifying post-migration database integrity and schema status..." -ForegroundColor Cyan
    Invoke-PnpmInApp @("--filter", "@kost/api", "exec", "prisma", "migrate", "status")
    if ($LASTEXITCODE -ne 0) {
      Write-Host "Upgrade aborted: prisma migrate status reported an issue. Application was NOT started." -ForegroundColor Red
      Write-Host "Run rollback to recover safely: .\scripts\kost-local.ps1 rollback -BackupId $backupId" -ForegroundColor Yellow
      exit 1
    }
  } finally {
    $env:DATABASE_URL = $savedDb
  }

  $postMigVerify = Invoke-ApiDbVerify $cfg.DbPath
  if (-not $postMigVerify.ok) {
    Write-Host "Upgrade aborted: post-migration PRAGMA integrity_check failed ($($postMigVerify.error)). Application was NOT started." -ForegroundColor Red
    Write-Host "Run rollback to recover safely: .\scripts\kost-local.ps1 rollback -BackupId $backupId" -ForegroundColor Yellow
    exit 1
  }

  if ($NoStart) {
    Clear-RecoveryHold $cfg.BackupDir
    Write-Host "Upgrade migration complete (-NoStart specified). Recovery backup ID: $backupId" -ForegroundColor Green
    return
  }

  # 10 & 11. Start application and verify health, readiness & web files
  Write-Host "Starting upgraded Kost application..." -ForegroundColor Cyan
  $savedDbForStart = $DatabaseUrl
  $script:DatabaseUrl = "file:" + ($cfg.DbPath -replace '\\', '/')
  try {
    Invoke-StartManaged
  } catch {
    Write-Host "Upgrade startup failed: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Run rollback to recover safely: .\scripts\kost-local.ps1 rollback -BackupId $backupId" -ForegroundColor Yellow
    exit 1
  } finally {
    $script:DatabaseUrl = $savedDbForStart
  }

  Clear-RecoveryHold $cfg.BackupDir

  # 12. Report verified upgrade result and recovery backup ID
  Write-Host ""
  Write-Host "Upgrade completed successfully." -ForegroundColor Green
  Write-Host "  Schema version : $($postMigVerify.latestMigration) ($($postMigVerify.appliedMigrations.Count) migrations applied)"
  Write-Host "  Recovery backup: $backupId"
  Write-Host "  Backup path    : $bundleDir"
}

function Test-RollbackWorktreeValid([string]$WorktreePath, [string]$ExpectedCommit) {
  if (-not (Test-Path $WorktreePath)) {
    return [PSCustomObject]@{ Exists = $false; Valid = $false; Reason = "not_found" }
  }
  $fullTarget = [System.IO.Path]::GetFullPath($WorktreePath).TrimEnd('\')
  Push-Location $RepoRoot
  try {
    $porcelain = @(& git worktree list --porcelain 2>$null)
  } finally {
    Pop-Location
  }
  $registeredPaths = @()
  foreach ($line in $porcelain) {
    if ($line -like "worktree *") {
      $p = $line.Substring(9).Trim()
      $registeredPaths += [System.IO.Path]::GetFullPath($p).TrimEnd('\')
    }
  }
  $isRegistered = $registeredPaths | Where-Object { $_.Equals($fullTarget, [System.StringComparison]::OrdinalIgnoreCase) }
  if (-not $isRegistered) {
    return [PSCustomObject]@{ Exists = $true; Valid = $false; Reason = "Directory '$WorktreePath' exists but is NOT a registered Git worktree of this repository." }
  }
  $wtHead = (& git -C $WorktreePath rev-parse HEAD 2>$null).Trim()
  if ($wtHead -ne $ExpectedCommit) {
    return [PSCustomObject]@{ Exists = $true; Valid = $false; Reason = "Existing worktree '$WorktreePath' is at commit '$wtHead', expected '$ExpectedCommit'." }
  }
  $wtDirty = @(& git -C $WorktreePath status --porcelain --untracked-files=no 2>$null)
  if ($wtDirty.Count -gt 0) {
    return [PSCustomObject]@{ Exists = $true; Valid = $false; Reason = "Existing worktree '$WorktreePath' has uncommitted modifications." }
  }
  return [PSCustomObject]@{ Exists = $true; Valid = $true; Reason = "ok" }
}

function Invoke-Rollback {
  $cfg = Resolve-InstallationConfig
  $backups = @(Get-AvailableUpgradeBackups $cfg.BackupDir)
  if ($backups.Count -eq 0) {
    Write-Host "No upgrade recovery backups found in '$($cfg.BackupDir)'." -ForegroundColor Red
    exit 1
  }

  # 1. Select backup
  $selected = $null
  if ($BackupId) {
    $selected = $backups | Where-Object { $_.BackupId -eq $BackupId } | Select-Object -First 1
    if ($null -eq $selected) {
      Write-Host "Backup ID '$BackupId' not found. Run '.\scripts\kost-local.ps1 backup-list' to view available backups." -ForegroundColor Red
      exit 1
    }
  } else {
    Write-Host "Available verified recovery backups:" -ForegroundColor Cyan
    for ($i = 0; $i -lt $backups.Count; $i++) {
      $b = $backups[$i]
      $shortSha = if ($b.SchemaCompatibleCommit.Length -ge 7) { $b.SchemaCompatibleCommit.Substring(0, 7) } else { $b.SchemaCompatibleCommit }
      Write-Host ("  [{0}] {1} | {2} | schema={3} | commit={4}" -f ($i + 1), $b.BackupId, $b.Status, $b.LatestMigration, $shortSha)
    }
    $choice = Read-Host "Enter backup number to restore (or press Enter to cancel)"
    if (-not $choice -or $choice -notmatch '^\d+$') {
      Write-Host "Rollback cancelled." -ForegroundColor Yellow
      exit 1
    }
    $idx = [int]$choice - 1
    if ($idx -lt 0 -or $idx -ge $backups.Count) {
      Write-Host "Invalid selection. Rollback cancelled." -ForegroundColor Red
      exit 1
    }
    $selected = $backups[$idx]
  }

  if ($null -eq $selected.Manifest) {
    Write-Host "Selected backup '$($selected.BackupId)' has an invalid or unreadable manifest. Rollback aborted." -ForegroundColor Red
    exit 1
  }
  $manifest = $selected.Manifest
  $backupDbFile = Join-Path $selected.BundleDir ([string]$manifest.database.file)

  # 2. Validate backup integrity, checksums and schema compatibility BEFORE modifying anything
  Write-Host "Validating recovery backup '$($selected.BackupId)'..." -ForegroundColor Cyan
  if (-not (Test-Path $backupDbFile)) {
    Write-Host "Rollback aborted: backup database file missing at '$backupDbFile'." -ForegroundColor Red
    exit 1
  }
  $actualDbHash = (Get-FileHash -Path $backupDbFile -Algorithm SHA256).Hash
  if ($actualDbHash -ne [string]$manifest.database.sha256) {
    Write-Host "Rollback aborted: backup SHA-256 checksum mismatch (expected $($manifest.database.sha256), got $actualDbHash)." -ForegroundColor Red
    exit 1
  }
  $dbCheck = Invoke-ApiDbVerify $backupDbFile
  if (-not $dbCheck.ok) {
    Write-Host "Rollback aborted: backup failed PRAGMA integrity_check ($($dbCheck.error))." -ForegroundColor Red
    exit 1
  }
  $cfgCheck = Test-FileManifest (Join-Path $selected.BundleDir "config") @($manifest.configFiles)
  if (-not $cfgCheck.Ok) {
    Write-Host "Rollback aborted: $($cfgCheck.Error)" -ForegroundColor Red
    exit 1
  }
  $upCheck = Test-FileManifest (Join-Path $selected.BundleDir "uploads") @($manifest.uploads)
  if (-not $upCheck.Ok) {
    Write-Host "Rollback aborted: $($upCheck.Error)" -ForegroundColor Red
    exit 1
  }

  $localMigs = @(Get-LocalMigrations $ApiDir)
  $backupMigs = @($dbCheck.appliedMigrations)
  $newerLocalMigs = @($localMigs | Where-Object { $backupMigs -notcontains $_ })
  $needsOlderApp = ($newerLocalMigs.Count -gt 0)
  $targetCommit = [string]$manifest.schemaCompatibleCommit
  if ($needsOlderApp) {
    # A recovery set may name a commit that cannot run its database; check, and look again if so.
    Push-Location $RepoRoot
    try { $recorded = Get-CommitLatestMigration $targetCommit } finally { Pop-Location }
    if ($recorded -ne [string]$dbCheck.latestMigration) {
      $targetCommit = [string](Resolve-SchemaCompatibleCommit ([string]$dbCheck.latestMigration))
    }
  }
  $shortTarget = if ($targetCommit.Length -ge 7) { $targetCommit.Substring(0, 7) } else { $targetCommit }
  $worktreePath = if ($RollbackWorktree) {
    [System.IO.Path]::GetFullPath($RollbackWorktree)
  } else {
    Join-Path (Split-Path -Parent $RepoRoot) "Kost-rollback-$shortTarget"
  }

  # Validate any existing rollback worktree upfront before asking for confirmation or touching data
  if ($needsOlderApp) {
    if (-not $targetCommit) {
      Write-Host "Rollback aborted: backup manifest does not record a compatible application commit for schema '$($dbCheck.latestMigration)'." -ForegroundColor Red
      exit 1
    }
    Push-Location $RepoRoot
    try {
      & git cat-file -e "$targetCommit^{commit}" 2>$null
      $commitExists = ($LASTEXITCODE -eq 0)
    } finally {
      Pop-Location
    }
    if (-not $commitExists) {
      Write-Host "Rollback aborted: compatible commit '$targetCommit' is not available in local Git history." -ForegroundColor Red
      exit 1
    }
    $wtCheck = Test-RollbackWorktreeValid -WorktreePath $worktreePath -ExpectedCommit $targetCommit
    if ($wtCheck.Exists -and -not $wtCheck.Valid) {
      Write-Host "Rollback aborted: $($wtCheck.Reason)" -ForegroundColor Red
      Write-Host "Pass a clean path with -RollbackWorktree or remove/inspect the existing directory manually." -ForegroundColor Yellow
      exit 1
    }
  }

  # 3. Clear warning & explicit confirmation
  Write-Host ""
  Write-Host "WARNING: Financial data changes made AFTER $($manifest.createdAtUtc) will NOT be present in the restored database." -ForegroundColor Yellow
  Write-Host "A copy of the current/failed database and persistent data will be preserved first." -ForegroundColor Cyan
  Write-Host "  Backup ID       : $($selected.BackupId)"
  Write-Host "  Target DB       : $($cfg.DbPath)"
  Write-Host "  Target schema   : $($dbCheck.latestMigration)"
  if ($needsOlderApp) {
    Write-Host "  App rollback    : Git worktree at '$worktreePath' (commit $shortTarget; v3.0.0 untouched)"
  } else {
    Write-Host "  App rollback    : Not required (current HEAD is schema-compatible)"
  }

  if (-not $ConfirmRollback) {
    $ack = Read-Host "Type RESTORE to confirm rollback"
    if ($ack -ne "RESTORE") {
      Write-Host "Rollback cancelled by user." -ForegroundColor Yellow
      exit 1
    }
  }

  # 4. Stop application and verify termination
  $stopped = Invoke-StopManaged
  if (-not $stopped) {
    Write-Host "Rollback aborted: failed to stop managed Kost processes." -ForegroundColor Red
    exit 1
  }
  Start-Sleep -Milliseconds 500
  Assert-PortsStopped @($cfg.ApiPort, $cfg.WebPort)

  Set-RecoveryHold $cfg.BackupDir "rollback $($selected.BackupId)"

  # 5. Preserve failed upgraded database and persistent data BEFORE restoring
  $failStamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $failDir = Join-Path $cfg.BackupDir "failed-upgrade-$failStamp-$(New-HexSecret 2)"
  Protect-PrivateDirectory $failDir | Out-Null
  foreach ($suffix in @("", "-wal", "-shm")) {
    $src = "$($cfg.DbPath)$suffix"
    if (Test-Path $src) {
      Copy-Item -Path $src -Destination (Join-Path $failDir ([System.IO.Path]::GetFileName($src))) -Force
    }
  }
  if (Test-Path $cfg.ApiEnvPath) {
    Copy-ConfigWithoutBackupKeys $cfg.ApiEnvPath (Join-Path $failDir "api.env")
  }
  if (Test-Path $cfg.WebEnvPath) {
    Copy-Item -Path $cfg.WebEnvPath -Destination (Join-Path $failDir "web.env.local") -Force
  }
  if (Test-Path $cfg.UploadDir) {
    Copy-Item -Path $cfg.UploadDir -Destination (Join-Path $failDir "uploads") -Recurse -Force
  }
  Write-Host "Preserved pre-rollback state in: $failDir" -ForegroundColor Cyan

  # 6. Restore verified database, configuration and uploads
  foreach ($suffix in @("-wal", "-shm")) {
    if (Test-Path "$($cfg.DbPath)$suffix") {
      Remove-Item -Path "$($cfg.DbPath)$suffix" -Force
    }
  }
  Copy-Item -Path $backupDbFile -Destination $cfg.DbPath -Force
  $restoredHash = (Get-FileHash -Path $cfg.DbPath -Algorithm SHA256).Hash
  if ($restoredHash -ne [string]$manifest.database.sha256) {
    Write-Host "Rollback error: restored database SHA-256 mismatch!" -ForegroundColor Red
    exit 1
  }
  $restoredVerify = Invoke-ApiDbVerify $cfg.DbPath
  if (-not $restoredVerify.ok) {
    Write-Host "Rollback error: restored database failed PRAGMA integrity_check ($($restoredVerify.error))." -ForegroundColor Red
    exit 1
  }

  $backedApiEnv = Join-Path $selected.BundleDir "config\api.env"
  if (Test-Path $backedApiEnv) {
    $keyBefore = [string](Read-DotEnvMap $cfg.ApiEnvPath)["APP_ENCRYPTION_KEY"]
    Restore-ConfigKeepingBackupKeys $backedApiEnv $cfg.ApiEnvPath
    if ($keyBefore -and $keyBefore -ne [string](Read-DotEnvMap $cfg.ApiEnvPath)["APP_ENCRYPTION_KEY"]) {
      Write-Host "WARNING: the application key from before the last key change is in use again, and the sessions and two-factor secrets of that time with it. Run 'rotate-keys' again before Kost is reachable from outside." -ForegroundColor Red
    }
  }
  $backedWebEnv = Join-Path $selected.BundleDir "config\web.env.local"
  if (Test-Path $backedWebEnv) {
    Copy-Item -Path $backedWebEnv -Destination $cfg.WebEnvPath -Force
  }
  $backedUploads = Join-Path $selected.BundleDir "uploads"
  if (Test-Path $backedUploads) {
    if (-not (Test-Path $cfg.UploadDir)) {
      New-Item -ItemType Directory -Path $cfg.UploadDir -Force | Out-Null
    }
    Copy-Item -Path (Join-Path $backedUploads "*") -Destination $cfg.UploadDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-Host "Database, configuration and uploads restored and verified (integrity=ok)." -ForegroundColor Green

  # 7. Prepare validated rollback worktree if older application version is required
  $restoredDbUrl = "file:" + ($cfg.DbPath -replace '\\', '/')
  if ($needsOlderApp) {
    $wtCheck = Test-RollbackWorktreeValid -WorktreePath $worktreePath -ExpectedCommit $targetCommit
    if ($wtCheck.Exists -and $wtCheck.Valid) {
      Write-Host "Reusing validated rollback worktree at '$worktreePath' (commit $shortTarget)." -ForegroundColor Cyan
    } else {
      $rbBranch = "rollback/$shortTarget-$failStamp"
      Write-Host "Creating non-destructive rollback worktree '$worktreePath' on branch '$rbBranch' ($shortTarget)..." -ForegroundColor Cyan
      Push-Location $RepoRoot
      try {
        & git worktree add -b $rbBranch $worktreePath $targetCommit
        if ($LASTEXITCODE -ne 0) {
          Write-Host "Failed to create rollback worktree at '$worktreePath'." -ForegroundColor Red
          exit 1
        }
      } finally {
        Pop-Location
      }
    }

    # Ensure rollback worktree uses exact restored persistent storage paths without touching secrets
    $wtApiDir = Join-Path $worktreePath "app\apps\api"
    $wtWebDir = Join-Path $worktreePath "app\apps\web"
    $wtApiEnv = Join-Path $wtApiDir ".env"
    Copy-Item -Path $cfg.ApiEnvPath -Destination $wtApiEnv -Force
    Set-DotEnvKeys -Path $wtApiEnv -Updates @{
      DATABASE_URL = $restoredDbUrl
      DATA_DIR     = $cfg.DataDir
      UPLOAD_DIR   = $cfg.UploadDir
      BACKUP_DIR   = $cfg.BackupDir
    }
    if (Test-Path $cfg.WebEnvPath) {
      Copy-Item -Path $cfg.WebEnvPath -Destination (Join-Path $wtWebDir ".env.local") -Force
    }

    Push-Location (Join-Path $worktreePath "app")
    try {
      if (-not (Test-Path (Join-Path $wtApiDir "node_modules"))) {
        Write-Host "Installing dependencies in rollback worktree..." -ForegroundColor Cyan
        & pnpm install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
      }
      if (-not $SkipGenerate) {
        Write-Host "Generating compatible Prisma client in rollback worktree..." -ForegroundColor Cyan
        & pnpm --filter @kost/api db:generate
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
      }
    } finally {
      Pop-Location
    }

    if (-not $NoStart) {
      # Never the older start script: before this version it ran a development server on every address.
      Write-Host "Starting compatible Kost ($shortTarget) from rollback worktree, on this machine only..." -ForegroundColor Cyan
      & $PSCommandPath start -AppRootOverride (Join-Path $worktreePath "app") -BindHost "127.0.0.1" -DatabaseUrl $restoredDbUrl -WebPort $cfg.WebPort -RuntimeDirPath $RuntimeDir
      if ($LASTEXITCODE -ne 0) {
        Write-Host "Rollback startup failed from '$worktreePath'." -ForegroundColor Red
        exit 1
      }
    }
    Write-Host ""
    Write-Host "SECURITY: the older version has known access-control defects. It listens on 127.0.0.1 only. Keep it away from your reverse proxy and other users until you are back on the current version." -ForegroundColor Red
    Write-Host ""
    Write-Host "Rollback complete (compatible commit $shortTarget in '$worktreePath'; main v3.0.0 untouched)." -ForegroundColor Green
    Write-Host "Failed state preserved at: $failDir" -ForegroundColor Cyan
  } else {
    if (-not $NoStart) {
      Write-Host "Starting Kost against restored database..." -ForegroundColor Cyan
      $savedDbForStart = $DatabaseUrl
      $script:DatabaseUrl = $restoredDbUrl
      try {
        Invoke-StartManaged
      } finally {
        $script:DatabaseUrl = $savedDbForStart
      }
    }
    Write-Host ""
    Write-Host "Rollback complete and verified." -ForegroundColor Green
    Write-Host "Failed state preserved at: $failDir" -ForegroundColor Cyan
  }
  Clear-RecoveryHold $cfg.BackupDir
}

# The external host name belongs to one installation: take it from the environment or
# that installation's own settings, never from a built-in default.
# Replaces the application key and, where there is one, the backup key. The old keys stay in the
# settings as previous keys, so nothing becomes unreadable if this stops halfway: run it to the end
# with 'rotate-keys' again, or start Kost and rotate later.
function Invoke-RotateKeys {
  $cfg = Resolve-InstallationConfig
  if (-not (Test-Path -LiteralPath $cfg.DbPath)) { throw "Database not found at '$($cfg.DbPath)'. Nothing was changed." }
  Assert-PortsStopped @($cfg.ApiPort, $cfg.WebPort)
  $settings = Read-DotEnvMap $ApiEnvPath
  if ([string]$settings["APP_ENCRYPTION_KEY"] -notmatch '^[0-9a-fA-F]{64}$') { throw "APP_ENCRYPTION_KEY in '$ApiEnvPath' is missing or not 64 hex characters. Nothing was changed." }
  $verify = Invoke-ApiDbVerify $cfg.DbPath
  if (-not $verify.ok) { throw "The database did not pass its integrity check ($($verify.error)). Nothing was changed." }

  $names = @("APP_ENCRYPTION")
  if ($settings["BACKUP_ENCRYPTION_KEY"]) { $names += "BACKUP_ENCRYPTION" }
  Write-Host "Keys to replace: $(($names | ForEach-Object { "${_}_KEY" }) -join ', ')" -ForegroundColor Cyan
  if ($DryRun) {
    Write-Host "Dry run: the settings, the database and the keys were not changed." -ForegroundColor Yellow
    return
  }
  $updates = @{}
  foreach ($name in $names) {
    $old = @([string]$settings["${name}_KEY"]) + @(([string]$settings["${name}_PREVIOUS_KEYS"]) -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $updates["${name}_KEY"] = New-HexSecret 32
    $updates["${name}_PREVIOUS_KEYS"] = ($old | Select-Object -Unique) -join ','
  }
  # Written beside the settings and then swapped in, so the only copy of a key is never half a file.
  $next = "$ApiEnvPath.$([guid]::NewGuid().ToString('N')).tmp"
  try {
    Copy-Item -LiteralPath $ApiEnvPath -Destination $next
    Set-DotEnvKeys -Path $next -Updates $updates
    [System.IO.File]::Replace($next, $ApiEnvPath, [NullString]::Value)
  } finally {
    if (Test-Path -LiteralPath $next) { Remove-Item -LiteralPath $next -Force }
  }

  $saved = @{}
  $values = @{ KOST_ENV_FILE = $ApiEnvPath; DATABASE_URL = "file:" + ($cfg.DbPath -replace '\\', '/') }
  # Handed over as well: a key set in this window would otherwise win over the settings file.
  $current = Read-DotEnvMap $ApiEnvPath
  foreach ($name in @("APP_ENCRYPTION_KEY", "APP_ENCRYPTION_PREVIOUS_KEYS", "BACKUP_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_PREVIOUS_KEYS")) { $values[$name] = [string]$current[$name] }
  foreach ($name in $values.Keys) {
    $saved[$name] = [Environment]::GetEnvironmentVariable($name)
    [Environment]::SetEnvironmentVariable($name, $values[$name])
  }
  try {
    Invoke-PnpmInApp @("--filter", "@kost/api", "cli:reseal-secrets")
    $code = $LASTEXITCODE
  } finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name]) }
  }
  if ($code -ne 0) {
    throw "The new keys are in '$ApiEnvPath' with the old ones kept as previous keys, but the database step failed. Two-factor sign-in still works. Fix the cause and run rotate-keys again."
  }
  Write-Host ""
  Write-Host "Keys replaced. Everyone has to sign in again." -ForegroundColor Green
  if ($names.Count -gt 1) {
    Write-Host "Copy the new BACKUP_ENCRYPTION_KEY to where you keep it apart from the backups, and keep the old one for older backups." -ForegroundColor Yellow
  }
  Write-Host "A secret that somebody has already read is not made safe by this: those members must also change password and set up two-factor sign-in again." -ForegroundColor Yellow
}

function Resolve-ExternalDomain {
  if ($env:KOST_EXTERNAL_DOMAIN) { return $env:KOST_EXTERNAL_DOMAIN.Trim() }
  if (-not (Test-Path -LiteralPath $ApiEnvPath)) { return "" }
  $settings = Read-DotEnvMap $ApiEnvPath
  if ($settings["KOST_EXTERNAL_DOMAIN"]) { return ([string]$settings["KOST_EXTERNAL_DOMAIN"]).Trim() }
  foreach ($origin in ([string]$settings["CORS_ORIGINS"]).Split(',')) {
    $uri = $null
    if ([System.Uri]::TryCreate($origin.Trim(), [System.UriKind]::Absolute, [ref]$uri) -and
        $uri.Scheme -eq 'https' -and $uri.HostNameType -eq 'Dns' -and $uri.Host -ne 'localhost') {
      return $uri.Host
    }
  }
  return ""
}
if (-not $ExternalDomain) { $ExternalDomain = Resolve-ExternalDomain }

switch ($Action) {
  "start" {
    Invoke-StartManaged
  }

  "backup-list" {
    Invoke-BackupList
  }

  "upgrade" {
    Invoke-Upgrade
  }

  "rollback" {
    Invoke-Rollback
  }

  "rotate-keys" {
    Invoke-RotateKeys
  }

  "migrate-local" {
    Invoke-MigrateLocal
  }

  "setup-code" {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
      Write-Error "Node.js is not available on PATH."
      exit 1
    }
    $cliJs = Join-Path $ApiDir "dist\cli\kost.js"
    if (-not (Test-Path $cliJs)) {
      Write-Host "Building @kost/api CLI..." -ForegroundColor Cyan
      Invoke-PnpmInApp @("--filter", "@kost/api", "build")
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    $savedDb = $env:DATABASE_URL
    if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }
    Push-Location $ApiDir
    try {
      & node "dist/cli/kost.js" "setup-code"
      $code = $LASTEXITCODE
    } finally {
      Pop-Location
      $env:DATABASE_URL = $savedDb
    }
    exit $code
  }

  "stop" {
    $ok = Invoke-StopManaged
    if (-not $ok) { exit 1 }
  }

  "restart" {
    Assert-ProductionSettings
    $ok = Invoke-StopManaged
    if (-not $ok) {
      Write-Host "Restart aborted because existing managed process(es) could not be stopped." -ForegroundColor Red
      exit 1
    }
    Start-Sleep -Milliseconds 500
    Invoke-StartManaged
  }

  "status" {
    Invoke-Status
  }

  "logs" {
    Invoke-Logs
  }

  "init-env" {
    if (Test-LegacyLocalInstallPending) {
      Write-Host "Legacy local environment detected at '$LegacyApiEnvPath'." -ForegroundColor Yellow
      Write-Host "Refusing to generate new secrets. Run '.\scripts\kost-local.ps1 migrate-local' to preserve your existing secrets and database." -ForegroundColor Yellow
      exit 1
    }
    if (Test-Path $ApiEnvPath) {
      Write-Host "Keeping existing $ApiEnvPath (never overwritten automatically)." -ForegroundColor Yellow
    } else {
      $encKey = New-HexSecret 32
      $backupKey = New-HexSecret 32
      $db = if ($DatabaseUrl) { $DatabaseUrl } else { "file:../data/kost-integration.db" }
      $apiEnvContent = @"
NODE_ENV=production
# Used by start-api only. The installation listens on KOST_WEB_HOST, port $WebPort.
PORT=$ApiPort
HOST=127.0.0.1
# 127.0.0.1: only this machine, such as a reverse proxy on it. See docs/deployment/windows-production.md
# before naming another address.
KOST_WEB_HOST=127.0.0.1
DATABASE_URL="$db"
DATA_DIR="./data"
BACKUP_DIR="./data/backups"
UPLOAD_DIR="./data/uploads"
APP_ENCRYPTION_KEY="$encKey"
BACKUP_ENCRYPTION_KEY="$backupKey"
KOST_SETUP_MODE="interactive"
CORS_ORIGINS="http://localhost:$WebPort$(if ($ExternalDomain) { ',https://' + $ExternalDomain })"
COOKIE_SECURE=false
COOKIE_SAME_SITE="lax"
TRUST_PROXY=loopback
LOG_LEVEL="info"
SCHEDULER_ENABLED=true
"@ + "`r`n"
      Write-Utf8NoBom -Path $ApiEnvPath -Content $apiEnvContent
      Write-Host "Created $ApiEnvPath (UTF-8 without BOM) with freshly generated APP_ENCRYPTION_KEY, BACKUP_ENCRYPTION_KEY and interactive setup mode." -ForegroundColor Green
      Write-Host "Keep a copy of BACKUP_ENCRYPTION_KEY somewhere else than the backups: without it, encrypted backups cannot be restored." -ForegroundColor Yellow
      Write-Host "After starting Kost, generate a one-time activation code with: .\scripts\kost-local.ps1 setup-code" -ForegroundColor Cyan
    }

    if (Test-Path $WebEnvPath) {
      Write-Host "Keeping existing $WebEnvPath (never overwritten automatically)." -ForegroundColor Yellow
    } else {
      $webEnvContent = @"
VITE_KOST_API_MODE=real
VITE_KOST_API_BASE_URL=/api/v1
"@ + "`r`n"
      Write-Utf8NoBom -Path $WebEnvPath -Content $webEnvContent
      Write-Host "Created $WebEnvPath (UTF-8 without BOM) configured for real backend mode via same-origin /api/v1." -ForegroundColor Green
    }
  }

  "migrate" {
    if ((Test-LegacyLocalInstallPending) -and -not $DatabaseUrl) {
      Write-Host "Legacy local environment detected at '$LegacyApiEnvPath'." -ForegroundColor Yellow
      Write-Host "Refusing to create a new empty database under '$ApiDir'. Run '.\scripts\kost-local.ps1 migrate-local' first." -ForegroundColor Yellow
      exit 1
    }
    if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }
    Invoke-PnpmInApp @("--filter", "@kost/api", "db:generate")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Invoke-PnpmInApp @("--filter", "@kost/api", "db:migrate")
    exit $LASTEXITCODE
  }

  "start-mock" {
    $env:VITE_KOST_API_MODE = "mock"
    Write-Host "DEVELOPMENT: starting the Kost frontend in MOCK mode on 127.0.0.1:$WebPort..." -ForegroundColor Yellow
    Invoke-PnpmInApp @("--filter", "@kost/web", "exec", "vite", "--port", "$WebPort", "--strictPort")
    exit $LASTEXITCODE
  }

  "start-api" {
    if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }
    $env:PORT = "$ApiPort"
    $env:HOST = "127.0.0.1"
    $env:NODE_ENV = "development"
    Write-Host "DEVELOPMENT: starting Kost NestJS backend in foreground watch mode on 127.0.0.1:$ApiPort..." -ForegroundColor Cyan
    Invoke-PnpmInApp @("--filter", "@kost/api", "dev")
    exit $LASTEXITCODE
  }

  "start-web-real" {
    $env:KOST_API_PORT = "$ApiPort"
    $env:VITE_KOST_API_MODE = "real"
    $env:VITE_KOST_API_BASE_URL = "/api/v1"
    Write-Host "DEVELOPMENT: starting the Kost frontend in REAL mode on 127.0.0.1:$WebPort -> /api proxy 127.0.0.1:$ApiPort. Never put this server behind a reverse proxy." -ForegroundColor Yellow
    Invoke-PnpmInApp @("--filter", "@kost/web", "exec", "vite", "--port", "$WebPort", "--strictPort")
    exit $LASTEXITCODE
  }

  "backup" {
    if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }
    Invoke-PnpmInApp @("--filter", "@kost/api", "cli:backup")
    exit $LASTEXITCODE
  }

  "test-all" {
    Invoke-PnpmInApp @("lint")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Invoke-PnpmInApp @("typecheck")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Invoke-PnpmInApp @("api:typecheck")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Invoke-PnpmInApp @("build")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Invoke-PnpmInApp @("api:build")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Invoke-PnpmInApp @("exec", "vitest", "run", "packages/domain", "packages/mock-api", "apps/web/src/branding.test.ts", "apps/web/src/mobile-ux.test.tsx", "apps/web/src/real-integration.test.tsx", "apps/web/src/ui-refinements.test.tsx", "apps/web/src/app.test.tsx", "--testTimeout=15000")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Invoke-PnpmInApp @("exec", "vitest", "run", "apps/web/src/workflows.test.tsx", "--testTimeout=15000")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Invoke-PnpmInApp @("api:test")
    exit $LASTEXITCODE
  }
}

exit 0
