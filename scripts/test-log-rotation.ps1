# Checks local log rotation on Windows itself: started as kost-local.ps1 starts a service,
# with a log file another program holds open. Uses a temporary folder and its own processes.
$ErrorActionPreference = "Stop"
$runner = Join-Path $PSScriptRoot "log-runner.mjs"
$node = (Get-Command node).Source
# A space in the path, as a user folder may have one.
$root = Join-Path ([IO.Path]::GetTempPath()) ("kost log check-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
$out = Join-Path $root "service.stdout.log"
$err = Join-Path $root "service.stderr.log"
$newest = Join-Path $root "service.stdout.1.log"
$limit = 1MB

function Assert-True([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw "FAILED: $Message" }
  Write-Host "PASS: $Message" -ForegroundColor Green
}
function Wait-Until([scriptblock]$Condition, [int]$Seconds = 20) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) { return $true }
    Start-Sleep -Milliseconds 100
  }
  return $false
}
function Get-Size([string]$Path) { if (Test-Path -LiteralPath $Path) { (Get-Item -LiteralPath $Path).Length } else { 0 } }
function Get-Stamp([string]$Path) { if (Test-Path -LiteralPath $Path) { (Get-Item -LiteralPath $Path).LastWriteTimeUtc.Ticks } else { 0 } }

$service = $null
$child = $null
$lock = $null
$follower = $null
try {
  New-Item -ItemType Directory -Path $root -Force | Out-Null
  $program = Join-Path $root "program.mjs"
  Set-Content -LiteralPath $program -Encoding Ascii -Value @'
let n = 0;
setInterval(() => {
  let text = "";
  for (let i = 0; i < 1000; i++) text += `line ${++n} ${"x".repeat(90)}\n`;
  process.stdout.write(text);
}, 50);
'@
  $expired = Join-Path $root "service.stdout.4.log"
  Set-Content -LiteralPath $expired -Value "from last month"
  (Get-Item -LiteralPath $expired).LastWriteTime = (Get-Date).AddDays(-31)

  $service = Start-Process -FilePath $node -WorkingDirectory $root -WindowStyle Hidden -PassThru `
    -ArgumentList @("`"$runner`"", "--out", "`"$out`"", "--err", "`"$err`"", "--max-mb", "1", "--keep", "5", "--", "program.mjs") `
    -RedirectStandardOutput (Join-Path $root "service.runner.stdout.log") `
    -RedirectStandardError (Join-Path $root "service.runner.stderr.log")

  Assert-True (Wait-Until { Test-Path -LiteralPath $newest }) "Output rotates while the program runs"
  # The console host is a child of the runner too; the program is the node process.
  $child = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($service.Id) AND Name='node.exe'")[0].ProcessId
  Assert-True (-not (Test-Path -LiteralPath $expired) -or (Get-Item -LiteralPath $expired).LastWriteTime -gt (Get-Date).AddDays(-1)) "A file older than the retention period is removed"

  # Another program reading the file without allowing it to be renamed, as some viewers do.
  $lock = [System.IO.File]::Open($out, "Open", "Read", "ReadWrite")
  Assert-True (Wait-Until { (Get-Size $out) -gt 2 * $limit }) "A file that cannot be rotated keeps receiving output"
  Assert-True ((Get-Content -LiteralPath $err -Raw) -match "could not rotate service\.stdout\.log") "The failed rotation is reported by file name"
  Assert-True (-not $service.HasExited) "The service keeps running while rotation fails"
  $lock.Close(); $lock = $null
  Assert-True (Wait-Until { (Get-Size $out) -le $limit }) "Rotation resumes when the file is released"

  # What 'kost-local.ps1 logs -Follow' does. It may delay rotation, but must not stop the service.
  $follower = Start-Job -ScriptBlock { param($p) Get-Content -LiteralPath $p -Tail 1 -Wait | Out-Null } -ArgumentList $out
  Start-Sleep -Seconds 3
  $before = Get-Stamp $newest
  Start-Sleep -Seconds 2
  $rotatesWhileFollowed = (Get-Stamp $newest) -ne $before
  Write-Host "INFO: rotation while a follower reads the file: $(if ($rotatesWhileFollowed) { 'continues' } else { 'waits' })"
  Assert-True (-not $service.HasExited) "The service keeps running while its log is followed"
  Stop-Job $follower; Remove-Job $follower -Force; $follower = $null
  $before = Get-Stamp $newest
  Assert-True (Wait-Until { (Get-Stamp $newest) -ne $before }) "Rotation continues after following ends"

  # The stop order of kost-local.ps1: the program first, then the runner ends by itself.
  Stop-Process -Id $child
  Assert-True ($service.WaitForExit(10000)) "The runner ends when its program is stopped"
  $files = @(5..1 | ForEach-Object { Join-Path $root "service.stdout.$_.log" }) + $out | Where-Object { Test-Path -LiteralPath $_ }
  Assert-True (@($files).Count -eq 6) "Five rotated files are kept besides the current one"
  $previous = 0
  $gaps = 0
  foreach ($file in $files) {
    foreach ($line in [System.IO.File]::ReadLines($file)) {
      if ($line -notmatch '^line (\d+) x{90}$') { continue }
      $number = [int]$Matches[1]
      if ($previous -and $number -ne $previous + 1) { $gaps++ }
      $previous = $number
    }
  }
  Assert-True ($gaps -eq 0) "Every line from the oldest kept file to the last is present and in order"
  Assert-True ((Get-Size (Join-Path $root "service.runner.stderr.log")) -eq 0) "The runner reported no error of its own"
  Write-Host "`nALL LOG ROTATION CHECKS PASSED" -ForegroundColor Green
} finally {
  if ($lock) { $lock.Close() }
  if ($follower) { Stop-Job $follower; Remove-Job $follower -Force }
  if ($child) { Stop-Process -Id $child -ErrorAction SilentlyContinue }
  if ($service -and -not $service.HasExited) { Stop-Process -Id $service.Id -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $root) { Start-Sleep -Milliseconds 500; Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}
