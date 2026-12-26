<#
.SYNOPSIS
  Unified local lifecycle and operations helper for Kost v3.0.0 (Windows PowerShell 5.1 compatible).

.DESCRIPTION
  Manages the full local Kost v3.0.0 stack from C:\Git\Kost without
  requiring administrator privileges or multiple manually opened terminals:
    - start          : Validate env/DB/ports, build & start backend (127.0.0.1:3001) + real-mode frontend (0.0.0.0:5173), verify health/readiness/proxy
    - setup-code     : Generate a temporary single-use 6-digit first-run activation code via the shared Kost CLI
    - stop           : Gracefully stop managed backend and frontend processes (never kills unrelated processes)
    - restart        : Stop and restart both managed services
    - status         : Show managed PIDs, ports, API mode, and live health/readiness/proxy checks
    - logs           : Show backend and/or frontend log output
    - start-mock     : Start isolated mock frontend on port 5173 (no backend/DB required)
    - init-env       : Create apps\api\.env (UTF-8 without BOM) and apps\web\.env.local if absent (never overwrites)
    - migrate        : Run Prisma generate + migrate deploy (non-destructive)
    - start-api      : Run backend in foreground watch mode (tsc + node --watch)
    - start-web-real : Run real-mode frontend in foreground
    - backup         : Create WAL-safe SQLite backup via CLI
    - test-all       : Run lint, typecheck, production builds, and full web/package/API test suites

.EXAMPLE
  .\scripts\kost-local.ps1 start
  .\scripts\kost-local.ps1 status
  .\scripts\kost-local.ps1 logs -Service backend -Tail 60
  .\scripts\kost-local.ps1 restart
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
  [string]$RuntimeDirPath = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$AppRoot = Join-Path $RepoRoot "app"
$ApiDir = Join-Path $AppRoot "apps\api"
$WebDir = Join-Path $AppRoot "apps\web"
$DataDir = Join-Path $ApiDir "data"
$ApiEnvPath = Join-Path $ApiDir ".env"
$WebEnvPath = Join-Path $WebDir ".env.local"
$LegacyApiEnvPath = Join-Path $RepoRoot "apps\api\.env"
$LegacyWebEnvPath = Join-Path $RepoRoot "apps\web\.env.local"
$LegacyDataDir = Join-Path $RepoRoot "apps\api\data"
$RuntimeDir = if ($RuntimeDirPath) { $RuntimeDirPath } else { Join-Path $RepoRoot ".kost-runtime" }
$StateFile = Join-Path $RuntimeDir "state.json"
$BackendOutLog = Join-Path $RuntimeDir "backend.stdout.log"
$BackendErrLog = Join-Path $RuntimeDir "backend.stderr.log"
$FrontendOutLog = Join-Path $RuntimeDir "frontend.stdout.log"
$FrontendErrLog = Join-Path $RuntimeDir "frontend.stderr.log"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Invoke-PnpmInApp {
  param([string[]]$Arguments)
  Push-Location $AppRoot
  try {
    & pnpm @Arguments
  } finally {
    Pop-Location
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

function Resolve-ViteBin {
  $candidates = @(
    (Join-Path $WebDir "node_modules\vite\bin\vite.js"),
    (Join-Path $AppRoot "node_modules\vite\bin\vite.js")
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) { return (Resolve-Path $c).Path }
  }
  throw "Could not locate Vite binary. Run 'Push-Location app; pnpm install --frozen-lockfile; Pop-Location' first."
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

  $envMap = Read-DotEnvMap $ApiEnvPath
  $effectiveApiPort = $ApiPort
  if ($envMap.ContainsKey("PORT") -and $envMap["PORT"] -match '^\d+$' -and -not $PSBoundParameters.ContainsKey("ApiPort")) {
    $effectiveApiPort = [int]$envMap["PORT"]
  }
  $effectiveDbUrl = if ($DatabaseUrl) { $DatabaseUrl } elseif ($envMap.ContainsKey("DATABASE_URL")) { $envMap["DATABASE_URL"] } else { "file:../data/kost-integration.db" }
  $resolvedDbPath = Resolve-SqliteDbPath $effectiveDbUrl
  if ($resolvedDbPath -and -not (Test-Path $resolvedDbPath)) {
    Write-Error "SQLite database not found at '$resolvedDbPath'. Run '.\scripts\kost-local.ps1 migrate' first (never auto-reset)."
    exit 1
  }

  # 2. Prevent duplicate managed instances
  if (Test-RuntimeStateCorrupted) {
    Write-Host "Warning: .kost-runtime\state.json was corrupted; removed unreadable state file before port checks." -ForegroundColor Yellow
    Remove-RuntimeState
  }
  $existingState = Read-RuntimeState
  if ($null -ne $existingState) {
    $beUp = Test-TrackedProcessRunning $existingState.backend
    $feUp = Test-TrackedProcessRunning $existingState.frontend
    if ($beUp -or $feUp) {
      Write-Host "Kost is already running (Backend PID: $($existingState.backend.pid), Frontend PID: $($existingState.frontend.pid))." -ForegroundColor Yellow
      Write-Host "Use '.\scripts\kost-local.ps1 status', 'restart', or 'stop'." -ForegroundColor Yellow
      exit 1
    }
    Remove-RuntimeState
  }

  # 3. Check for port conflicts (never terminate unrelated processes)
  $apiOwner = Get-ListeningPortOwner $effectiveApiPort
  if ($null -ne $apiOwner) {
    Write-Host "Port conflict: 127.0.0.1:$effectiveApiPort is already in use by unmanaged PID $apiOwner." -ForegroundColor Red
    Write-Host "Refusing to terminate an unrelated process. Stop PID $apiOwner manually or pass -ApiPort." -ForegroundColor Red
    exit 1
  }
  $webOwner = Get-ListeningPortOwner $WebPort
  if ($null -ne $webOwner) {
    Write-Host "Port conflict: port $WebPort is already in use by unmanaged PID $webOwner." -ForegroundColor Red
    Write-Host "Refusing to terminate an unrelated process. Stop PID $webOwner manually or pass -WebPort." -ForegroundColor Red
    exit 1
  }

  # 4. Build backend with full tsc emitDecoratorMetadata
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
  $viteBin = Resolve-ViteBin
  $nodeExe = (Get-Command node).Source

  if (-not (Test-Path $RuntimeDir)) {
    New-Item -ItemType Directory -Path $RuntimeDir -Force | Out-Null
  }

  # 5. Start managed NestJS backend on 127.0.0.1:$effectiveApiPort
  Write-Host "Starting NestJS backend on 127.0.0.1:$effectiveApiPort..." -ForegroundColor Cyan
  $savedPort = $env:PORT
  $savedHost = $env:HOST
  $savedDb = $env:DATABASE_URL
  $env:PORT = "$effectiveApiPort"
  $env:HOST = "127.0.0.1"
  if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }

  $backendProc = $null
  $frontendProc = $null
  try {
    $backendProc = Start-Process -FilePath $nodeExe `
      -ArgumentList @("dist/main.js") `
      -WorkingDirectory $ApiDir `
      -RedirectStandardOutput $BackendOutLog `
      -RedirectStandardError $BackendErrLog `
      -WindowStyle Hidden `
      -PassThru
  } finally {
    $env:PORT = $savedPort
    $env:HOST = $savedHost
    $env:DATABASE_URL = $savedDb
  }

  $backendRecord = @{
    pid            = $backendProc.Id
    startTimeTicks = $backendProc.StartTime.ToUniversalTime().Ticks
    host           = "127.0.0.1"
    port           = $effectiveApiPort
    stdoutLog      = $BackendOutLog
    stderrLog      = $BackendErrLog
  }

  # 6. Wait for BOTH /api/v1/health and /api/v1/ready to return HTTP 200
  $healthUrl = "http://127.0.0.1:$effectiveApiPort/api/v1/health"
  $readyUrl = "http://127.0.0.1:$effectiveApiPort/api/v1/ready"
  $healthRes = Wait-ForProbe -Url $healthUrl -Process $backendProc -TimeoutSeconds 25
  if (-not $healthRes.Ok -or $null -eq $healthRes.Json -or $healthRes.Json.status -ne "ok") {
    Write-Host "Backend health check failed ($healthUrl): status=$($healthRes.StatusCode) $($healthRes.Error)" -ForegroundColor Red
    if ($healthRes.Content) { Write-Host $healthRes.Content -ForegroundColor Red }
    Stop-TrackedProcess -Record $backendRecord -Label "Backend" | Out-Null
    Show-RecentLog -Path $BackendErrLog -Heading "Backend stderr"
    Show-RecentLog -Path $BackendOutLog -Heading "Backend stdout"
    exit 1
  }

  $readyRes = Wait-ForProbe -Url $readyUrl -Process $backendProc -TimeoutSeconds 15
  if (-not $readyRes.Ok -or $null -eq $readyRes.Json -or $readyRes.Json.status -ne "ready" -or $readyRes.Json.database -ne "ok") {
    Write-Host "Backend readiness check failed ($readyUrl): status=$($readyRes.StatusCode) $($readyRes.Error)" -ForegroundColor Red
    if ($readyRes.Content) { Write-Host $readyRes.Content -ForegroundColor Red }
    Stop-TrackedProcess -Record $backendRecord -Label "Backend" | Out-Null
    Show-RecentLog -Path $BackendErrLog -Heading "Backend stderr"
    Show-RecentLog -Path $BackendOutLog -Heading "Backend stdout"
    exit 1
  }

  # 7. Start managed Vite frontend in REAL mode on 0.0.0.0:$WebPort
  Write-Host "Starting Vite frontend in REAL mode on 0.0.0.0:$WebPort (allowed host: $ExternalDomain)..." -ForegroundColor Cyan
  $savedAllow = $env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS
  $savedExt = $env:KOST_EXTERNAL_DOMAIN
  $savedApiPortEnv = $env:KOST_API_PORT
  $savedMode = $env:VITE_KOST_API_MODE
  $savedBase = $env:VITE_KOST_API_BASE_URL

  $env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = $ExternalDomain
  $env:KOST_EXTERNAL_DOMAIN = $ExternalDomain
  $env:KOST_API_PORT = "$effectiveApiPort"
  $env:VITE_KOST_API_MODE = "real"
  $env:VITE_KOST_API_BASE_URL = "/api/v1"

  try {
    $frontendProc = Start-Process -FilePath $nodeExe `
      -ArgumentList @($viteBin, "--host", "0.0.0.0", "--port", "$WebPort", "--strictPort") `
      -WorkingDirectory $WebDir `
      -RedirectStandardOutput $FrontendOutLog `
      -RedirectStandardError $FrontendErrLog `
      -WindowStyle Hidden `
      -PassThru
  } finally {
    $env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = $savedAllow
    $env:KOST_EXTERNAL_DOMAIN = $savedExt
    $env:KOST_API_PORT = $savedApiPortEnv
    $env:VITE_KOST_API_MODE = $savedMode
    $env:VITE_KOST_API_BASE_URL = $savedBase
  }

  $frontendRecord = @{
    pid            = $frontendProc.Id
    startTimeTicks = $frontendProc.StartTime.ToUniversalTime().Ticks
    host           = "0.0.0.0"
    port           = $WebPort
    stdoutLog      = $FrontendOutLog
    stderrLog      = $FrontendErrLog
  }

  # 8. Verify Vite frontend AND same-origin /api proxy (use 127.0.0.1 to match --host 0.0.0.0 in PS 5.1)
  $proxyHealthUrl = "http://127.0.0.1:$WebPort/api/v1/health"
  $proxyReadyUrl = "http://127.0.0.1:$WebPort/api/v1/ready"
  $proxyHealth = Wait-ForProbe -Url $proxyHealthUrl -Process $frontendProc -TimeoutSeconds 25
  $proxyReady = if ($proxyHealth.Ok) { Wait-ForProbe -Url $proxyReadyUrl -Process $frontendProc -TimeoutSeconds 15 } else { $proxyHealth }

  if (-not $proxyHealth.Ok -or -not $proxyReady.Ok) {
    Write-Host "Frontend same-origin API proxy check failed ($proxyHealthUrl / $proxyReadyUrl): $($proxyReady.Error)" -ForegroundColor Red
    Stop-TrackedProcess -Record $frontendRecord -Label "Frontend" | Out-Null
    Stop-TrackedProcess -Record $backendRecord -Label "Backend" | Out-Null
    Show-RecentLog -Path $FrontendErrLog -Heading "Frontend stderr"
    Show-RecentLog -Path $FrontendOutLog -Heading "Frontend stdout"
    exit 1
  }

  # 9. Persist runtime state and print verified startup summary
  Save-RuntimeState @{
    startedAt      = (Get-Date).ToUniversalTime().ToString("o")
    apiMode        = "real"
    externalDomain = $ExternalDomain
    backend        = $backendRecord
    frontend       = $frontendRecord
  }

  Write-Host ""
  Write-Host "Kost v3.0.0"
  Write-Host "----------------------------------------"
  Write-Host "Environment : Local"
  Write-Host "API mode    : Real"
  Write-Host "Database    : Connected"
  Write-Host "Backend     : Running (127.0.0.1:$effectiveApiPort, PID $($backendProc.Id))"
  Write-Host "Frontend    : Running (0.0.0.0:$WebPort, PID $($frontendProc.Id))"
  Write-Host "Health      : OK"
  Write-Host "Readiness   : OK"
  Write-Host "API proxy   : OK"
  if ($readyRes.Json -and -not $readyRes.Json.initialized) {
    Write-Host "Setup       : Awaiting activation (run '.\scripts\kost-local.ps1 setup-code')"
  }
  Write-Host "----------------------------------------"
  Write-Host "Local URL   : http://localhost:$WebPort"
  if ($ExternalDomain) { Write-Host "External URL: https://$ExternalDomain (configured; external HTTPS not probed locally)" }
  Write-Host "Logs        : .kost-runtime\backend.*.log, .kost-runtime\frontend.*.log"
  Write-Host "----------------------------------------"
  Write-Host "Application started successfully." -ForegroundColor Green
}

function Invoke-Status {
  $state = Read-RuntimeState
  $beRunning = $false
  $feRunning = $false
  $bePid = "-"
  $fePid = "-"
  $bePort = $ApiPort
  $fePort = $WebPort
  $mode = "Unknown"
  $extHost = $ExternalDomain

  $beState = "Stopped"
  $feState = "Stopped"
  if ($null -ne $state) {
    $beState = Get-TrackedProcessState $state.backend
    $feState = Get-TrackedProcessState $state.frontend
    $beRunning = ($beState -eq "Running" -or $beState -eq "AccessDenied")
    $feRunning = ($feState -eq "Running" -or $feState -eq "AccessDenied")
    if ($beRunning) { $bePid = "$($state.backend.pid)" }
    if ($feRunning) { $fePid = "$($state.frontend.pid)" }
    if ($state.backend.port) { $bePort = [int]$state.backend.port }
    if ($state.frontend.port) { $fePort = [int]$state.frontend.port }
    if ($state.apiMode) { $mode = if ($state.apiMode -eq "real") { "Real" } else { "Mock" } }
    if ($state.externalDomain) { $extHost = [string]$state.externalDomain }
  }

  $healthRes = Invoke-HttpProbe -Url "http://127.0.0.1:$bePort/api/v1/health" -TimeoutSec 2
  $readyRes = Invoke-HttpProbe -Url "http://127.0.0.1:$bePort/api/v1/ready" -TimeoutSec 2
  $proxyRes = Invoke-HttpProbe -Url "http://127.0.0.1:$fePort/api/v1/ready" -TimeoutSec 2

  $dbLabel = if ($readyRes.Ok -and $readyRes.Json -and $readyRes.Json.database -eq "ok") {
    $initState = if ($readyRes.Json.initialized) { "initialized" } else { "awaiting setup" }
    "Connected ($initState, $($readyRes.Json.latencyMs) ms)"
  } elseif ($beRunning) {
    "Degraded (HTTP $($readyRes.StatusCode))"
  } else {
    "Not connected (backend stopped)"
  }

  $beOwner = if (-not $beRunning) { Get-ListeningPortOwner -Port $bePort } else { $null }
  $feOwner = if (-not $feRunning) { Get-ListeningPortOwner -Port $fePort } else { $null }
  $beStatus = if ($beState -eq "AccessDenied") { "Running (elevated, 127.0.0.1:$bePort, PID $bePid)" } elseif ($beRunning) { "Running (127.0.0.1:$bePort, PID $bePid)" } elseif ($beOwner) { "Running (unmanaged, 127.0.0.1:$bePort, PID $beOwner)" } else { "Stopped" }
  $feStatus = if ($feState -eq "AccessDenied") { "Running (elevated, 0.0.0.0:$fePort, PID $fePid)" } elseif ($feRunning) { "Running (0.0.0.0:$fePort, PID $fePid)" } elseif ($feOwner) { "Running (unmanaged, 0.0.0.0:$fePort, PID $feOwner)" } else { "Stopped" }
  $healthLabel = if ($healthRes.Ok) { "OK (HTTP 200)" } else { "Unavailable (HTTP $($healthRes.StatusCode))" }
  $readyLabel = if ($readyRes.Ok) { "OK (HTTP 200)" } else { "Unavailable (HTTP $($readyRes.StatusCode))" }
  $proxyLabel = if ($proxyRes.Ok) { "OK (HTTP 200)" } else { "Unavailable (HTTP $($proxyRes.StatusCode))" }

  Write-Host "Kost v3.0.0 Status"
  Write-Host "----------------------------------------"
  Write-Host "API mode    : $mode"
  Write-Host "Database    : $dbLabel"
  Write-Host "Backend     : $beStatus"
  Write-Host "Frontend    : $feStatus"
  Write-Host "Health      : $healthLabel"
  Write-Host "Readiness   : $readyLabel"
  Write-Host "API proxy   : $proxyLabel"
  Write-Host "----------------------------------------"
  Write-Host "Local URL   : http://localhost:$fePort"
  if ($extHost) { Write-Host "External URL: https://$extHost (configured)" }
  Write-Host "Logs        : $RuntimeDir"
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

# The external host name belongs to one installation: take it from the environment or
# that installation's own settings, never from a built-in default.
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
      $db = if ($DatabaseUrl) { $DatabaseUrl } else { "file:../data/kost-integration.db" }
      $apiEnvContent = @"
NODE_ENV=development
PORT=$ApiPort
HOST=127.0.0.1
DATABASE_URL="$db"
DATA_DIR="./data"
BACKUP_DIR="./data/backups"
UPLOAD_DIR="./data/uploads"
APP_ENCRYPTION_KEY="$encKey"
KOST_SETUP_MODE="interactive"
CORS_ORIGINS="http://localhost:$WebPort$(if ($ExternalDomain) { ',https://' + $ExternalDomain })"
COOKIE_SECURE=false
COOKIE_SAME_SITE="lax"
TRUST_PROXY=true
LOG_LEVEL="info"
SCHEDULER_ENABLED=true
"@ + "`r`n"
      Write-Utf8NoBom -Path $ApiEnvPath -Content $apiEnvContent
      Write-Host "Created $ApiEnvPath (UTF-8 without BOM) with freshly generated APP_ENCRYPTION_KEY and interactive setup mode." -ForegroundColor Green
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
    $env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = $ExternalDomain
    $env:KOST_EXTERNAL_DOMAIN = $ExternalDomain
    $env:VITE_KOST_API_MODE = "mock"
    Write-Host "Starting Kost frontend in MOCK mode on port $WebPort (allowed host: $ExternalDomain)..." -ForegroundColor Cyan
    Invoke-PnpmInApp @("--filter", "@kost/web", "dev")
    exit $LASTEXITCODE
  }

  "start-api" {
    if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }
    $env:PORT = "$ApiPort"
    Write-Host "Starting Kost NestJS backend in foreground watch mode on 127.0.0.1:$ApiPort..." -ForegroundColor Cyan
    Invoke-PnpmInApp @("--filter", "@kost/api", "dev")
    exit $LASTEXITCODE
  }

  "start-web-real" {
    $env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = $ExternalDomain
    $env:KOST_EXTERNAL_DOMAIN = $ExternalDomain
    $env:KOST_API_PORT = "$ApiPort"
    $env:VITE_KOST_API_MODE = "real"
    $env:VITE_KOST_API_BASE_URL = "/api/v1"
    Write-Host "Starting Kost frontend in REAL mode on port $WebPort -> /api proxy 127.0.0.1:$ApiPort (allowed host: $ExternalDomain)..." -ForegroundColor Cyan
    Invoke-PnpmInApp @("--filter", "@kost/web", "dev")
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
