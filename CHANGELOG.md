# Changelog

## 3.0.0-alpha.1 — not released

First version of the independent v3 rewrite: household expenses and income, allocation between members, settlements and contributions, loans, credit cards and private debts, subscriptions, reports, encrypted backups and restore, two-factor sign-in, Norwegian Bokmål and English.

### Changed during release hardening

- A two-factor code is accepted only once. Signing in again within the same half minute needs the next code.
- Muted text and avatar initials are slightly darker, and a chosen accent colour is darkened where needed for readable contrast. The default green is unchanged.
- The container image is based on Debian 13 and holds only production packages; it has no Perl, npm or APT, and no program with a set-user-ID or set-group-ID bit.
- A financial save whose answer was lost is checked against the server after a browser restart. Nothing is sent again by itself.
- A restore accepts only a database whose migrations and schema are exactly what Kost made; added or changed tables, columns, indexes, views and triggers are refused.
- Every backup now holds the uploaded images, manual and pre-restore ones included. A download with images is one `.kostset` file that restores both.
- A backup set carries a signed manifest, so a missing, replaced, reordered or added part is refused. Backup files up to `BACKUP_UPLOAD_LIMIT` (250 MB) can be uploaded for restore through the API; ordinary requests keep the 2 MB limit.
- A restore is no longer blocked until the next restart after a client left before its answer was complete, for example by cancelling a download.
- Administrators see the last backup and each background job's status and last successful run under Settings, System and data, and a warning on the overview when a job fails, stalls or misses two days. A failed job does not change readiness.
- Settings, Data and system is now called System and data (System og data). Backups have a section of their own, with a table of when each was made, what for, its size and whether it is encrypted, and the file name under details. The setting for new backups is kept apart from what applies to each earlier one.
- The local Windows installation rotates its logs: 10 MB per file, five rotated files per log, removed after 30 days, all adjustable. Only the installing account and the system can read the log folder.
- Old upgrade and restore copies are removed after 30 days by default (`RECOVERY_RETENTION_DAYS`); the newest verified copy of each kind is kept.

- The local Windows installation runs one production server with the built web app and the API. It listens on the machine itself unless told otherwise, and answers every path outside the web app and the API with 404.
- Waits after failed sign-ins are stored, so a restart does not clear them. They apply per account, address and known device, and other people's failures do not keep you out on a device you have used. Existing locks carry over. See [failed sign-ins](docs/backend/security-and-threat-model.md#failed-sign-ins).
- An administrator no longer sets or sees passwords, and cannot take over an account. Recovery uses a one-time code for 30 minutes together with a two-factor code or a recovery code that only the member has. An account with neither cannot be recovered in the app. New accounts are activated by the person, `cli:recover-admin` prints a one-time link instead of taking a password, and open reset links end with the upgrade. See [account recovery](docs/backend/security-and-threat-model.md#account-recovery).
- Recovery codes can be made without two-factor sign-in, are longer, and are asked for on the overview until they exist. Codes from before the upgrade no longer recover an account, so everyone must make new ones. Two-factor sign-in can be turned off from the profile page again, also with a recovery code.
- A restore in the app keeps everybody's present password, two-factor secret and recovery codes, and refuses a backup that lacks an account in use.
- Access grants name one area and never open private data; nobody approves their own request, and changing access needs a renewed sign-in. See [access rules](docs/backend/access-rules.md).
- History shows an event only to those who may read what it is about. Unknown kinds of event are hidden.
- A correction of a closed month always belongs to the group and month of the corrected record, and follows its stored shares.

- New recurring expenses, subscriptions and loans are billed in the open month. Loan changes no longer leave out months or restart the term, and announced rates and prices wait for their date. See [the billing rules](docs/requirements/business-rules.md#billing-recurring-expenses-and-loans).
- Months open in order. A bill with payments cannot be cancelled, and a new amount on a loan bill needs its principal, interest and fee.
- A cover moves the amount between the two group balances when it is recorded, so a repaid cover is not asked for again. Paying somebody more than is owed gives a credit with that person. See [group accounting](docs/backend/group-accounting.md).
- A cover between two other people is a proposal until both have confirmed it, and changes no balance before that. Either can reject it, and a change needs both answers again. See [the rules](docs/backend/group-accounting.md#a-cover-recorded-by-somebody-else).
- A cover is taken back only when both people in it have confirmed. Until then it stands in every balance and report. A cover against an existing debt between the same two people is also a proposal. See [taking back a cover](docs/backend/group-accounting.md#taking-back-a-cover).
- A recorded contribution can be taken back while its month is open. "Edit" on a contribution used to record a second one.
- New recurring expenses and loans ask for their first month. A template edit saves only what was changed, and a loan bill is changed by principal, interest and fee.
- Only the latest closed month can be reopened. Payers, contributors and settling parties must belong to the group.
- A missed bill is shared as its own month would have shared it, also when the rule, salaries or members have changed since. If the records cannot tell, a person states the shares, and the bill says so. See [the shares of a missed bill](docs/requirements/business-rules.md#the-shares-of-a-missed-bill).
- Missed bills, wrong loan plans and old covers are listed for review. Nothing is corrected until a person has seen the result and approved it. See [earlier records](docs/requirements/business-rules.md#earlier-records-to-review).
- Repeated wrong sign-ins from one address wait longer each time, and a locked account gets the same answer as a wrong password. Wrong passwords when confirming a change count too.
- Passwords and recovery codes are stored with a costlier hash. Existing passwords move over at the next sign-in; nobody needs to change anything.
- A renewal reminder comes back at every renewal, not only the first. "Today" follows the household's time zone everywhere.
- `cli:access-report` lists sign-ins by address, access given and account changes from a database file, without changing it.
- `kost-local.ps1 rotate-keys` replaces the application key and the backup key, keeps older backups readable and signs everybody out.
- Old notifications, expired reset links and old job runs are cleaned up daily.
- Members can no longer change shared allocation rules by belonging to a group. An administrator or the group's manager gives the permission to one person at a time, and a new version cannot start in a closed month. See [access rules](docs/backend/access-rules.md#changing-how-costs-are-shared).
- The integrity check finds missing and double bills, loan plans that do not match the debt, and more. It changes nothing.

### Upgrade notes

- The upgrade takes the right to change shared allocation rules away from the built-in Member role. Give it to those who need it under Settings, Household and access.
- Port 3001 is no longer used on Windows. A reverse proxy on another machine needs `KOST_WEB_HOST` and `TRUST_PROXY`; see [running Kost safely on Windows](docs/deployment/windows-production.md).
- The Compose and Portainer templates publish the port on the host itself. Set `KOST_BIND_ADDRESS` if the proxy is elsewhere.
- Database migrations run at container start, after a pre-migration recovery set is written to the backup volume. New installations encrypt backups and need `BACKUP_ENCRYPTION_KEY`.
- Returning to an earlier image needs that recovery set; see [rolling back](docs/deployment/docker.md#rolling-back-a-container-upgrade).

### Known limitations

- Not yet accepted on a physical iPhone, behind the real reverse proxy, with a screen reader or on a Portainer host.
- Independent security review is outstanding.
- A member who has lost the password, the authenticator app and every recovery code cannot get back into the account.
- A long history opens slowly, and reminders are shown only inside Kost ([later version](docs/development/future-versions.md)).
- ARM64 is not built or verified.
- One server process per database; no offline financial writes.
