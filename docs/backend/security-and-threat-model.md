# Security Architecture & Lightweight Threat Model (Kost v3.0.0 Backend)

## Participant accounts and credential delivery

The financial participant remains the owner of all existing financial references. Creating a login is not creating a second participant. Account states are participant-only, pending activation, active and disabled; a disabled account keeps its user ID. The original migration enforces unique participant, normalized username and normalized email keys. New usernames are trimmed, 3–40 ASCII letters, digits, dots, underscores or hyphens, excluding reserved names. The leading @ is display-only. Existing logins are not renamed. Email and username login are case-insensitive.

Activation links (72 hours by default) and recovery codes (30 minutes) are random, stored as hashes and not sent by Kost. Give the link directly to the verified person over a confidential channel. Use a trusted HTTPS origin and a signed-out browser. The code travels in the URL fragment and is removed from the current history entry; reopening the original link is necessary after a reload. Never paste it into tickets or logs. No separate refresh token exists: remember-me extends the same revocable session.

Disabling revokes sessions and outstanding codes without archiving the participant. Reactivation does not restore sessions. An administrator adds an account without a password; the person chooses it when activating. Account administration grants no new financial permissions.

## Account recovery

An administrator can start and cancel recovery of another member's account. That alone never opens it (PD-IPA-08, PD-IPA-15). The administrator confirms their own identity, gets a one-time code and hands it over. The member opens the link, proves who they are with something only they have, and chooses the new password themselves.

| Lost | What the member uses | Who is needed |
|---|---|---|
| Password | the one-time code, and a two-factor code or a recovery code | an administrator and the member |
| Password and authenticator app | the one-time code and a recovery code; the same page can turn two-factor sign-in off | an administrator and the member |
| Authenticator app | sign in with the password and a recovery code, then turn two-factor sign-in off on the profile page with another | the member alone |
| Password, and there is no authenticator app and no unused recovery code | nothing: the account cannot be recovered in Kost | nobody |
| Authenticator app and every recovery code | nothing, even if the password is known | nobody |

**Independent factors.** Two-factor sign-in stays optional. Without it, ten recovery codes are enough. Each has 80 random bits, is shown once, works once and is stored only as a salted `scrypt` hash. Only the signed-in person can make them, after confirming their password, and new ones end the earlier ones. No administrator can make, see, replace or remove them for somebody else. Turning two-factor sign-in off keeps the codes. Codes from before this version were stored with a fast hash that an administrator could break from a downloaded backup. They still work at sign-in together with the password, but not in a recovery.

**Getting the codes.** Anybody signed in without unused codes sees a notice on the overview until they have made some. That goes for new accounts, existing accounts, and those who have only codes from before. The page says that losing the password, the app and all codes means that nobody can open the account in Kost.

- **The one-time code** has 256 random bits, lasts 30 minutes and works once. Only its SHA-256 hash is stored. A newer code, a cancellation, signing in or disabling the account ends it. Codes used in parallel complete once.
- **Wrong proofs** are limited to 5, with waits that double to 24 hours. A new one-time code does not give new attempts.
- **On completion** every session ends, waits after failed sign-ins on the account end, and the member is notified.
- **Logged** without codes or passwords: refused for lack of a factor, code made, cancellation, expiry, wrong proof and completion, with who did it.
- **Other ways in are closed.** Changing the name, address, role or status of an account does not touch its password or factors. An account in use cannot be activated, invited or made again. A restore in the app keeps everybody's present password, status, two-factor secret and recovery codes, and refuses a file that lacks an account in use ([accounts and restores](../deployment/backup-and-restore.md#accounts-and-restores)).

### What cannot be promised

- **No factor left means no recovery.** There is no override, no waiting period and no approval in its place. A member in that position needs a new account under a new person. The records stay, but the old account's private groups stay closed.
- **The first activation trusts how the link is delivered.** Whoever opens an [activation link](#activation-links) chooses the first password. Members should open it themselves and then make their codes. An administrator who does it for them holds the account from the start.
- **Privacy inside the application is not privacy from whoever runs the server.** Kost keeps an administrator out of other members' accounts and private groups. Somebody who controls the computer, the database file and the encryption keys can read everything and change anything, passwords included, because data is not encrypted per member. Give the server account and the keys only to people trusted with that ([administrator and server operator](#administrator-and-server-operator)).

### Activation links

A new account starts with a link that an administrator makes and passes on (`PD-IPA-28`). An invitation works the same way.

- The token has 256 random bits. Only its SHA-256 hash is stored, and the link is shown once, to the administrator who made it. It is in no log, history, event or later answer.
- It lasts 72 hours, which is also the most that can be asked for, works once, and belongs to one account. Used by several at once, it opens for one.
- A new link ends the earlier one. Withdrawing it, deactivating or archiving the person, and every restore end it too.
- Making, replacing and withdrawing one takes an administrator who has just signed in again; withdrawing an invitation takes an administrator. No administrator sets the password. A link does nothing for an account that is in use, and is not a [recovery](#account-recovery).

**Treat the link as a password.** Anyone who gets hold of it before it is used can take the account, and with it what the person later records or shares.

- Give it privately and directly to the person it is for: in person, or in a message only they read. Not in a group chat, a shared mailbox or a ticket.
- Do not open it for them, and do not keep a copy.
- If it may have gone astray, or the person says it has been used already, withdraw it and make a new one, or deactivate the account.
- The person should open it soon, choose their own password and make recovery codes or set up two-factor sign-in.

Kost sees that the link was used, not by whom. Using it does not prove who somebody is. Everything that later depends on "the person themselves" rests on this first delivery.

### Administrator and server operator

Two different kinds of trust (`PD-IPA-29`). In a household they are often the same human.

| | Administrator in Kost | Whoever runs the server |
|---|---|---|
| Works through | the app and its API | the operating system, the database file, the backup folder, the keys and the server commands |
| Other people's private finances | closed, unless the person opens them | can read and change everything |
| Backups | makes them, sees the list, downloads the sealed ones, restores | reads any file with the key; makes plain or password-protected copies with `cli:backup` |
| Encryption of backups | turns it on and off for new files. Never sees, gets or replaces the key | sets, keeps and replaces the keys |
| Restores in the app | the household's data, not accounts or access | anything, with `cli:restore` |

The protections in Kost restrict users and administrators. They do not restrict the operator, and Kost does not claim otherwise: data is not encrypted per member, and the approvals and the history are rows in the same database. If an administrator should not be able to read private finances, do not also give them the server account, the data and backup folders or the keys. An administrator who has the server's key can open the sealed backups they download.

## 1. Control Ownership Matrix

| Security Control | Application (`@kost/api`) | Deployment / Reverse Proxy |
| --- | --- | --- |
| Password hashing | Native Node `crypto.scrypt` (`N=32768, r=8, p=3`, 16-byte salt, 64-byte key, `timingSafeEqual`). The cost is stored with each hash; an older, cheaper hash is replaced at the next successful sign-in | N/A |
| Session management | Server-side opaque sessions (`sessions` table, SHA-256 hashed tokens, configurable expiry & remember-me, remote revocation, logout-all) | TLS termination (`HTTPS`) required for `COOKIE_SECURE=true` |
| CSRF protection | Double-submit token (`kost_csrf` + `X-CSRF-Token` timing-safe check on all cookie-authenticated mutations) | Same-origin reverse proxy routing |
| Two-factor authentication | RFC 6238 TOTP (SHA-1, 6 digits, 30s), AES-256-GCM encrypted at rest via `APP_ENCRYPTION_KEY`, which can be replaced with `rotate-keys` or `kost reseal-secrets`; 10 single-use recovery codes, hashed with `scrypt` (codes from before this change still work at sign-in, but not in a [recovery](#account-recovery)) | Secure secret injection for `APP_ENCRYPTION_KEY` |
| Backups (PD-16) | AES-256-GCM with a separate `BACKUP_ENCRYPTION_KEY`, on for new installations, fail-closed without a key, previous keys for rotation. Only files that such a key has sealed can be downloaded, whatever the setting | Keep a copy of the key apart from the backups; the live database and local upgrade recovery sets are not encrypted |
| Brute-force & abuse mitigation | Per-route `@nestjs/throttler` rate limiting + [stored waits after failed sign-ins](#failed-sign-ins) per account, address and known device + one identical answer for an unknown account, a wrong password, a waiting account and an account that cannot sign in. Failed password confirmations inside a session count too, and end the session when the attempts are used up | Optional edge WAF / IP rate limiting |
| Re-authentication | Fresh password (+ TOTP) verification within configurable window (default 10 min) required for sensitive actions (`REAUTH_REQUIRED`) | N/A |
| Two-factor codes | A code is accepted once: the last accepted 30-second step is stored and only a later one is accepted (RFC 6238 §5.2), so a second sign-in or re-authentication within the same half minute needs the next code | Server and phone clocks must agree within 30 seconds |
| Authorization & privacy | Deny-by-default global guards, explicit `DENY` precedence, resource/group/ownership checks, strict private isolation (no automatic admin private access), reasoned time-limited temporary admin access that [only the affected person approves](access-rules.md#temporary-access) | N/A |
| HTTP & payload hardening | Helmet headers, restrictive `CORS_ORIGINS`, JSON body size cap (`2mb`), strict DTO `whitelist` + `forbidNonWhitelisted`, magic-byte artwork image validation (PNG/JPEG/WebP only) | External TLS/HSTS, VPN/reverse-proxy access policy |
| Backup & storage protection | Consistent `VACUUM INTO` snapshots, SHA-256 integrity checksums, signed sets, downloads judged from the files themselves, uploads accepted only when a server key proves them, access rights kept from the installation at a restore, pre-restore safety backup & rollback. Password-protected copies (`scrypt` key derivation) with the server command only | Protected persistent volumes (`/data`, `/backups`), host filesystem permissions |
| Logging & audit | Structured JSON logs with recursive secret redaction; separate immutable financial `audit_events` and `security_events`; no amounts in notification payloads | Log aggregation / disk quota |

## 2. Lightweight Threat Model

| Threat | Attack Vector | Mitigation in `@kost/api` | Residual Risk / Operational Requirement |
| --- | --- | --- | --- |
| Credential stuffing / brute force | Automated login attempts against local accounts | Fixed sign-in rate limit (15 a minute per address), [stored waits](#failed-sign-ins), identical `401 INVALID_CREDENTIALS` answer, optional TOTP | Somebody who changes address can still make an account wait 15 minutes at a time for devices it has not been used on before. Recommend VPN or reverse-proxy MFA/fail2ban for internet-exposed instances |
| Session hijacking / fixation | Stealing or fixing session IDs | Fresh 256-bit random session token on login, SHA-256 hash stored in DB, `HttpOnly` + `SameSite=Lax` + `Secure` cookies, remote revoke & logout-all | Requires HTTPS in production (`COOKIE_SECURE=true`) |
| Cross-Site Request Forgery (CSRF) | Malicious site triggering state-changing cookies | `SameSite=Lax` + mandatory `X-CSRF-Token` verified against `session.csrfTokenHash` on every non-safe cookie request | Keep `CORS_ORIGINS` strictly scoped to trusted origin(s) |
| Horizontal / vertical privilege escalation | Member reading another user's salary, private group, or private loan | `AuthorizationService` enforces group membership and private ownership on every query, aggregate, report, export, and search | Final policy sign-off tracked in `BR-OPEN-07` |
| Curious / compromised administrator | Admin silently browsing private household members' finances | Admin role grants ZERO default access to private groups, salaries, credit cards, or private loans; needs a [temporary access](access-rules.md#temporary-access) that the affected person approves, whichever other accounts the administrator controls. Only for a person known never to have had an account does a reason and an end suffice. Recovery of an account needs a factor that only its owner has | [Whoever runs the server](#administrator-and-server-operator) is outside the app-layer boundary (`NFR-05`) and can read everything and change approvals and history. Kost does not detect that two accounts belong to one human. Whoever receives the activation link of a new account answers for it |
| Duplicate financial mutations | Retried HTTP requests double-posting payments/contributions/settlements | `Idempotency-Key` unique DB constraints on payments, contributions, settlements; unique `occurrence_key` & `loan_installment_id` on generated expenses; unique `source_payment_id` on loan principal events | Clients should supply `Idempotency-Key` on financial POST commands. The web app keeps unanswered identities (no payload) across restarts and asks the server, scoped to the account, instead of resending (PD-21) |
| CSV formula injection | Malicious expense/vendor name (`=CMD(...)`) executed in Excel | `escapeCsvCell` prefixes dangerous leading characters (`=`, `+`, `-`, `@`) | None |
| Malicious artwork upload | Uploading SVG with XSS or oversized file | Magic-byte check restricting uploads to PNG, JPEG, WebP (<=1MB), stored with UUID filename outside executable paths | Serve uploads with `Content-Disposition` / `X-Content-Type-Options: nosniff` |
| Backup corruption or disclosure | Copying live SQLite WAL file or leaking unencrypted backup | Consistent `VACUUM INTO` + SQLite header & SHA-256 verification + optional AES-256-GCM encryption + re-auth required for download/restore. A file that is not sealed with a server key is never handed out | With encryption off, the files are readable to anybody who reaches the backup folder. Operators must keep the key apart from the backups |
| Restoring old access | An administrator restores a backup from before a share, role or account ended, or a file they changed | Accounts, roles, memberships, grants, shares and the record of them come from the installed database, not the file. Uploaded files must be proven with a server key | The household's figures are those of the backup. `cli:restore` takes accounts from the file, for the operator |

### Failed sign-ins

Waits are stored in the database table `auth_throttles`, so a restart, crash or new container does not clear them. With the default policy (5 attempts, 15 minutes):

| Counted | Limit | Wait |
|---|---|---|
| One account, or one unknown user name, from anywhere | 5 failures | 15 minutes, never longer |
| One address for one account | 5 failures | 15 minutes, doubling to 24 hours |
| One address over all user names | 50 failures | 15 minutes, doubling to 1 hour |
| A device the person has signed in from before | 5 failures | on its own, doubling to 24 hours; the three rows above do not apply to it |
| Password confirmations inside a session, per account | 5 failures | 15 minutes, and the session ends |

- **Counted first.** An attempt is counted before the password is checked and given back if it was right, in one transaction. Parallel attempts cannot pass the limit, and an attempt cut off by a crash counts.
- **No permanent lockout.** Attempts made during a wait do not extend it. Failures from elsewhere do not keep somebody out on a device they have used, unless it has been used to fail too.
- **Address.** It comes from the connection, or from the proxies counted in `TRUST_PROXY_HOPS`; other forwarding headers are ignored. An IPv6 /64 network counts as one address.
- **What is stored.** Account IDs, and keyed hashes of names, addresses and devices. No password, name or address. Rows expire a day after the last failure or wait, and the table is held to about 20,000 rows.
- **Known device.** After a sign-in the browser gets the cookie `kost_device` (HttpOnly, SameSite=Strict, 180 days, sent only to `/api/v1/auth`). It gives no access and stops working when the password or the application key changes.
- **Recovery.** A completed password recovery ends the waits of that account. The waits of an address remain.
- **Restore.** Restoring over an existing database keeps the waits that apply now, so an older backup does not clear them. A restore to a new server starts without waits.
- **Database unavailable.** Nobody is signed in: the answer is `503 SIGN_IN_UNAVAILABLE`.

**Same answer, same work.** Unknown, participant-only, pending, disabled and waiting accounts and wrong passwords all give `401 INVALID_CREDENTIALS` with the same body. Each does the same password calculation, also where an account still has an older, cheaper hash. No random delay is used. `sign-in-protection.spec.ts` checks the number of calculations and compares the timing of the cases.

What remains: a right password shows that the account exists, and that it has two-factor sign-in, by asking for the code. Database lookups differ by well under a millisecond between a name that exists and one that does not, which is far below the variation of the password calculation, but it is not zero. Setup shows whether an installation has been set up.

### Clean-up of old records

The daily `retention` job removes:

| Record | Removed |
|---|---|
| Sessions, invitations and password-reset tokens | 30 days after they expired |
| Waits after failed sign-ins | when they expire, a day after the last failure or wait |
| Security events | after the configured security-log retention |
| Notifications | 180 days after being read, or 400 days after being made |
| Background job runs | after 90 days, except from each job's latest success onwards |

Financial history (`audit_events`) and the receipts that stop a financial command from being repeated are never removed. The history list is read 500 events at a time, because who may see an event depends on its contents. Memory use does not grow with the history, but the time does: about 0.15 seconds for 6,000 events on a development machine. Reading only the wanted page is left for a [later version](../development/future-versions.md).

Push subscriptions can be stored through the API, but nothing sends push messages. Reminders appear only inside Kost ([later version](../development/future-versions.md)).

## 3. Dependency Vulnerability Assessment

`pnpm audit --prod` was executed against the locked dependency graph:
- **Patched during WP-13**: Upgraded `@nestjs/*` to `11.1.18`, `zod` to `4.6.7`, and applied `pnpm-workspace.yaml` overrides for `multer >= 2.5.0`, `path-to-regexp >= 8.4.0`, `lodash >= 4.18.1`, `js-yaml >= 4.3.2`, and `file-type >= 21.3.2` — reducing `@kost/api` production advisories from **24 → 3**.
- **Remaining `@kost/api` transitive advisories (3 high)**: `effect` (2 advisories, Prisma CLI/internal transitive dependency) and `deepmerge-ts` (1 advisory, Prisma transitive dependency) — none are directly invoked with untrusted user input by `@kost/api`, and resolving them cleanly tracks Prisma major version upgrades before stable release.
- **Pre-existing `@kost/web` advisories**: Vite `7.2.2` advisories exist in `apps/web`, intentionally untouched per strict frontend isolation rules.

## 4. Recovery of the last administrator

When no other administrator can help, somebody with access to the server starts the recovery there. From `app/`:

```sh
pnpm --filter @kost/api cli:recover-admin --username <adminUsername>
```

In a container: `node /app/apps/api/dist/cli/recover-admin.js --username <adminUsername>`.

It prints the recovery page's path with a one-time code. Open it on your Kost address within 30 minutes and choose a new password. If the administrator has two-factor sign-in or recovery codes, the page asks for one of them. If all are lost, add `--disable-totp`, which removes them when the recovery is completed. Make new recovery codes afterwards. Signing in as usual ends the recovery. The command records `ADMIN_CLI_RECOVERY`.

This is the only recovery without an independent factor. It exists so that a household is not locked out of its own installation, and it adds no power: whoever can run it can already read and change the database. It refuses accounts without the administrator role, so it is not a way into a member's account.
