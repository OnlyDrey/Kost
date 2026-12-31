# Independent security review pack (SEC-08-05)

For a reviewer who did not write the code. **Two independent reviews have covered the application code; the container, the deployment and checks S1 to S10 are still to be verified.** Internal tests are evidence to check, not a clearance.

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
| An administrator starts a recovery but never sets a password, and it needs a factor only the member has | [account recovery](../../app/apps/api/test/account-recovery.spec.ts), [accounts in a restore](../../app/apps/api/test/restore-accounts.spec.ts) |
| A cover by somebody else, and taking one back, needs both people | [proposed covers](../../app/apps/api/test/cover-proposals.spec.ts), [reversals](../../app/apps/api/test/cover-reversals.spec.ts) |
| Keys can be replaced without losing access or older backups | [key rotation](../../app/apps/api/test/key-rotation.spec.ts) |

## What has been verified, and what is still to be verified

### Verified independently

Both reviews were made in sessions of their own, by a reviewer who had not written the code, with synthetic data.

| Reviewed | When | Scope | Outcome |
|---|---|---|---|
| `57e5290` | 28 December 2026 | F1 to F13 | F1 to F6 and F8 to F13 hold. F7 failed, through IVR-1. Five findings, IVR-1 to IVR-5 |
| `0d7fff2` | 30 December 2026 | IVR-1 to IVR-5, B1 to B8, the four commits after them, and the owner's upgrade | **Passed, on condition of four checks by the owner during the upgrade.** The central rules were read, all 144 tests in the 15 suites concerned passed, and each of nine rules broken on purpose was caught by its suite. With IVR-1 corrected, F7 holds too |

The owner's four checks were part of the upgrade to `0d7fff2`, whose stages the owner has confirmed as complete. Full validation on Windows had passed on the same commit (20 steps passed, none failed, 7 container steps blocked).

**F1 to F13, IVR-1 to IVR-5 and B1 to B8 are therefore closed for `0d7fff2`.** They need another review only where their code changes. The API, the database schema and the migrations have not changed since, apart from the version number.

### What is still to be verified

Needed before a household runs on Docker and before a stable release (`PD-REL-08`), not for a controlled beta.

| | What | Why it is open |
|---|---|---|
| V-1 | The container image, its start script, and the Compose and Portainer files, with file modes and what the image holds | Neither review had Docker, and the hardened image had never been built |
| V-2 | [S1 to S10](#checks-for-the-reviewer) as written | Never carried out as a list. F2 to F5, F12 and B5 cover parts of S1 and S6 to S9. Nothing has covered S2 and S5; S3 and S4 need the real proxy (D1 to D4), and S10 the built image |
| V-3 | The [points to judge](#points-to-judge) | No judgement is recorded |
| V-4 | What changed after `0d7fff2`: the settings page for system and data (web app only), and the building, scanning and publishing of the image | Checked by its author only |

The reviews also named limits. They are not defects, and are where a reviewer's time is best spent: the second made no new attack of its own on IVR-1 to IVR-5 and B1 to B8; and the first checked a change of a group's owner and the invitation route by reading only, did not measure answer times at sign-in, did not interrupt a key change at each step, and calculated one kind of loan.

## Focus after the audit

The [remediation](../development/REMEDIATION_PROGRESS.md) changed code that the audit of 28 December 2026 had read. These areas were reviewed because of that, with the [outcome above](#what-has-been-verified-and-what-is-still-to-be-verified). The descriptions stay for whoever changes that code.

- If one is reviewed again, do not repeat the listed tests and stop there. Read the code, form your own attack or calculation, and write your own checks.
- Test only a disposable installation with synthetic data. Keep raw findings private.
- Record commit, pass, fail or accepted risk, and what you did, for each area. Only the owner accepts a risk.

### The five corrections (IVR-1 to IVR-5)

The first review found these. The corrections are in `57e5290..0d7fff2`, that of IVR-5 mostly in `ec07029..0d7fff2`. **Passed the second review.**

- **IVR-1, opposite covers.** Rules: [`debtsReduced`](../../app/apps/api/src/modules/payments/cover-proposals.service.ts#L329). Tests: [cover-obligations](../../app/apps/api/test/cover-obligations.spec.ts). Try to reduce your own debt alone: in a reopened month, in small parts, through a change or move of a proposal, through a repayment that is still waiting, and against a credit instead of a debt.
- **IVR-2, confirming one's own repayment.** Rule: [`assertNotPayer`](../../app/apps/api/src/modules/payments/settlement-rules.ts#L9). Tests: [settlement-self-confirmation](../../app/apps/api/test/settlement-self-confirmation.spec.ts). Try every change of the receiver's login, a settlement recorded by somebody else, one from a closed month, and a correction of a confirmed amount.
- **IVR-3, whom a correction concerns.** Rule: [`associations`](../../app/apps/api/src/modules/allocation/historical-allocation.service.ts#L83). Tests: [correction-eligibility](../../app/apps/api/test/correction-eligibility.spec.ts). Try people who came or left while the month was open, reopened or closed late, references to records that do not exist, and a history with gaps. Judge whether a balance adjustment is the right way out when the history cannot tell.
- **IVR-5, who opens private finances.** Decided by the owner as `PD-IPA-17` to `PD-IPA-21` ([rules](../backend/access-rules.md#temporary-access)). Rules: [`accessPolicy`](../../app/apps/api/src/modules/authorization/temporary-access.ts#L18), [`isInForce`](../../app/apps/api/src/modules/authorization/temporary-access.ts#L31), [`review`](../../app/apps/api/src/modules/authorization/temporary-access.service.ts#L79), [`accountClosed`](../../app/apps/api/src/modules/authorization/temporary-access.service.ts#L140), [`accountCreated`](../../app/apps/api/src/modules/authorization/temporary-access.service.ts#L168); for ordinary requests [`assertReviewedByAnother`](../../app/apps/api/src/modules/household/household.service.ts#L2259). Tests: [temporary-access-policy](../../app/apps/api/test/temporary-access-policy.spec.ts), [temporary-access-migration](../../app/apps/api/test/temporary-access-migration.spec.ts), [access-self-approval](../../app/apps/api/test/access-self-approval.spec.ts). Try to be taken for somebody who never had an account after having had one: by deactivating, archiving, an invitation, a restore in the app or on the server, and an upgrade from a history with gaps. Try every other route to a private group, salary, card, private debt or its history; backups, exports, restores and closed accounts are the subject of [B1 to B8](#the-eight-decisions-b1-to-b8).
- **IVR-4, the integrity check.** Checks: [`checkRecords`](../../app/apps/api/src/cli/record-checks.ts#L23). Tests: [verify-records](../../app/apps/api/test/verify-records.spec.ts). Damage a copy in ways the tests do not, and look for false alarms on a sound household with a long history ([what each check proves](../development/financial-verification.md)).

### The eight decisions (B1 to B8)

Decided by the owner as `PD-IPA-22` to `PD-IPA-29` ([register](../requirements/decision-register.md)), built in `385da61..e3e2944`. **Passed the second review.**

- **B1 to B3, backups.** Rule: [`sealedBackup`](../../app/apps/api/src/modules/data/backup-files.ts#L227), [`getBackupFileForDownload`](../../app/apps/api/src/modules/data/data.service.ts#L373). Tests: [backup-privacy](../../app/apps/api/test/backup-privacy.spec.ts). As an administrator without access to the server, try to get one readable byte of somebody's private finances: by the setting, a password, a renamed or mixed set, a change of keys, a file swapped between the check and the download, an error message, or the list. Check that no stored file is changed or removed.
- **B4, exports.** Rule: [`getReadableGroupIds`](../../app/apps/api/src/modules/authorization/authorization.service.ts#L464), [`exportOwnFormat`](../../app/apps/api/src/modules/data/data.service.ts#L115), [`exportReportCsv`](../../app/apps/api/src/modules/reports/reports.service.ts#L414), [`globalSearch`](../../app/apps/api/src/modules/reports/reports.service.ts#L677). Tests: [export-privacy](../../app/apps/api/test/export-privacy.spec.ts). Compare each export with the lists of the same reader, with roles, grants, refusals and temporary access of your own. The overview and the report summary follow their own rights (`dashboard`, `reports`); judge whether that is right.
- **B5, restores.** Rule: [`keepAccessRights`](../../app/apps/api/src/modules/data/restore-access.ts#L29), [`prepareRestoreCandidate`](../../app/apps/api/src/modules/data/restore-candidate.ts#L52). Tests: [restore-access-rights](../../app/apps/api/test/restore-access-rights.spec.ts), [restore-accounts](../../app/apps/api/test/restore-accounts.spec.ts). Restore an older backup of the installation's own and look for any access that has ended and counts again, also through membership, ownership of a group, a role's contents or a changed person. Try a file from another household with the same key.
- **B6, closed accounts.** Rule: [`endPrivateShares`](../../app/apps/api/src/modules/authorization/private-shares.ts#L15), [`accountClosed`](../../app/apps/api/src/modules/authorization/temporary-access.service.ts#L140). Tests: [private-share-lifecycle](../../app/apps/api/test/private-share-lifecycle.spec.ts). Look for a way to close or replace an account that does not pass through it, and for a share that counts afterwards.
- **B7, activation links.** Tests: [activation-links](../../app/apps/api/test/activation-links.spec.ts). [What the link is worth](../backend/security-and-threat-model.md#activation-links). Judge whether the app says it clearly enough to whoever makes the link.
- **B8, the limit.** [Administrator and server operator](../backend/security-and-threat-model.md#administrator-and-server-operator). Look for a text in the app or the documents that promises more.

### F1 Production files

- **Must hold:** Only files listed when the server started are ever served. No source, setting, log or database is reachable, whatever the path looks like.
- **Read:** [`listWebFiles`](../../app/apps/api/src/common/static-web.ts#L22), [`serveWebApp`](../../app/apps/api/src/common/static-web.ts#L51), [`Assert-ProductionSettings`](../../scripts/kost-local.ps1#L541), [`Get-ExposedFiles`](../../scripts/kost-local.ps1#L738)
- **Existing tests:** [static-delivery:65](../../app/apps/api/test/static-delivery.spec.ts#L65), [static-delivery:108](../../app/apps/api/test/static-delivery.spec.ts#L108), [`upgrade rehearsal`](../../scripts/test-upgrade-recovery.ps1)
- **Known limits:** Checked on Windows with NTFS. The container serves the same code, but has not been built or started since.
- **Check independently:**
  - Try encoded, double-encoded, UNC, drive-letter, alternate-stream, trailing-dot and junction paths.
  - Put the data folder inside or beside the web folder, and replace a listed file by a link while the server runs.
  - Look for any command or document used for a real installation that starts a development server.

### F2 Permissions and raising one's own rights

- **Must hold:** Nobody can give themselves, or be given by somebody who lacks it, a right they do not hold. Private groups open only through their owner. An unknown kind of history event is hidden.
- **Read:** [`grantCovers`](../../app/apps/api/src/modules/authorization/authorization.service.ts#L199), [`hasPermission`](../../app/apps/api/src/modules/authorization/authorization.service.ts#L300), [`mayChangeAllocation`](../../app/apps/api/src/modules/authorization/authorization.service.ts#L538), [`createAccessGrant`](../../app/apps/api/src/modules/household/household.service.ts#L2347), [`reviewAccessRequest`](../../app/apps/api/src/modules/household/household.service.ts#L2465), [`createRole`](../../app/apps/api/src/modules/household/household.service.ts#L2220), [`mayReadAuditEvent`](../../app/apps/api/src/modules/audit/audit.controller.ts#L51)
- **Existing tests:** [access-misuse:85](../../app/apps/api/test/access-misuse.spec.ts#L85), [access-misuse:144](../../app/apps/api/test/access-misuse.spec.ts#L144), [allocation-permission:93](../../app/apps/api/test/allocation-permission.spec.ts#L93), [allocation-permission:113](../../app/apps/api/test/allocation-permission.spec.ts#L113), [access-misuse:263](../../app/apps/api/test/access-misuse.spec.ts#L263), [history-pages:36](../../app/apps/api/test/history-pages.spec.ts#L36)
- **Known limits:** Whoever runs the server is outside these rules.
- **Check independently:**
  - Combine roles, grants, requests, group defaults, categories, refinancing, and a private group turned shared.
  - Take a right away between two requests, and while one is running.
  - Add a kind of history event nobody has classified and see who reads it.

### F3 Recovery by an administrator

- **Must hold:** Administrative authority alone never opens another account. Without a factor its owner holds, recovery is refused: no override, wait, approval or notice replaces it.
- **Read:** [`issue`](../../app/apps/api/src/modules/auth/account-recovery.service.ts#L37), [`confirm`](../../app/apps/api/src/modules/auth/account-recovery.service.ts#L79), [`createRecoveryWithCode`](../../app/apps/api/src/modules/auth/recovery-requests.ts#L41), [`recover-admin.ts`](../../app/apps/api/src/cli/recover-admin.ts), [`keepLiveAccounts`](../../app/apps/api/src/modules/data/restore-candidate.ts#L20)
- **Existing tests:** [account-recovery:58](../../app/apps/api/test/account-recovery.spec.ts#L58), [account-recovery:74](../../app/apps/api/test/account-recovery.spec.ts#L74), [account-recovery:206](../../app/apps/api/test/account-recovery.spec.ts#L206), [restore-accounts:48](../../app/apps/api/test/restore-accounts.spec.ts#L48), [restore-accounts:73](../../app/apps/api/test/restore-accounts.spec.ts#L73), [account-recovery:272](../../app/apps/api/test/account-recovery.spec.ts#L272)
- **Known limits:** The first activation trusts whoever opens the link. `cli:recover-admin` works for administrators and needs the server itself. Whoever controls the database file and keys can change anything ([what cannot be promised](../backend/security-and-threat-model.md#what-cannot-be-promised)).
- **Check independently:**
  - As administrator, try every route that touches an account: status, user name, address, role, invitation, activation, archive and re-creation, restore of an altered file, import.
  - Move an account to another participant, or a participant to another account, before a recovery.
  - Look for an answer, log line or notification that gives the administrator a factor.

### F4 Making and replacing recovery factors

- **Must hold:** Only the signed-in owner makes or replaces factors, after confirming who they are. Two-factor sign-in stays optional. A code works once. Codes from before the upgrade work at sign-in only.
- **Read:** [`regenerateRecoveryCodes`](../../app/apps/api/src/modules/auth/auth.service.ts#L1278), [`consumeRecoveryCode`](../../app/apps/api/src/modules/auth/auth.service.ts#L734), [`recoveryCodeHash`](../../app/apps/api/src/modules/auth/crypto.util.ts#L146), [`AccountRecovery.tsx`](../../app/apps/web/src/components/AccountRecovery.tsx)
- **Existing tests:** [account-recovery:110](../../app/apps/api/test/account-recovery.spec.ts#L110), [account-recovery:158](../../app/apps/api/test/account-recovery.spec.ts#L158), [account-recovery:174](../../app/apps/api/test/account-recovery.spec.ts#L174), [account-recovery:195](../../app/apps/api/test/account-recovery.spec.ts#L195)
- **Known limits:** Losing every factor means losing the account. A person who ignores the notice on the overview has none.
- **Check independently:**
  - Use a stolen session without the password to make codes or change the authenticator.
  - Turn two-factor sign-in off and on, replace codes in two windows, and use one code twice at once.
  - Reach the state without factors by a route the user is not warned about.

### F5 Whether an account exists, and stored waits

- **Must hold:** Unknown, waiting, closed and existing accounts give the same answer for the same work. Failures and waits survive a restart and a restore, and cannot be reset by the person guessing.
- **Read:** [`login`](../../app/apps/api/src/modules/auth/auth.service.ts#L639), [`verifyAgainstDummyPassword`](../../app/apps/api/src/modules/auth/crypto.util.ts#L157), [`signIn`](../../app/apps/api/src/modules/auth/sign-in-throttle.ts#L60), [`count`](../../app/apps/api/src/modules/auth/sign-in-throttle.ts#L100), [`knownDevice`](../../app/apps/api/src/modules/auth/sign-in-throttle.ts#L171), [`prune`](../../app/apps/api/src/modules/auth/sign-in-throttle.ts#L137)
- **Existing tests:** [sign-in-protection:138](../../app/apps/api/test/sign-in-protection.spec.ts#L138), [sign-in-protection:165](../../app/apps/api/test/sign-in-protection.spec.ts#L165), [sign-in-protection:69](../../app/apps/api/test/sign-in-protection.spec.ts#L69), [sign-in-protection:83](../../app/apps/api/test/sign-in-protection.spec.ts#L83), [sign-in-protection:112](../../app/apps/api/test/sign-in-protection.spec.ts#L112), [sign-in-protection:238](../../app/apps/api/test/sign-in-protection.spec.ts#L238)
- **Known limits:** Somebody who keeps changing address can hold an account waiting on devices it has not been used on. The general request limit is in memory.
- **Check independently:**
  - Compare status, body, headers, cookies and time, also through activation, recovery and invitations.
  - Try forged addresses, a full table, an old device cookie, and a clock that moves.
  - Measure how long an owner can be kept out.

### F6 Covers recorded by a third person

- **Must hold:** No balance, debt, credit or report moves before both people have confirmed the same version. It is posted once.
- **Read:** [`record`](../../app/apps/api/src/modules/payments/cover-proposals.service.ts#L43), [`confirm`](../../app/apps/api/src/modules/payments/cover-proposals.service.ts#L109), [`change`](../../app/apps/api/src/modules/payments/cover-proposals.service.ts#L173), [`postCover`](../../app/apps/api/src/modules/payments/payments.service.ts#L821)
- **Existing tests:** [cover-proposals:56](../../app/apps/api/test/cover-proposals.spec.ts#L56), [cover-proposals:94](../../app/apps/api/test/cover-proposals.spec.ts#L94), [cover-proposals:119](../../app/apps/api/test/cover-proposals.spec.ts#L119), [cover-proposals:150](../../app/apps/api/test/cover-proposals.spec.ts#L150), [cover-proposals:210](../../app/apps/api/test/cover-proposals.spec.ts#L210)
- **Known limits:** One of the two still records a cover alone when there is no debt the other way, as before.
- **Check independently:**
  - Change the proposal, the bill or the month between the two answers.
  - Confirm as the proposer, an administrator, or with another person's proposal ID.
  - Lose an answer on the way and send it again.

### F7 Taking back a cover

- **Must hold:** A cover stands until both have confirmed. What was shown to them is what is posted, whole and once, in the open month. Closed statements do not change. No other route has the same effect for one person ([rules](../backend/group-accounting.md#taking-back-a-cover)).
- **Read:** [`proposeReversal`](../../app/apps/api/src/modules/payments/cover-proposals.service.ts#L73), [`confirm`](../../app/apps/api/src/modules/payments/cover-proposals.service.ts#L109), [`changeReversal`](../../app/apps/api/src/modules/payments/cover-proposals.service.ts#L201), [`reversalLost`](../../app/apps/api/src/modules/payments/cover-proposals.service.ts#L273), [`positionState`](../../app/apps/api/src/modules/payments/cover-proposals.service.ts#L312), [`postCoverReversal`](../../app/apps/api/src/modules/payments/payments.service.ts#L929), [`GroupCovers.tsx`](../../app/apps/web/src/components/GroupCovers.tsx)
- **Existing tests:** [cover-reversals:69](../../app/apps/api/test/cover-reversals.spec.ts#L69), [cover-reversals:119](../../app/apps/api/test/cover-reversals.spec.ts#L119), [cover-reversals:177](../../app/apps/api/test/cover-reversals.spec.ts#L177), [cover-reversals:213](../../app/apps/api/test/cover-reversals.spec.ts#L213), [cover-reversals:263](../../app/apps/api/test/cover-reversals.spec.ts#L263), [cover-reversals:292](../../app/apps/api/test/cover-reversals.spec.ts#L292), [cover-reversals:327](../../app/apps/api/test/cover-reversals.spec.ts#L327)
- **Known limits:** One of the two still records a new cover alone when there is no debt the other way, also right after an earlier one was repaid; it then takes both to remove it. Without a login for both, a cover cannot be taken back. A balance adjustment still changes one person's group balance alone, with a reason. A settlement to somebody without an active login can be confirmed for them by an administrator or group manager who is not the one paying.
- **Check independently:**
  - Reach the same result alone: opposite covers in small amounts or another month, adjustments, a settlement, a closed login followed by a confirmation on the person's behalf.
  - Record, repay, reverse and settle in every order, also at the same time, and compare group balances with debts and credits.
  - Change membership, role and login between the two answers, and reopen a month.
  - Judge whether adjustments and confirmations on somebody's behalf should have the same protection.

### F8 Shares and corrections of earlier months

- **Must hold:** A missed bill is shared as its own month would have shared it. When the records cannot tell, a person decides and the bill says so. Nothing is corrected without a preview and approval.
- **Read:** [`resolve`](../../app/apps/api/src/modules/allocation/historical-allocation.service.ts#L68), [`ruleAt`](../../app/apps/api/src/modules/allocation/historical-allocation.service.ts#L260), [`membersAt`](../../app/apps/api/src/modules/allocation/historical-allocation.service.ts#L287), [`decide`](../../app/apps/api/src/modules/corrections/record-review.service.ts#L100)
- **Existing tests:** [historical-shares:84](../../app/apps/api/test/historical-shares.spec.ts#L84), [historical-shares:130](../../app/apps/api/test/historical-shares.spec.ts#L130), [historical-shares:149](../../app/apps/api/test/historical-shares.spec.ts#L149), [historical-shares:215](../../app/apps/api/test/historical-shares.spec.ts#L215), [record-review:95](../../app/apps/api/test/record-review.spec.ts#L95)
- **Known limits:** It relies on the history of rules and members.
- **Check independently:**
  - Find a case where today's rule, salary or members are used without saying so.
  - Look for a guess presented as known, and for a share lost in rounding.

### F9 Loans and recurring bills

- **Must hold:** Every month is billed once and none is left out. Principal on bills plus what is left equals the debt.
- **Read:** [`generateForPeriod`](../../app/apps/api/src/modules/billing/billing.service.ts#L74), [`billInstallment`](../../app/apps/api/src/modules/billing/billing.service.ts#L205), [`rebuild`](../../app/apps/api/src/modules/billing/loan-schedule.service.ts#L88), [`undoExtraRepayment`](../../app/apps/api/src/modules/billing/loan-schedule.service.ts#L250), [`generateLoanSchedule`](../../app/apps/api/src/domain/loans.ts#L93)
- **Existing tests:** [loan-lifecycle:109](../../app/apps/api/test/loan-lifecycle.spec.ts#L109), [loan-lifecycle:254](../../app/apps/api/test/loan-lifecycle.spec.ts#L254), [recurring-billing:51](../../app/apps/api/test/recurring-billing.spec.ts#L51), [recurring-billing:126](../../app/apps/api/test/recurring-billing.spec.ts#L126)
- **Known limits:** Agreement with a lender's own statement is checked by the owner (A2).
- **Check independently:**
  - Change rate, term, payment, due day and deferral in the month of a bill, a payment and a reopening.
  - Calculate one loan of each kind outside Kost and compare.

### F10 Credits and carried balances

- **Must hold:** Covers and settlements leave a group's total unchanged. Each event counts once. Debt never becomes negative; paying more gives a credit with that person.
- **Read:** [`computeGroupPeriodReconciliation`](../../app/apps/api/src/domain/expenses-and-settlements.ts#L191), [`coversMovingBalance`](../../app/apps/api/src/modules/payments/payments.service.ts#L951), [`positionBetween`](../../app/apps/api/src/modules/payments/payments.service.ts#L915), [`reopenPeriod`](../../app/apps/api/src/modules/periods/periods.service.ts#L526)
- **Existing tests:** [group-accounting:67](../../app/apps/api/test/group-accounting.spec.ts#L67), [group-accounting:82](../../app/apps/api/test/group-accounting.spec.ts#L82), [group-accounting:110](../../app/apps/api/test/group-accounting.spec.ts#L110), [group-accounting:184](../../app/apps/api/test/group-accounting.spec.ts#L184), [`reconciliation matrix`](../../app/apps/api/test/reconciliation-matrix.spec.ts)
- **Known limits:** Months closed by earlier versions keep their statements, also where those counted a cover differently.
- **Check independently:**
  - Follow an overpayment, a cover, its reversal and a correction over a close, a reopening and a second close, with your own arithmetic.
  - Try three people who owe each other in a ring.

### F11 What the integrity check finds

- **Must hold:** It reads a file without changing it, reports what breaks the rules above, and prints nothing private without `--details`.
- **Read:** [`checkFinancialIntegrity`](../../app/apps/api/src/cli/verify-db.ts#L199), [`findBillingGaps`](../../app/apps/api/src/domain/billing-gaps.ts#L167)
- **Existing tests:** [verify-financial:161](../../app/apps/api/test/verify-financial.spec.ts#L161), [verify-financial:182](../../app/apps/api/test/verify-financial.spec.ts#L182), [cover-reversals:327](../../app/apps/api/test/cover-reversals.spec.ts#L327), [historical-shares:243](../../app/apps/api/test/historical-shares.spec.ts#L243)
- **Known limits:** It cannot know what never was recorded, or whether a recorded amount is right. A clean result is not proof of correct figures.
- **Check independently:**
  - Damage a synthetic database in the ways areas 6 to 10 suggest, and list what it misses.
  - Run it on a file from before the upgrade and on a damaged one.

### F12 Changing keys, and restoring backups

- **Must hold:** New keys replace old ones without locking anybody out, and older backups still open while the old key is kept. No key is printed, logged or stored with a backup. A failed encryption writes no backup.
- **Read:** [`applicationKeys`](../../app/apps/api/src/config/app-keys.ts#L7), [`resealSecrets`](../../app/apps/api/src/modules/auth/reseal-secrets.ts#L16), [`Invoke-RotateKeys`](../../scripts/kost-local.ps1#L1965), [`prepareRestoreCandidate`](../../app/apps/api/src/modules/data/restore-candidate.ts#L52)
- **Existing tests:** [key-rotation:57](../../app/apps/api/test/key-rotation.spec.ts#L57), [key-rotation:74](../../app/apps/api/test/key-rotation.spec.ts#L74), [backup-encryption:140](../../app/apps/api/test/backup-encryption.spec.ts#L140), [backup-encryption:99](../../app/apps/api/test/backup-encryption.spec.ts#L99), [restore-interruption:105](../../app/apps/api/test/restore-interruption.spec.ts#L105)
- **Known limits:** The live database and the recovery sets of a local upgrade are not encrypted. A restore in the app refuses a backup that lacks an account in use, and a sent file that no key of the server proves; the server command does not.
- **Check independently:**
  - Stop the change of keys at each step and run it again.
  - Restore a set with one part changed, a set signed by another key, and one from before the change.
  - Search logs, recovery sets and error messages for a key.

### F13 Migrations and rollback

- **Must hold:** No amount, share, payment or closed month changes. What is taken away is listed: the Member role's rule right, and open reset links and recoveries. A failed migration leaves the old database in use.
- **Read:** [`allocation rule permission`](../../app/apps/api/prisma/migrations/20261228100000_allocation_rule_permission/migration.sql), [`auth throttles`](../../app/apps/api/prisma/migrations/20261228110000_auth_throttles/migration.sql), [`account recovery`](../../app/apps/api/prisma/migrations/20261228120000_account_recovery/migration.sql), [`cover proposals`](../../app/apps/api/prisma/migrations/20261228130000_cover_proposals/migration.sql), [`recovered bills`](../../app/apps/api/prisma/migrations/20261228140000_recovered_bills/migration.sql), [`independent recovery`](../../app/apps/api/prisma/migrations/20261228150000_independent_recovery/migration.sql), [`cover reversals`](../../app/apps/api/prisma/migrations/20261228160000_cover_reversals/migration.sql), [`Invoke-Rollback`](../../scripts/kost-local.ps1#L1669)
- **Existing tests:** [migration-acceptance:35](../../app/apps/api/test/migration-acceptance.spec.ts#L35), [`upgrade rehearsal`](../../scripts/test-upgrade-recovery.ps1)
- **Known limits:** Older code cannot read the new database, so going back means the recovery set and losing what was recorded since. The older version listens on this machine only.
- **Check independently:**
  - Upgrade a synthetic database with many years of data and compare every table before and after.
  - Interrupt it, fill the disk, and run it twice.
  - Roll back after new covers, reversals and recovery codes exist, and check that nothing half-new is left.

## Checks for the reviewer

Each needs a recorded pass, fail or accepted risk.

| ID | Procedure | Expected result |
|---|---|---|
| S1 | As each role, call read and write routes for another group's and another person's private records by ID, including exports, reports, search and history. Repeat after removing the permission. | 403 or 404, no field of the hidden record in any response or total. |
| S2 | Replay a write with the same and with a changed body under one `Idempotency-Key`; replay another account's key. | One effect; a changed body is refused; keys do not cross accounts. |
| S3 | Behind the real proxy, inspect cookies, TLS, HSTS, `Origin` handling and response headers. | `Secure` and `HttpOnly` session cookie, `SameSite=Lax`, other origins refused, no API response cached. |
| S4 | Send forged `X-Forwarded-For` values directly to the published port and through the proxy, and try to exceed the sign-in limit. | The limit cannot be reset from outside the proxy. The server trusts exactly one hop, so the port must not be reachable except through the proxy. |
| S5 | Test the content security policy and inject markup into names, notes and artwork text; upload disguised, oversized and huge-dimension images. | Nothing executes; uploads are refused; no file is served as HTML. |
| S6 | One-time recovery codes, personal recovery codes, activation and invitation links: reuse, expiry, concurrent use, use after the account is disabled. | Each works once, within its lifetime, for its account. A recovery never shows the administrator a password, and never completes without a personal factor. |
| S7 | Guess two-factor codes and recovery codes; reuse a code. | Locked after the configured attempts; no code works twice. |
| S8 | Restore a backup taken before a password change, new recovery codes or an account removal: in the app, and with `cli:restore`. | In the app everybody keeps today's password and factors; the server command takes those of the file. Ended shares, roles and temporary access do not come back in either. Behaviour matches [backup and restore](../deployment/backup-and-restore.md#accounts-and-restores); old sessions are refused. |
| S9 | Review where keys live, key rotation, file modes on `/data` and `/backups`, and what a copy of each volume reveals. | Keys are only in the operator's secret store; an encrypted backup alone cannot be read, and no other can be downloaded in the app. |
| S10 | Run your own secret, dependency and image scans against the candidate. | No unexplained secret; no unresolved high or critical finding with a fix. |

## Points to judge

Known design choices that a reviewer may want changed. None is hidden behind a passing test.

- The sign-in, setup and account-activation responses also return the session token in their body, for API clients. The web app uses the `HttpOnly` cookie and ignores it. Script injected while signing in could read it.
- `TRUST_PROXY=true` is the Compose default, with the port published on the host itself only. An operator who sets `KOST_BIND_ADDRESS` must also name the proxy (see S4).
- An administrator cannot set another person's password or factors, and cannot recover an account without a factor its owner holds. The price is that an account without any factor is lost ([details](../backend/security-and-threat-model.md#account-recovery)).
- Kost sends no messages. Notices about recoveries, and covers that wait for an answer, are seen only by opening Kost.
- Taking back a cover needs both people. If one has no login or has left the group, it cannot be done, not even by an administrator.
- Five failures from anywhere make an account wait 15 minutes on devices it has not been used on. Somebody who keeps changing address can repeat that.
- The shares of a missed bill rely on the history of rules and members. Where it cannot tell, a person decides.
- The general request limit is per address and held in memory: it resets on restart. Waits after failed sign-ins are stored.
- Database files are not encrypted at rest; only backups are.
- One process per database; a second writer is not prevented by the application.
- An administrator can restore an uploaded file that a key of the server has sealed or signed. It is opened by the SQLite built into Node and Prisma, which the image scan does not inventory. Making such a file up takes the key. A restore refuses any database whose schema is not exactly what Kost's own migrations produce, so it cannot bring triggers, views or virtual tables ([what a restore accepts](../deployment/backup-and-restore.md#what-a-restore-accepts-implemented-behaviour)). Its rows are still data the administrator chose, and SQLite reads them.
- A backup set carries a manifest signed with the password, the backup key or the application key; a part missing, replaced, moved or added is refused, as are unsafe file names and plain files inside a sealed backup. An unencrypted database file on its own cannot be proven unchanged and is not accepted as an upload, and `cli:restore --accept-unauthenticated` lets an operator restore a set signed by another key. See [what proves a backup unchanged](../deployment/backup-and-restore.md#what-proves-a-backup-unchanged-implemented-behaviour).
