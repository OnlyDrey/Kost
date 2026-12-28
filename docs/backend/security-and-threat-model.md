# Security Architecture & Lightweight Threat Model (Kost v3.0.0 Backend)

## Participant accounts and credential delivery

The financial participant remains the owner of all existing financial references. Creating a login is not creating a second participant. Account states are participant-only, pending activation, active and disabled; a disabled account keeps its user ID. The original migration enforces unique participant, normalized username and normalized email keys. New usernames are trimmed, 3–40 ASCII letters, digits, dots, underscores or hyphens, excluding reserved names. The leading @ is display-only. Existing logins are not renamed. Email and username login are case-insensitive.

Activation (72 hours by default) and password reset (30 minutes by default) use random credentials stored as hashes, not SMTP. Share the one-time link directly with the verified recipient over a confidential channel. Use a trusted HTTPS origin and a signed-out browser. The token travels in the URL fragment and is removed from the current history entry; reopening the original link is necessary after a reload. Never paste it into tickets or logs. Reissue if lost. Issuance, revocation and use are audited by stable IDs. Redemption checks expiry, non-use and account state inside the transaction. No separate refresh token exists: remember-me extends the same revocable session.

Disabling revokes sessions and outstanding credentials without archiving the participant. Reactivation does not restore sessions. Administrative TOTP reset deletes the factor and recovery codes, revokes sessions and outstanding reset credentials, and replaces a password marked insufficient for password-only login with an unknown random one. In that case deliver the new reset link before asking the user to sign in. Re-enroll TOTP and store new recovery codes privately. Account administration grants no new financial permissions. As with any manually delivered reset, an administrator controlling recovery credentials is a trusted operator; protect the admin session and review security events.

## 1. Control Ownership Matrix

| Security Control | Application (`@kost/api`) | Deployment / Reverse Proxy |
| --- | --- | --- |
| Password hashing | Native Node `crypto.scrypt` (`N=32768, r=8, p=3`, 16-byte salt, 64-byte key, `timingSafeEqual`). The cost is stored with each hash; an older, cheaper hash is replaced at the next successful sign-in | N/A |
| Session management | Server-side opaque sessions (`sessions` table, SHA-256 hashed tokens, configurable expiry & remember-me, remote revocation, logout-all) | TLS termination (`HTTPS`) required for `COOKIE_SECURE=true` |
| CSRF protection | Double-submit token (`kost_csrf` + `X-CSRF-Token` timing-safe check on all cookie-authenticated mutations) | Same-origin reverse proxy routing |
| Two-factor authentication | RFC 6238 TOTP (SHA-1, 6 digits, 30s), AES-256-GCM encrypted at rest via `APP_ENCRYPTION_KEY`, which can be replaced with `rotate-keys` or `kost reseal-secrets`; 10 single-use recovery codes, hashed with `scrypt` (codes from before this change stay valid with their old hash until they are replaced) | Secure secret injection for `APP_ENCRYPTION_KEY` |
| Backups (PD-16) | AES-256-GCM with a separate `BACKUP_ENCRYPTION_KEY`, on for new installations, fail-closed without a key, previous keys for rotation | Keep a copy of the key apart from the backups; the live database and local upgrade recovery sets are not encrypted |
| Brute-force & abuse mitigation | Per-route `@nestjs/throttler` rate limiting + account lockout after 5 failed logins (15 min) + a doubling wait for one address that keeps failing on one account (up to 24 hours) + one identical answer for an unknown account, a wrong password and a locked account. Failed password confirmations inside a session count too, and end the session when the attempts are used up | Optional edge WAF / IP rate limiting |
| Re-authentication | Fresh password (+ TOTP) verification within configurable window (default 10 min) required for sensitive actions (`REAUTH_REQUIRED`) | N/A |
| Two-factor codes | A code is accepted once: the last accepted 30-second step is stored and only a later one is accepted (RFC 6238 §5.2), so a second sign-in or re-authentication within the same half minute needs the next code | Server and phone clocks must agree within 30 seconds |
| Authorization & privacy | Deny-by-default global guards, explicit `DENY` precedence, resource/group/ownership checks, strict private isolation (no automatic admin private access), reasoned time-limited temporary admin access | N/A |
| HTTP & payload hardening | Helmet headers, restrictive `CORS_ORIGINS`, JSON body size cap (`2mb`), strict DTO `whitelist` + `forbidNonWhitelisted`, magic-byte artwork image validation (PNG/JPEG/WebP only) | External TLS/HSTS, VPN/reverse-proxy access policy |
| Backup & storage protection | Consistent `VACUUM INTO` snapshots, SHA-256 integrity checksums, optional AES-256-GCM password encryption (`scrypt` key derivation), pre-restore safety backup & rollback | Protected persistent volumes (`/data`, `/backups`), host filesystem permissions |
| Logging & audit | Structured JSON logs with recursive secret redaction; separate immutable financial `audit_events` and `security_events`; no amounts in notification payloads | Log aggregation / disk quota |

## 2. Lightweight Threat Model

| Threat | Attack Vector | Mitigation in `@kost/api` | Residual Risk / Operational Requirement |
| --- | --- | --- | --- |
| Credential stuffing / brute force | Automated login attempts against local accounts | Fixed sign-in rate limit (15 a minute per address), 5-attempt lockout, doubling wait per address and account, identical `401 INVALID_CREDENTIALS` answer, optional TOTP. A locked account is only named after the right password, at the second-factor step | The wait is kept in memory and a restart clears it; the account lock is stored. Somebody who changes address can still lock an account for 15 minutes at a time. Recommend VPN or reverse-proxy MFA/fail2ban for internet-exposed instances |
| Session hijacking / fixation | Stealing or fixing session IDs | Fresh 256-bit random session token on login, SHA-256 hash stored in DB, `HttpOnly` + `SameSite=Lax` + `Secure` cookies, remote revoke & logout-all | Requires HTTPS in production (`COOKIE_SECURE=true`) |
| Cross-Site Request Forgery (CSRF) | Malicious site triggering state-changing cookies | `SameSite=Lax` + mandatory `X-CSRF-Token` verified against `session.csrfTokenHash` on every non-safe cookie request | Keep `CORS_ORIGINS` strictly scoped to trusted origin(s) |
| Horizontal / vertical privilege escalation | Member reading another user's salary, private group, or private loan | `AuthorizationService` enforces group membership and private ownership on every query, aggregate, report, export, and search | Final policy sign-off tracked in `BR-OPEN-07` |
| Curious / compromised administrator | Admin silently browsing private household members' finances | Admin role grants ZERO default access to private groups, salaries, credit cards, or private loans; requires re-authenticated reasoned `TemporaryAdminAccess` (default 30m) logged in affected user's history | Host operator with direct SQLite filesystem access remains outside app-layer boundary (`NFR-05`) |
| Duplicate financial mutations | Retried HTTP requests double-posting payments/contributions/settlements | `Idempotency-Key` unique DB constraints on payments, contributions, settlements; unique `occurrence_key` & `loan_installment_id` on generated expenses; unique `source_payment_id` on loan principal events | Clients should supply `Idempotency-Key` on financial POST commands. The web app keeps unanswered identities (no payload) across restarts and asks the server, scoped to the account, instead of resending (PD-21) |
| CSV formula injection | Malicious expense/vendor name (`=CMD(...)`) executed in Excel | `escapeCsvCell` prefixes dangerous leading characters (`=`, `+`, `-`, `@`) | None |
| Malicious artwork upload | Uploading SVG with XSS or oversized file | Magic-byte check restricting uploads to PNG, JPEG, WebP (<=1MB), stored with UUID filename outside executable paths | Serve uploads with `Content-Disposition` / `X-Content-Type-Options: nosniff` |
| Backup corruption or disclosure | Copying live SQLite WAL file or leaking unencrypted backup | Consistent `VACUUM INTO` + SQLite header & SHA-256 verification + optional AES-256-GCM encryption + re-auth required for download/restore | Operators must safeguard backup encryption passwords offline |

### Clean-up of old records

The daily `retention` job removes:

| Record | Removed |
|---|---|
| Sessions, invitations and password-reset tokens | 30 days after they expired |
| Security events | after the configured security-log retention |
| Notifications | 180 days after being read, or 400 days after being made |
| Background job runs | after 90 days, except from each job's latest success onwards |

Financial history (`audit_events`) and the receipts that stop a financial command from being repeated are never removed. The history list is sorted out in memory for each page, so a very long history takes longer to open.

Push subscriptions can be stored through the API, but nothing sends push messages. Reminders appear only inside Kost.

## 3. Dependency Vulnerability Assessment

`pnpm audit --prod` was executed against the locked dependency graph:
- **Patched during WP-13**: Upgraded `@nestjs/*` to `11.1.18`, `zod` to `4.6.7`, and applied `pnpm-workspace.yaml` overrides for `multer >= 2.5.0`, `path-to-regexp >= 8.4.0`, `lodash >= 4.18.1`, `js-yaml >= 4.3.2`, and `file-type >= 21.3.2` — reducing `@kost/api` production advisories from **24 → 3**.
- **Remaining `@kost/api` transitive advisories (3 high)**: `effect` (2 advisories, Prisma CLI/internal transitive dependency) and `deepmerge-ts` (1 advisory, Prisma transitive dependency) — none are directly invoked with untrusted user input by `@kost/api`, and resolving them cleanly tracks Prisma major version upgrades before stable release.
- **Pre-existing `@kost/web` advisories**: Vite `7.2.2` advisories exist in `apps/web`, intentionally untouched per strict frontend isolation rules.

## 4. Operator CLI Admin Recovery (No Email / SaaS Required)

When an administrator loses their password or 2FA device, an operator with container/host shell access runs:

```sh
pnpm --filter @kost/api cli:recover-admin --username <adminUsername> --password "<NewStrongPassword123!>" --disable-totp
```

This resets the password hash, unlocks the account, revokes all active sessions, optionally clears TOTP/recovery codes, and records an `ADMIN_CLI_RECOVERY` high-severity security event.
