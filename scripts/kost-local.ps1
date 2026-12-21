<#
.SYNOPSIS
  Local PowerShell workflow helper for Kost v3.0.0 (C:\Users\arkasa\Git\Kost).

.DESCRIPTION
  Supports safe environment initialization, Prisma generation/migration, starting
  Kost in mock or real mode (port 5173, same-origin /api proxy, external host kost.akio.no),
  creating backups, and running full validation suites without overwriting existing
  .env files or databases.

.EXAMPLE
  .\scripts\kost-local.ps1 init-env
  .\scripts\kost-local.ps1 migrate
  .\scripts\kost-local.ps1 start-mock
  .\scripts\kost-local.ps1 start-api
  .\scripts\kost-local.ps1 start-web-real
  .\scripts\kost-local.ps1 backup
  .\scripts\kost-local.ps1 test-all
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet(
    "init-env",
    "migrate",
    "start-mock",
    "start-api",
    "start-web-real",
    "backup",
    "test-all"
  )]
  [string]$Action = "init-env",

  [string]$ExternalDomain = "kost.akio.no",
  [int]$ApiPort = 3001,
  [string]$DatabaseUrl = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

function New-HexSecret([int]$Bytes = 32) {
  $buf = New-Object byte[] $Bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($buf)
  $rng.Dispose()
  return ([System.BitConverter]::ToString($buf) -replace "-", "").ToLowerInvariant()
}

switch ($Action) {
  "init-env" {
    $apiEnv = Join-Path $RepoRoot "apps\api\.env"
    $webEnv = Join-Path $RepoRoot "apps\web\.env.local"

    if (Test-Path $apiEnv) {
      Write-Host "Keeping existing $apiEnv (never overwritten automatically)." -ForegroundColor Yellow
    } else {
      $encKey = New-HexSecret 32
      $setupToken = New-HexSecret 24
      $db = if ($DatabaseUrl) { $DatabaseUrl } else { "file:../data/kost-integration.db" }
      @"
NODE_ENV=development
PORT=$ApiPort
HOST=127.0.0.1
DATABASE_URL="$db"
DATA_DIR="./data"
BACKUP_DIR="./data/backups"
UPLOAD_DIR="./data/uploads"
APP_ENCRYPTION_KEY="$encKey"
SETUP_BOOTSTRAP_TOKEN="$setupToken"
CORS_ORIGINS="http://localhost:5173,https://$ExternalDomain"
COOKIE_SECURE=false
COOKIE_SAME_SITE="lax"
TRUST_PROXY=true
LOG_LEVEL="info"
SCHEDULER_ENABLED=true
"@ | Set-Content -Path $apiEnv -Encoding UTF8
      Write-Host "Created $apiEnv with freshly generated APP_ENCRYPTION_KEY and SETUP_BOOTSTRAP_TOKEN." -ForegroundColor Green
      Write-Host "Setup bootstrap token saved inside apps\api\.env (do not share or commit)." -ForegroundColor Cyan
    }

    if (Test-Path $webEnv) {
      Write-Host "Keeping existing $webEnv (never overwritten automatically)." -ForegroundColor Yellow
    } else {
      @"
VITE_KOST_API_MODE=real
VITE_KOST_API_BASE_URL=/api/v1
"@ | Set-Content -Path $webEnv -Encoding UTF8
      Write-Host "Created $webEnv configured for real backend mode via same-origin /api/v1." -ForegroundColor Green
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
    Write-Host "Starting Kost frontend in MOCK mode on port 5173 (allowed host: $ExternalDomain)..." -ForegroundColor Cyan
    pnpm --filter @kost/web dev
  }

  "start-api" {
    if ($DatabaseUrl) { $env:DATABASE_URL = $DatabaseUrl }
    $env:PORT = "$ApiPort"
    Write-Host "Starting Kost NestJS backend on 127.0.0.1:$ApiPort..." -ForegroundColor Cyan
    pnpm --filter @kost/api dev
  }

  "start-web-real" {
    $env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = $ExternalDomain
    $env:KOST_EXTERNAL_DOMAIN = $ExternalDomain
    $env:KOST_API_PORT = "$ApiPort"
    $env:VITE_KOST_API_MODE = "real"
    $env:VITE_KOST_API_BASE_URL = "/api/v1"
    Write-Host "Starting Kost frontend in REAL mode on port 5173 -> /api proxy 127.0.0.1:$ApiPort (allowed host: $ExternalDomain)..." -ForegroundColor Cyan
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
    pnpm exec vitest run packages/domain packages/mock-api apps/web/src/branding.test.ts apps/web/src/mobile-ux.test.tsx apps/web/src/app.test.tsx
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm exec vitest run apps/web/src/workflows.test.tsx --testTimeout=15000
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    pnpm api:test
    exit $LASTEXITCODE
  }
}
