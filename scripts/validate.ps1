<#
.SYNOPSIS
  Local validation for Kost. Routine validation runs here; GitHub Actions is started by hand only.

.DESCRIPTION
  Quick     workflow policy, typechecks, lint, release script tests and the tests related to what changed
  Standard  the whole application: all tests, builds, API description, release version rules,
            dependency audit
  Full      Standard plus browser tests, log rotation, upgrade and rollback, and the container
            image with its acceptance checks, SBOM, vulnerability scan and release rehearsal

  Every step ends as PASS, FAIL, BLOCKED (something needed is missing, so it was not checked)
  or SKIPPED (nothing to check). Exit code 0 means nothing failed or was blocked, 1 a failure,
  2 blocked steps only. A report is written to .validation/.

  Uses synthetic data only. Standard and Full rebuild app/apps/api/dist, which a local
  installation running from this working copy loads at its next start.

.PARAMETER Tests
  Quick only: test name filters to run instead of the tests related to changed files.

.PARAMETER Base
  Quick only: compare with this Git revision to find changed files. Default HEAD.

.PARAMETER DisposableDockerHost
  Full only: also run the Compose file and the Portainer stack as written. They use the
  container name and port 3001 of a real installation and hand Portainer the Docker socket.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Quick
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Quick -Tests restore,backup
#>
[CmdletBinding()]
param(
  [ValidateSet("Quick", "Standard", "Full")][string]$Mode = "Quick",
  [string[]]$Tests = @(),
  [string]$Base = "HEAD",
  [switch]$DisposableDockerHost
)

# Native tools write progress to stderr; results are judged by exit code.
$ErrorActionPreference = "Continue"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$AppDir = Join-Path $RepoRoot "app"
$ApiDir = Join-Path $AppDir "apps\api"
$WorkDir = Join-Path ([System.IO.Path]::GetTempPath()) ("kost-validate-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
$Results = New-Object System.Collections.ArrayList
$Started = Get-Date

function Add-Result([string]$Name, [string]$Status, [string]$Detail = "") {
  [void]$Results.Add([pscustomobject]@{ Step = $Name; Status = $Status; Detail = $Detail })
  $color = switch ($Status) { "PASS" { "Green" } "FAIL" { "Red" } "BLOCKED" { "Yellow" } default { "Gray" } }
  Write-Host ("[{0}] {1} {2}" -f $Status, $Name, $Detail) -ForegroundColor $color
}

# Runs a command in a directory, shows its output and keeps a copy for the caller.
function Invoke-Tool([string]$Directory, [string]$Command, [string[]]$Arguments) {
  Push-Location -LiteralPath $Directory
  try {
    $global:LASTEXITCODE = 0
    $output = & $Command @Arguments 2>&1 | ForEach-Object { $line = "$_"; Write-Host $line; $line }
    return [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = ($output -join "`n") }
  } catch {
    return [pscustomobject]@{ ExitCode = 1; Output = "$_" }
  } finally {
    Pop-Location
  }
}

function Invoke-Step([string]$Name, [string]$Directory, [string]$Command, [string[]]$Arguments) {
  Write-Host "`n=== $Name ===" -ForegroundColor Cyan
  $run = Invoke-Tool $Directory $Command $Arguments
  if ($run.ExitCode -eq 0) { Add-Result $Name "PASS" } else { Add-Result $Name "FAIL" "exit code $($run.ExitCode)" }
  return ($run.ExitCode -eq 0)
}

function Find-Command([string]$Name) {
  $found = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { return $found.Source }
  return $null
}

function Test-PortFree([int]$Port) {
  return -not (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

# ---- Policy: no workflow may start by itself -------------------------------------------------
function Test-WorkflowPolicy {
  $automatic = @()
  $directory = Join-Path $RepoRoot ".github\workflows"
  foreach ($file in @(Get-ChildItem -LiteralPath $directory -Include *.yml, *.yaml -Recurse -ErrorAction SilentlyContinue)) {
    $inside = $false
    $triggers = @()
    foreach ($line in (Get-Content -LiteralPath $file.FullName)) {
      if ($line -match '^on:\s*(.*)$') {
        $inside = $true
        if ($Matches[1].Trim()) { $triggers += $Matches[1].Trim() }
        continue
      }
      if (-not $inside) { continue }
      if ($line -match '^\S') { $inside = $false; continue }
      if ($line -match '^  ([A-Za-z_]+):?') { $triggers += $Matches[1] }
    }
    $others = @($triggers | Where-Object { $_ -ne "workflow_dispatch" })
    if ($others.Count -or -not $triggers.Count) { $automatic += "$($file.Name): $($triggers -join ', ')" }
  }
  if (Test-Path -LiteralPath (Join-Path $RepoRoot ".github\dependabot.yml")) { $automatic += "dependabot.yml: scheduled updates" }
  if ($automatic.Count) { Add-Result "workflows start by hand only" "FAIL" ($automatic -join "; ") }
  else { Add-Result "workflows start by hand only" "PASS" }
}

# ---- Tools ------------------------------------------------------------------------------------
$Node = Find-Command "node"
$Pnpm = Find-Command "pnpm.cmd"
if (-not $Pnpm) { $Pnpm = Find-Command "pnpm" }
$Git = Find-Command "git"
$Missing = @()
if (-not $Node) { $Missing += "Node.js" }
elseif ([version]((& $Node --version).TrimStart("v")) -lt [version]"22.12.0") { $Missing += "Node.js 22.12 or later" }
if (-not $Git) { $Missing += "Git" }
$wantedPnpm = ((Get-Content -LiteralPath (Join-Path $AppDir "package.json") -Raw | ConvertFrom-Json).packageManager -split "@")[1]
if (-not $Pnpm) { $Missing += "pnpm $wantedPnpm" }
else {
  Push-Location -LiteralPath $AppDir
  $foundPnpm = (& $Pnpm --version 2>$null) -join ""
  Pop-Location
  if ($foundPnpm.Trim() -ne $wantedPnpm) { $Missing += "pnpm $wantedPnpm (found '$foundPnpm')" }
}
if (-not (Test-Path -LiteralPath (Join-Path $AppDir "node_modules"))) { $Missing += "installed dependencies (pnpm install --frozen-lockfile in app/)" }

# The generated database client must match the schema. It carries the schema it was generated from,
# and is generated only when that differs: a running installation holds the client's engine file
# open, so an unnecessary run fails on Windows.
function Test-PrismaClientCurrent {
  $probe = @'
const fs = require("fs"), path = require("path");
const squash = (text) => text.replace(/\s+/g, "");
// Resolved from the API package, not from where this file happens to lie.
const client = require.resolve("@prisma/client/package.json", { paths: [process.cwd()] });
const dir = path.join(path.dirname(client), "..", "..", ".prisma", "client");
const embedded = fs.readFileSync(path.join(dir, "index.js"), "utf8").match(/"inlineSchema": ("(?:[^"\\]|\\.)*")/);
process.exit(embedded && squash(JSON.parse(embedded[1])) === squash(fs.readFileSync("prisma/schema.prisma", "utf8")) ? 0 : 1);
'@
  $script = Join-Path $WorkDir "prisma-current.cjs"
  [System.IO.File]::WriteAllText($script, $probe)
  Push-Location -LiteralPath $ApiDir
  & $Node $script 2>$null
  $current = ($LASTEXITCODE -eq 0)
  Pop-Location
  return $current
}

function Update-PrismaClient {
  $name = "database client matches the schema"
  if (Test-PrismaClientCurrent) { Add-Result $name "PASS"; return }
  Write-Host "`n=== $name ===" -ForegroundColor Cyan
  $run = Invoke-Tool $AppDir $Pnpm @("api:db:generate")
  # A locked engine file stops the generator after the code is written; judge by the result.
  if (Test-PrismaClientCurrent) { Add-Result $name "PASS" "generated" }
  elseif ($run.Output -match "EPERM") { Add-Result $name "BLOCKED" "a running Kost holds the client; stop it and run again" }
  else { Add-Result $name "FAIL" "exit code $($run.ExitCode)" }
}

# ---- Tests related to what changed ------------------------------------------------------------
function Get-ChangedFiles {
  $changed = @(& $Git -C $RepoRoot diff --name-only --diff-filter=ACMR $Base 2>$null)
  $changed += @(& $Git -C $RepoRoot ls-files --others --exclude-standard 2>$null)
  return @($changed | Where-Object { $_ } | Sort-Object -Unique)
}

function Invoke-Tests([string]$Name, [string]$Directory, [string[]]$Arguments) {
  Write-Host "`n=== $Name ===" -ForegroundColor Cyan
  $run = Invoke-Tool $Directory $Pnpm (@("exec", "vitest") + $Arguments + @("--passWithNoTests"))
  if ($run.ExitCode -ne 0) { Add-Result $Name "FAIL" "exit code $($run.ExitCode)" }
  elseif ($run.Output -match "No test files found") { Add-Result $Name "SKIPPED" "no related test" }
  else { Add-Result $Name "PASS" }
}

function Invoke-TargetedTests {
  if ($Tests.Count) {
    $apiNames = @(Get-ChildItem -Path (Join-Path $ApiDir "test"), (Join-Path $ApiDir "src") -Recurse -Filter *.spec.ts | ForEach-Object { $_.Name })
    $api = @($Tests | Where-Object { $filter = $_; @($apiNames | Where-Object { $_ -like "*$filter*" }).Count })
    $rest = @($Tests | Where-Object { $api -notcontains $_ })
    if ($api.Count) { Invoke-Tests "named API tests" $ApiDir (@("run") + $api) }
    if ($rest.Count) { Invoke-Tests "named web and shared tests" $AppDir (@("run") + $rest) }
    return
  }
  $changed = Get-ChangedFiles
  $code = '\.(ts|tsx|js|jsx|mjs|cjs|css|json)$'
  $apiFiles = @($changed | Where-Object { $_ -match '^(app/apps/api/(src|test)/|app/packages/|scripts/.*\.mjs$)' -and $_ -match $code } |
    ForEach-Object { Join-Path $RepoRoot $_ })
  if (@($changed | Where-Object { $_ -match '^app/apps/api/prisma/' }).Count) {
    $apiFiles += Join-Path $ApiDir "test\migration-acceptance.spec.ts"
  }
  $webFiles = @($changed | Where-Object { $_ -match '^app/(apps/web|packages)/' -and $_ -match $code } |
    ForEach-Object { Join-Path $RepoRoot $_ })
  if ($apiFiles.Count) { Invoke-Tests "related API tests" $ApiDir (@("related", "--run") + $apiFiles) }
  if ($webFiles.Count) { Invoke-Tests "related web and shared tests" $AppDir (@("related", "--run") + $webFiles) }
  if (-not $apiFiles.Count -and -not $webFiles.Count) { Add-Result "related tests" "SKIPPED" "no changed application code" }
  foreach ($script in @($changed | Where-Object { $_ -match '\.ps1$' })) {
    Add-Result "tests for $script" "SKIPPED" "no related test; run its rehearsal or -Mode Full"
  }
}

# ---- Standard additions -----------------------------------------------------------------------
function Invoke-Audit([string]$Name, [string[]]$Arguments) {
  Write-Host "`n=== $Name ===" -ForegroundColor Cyan
  $run = Invoke-Tool $AppDir $Pnpm $Arguments
  if ($run.ExitCode -eq 0) { Add-Result $Name "PASS" }
  elseif ($run.Output -match 'ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EAI_AGAIN|fetch failed|AUDIT_BAD_RESPONSE') {
    Add-Result $Name "BLOCKED" "the advisory service could not be reached"
  } else { Add-Result $Name "FAIL" "exit code $($run.ExitCode)" }
}

function Test-ApiDescription {
  $name = "committed API description is current"
  Write-Host "`n=== $name ===" -ForegroundColor Cyan
  $document = Join-Path $RepoRoot "docs\backend\openapi.json"
  $before = [System.IO.File]::ReadAllBytes($document)
  $saved = $env:DATABASE_URL, $env:APP_ENCRYPTION_KEY
  $env:DATABASE_URL = "file:" + ((Join-Path $WorkDir "openapi.db") -replace '\\', '/')
  $env:APP_ENCRYPTION_KEY = "0000000000000000000000000000000000000000000000000000000000000001"
  try {
    $run = Invoke-Tool $ApiDir $Node @("dist/cli/generate-openapi.js")
    $same = (([System.Text.Encoding]::UTF8.GetString($before)) -replace "`r", "") -ceq
      ((Get-Content -LiteralPath $document -Raw -Encoding UTF8) -replace "`r", "")
    if ($run.ExitCode -ne 0) { Add-Result $name "FAIL" "it could not be generated" }
    elseif ($same) { Add-Result $name "PASS" }
    else { Add-Result $name "FAIL" "regenerate it: pnpm --filter @kost/api openapi:generate" }
  } finally {
    [System.IO.File]::WriteAllBytes($document, $before)
    $env:DATABASE_URL = $saved[0]
    $env:APP_ENCRYPTION_KEY = $saved[1]
  }
}

function Invoke-Standard {
  [void](Invoke-Step "lockfile matches the manifests" $AppDir $Pnpm @("install", "--frozen-lockfile", "--lockfile-only"))
  Invoke-Tests "all web and shared tests" $AppDir @("run")
  Invoke-Tests "all API tests" $ApiDir @("run")
  $first = Join-Path $WorkDir "web-first"
  $second = Join-Path $WorkDir "web-second"
  $webOk = Invoke-Step "web build" $AppDir $Pnpm @("--filter", "@kost/web", "exec", "vite", "build", "--outDir", $first, "--emptyOutDir")
  $apiOk = Invoke-Step "API build" $AppDir $Pnpm @("api:build")
  [void](Invoke-Step "version and tag rules" $AppDir $Node @("..\scripts\release-rehearsal.mjs", "check"))
  if ($webOk -and (Invoke-Step "second web build" $AppDir $Pnpm @("--filter", "@kost/web", "exec", "vite", "build", "--outDir", $second, "--emptyOutDir"))) {
    [void](Invoke-Step "two builds differ only in build ID" $AppDir $Node @("..\scripts\release-rehearsal.mjs", "builds", $first, $second))
  }
  if ($apiOk) { Test-ApiDescription } else { Add-Result "committed API description is current" "BLOCKED" "the API did not build" }
  Invoke-Audit "audit of production dependencies" @("audit", "--prod", "--audit-level", "high")
  Invoke-Audit "audit of build and test dependencies" @("audit", "--audit-level", "high")
}

# ---- Full additions ---------------------------------------------------------------------------
function Invoke-BrowserTests {
  $dist = Join-Path $WorkDir "web-first"
  foreach ($browser in @("chromium", "webkit")) {
    $name = "browser tests and accessibility ($browser)"
    Push-Location -LiteralPath $AppDir
    $executable = (& $Node -e "process.stdout.write(require('playwright').$browser.executablePath())" 2>$null) -join ""
    Pop-Location
    if (-not $executable -or -not (Test-Path -LiteralPath $executable)) {
      Add-Result $name "BLOCKED" "not installed: pnpm exec playwright install $browser (in app/)"
      continue
    }
    if (-not (Test-Path -LiteralPath (Join-Path $dist "index.html"))) { Add-Result $name "BLOCKED" "the web app did not build"; continue }
    if (-not (Test-PortFree 3009)) { Add-Result $name "BLOCKED" "port 3009 is in use"; continue }
    $env:KOST_PLAYWRIGHT_PATH = "playwright"
    $env:KOST_BROWSER = $browser
    $env:KOST_WEB_DIST = $dist
    try { Invoke-Tests $name $ApiDir @("run", "test/browser-") }
    finally { Remove-Item Env:KOST_PLAYWRIGHT_PATH, Env:KOST_BROWSER, Env:KOST_WEB_DIST -ErrorAction SilentlyContinue }
  }
}

function Invoke-WindowsRehearsals {
  $shell = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File")
  [void](Invoke-Step "log rotation with a locked file" $RepoRoot "powershell.exe" ($shell + "scripts\test-log-rotation.ps1"))
  if ((Test-PortFree 3191) -and (Test-PortFree 5191)) {
    [void](Invoke-Step "upgrade, failure and rollback" $RepoRoot "powershell.exe" ($shell + "scripts\test-upgrade-recovery.ps1"))
  } else {
    Add-Result "upgrade, failure and rollback" "BLOCKED" "port 3191 or 5191 is in use"
  }
}

function Invoke-ContainerChecks {
  $steps = @("Compose and Portainer files parse", "image build", "earlier image for the upgrade check",
    "container acceptance", "Compose and Portainer deployments", "SBOM and vulnerability scan", "release rehearsal with a throwaway registry",
    "restore of a backup made on Windows")
  $docker = Find-Command "docker"
  $reason = $null
  if (-not $docker) { $reason = "Docker is not installed" }
  else {
    & $docker info 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { $reason = "the Docker engine is not running" }
    elseif (((& $docker info --format "{{.OSType}}" 2>$null) -join "") -ne "linux") { $reason = "Docker is not running Linux containers" }
  }
  if ($reason) { foreach ($step in $steps) { Add-Result $step "BLOCKED" $reason }; return }

  $output = Join-Path $RepoRoot ".validation\supply-chain"
  New-Item -ItemType Directory -Force -Path $output | Out-Null
  $env:APP_ENCRYPTION_KEY = "0000000000000000000000000000000000000000000000000000000000000001"
  $env:BACKUP_ENCRYPTION_KEY = $env:APP_ENCRYPTION_KEY
  $env:CORS_ORIGINS = "https://kost.example.test"
  $env:KOST_VALIDATION_IMAGE = "kost"
  $env:KOST_A4_IMAGE = "kost"
  $parsed = $true
  foreach ($file in Get-ChildItem -LiteralPath (Join-Path $RepoRoot "deploy") -Filter *.yml -Recurse) {
    & $docker compose -f $file.FullName config --quiet
    if ($LASTEXITCODE -ne 0) { $parsed = $false }
  }
  Remove-Item Env:APP_ENCRYPTION_KEY, Env:BACKUP_ENCRYPTION_KEY, Env:CORS_ORIGINS, Env:KOST_VALIDATION_IMAGE, Env:KOST_A4_IMAGE
  if ($parsed) { Add-Result $steps[0] "PASS" } else { Add-Result $steps[0] "FAIL" }

  $revision = (& $Git -C $RepoRoot rev-parse HEAD) -join ""
  $built = Invoke-Step $steps[1] $RepoRoot $docker @("build", "--platform", "linux/amd64",
    "--build-arg", "KOST_BUILD_REVISION=$revision", "-t", "kost-local-validate", "-f", "app/apps/api/Dockerfile", ".")
  if (-not $built) { foreach ($step in $steps[2..7]) { Add-Result $step "BLOCKED" "the image did not build" }; return }

  $earlier = Join-Path $WorkDir "earlier"
  & $Git -C $RepoRoot worktree add --detach $earlier 600d23f | Out-Null
  $hasEarlier = $false
  if ($LASTEXITCODE -eq 0) {
    $hasEarlier = Invoke-Step $steps[2] $RepoRoot $docker @("build", "--platform", "linux/amd64", "-t", "kost-local-earlier",
      "-f", (Join-Path $earlier "app\apps\api\Dockerfile"), $earlier)
    & $Git -C $RepoRoot worktree remove --force $earlier | Out-Null
  } else {
    Add-Result $steps[2] "BLOCKED" "commit 600d23f is not in this clone"
  }

  $acceptance = @("scripts/test-container.mjs", "kost-local-validate")
  if ($hasEarlier) { $acceptance += "kost-local-earlier" }
  # A Compose stack of its own, safe beside other installations.
  $acceptance += "--isolated-compose"
  if ($DisposableDockerHost) { $acceptance += "--deployments" }
  $restoreSet = Join-Path $WorkDir "restore-set"
  $made = Invoke-Tool $RepoRoot $Node @("scripts/synthetic-backup.mjs", $restoreSet)
  if ($made.ExitCode -eq 0) { $acceptance += "--restore-set=$restoreSet" }
  $accepted = Invoke-Step $steps[3] $RepoRoot $Node $acceptance
  if ($made.ExitCode -ne 0) { Add-Result $steps[7] "FAIL" "the synthetic backup could not be made" }
  elseif ($accepted) { Add-Result $steps[7] "PASS" } else { Add-Result $steps[7] "FAIL" "see container acceptance" }
  if (-not $DisposableDockerHost) {
    Add-Result $steps[4] "BLOCKED" "needs -DisposableDockerHost on a machine with no Kost installation"
  } elseif ($accepted) { Add-Result $steps[4] "PASS" } else { Add-Result $steps[4] "FAIL" "see container acceptance" }

  # The scanners are Linux programs, so the existing script runs inside a container.
  $scan = "tr -d '\r' < scripts/scan-image.sh | bash -s -- kost-local-validate .validation/supply-chain"
  [void](Invoke-Step $steps[5] $RepoRoot $docker @("run", "--rm", "-v", "/var/run/docker.sock:/var/run/docker.sock",
    "-v", "${RepoRoot}:/work", "-w", "/work", "node:24-trixie", "bash", "-c", $scan))
  [void](Invoke-Step $steps[6] $RepoRoot $Node @("scripts/release-rehearsal.mjs", "image", "kost-local-validate",
    (Join-Path $output "release-record.json")))
}

# ---- Run --------------------------------------------------------------------------------------
New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
try {
  Test-WorkflowPolicy
  if ($Missing.Count) {
    Add-Result "application checks" "BLOCKED" ("missing: " + ($Missing -join ", "))
  } else {
    Update-PrismaClient
    [void](Invoke-Step "web and shared typecheck" $AppDir $Pnpm @("typecheck"))
    [void](Invoke-Step "API typecheck" $AppDir $Pnpm @("api:typecheck"))
    [void](Invoke-Step "lint" $AppDir $Pnpm @("lint"))
    [void](Invoke-Step "release script tests" $RepoRoot $Node @("--test", "scripts/test/*.test.mjs"))
    if ($Mode -eq "Quick") { Invoke-TargetedTests }
    else { Invoke-Standard }
    if ($Mode -eq "Full") {
      Invoke-BrowserTests
      Invoke-WindowsRehearsals
      Invoke-ContainerChecks
    }
  }
} finally {
  Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction SilentlyContinue
}

$failed = @($Results | Where-Object { $_.Status -eq "FAIL" }).Count
$blocked = @($Results | Where-Object { $_.Status -eq "BLOCKED" }).Count
$overall = "PASS"
if ($blocked) { $overall = "BLOCKED" }
if ($failed) { $overall = "FAIL" }

$commit = ""
$changes = 0
if ($Git) {
  $commit = (& $Git -C $RepoRoot rev-parse HEAD) -join ""
  $changes = @(& $Git -C $RepoRoot status --porcelain).Count
}
$reportDir = Join-Path $RepoRoot ".validation"
New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
$report = Join-Path $reportDir ("{0}-{1}.json" -f $Mode.ToLowerInvariant(), $Started.ToString("yyyyMMdd-HHmmss"))
[pscustomobject]@{
  mode = $Mode; result = $overall; commit = $commit; uncommittedFiles = $changes
  startedAt = $Started.ToUniversalTime().ToString("o"); minutes = [math]::Round(((Get-Date) - $Started).TotalMinutes, 1)
  steps = @($Results)
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $report -Encoding UTF8

Write-Host "`n==== $Mode validation: $overall ====" -ForegroundColor Cyan
$Results | Format-Table -AutoSize -Wrap | Out-String -Width 160 | Write-Host
Write-Host "Commit $commit, $changes uncommitted file(s). Report: $report"
if ($failed) { exit 1 }
if ($blocked) { exit 2 }
exit 0
