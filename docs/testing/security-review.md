# Independent security review pack (SEC-08-05)

For a reviewer who did not write the code. **The review has not been performed.** Internal tests are evidence to check, not a clearance.

## Scope and setup

- One Node process (NestJS) serving the web app and `/api/v1`, SQLite on a local volume, behind one HTTPS reverse proxy. Single household per installation. Roles: administrator, group manager, member, viewer.
- Review a disposable installation with synthetic data only ([quick start](../deployment/docker.md#quick-start--docker-compose-interactive-activation-default)). Never attach household volumes. Keep raw findings private.
- Record the commit, image ID and the Full validation report. `.validation/supply-chain/` holds the SBOM, the vulnerability report and the release record.
- Background: [security architecture and threat model](../backend/security-and-threat-model.md), [API description](../backend/openapi.json), [decisions](../requirements/decision-register.md).

## Evidence to check

| Control | Automated evidence |
|---|---|
| Every route needs a session, and cookie changes the anti-forgery token, except nine listed public routes | [route inventory](../../app/apps/api/test/route-inventory.spec.ts) |
| Household, group, private-record and field permissions | [household authorization](../../app/apps/api/test/household-authz.spec.ts), [private records and months](../../app/apps/api/test/period-privacy.spec.ts) |
| Sign-in, lockout, password rules, two-factor, single-use codes, recovery, sessions, invitations | [auth](../../app/apps/api/test/auth.spec.ts), [hardening](../../app/apps/api/test/security-and-auth-hardening.spec.ts), [account lifecycle](../../app/apps/api/test/user-account-lifecycle.spec.ts) |
| First-run activation code | [setup activation](../../app/apps/api/test/setup-activation.spec.ts) |
| Parser errors, size limit, origin refusal, API description off in production | [HTTP hardening](../../app/apps/api/test/http-hardening.spec.ts) |
| No passwords, keys, codes or request contents in logs | [log privacy](../../app/apps/api/test/log-privacy.spec.ts), log check in the [container script](../../scripts/test-container.mjs) |
| Backups sealed, wrong or damaged key refused, no unsealed fallback | [backup encryption](../../app/apps/api/test/backup-encryption.spec.ts), container script |
| Non-root, dropped capabilities, owner-only database, read-only root | container script |
| Dependencies and image | Dependency audit and [image scan](../../scripts/scan-image.sh) in [validation](../development/validation.md) |
| Access cannot be widened by its holder; history is closed by default | [access under misuse](../../app/apps/api/test/access-misuse.spec.ts) |
| Only the built web app is served, never another file | [static delivery](../../app/apps/api/test/static-delivery.spec.ts), [development server](../../app/apps/web/src/dev-server.test.ts), [upgrade rehearsal](../../scripts/test-upgrade-recovery.ps1) |
| Waits and equal answers at sign-in, costlier hashes | [sign-in protection](../../app/apps/api/test/sign-in-protection.spec.ts) |
| Keys can be replaced without losing access or older backups | [key rotation](../../app/apps/api/test/key-rotation.spec.ts) |

## What needs a second pair of eyes after the audit

The [remediation](../development/REMEDIATION_PROGRESS.md) changed code that the audit of 28 December 2026 had read. Review again, by someone who did not write it:

1. Serving files and the Windows start: `common/static-web.ts`, `scripts/kost-local.ps1`.
2. Access: `modules/authorization`, `modules/household` (grants, requests, temporary access), `modules/audit`.
3. Loans and billing: `modules/billing`, `modules/loans`, `domain/loans.ts`.
4. Group balances: `modules/payments`, `modules/periods`, `domain/expenses-and-settlements.ts`.
5. Corrections of earlier records: `modules/corrections`, `domain/billing-gaps.ts`.
6. Sign-in and keys: `modules/auth`, `config/app-keys.ts`, `cli/access-report.ts`.

## Checks for the reviewer

Each needs a recorded pass, fail or accepted risk.

| ID | Procedure | Expected result |
|---|---|---|
| S1 | As each role, call read and write routes for another group's and another person's private records by ID, including exports, reports, search and history. Repeat after removing the permission. | 403 or 404, no field of the hidden record in any response or total. |
| S2 | Replay a write with the same and with a changed body under one `Idempotency-Key`; replay another account's key. | One effect; a changed body is refused; keys do not cross accounts. |
| S3 | Behind the real proxy, inspect cookies, TLS, HSTS, `Origin` handling and response headers. | `Secure` and `HttpOnly` session cookie, `SameSite=Lax`, other origins refused, no API response cached. |
| S4 | Send forged `X-Forwarded-For` values directly to the published port and through the proxy, and try to exceed the sign-in limit. | The limit cannot be reset from outside the proxy. The server trusts exactly one hop, so the port must not be reachable except through the proxy. |
| S5 | Test the content security policy and inject markup into names, notes and artwork text; upload disguised, oversized and huge-dimension images. | Nothing executes; uploads are refused; no file is served as HTML. |
| S6 | Password reset, activation and invitation links: reuse, expiry, concurrent use, use after the account is disabled. | Each works once, within its lifetime, for its account. |
| S7 | Guess two-factor codes and recovery codes; reuse a code. | Locked after the configured attempts; no code works twice. |
| S8 | Restore a backup taken before a password change or account removal. | Behaviour matches [backup and restore](../deployment/backup-and-restore.md); old sessions are refused. |
| S9 | Review where keys live, key rotation, file modes on `/data` and `/backups`, and what a copy of each volume reveals. | Keys are only in the operator's secret store; a backup alone cannot be read. |
| S10 | Run your own secret, dependency and image scans against the candidate. | No unexplained secret; no unresolved high or critical finding with a fix. |

## Points to judge

Known design choices that a reviewer may want changed. None is hidden behind a passing test.

- The sign-in, setup and account-activation responses also return the session token in their body, for API clients. The web app uses the `HttpOnly` cookie and ignores it. Script injected while signing in could read it.
- `TRUST_PROXY=true` is the Compose default, with the port published on the host itself only. An operator who sets `KOST_BIND_ADDRESS` must also name the proxy (see S4).
- An administrator can reset another person's password and then sign in as them. The person is signed out and the event is in their security history, but the private data is then readable.
- Any member may add a version to a household-wide allocation rule, which other groups may use.
- The request limit is per address and held in memory: it resets on restart. Account lockout is stored.
- Database files are not encrypted at rest; only backups are.
- One process per database; a second writer is not prevented by the application.
- An administrator can restore an uploaded database file. It is opened by the SQLite built into Node and Prisma, which the image scan does not inventory. With encryption off, a crafted file needs only an administrator session and reauthentication. A restore refuses any database whose schema is not exactly what Kost's own migrations produce, so it cannot bring triggers, views or virtual tables ([what a restore accepts](../deployment/backup-and-restore.md#what-a-restore-accepts-implemented-behaviour)). Its rows are still data the administrator chose, and SQLite reads them.
- A backup set carries a manifest signed with the password, the backup key or the application key; a part missing, replaced, moved or added is refused, as are unsafe file names and plain files inside a sealed backup. An unencrypted database file on its own cannot be proven unchanged, and `cli:restore --accept-unauthenticated` lets an operator restore a set signed by another key. See [what proves a backup unchanged](../deployment/backup-and-restore.md#what-proves-a-backup-unchanged-implemented-behaviour).
