<#
.SYNOPSIS
  Unified local lifecycle and operations helper for Kost v3.0.0 (Windows PowerShell 5.1 compatible).

.DESCRIPTION
  Manages the full local Kost v3.0.0 stack from C:\Users\arkasa\Git\Kost without
  requiring administrator privileges or multiple manually opened terminals:
    - start          : Validate env/DB/ports, build & start backend (127.0.0.1:3001) + real-mode frontend (0.0.0.0:5173), verify health/readiness/proxy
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
    "stop",
    "restart",
    "status",
    "logs",
    "init-env",
    "migrate",
    "start-mock",
    "start-api",
    "start-web-real",
    "backup",
    "test-all"
  )]
  [string]$Action = "status",

  [string]$ExternalDomain = "kost.akio.no",
  [int]$ApiPort = 3001,
  [int]$WebPort = 5173,
  [string]$DatabaseUrl = "",

  [ValidateSet("all", "backend", "frontend")]
  [string]$Service = "all",

  [int]$Tail = 60,
  [switch]$Follow
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RepoRoot

$ApiDir = Join-Path $RepoRoot "apps\api"
$WebDir = Join-Path $RepoRoot "apps\web"
$ApiEnvPath = Join-Path $ApiDir ".env"
$WebEnvPath = Join-Path $WebDir ".env.local"
$RuntimeDir = Join-Path $RepoRoot ".kost-runtime"
$StateFile = Join-Path $RuntimeDir "state.json"
$BackendOutLog = Join-Path $RuntimeDir "backend.stdout.log"
$BackendErrLog = Join-Path $RuntimeDir "backend.stderr.log"
$FrontendOutLog = Join-Path $RuntimeDir "frontend.stdout.log"
$FrontendErrLog = Join-Path $RuntimeDir "frontend.stderr.log"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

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
    return ($raw | ConvertFrom-Json)
  } catch {
    return $null
  }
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

function Test-TrackedProcessRunning($Record) {
  if ($null -eq $Record -or $null -eq $Record.pid) { return $false }
  $proc = Get-Process -Id ([int]$Record.pid) -ErrorAction SilentlyContinue
  if ($null -eq $proc) { return $false }
  if ($Record.startTimeTicks) {
    try {
      if ($proc.StartTime.ToUniversalTime().Ticks -ne [int64]$Record.startTimeTicks) {
        return $false
      }
    } catch {
      return $false
    }
  }
  return (-not $proc.HasExited)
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
  if (-not (Test-TrackedProcessRunning $Record)) {
    return $false
  }
  $targetPid = [int]$Record.pid
  try {
    Stop-Process -Id $targetPid -ErrorAction SilentlyContinue
  } catch { }
  $deadline = (Get-Date).AddSeconds(5)
  while ((Get-Date) -lt $deadline) {
    $p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
    if ($null -eq $p) {
      Write-Host "Stopped $Label (PID $targetPid)." -ForegroundColor Green
      return $true
    }
    Start-Sleep -Milliseconds 200
  }
  try {
    Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 300
    Write-Host "Stopped $Label (PID $targetPid)." -ForegroundColor Green
    return $true
  } catch {
    Write-Host "Warning: could not stop $Label (PID $targetPid): $($_.Exception.Message)" -ForegroundColor Yellow
    return $false
  }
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
    (Join-Path $RepoRoot "node_modules\vite\bin\vite.js")
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) { return (Resolve-Path $c).Path }
  }
  throw "Could not locate Vite binary. Run 'pnpm install --frozen-lockfile' first."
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
  $state = Read-RuntimeState
  if ($null -eq $state) {
    Write-Host "No managed Kost processes are currently tracked (.kost-runtime\state.json not found)." -ForegroundColor Yellow
    return
  }
  $stoppedAny = $false
  if (Stop-TrackedProcess -Record $state.frontend -Label "Frontend") { $stoppedAny = $true }
  if (Stop-TrackedProcess -Record $state.backend -Label "Backend") { $stoppedAny = $true }
  Remove-RuntimeState
  if (-not $stoppedAny) {
    Write-Host "Managed Kost processes were already stopped. Cleaned stale state file." -ForegroundColor Yellow
  } else {
    Write-Host "Kost stopped cleanly." -ForegroundColor Cyan
  }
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
    Write-Error "Workspace dependencies are missing. Run 'pnpm install --frozen-lockfile' first."
    exit 1
  }
  if (-not (Test-Path $ApiEnvPath)) {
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
  pnpm --filter @kost/api build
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
  Write-Host "----------------------------------------"
  Write-Host "Local URL   : http://localhost:$WebPort"
  Write-Host "External URL: https://$ExternalDomain (configured; external HTTPS not probed locally)"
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

  if ($null -ne $state) {
    $beRunning = Test-TrackedProcessRunning $state.backend
    $feRunning = Test-TrackedProcessRunning $state.frontend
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

  $beStatus = if ($beRunning) { "Running (127.0.0.1:$bePort, PID $bePid)" } else { "Stopped" }
  $feStatus = if ($feRunning) { "Running (0.0.0.0:$fePort, PID $fePid)" } else { "Stopped" }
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
  Write-Host "External URL: https://$extHost (configured)"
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

switch ($Action) {
  "start" {
    Invoke-StartManaged
  }

  "stop" {
    Invoke-StopManaged
  }

  "restart" {
    Invoke-StopManaged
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
    if (Test-Path $ApiEnvPath) {
      Write-Host "Keeping existing $ApiEnvPath (never overwritten automatically)." -ForegroundColor Yellow
    } else {
      $encKey = New-HexSecret 32
      $setupToken = New-HexSecret 24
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
SETUP_BOOTSTRAP_TOKEN="$setupToken"
CORS_ORIGINS="http://localhost:$WebPort,https://$ExternalDomain"
COOKIE_SECURE=false
COOKIE_SAME_SITE="lax"
TRUST_PROXY=true
LOG_LEVEL="info"
SCHEDULER_ENABLED=true
"@ + "`r`n"
      Write-Utf8NoBom -Path $ApiEnvPath -Content $apiEnvContent
      Write-Host "Created $ApiEnvPath (UTF-8 without BOM) with freshly generated APP_ENCRYPTION_KEY and SETUP_BOOTSTRAP_TOKEN." -ForegroundColor Green
      Write-Host "Setup bootstrap token saved inside apps\api\.env (do not share or commit)." -ForegroundColor Cyan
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
    if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }
    pnpm --filter @kost/api db:generate
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm --filter @kost/api db:migrate
    exit $LASTEXITCODE
  }

  "start-mock" {
    $env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = $ExternalDomain
    $env:KOST_EXTERNAL_DOMAIN = $ExternalDomain
    $env:VITE_KOST_API_MODE = "mock"
    Write-Host "Starting Kost frontend in MOCK mode on port $WebPort (allowed host: $ExternalDomain)..." -ForegroundColor Cyan
    pnpm --filter @kost/web dev
  }

  "start-api" {
    if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }
    $env:PORT = "$ApiPort"
    Write-Host "Starting Kost NestJS backend in foreground watch mode on 127.0.0.1:$ApiPort..." -ForegroundColor Cyan
    pnpm --filter @kost/api dev
  }

  "start-web-real" {
    $env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = $ExternalDomain
    $env:KOST_EXTERNAL_DOMAIN = $ExternalDomain
    $env:KOST_API_PORT = "$ApiPort"
    $env:VITE_KOST_API_MODE = "real"
    $env:VITE_KOST_API_BASE_URL = "/api/v1"
    Write-Host "Starting Kost frontend in REAL mode on port $WebPort -> /api proxy 127.0.0.1:$ApiPort (allowed host: $ExternalDomain)..." -ForegroundColor Cyan
    pnpm --filter @kost/web dev
  }

  "backup" {
    if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }
    pnpm --filter @kost/api cli:backup
    exit $LASTEXITCODE
  }

  "test-all" {
    pnpm lint
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm typecheck
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm api:typecheck
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm api:build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm exec vitest run packages/domain packages/mock-api apps/web/src/branding.test.ts apps/web/src/mobile-ux.test.tsx apps/web/src/real-integration.test.tsx apps/web/src/app.test.tsx --testTimeout=15000
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm exec vitest run apps/web/src/workflows.test.tsx --testTimeout=15000
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm api:test
    exit $LASTEXITCODE
  }
}
