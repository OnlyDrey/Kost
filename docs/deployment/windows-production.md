# Running Kost safely on Windows

For the operator of an installation run with `scripts\kost-local.ps1`. Commands are for Windows PowerShell 5.1, run from the repository root. For the upgrade itself, see [upgrading](local-upgrade.md).

## What runs

`start` builds the web app and the API, then runs **one** production server on port 5173. It serves the built web app and `/api/v1`; every other path is answered with 404. The web files are listed when the server starts, and nothing outside that list can be requested.

```text
Browser -- HTTPS --> reverse proxy -- HTTP --> Kost on port 5173 --> SQLite
```

`start-mock`, `start-api` and `start-web-real` are development commands. They listen on this machine only. Never point a reverse proxy at them.

## Settings

In `app\apps\api\.env`. A restart applies them. `start`, `restart` and `upgrade` check them first, and stop nothing when one is wrong.

| Setting | Proxy on this machine | Proxy on another machine |
|---|---|---|
| `KOST_WEB_HOST` | `127.0.0.1` (default) | this machine's own LAN address, for example `192.0.2.10` |
| `TRUST_PROXY` | `loopback` | the proxy's address, for example `192.0.2.20` |
| `CORS_ORIGINS` | every address Kost is opened from | the same |
| `COOKIE_SECURE` | `true` when Kost is only opened over HTTPS | `true` |
| `APP_ENCRYPTION_KEY` | your own 64 hex characters | the same |

`TRUST_PROXY=true` believes whoever connects. Someone who reaches the port directly could then choose the address that appears in rate limits and security logs. Name the proxy instead.

With `COOKIE_SECURE=true`, sign-in over plain `http://localhost:5173` does not work. Leave it `false` if you need that; cookies are still marked secure for requests that arrive over HTTPS through the trusted proxy.

## Reverse proxy

- Forward only to port 5173, and terminate HTTPS at the proxy.
- Send `X-Forwarded-Proto: https`, `X-Forwarded-For` and the original `Host`.
- Replace any `X-Forwarded-*` headers that the client sent.
- Do not publish port 3001 or any other port on this machine.

## Windows Firewall

A server on `127.0.0.1` cannot be reached from other machines and needs no firewall rule. If the proxy is on another machine, allow only that machine. Run as administrator, with your own addresses:

```powershell
$proxy = '192.0.2.20'
New-NetFirewallRule -DisplayName 'Kost from reverse proxy' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 5173 -RemoteAddress $proxy
```

A broader rule still applies beside the new one. List the inbound rules that open the port, or that allow Node.js in general:

```powershell
Get-NetFirewallRule -Direction Inbound -Enabled True -Action Allow | ForEach-Object {
  $rule = $_
  $port = $rule | Get-NetFirewallPortFilter
  $program = ($rule | Get-NetFirewallApplicationFilter).Program
  if ($port.LocalPort -contains '5173' -or $port.LocalPort -contains '3001' -or $program -like '*node.exe') {
    [pscustomobject]@{ Name = $rule.DisplayName; Ports = ($port.LocalPort -join ','); From = (($rule | Get-NetFirewallAddressFilter).RemoteAddress -join ','); Program = $program }
  }
} | Format-Table -AutoSize -Wrap
```

Windows often adds a rule for Node.js that lets every address in. Disable the ones Kost does not need, by the exact name in the list:

```powershell
Disable-NetFirewallRule -DisplayName '<name from the list>'
```

## Check the result

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\kost-local.ps1 status
Get-NetTCPConnection -State Listen -LocalPort 5173,3001 -ErrorAction SilentlyContinue | Select-Object LocalAddress, LocalPort, OwningProcess
```

`status` asks the running server for files that it must never hand out, and says so if it gets one. It also warns when a development server from an earlier version is still running. The second command must show port 5173 on the address in `KOST_WEB_HOST`, and nothing on port 3001.

Then check from outside, through the proxy. Each line must print 404:

```powershell
$address = 'https://kost.example.com'
foreach ($path in '/@vite/client', '/src/main.tsx', '/package.json', '/.env', '/@fs/C:/Windows/win.ini') {
  $code = try { [int](Invoke-WebRequest "$address$path" -UseBasicParsing).StatusCode } catch { [int]$_.Exception.Response.StatusCode }
  "$code  $path"
}
```

If any line prints 200, take the proxy route offline and run `status` on the machine itself.

**If the proxy has a sign-in of its own,** such as Pangolin, the lines above reach its sign-in page and say nothing about Kost: `Invoke-WebRequest` follows the redirect and prints 200. Add `-MaximumRedirection 0`: every line must then be a redirect to the proxy's sign-in page or a refusal, also for `/` and `/api/v1/health`. An answer from Kost means that the proxy lets somebody past without signing in; look for a rule that bypasses it. Then sign in at the proxy in a browser and open the same paths there: each must show 404.

## See who has signed in

Reads a database file and changes nothing. It lists accounts, sign-ins by address, access given, temporary access with its level and approval, and account changes. The output is private.

```powershell
Set-Location .\app
pnpm.cmd --silent --filter '@kost/api' cli:access-report --file '<path to the database>' --since 2026-12-01
Set-Location ..
```

`newPassword` and `newTwoFactor` show who has replaced theirs since that date. It cannot show requests that never reached the API; for those, read the proxy's log.

If you think somebody has been in, close outside access, keep the logs, [replace the keys](backup-and-restore.md#encryption-and-keys-implemented-behaviour), and have everyone change password and set up two-factor sign-in again before you open it.

## Rollback

A rollback starts the older application code with the current start script, on `127.0.0.1` only. **Do not connect a reverse proxy to it.** Older versions lack security fixes. Use it to read or export your data, or until a corrected version is ready.
