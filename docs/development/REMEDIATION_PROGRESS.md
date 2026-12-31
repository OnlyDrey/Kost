# Remediation of the independent pre-release audit

Status of the 29 findings (IPA-01 to IPA-29) of the audit of 28 December 2026, and of the eight decisions the owner made on them. The audit report itself is kept outside the repository. This page says what was changed and how it is checked; it leaves out how a finding could be used against an installation that is not upgraded.

**Release remains NOT READY.** The work was done on the branch `remediation/ipa` and is part of `v3.0.0` from 30 December 2026. The owner upgraded their installation to `0d7fff2` that day and has since confirmed that its acceptance is complete. No status below has changed because of it: The upgrade covered A1, A3, A6 and A7 of IPA-01's checks; A2, A4 and A5 are open.

| | Findings |
|---|---|
| Verified | 25 |
| Verified, with the rest left for a later version by approval | 2 (IPA-26, IPA-29) |
| Implemented, awaiting validation | 2 (IPA-01, IPA-25) |
| In progress, pending or blocked | 0 |

An independent verification of `57e5290` on 28 December 2026 failed that candidate and reopened IPA-09. Its [five findings](#findings-of-the-independent-verification) are corrected, which puts IPA-09 back to verified. **A second independent review, of `0d7fff2` on 30 December 2026, passed the corrections** ([outcome and limits](../testing/security-review.md#what-has-been-verified-and-what-is-still-to-be-verified)). They are tracked apart and are not part of the 29. Neither are the eight [backup and privacy decisions](#backup-and-privacy-decisions-b1-to-b8) that followed, which passed the same review.

**Verified** means that the regression named here covers the earlier behaviour and passes on synthetic data, and that the neighbouring suites pass. It does not mean that Full validation, the container checks, the independent review or the owner's acceptance have been done. These counts are separate from the [technical readiness plan](TECHNICAL_IMPLEMENTATION_PLAN.md), whose 44 work packages are unchanged.

## Findings

Tests are in [`app/apps/api/test`](../../app/apps/api/test) unless another place is given. A1 to A8, S1 and V1 are items in the [acceptance checklist](../testing/manual-acceptance.md). "Fixed; V1 and S1 remain" means that the finding blocked release and is fixed, and that release still waits for Full validation and the independent review of the fix.

| ID | Severity, confidence | Change | Status | Evidence | Commits | Owner validation left | Residual risk or deferral | Blocks release |
|---|---|---|---|---|---|---|---|---|
| IPA-01 | Critical, confirmed | The Windows installation runs one production server, on the machine itself by default, that serves only the built web app and the API | **Implemented, awaiting validation** | `static-delivery`, `dev-server.test.ts` (web), [upgrade rehearsal](../../scripts/test-upgrade-recovery.ps1) | `e3c4374` | The private runbook, then [A1 to A7](../testing/manual-acceptance.md#a-your-own-installation) | What may have been read before containment cannot be taken back | **Yes** |
| IPA-02 | Critical, confirmed | A grant names one area of a shared group, never private data, and nobody approves their own request. Changing shared rules needs a given permission (R1) | Verified | `access-misuse`, `allocation-permission` | `c01bba1`, `2287d52` | S1; give the rule permission to those who need it | None known | Fixed; V1 and S1 remain |
| IPA-03 | High, confirmed | Administrators reach private data only through temporary access; access changes need a renewed sign-in. An administrator no longer sets passwords, and cannot recover an account without a factor its owner holds (R2) | Verified | `access-misuse`, `account-recovery`, `restore-accounts` | `c01bba1`, `2f3ad3b`, `63c60fa` | S1; everyone makes recovery codes | [An account without a factor is lost](#what-the-two-last-decisions-mean) | Fixed; V1 and S1 remain |
| IPA-04 | High, confirmed | New loans, templates and subscriptions are billed in the open month or from a chosen later one. A bill missed earlier is shared as its own month would have shared it (R4) | Verified | `recurring-billing`, `loan-lifecycle`, `historical-shares`, `accounting-rules.test.tsx` (web) | `eac5615`, `ef0694a`, `1893385` | A8 | Some earlier bills need a person to choose the shares | Fixed; V1 and S1 remain |
| IPA-05 | High, confirmed | A loan change continues after the last billed month; no month disappears | Verified | `loan-lifecycle` | `eac5615` | A8 | — | Fixed; V1 and S1 remain |
| IPA-06 | High, confirmed | A loan change keeps the remaining term unless told otherwise | Verified | `loan-lifecycle`, `recurring-billing` | `eac5615` | A8, against the lender's statement | — | Fixed; V1 and S1 remain |
| IPA-07 | High, confirmed | A change in a billed month takes effect after it | Verified | `loan-lifecycle` | `eac5615` | — | — | Fixed; V1 and S1 remain |
| IPA-08 | High, confirmed | Only the latest closed month can be reopened, and its changes reach the open one | Verified | `group-accounting`, `accounting-rules.test.tsx` (web) | `f0b750f`, `ef0694a` | — | — | Fixed; V1 and S1 remain |
| IPA-09 | High, confirmed | A cover counts once, when it is recorded. One that a third person records counts when both have confirmed it, and taking one back needs both (R3), also through a reopened month (IVR-1) | Verified; reopened and corrected after `57e5290`, passed independently on `0d7fff2` | `group-accounting`, `cover-proposals`, `cover-reversals`, `cover-obligations`, `accounting-rules.test.tsx` (web) | `f0b750f`, `4c23635`, `41837a9`, `9219ccf` | A8 | [No way back without both](#what-the-two-last-decisions-mean) | Fixed; V1 and S1 remain |
| IPA-10 | High, confirmed | A bill with payments cannot be cancelled | Verified | `recurring-billing` | `eac5615` | — | — | Fixed; V1 and S1 remain |
| IPA-11 | Medium, confirmed | A loan bill is changed by principal, interest and fee together | Verified | `loan-lifecycle`, `accounting-rules.test.tsx` (web) | `eac5615`, `ef0694a` | — | — | No |
| IPA-12 | Medium, confirmed | A template edit leaves an amount that was set on the bill | Verified | `recurring-billing`, `accounting-rules.test.tsx` (web) | `eac5615`, `ef0694a` | — | — | No |
| IPA-13 | Medium, confirmed | Reconciling to zero ends the loan; an ended loan takes no changes | Verified | `loan-lifecycle` | `eac5615` | — | — | No |
| IPA-14 | Medium, confirmed | An extra repayment is shared by the loan's rule and can be taken back | Verified | `loan-lifecycle` | `eac5615` | — | — | No |
| IPA-15 | Medium, confirmed | A correction follows the shares stored with the record, to the last minor unit | Verified | `correction-shares` | `f19157c` | — | — | No |
| IPA-16 | Medium, confirmed | A correction belongs to the group and month of its record | Verified | `access-misuse` | `f19157c` | S1 | — | No |
| IPA-17 | Medium, confirmed | History shows an event only when a rule says that the reader may see it | Verified | `access-misuse`, `history-pages` | `c01bba1`, `7b866d9` | S1 | — | Fixed; V1 and S1 remain |
| IPA-18 | Medium, confirmed | Money in a group concerns its members only; paying too much gives a credit | Verified | `group-accounting`, `accounting-rules.test.tsx` (web) | `f0b750f`, `ef0694a` | — | — | No |
| IPA-19 | Medium, confirmed | The read-only integrity check finds the loan, billing and balance defects above, and covers and missed bills without a valid basis | Verified | `verify-financial`, `cover-proposals`, `historical-shares` | `8f23495`, `4c23635`, `1893385` | A2, on the recovery copy | It finds what the records contradict, not what was entered wrongly | No |
| IPA-20 | Medium, confirmed | A price applies from its date | Verified | `recurring-billing` | `eac5615` | — | — | No |
| IPA-21 | Low, confirmed | One bill per template and month, also after the due day changes | Verified | `recurring-billing` | `eac5615` | — | — | No |
| IPA-22 | Low, confirmed | Months open in order | Verified | `recurring-billing` | `eac5615` | — | — | No |
| IPA-23 | Low, confirmed | One answer and the same work for every refused sign-in (R5); waits are stored and survive a restart (R6); all password checks counted | Verified | `sign-in-protection`, `auth`, `restore-uploads` | `ef075cc`, `ec082b2` | S1 | Somebody who changes address can make an account wait 15 minutes at a time on devices it has not been used on | No |
| IPA-24 | Low, confirmed | The renewal date moves on, so every renewal is announced | Verified | `dates-and-cleanup` | `ef075cc` | — | — | No |
| IPA-25 | Low, confirmed | Unused settings removed, templates publish on the host itself, start-up warnings | **Implemented, awaiting validation** | `foundation`, `static-delivery` | `e3c4374` | [Container part on Linux](../testing/linux-docker-validation.md) | The changed templates have never been started | No, but V1 is |
| IPA-26 | Low, probable | Notifications, spent links and job runs are cleaned up; the history is read in parts, so memory use has a limit | **Verified; the rest deferred with approval** | `dates-and-cleanup`, `history-pages` | `ef075cc`, `7b866d9` | — | [D1](future-versions.md#faster-opening-of-a-long-history-d1-pd-ipa-13-part-of-ipa-26): a long history opens more slowly | No |
| IPA-27 | Low, probable | Default dates follow the household's time zone | Verified | `dates-and-cleanup` | `ef075cc` | — | — | No |
| IPA-28 | Low, confirmed | A very large salary change is saved without a percentage | Verified | `dates-and-cleanup` | `ef075cc` | — | — | No |
| IPA-29 | Informational, unverified | Costlier password and recovery-code hashes; "shorten the term" works for every repayment model; no loan starts in a past month | **Verified; the rest deferred with approval** | `sign-in-protection`, `loan-lifecycle` | `ef075cc`, `eac5615` | — | [D2](future-versions.md#push-messages-d2-pd-ipa-14-part-of-ipa-29): reminders only inside Kost | No |

## Findings of the independent verification

IVR-1 to IVR-5, found on `57e5290`. The columns keep apart what is easily mixed up: a correction that is built, one that its own regression tests cover, and one that somebody else has verified.

| ID | Severity | Change | Implementation | Regression | Independently verified | Owner validation | Blocks release | Commits |
|---|---|---|---|---|---|---|---|---|
| IVR-1 | High | A cover that would reduce a debt the other way needs both people, whether the debt lies in its month or a later one. Their answers rest on those debts and are asked again if they change | Complete | `cover-obligations` | Passed on `0d7fff2` | Pending | No | `9219ccf` |
| IVR-2 | Medium | Whoever pays never confirms a settlement, or corrects its amount, for the receiver. Somebody else still can, with a reason, when the receiver cannot sign in | Complete | `settlement-self-confirmation`, `accounting-rules.test.tsx` (web) | Passed on `0d7fff2` | Pending | No | `1f9fa46`, `18e5b0d` |
| IVR-3 | Low | A correction concerns only people the records connect to the corrected record or month. An unclear history refuses it | Complete | `correction-eligibility` | Passed on `0d7fff2` | Pending | No | `971fc7a` |
| IVR-5 | Low | Only the person themselves opens their private finances to an administrator, for reading and changing. Nobody can when the account is deactivated or its history unknown. For somebody who never had an account, a reason and an end are needed ([rules](../backend/access-rules.md#temporary-access)) | Complete | `temporary-access-policy`, `temporary-access-migration`, `access-self-approval`, `restore-accounts`, `temporary-access.test.tsx` (web) | Passed on `0d7fff2` | [Decided](../requirements/decision-register.md) (`PD-IPA-17` to `PD-IPA-21`); acceptance pending | No | `e20b24a`, `de85903`, `e7beda4` |
| IVR-4 | Low | The integrity check finds the inconsistencies that were named, and breaches of IVR-1 to IVR-3 that the records can show | Complete | `verify-records` | Passed on `0d7fff2` | Pending | No | `a2964c2` |

- One migration was added, for IVR-5. It ends all temporary access that is open ([what it does](../deployment/local-upgrade.md#the-new-migrations)). Cover proposals that wait when this version is installed are kept; one that would reduce a debt the other way asks both again.
- For IVR-1, 2, 3 and 5 the tests of the refused actions failed on the code before each correction. The rest guard what must still work. The former integrity check reported nothing on any of the 18 damaged copies that the new one names.
- **IVR-5 was first corrected only in part:** a second person that the administrator had registered could still approve. The owner then decided that nobody but the affected person can. On the code before that decision, a new test account made for the purpose approved writing; a request that waited could already read; access continued after the owner's account was deactivated; and an administrator changed the salary of somebody without an account with no reason given. All are refused now.
- The stricter rule has a price. Administrators no longer have standing access to the salaries of people without an account, and must open it each time. Where the history does not show whether somebody had an account, they need one first.
- **The ways around it** that were left, through backups, exports, restores and closed accounts, are decided and closed as [B1 to B8](#backup-and-privacy-decisions-b1-to-b8).
- No finding is deferred with approval.

## Backup and privacy decisions (B1 to B8)

Eight decisions of the owner on 28 December 2026 (`PD-IPA-22` to `PD-IPA-29` in the [decision register](../requirements/decision-register.md)), on ways around the decision on IVR-5. They are counted apart, neither among the 29 findings nor among the 44 work packages. **All passed the second independent review, of `0d7fff2`.**

| ID | Change | Implementation | Regression | Failed before the change | Independently verified | Commits |
|---|---|---|---|---|---|---|
| B1 | Only a backup sealed in every part with a key of the server can be downloaded, judged from the files. The app makes no password-protected backups | Complete | `backup-privacy`, `complete-backup`, `backup-import-ops` | 6 of 8 | Passed on `0d7fff2` | `d1847f9` |
| B2 | The setting stays with administrators and decides only how new files are stored. The app says what turning it off means | Complete | `backup-privacy`, `backup-encryption`, `real-integration.test.tsx` (web) | with B1 | Passed on `0d7fff2` | `d1847f9`, `5366380` |
| B3 | Unencrypted backups are kept, restored from the server's list, marked in the app and never downloaded | Complete | `backup-privacy` | with B1 | Passed on `0d7fff2` | `d1847f9`, `5366380` |
| B4 | Export, report file, search and forecast hold each kind of record by the right to read that kind | Complete | `export-privacy` | 4 of 8 | Passed on `0d7fff2` | `6b39dcb` |
| B5 | A sent file must be proven by a key of the server. Accounts, roles, memberships, grants, shares and their history come from the installed database | Complete | `restore-access-rights`, `restore-accounts`, `restore-untrusted`, `backup-upload` | 6 of 9 | Passed on `0d7fff2` | `074851a` |
| B6 | Closing an account ends every private share its owner gave, in the same transaction. Reactivation brings none back | Complete | `private-share-lifecycle` | 7 of 7, one partly from a mistake in the test, and 1 added later | Passed on `0d7fff2` | `c010c38`, `2f3ed38` |
| B7 | The links were sound. Their longest life is now 72 hours instead of 30 days; how to deliver them is documented and shown | Complete | `activation-links`, `user-account-lifecycle.test.tsx` (web) | the time limit only | Passed on `0d7fff2` | `a5bea2c`, `5366380` |
| B8 | The limit is documented the same way in the app and the [threat model](../backend/security-and-threat-model.md#administrator-and-server-operator) | Complete | Text only | — | Passed on `0d7fff2` | `5366380` |

No migration was added, and no stored backup or setting is changed by the upgrade. What has a price:

- Without encryption, copies for another device must be fetched from the server.
- Plain and password-protected files can no longer be sent to the app for a restore; the server command takes them.
- After a restore, waiting requests, activation links and invitations must be made again, and on a new server private shares too.
- The figures in a restored backup are those of its day, so a record made private since is back in its earlier group.
- The app still has no page for private shares, and no button for downloading a backup or sending one in. They go through the API, as before.

## Found while fixing

| Defect | Change | Evidence | Commit |
|---|---|---|---|
| "Edit" on a contribution recorded a second one in the real app | It can be taken back while its month is open, and entered again | `group-accounting`, `accounting-rules.test.tsx` (web) | `ef0694a` |
| Replacing the application key would have locked out everyone with two-factor sign-in | Earlier keys are kept for reading; `rotate-keys` and `kost reseal-secrets` replace it | `key-rotation` | `b7cc4c1` |
| Nothing showed who had signed in from where, or what access was in force | A read-only report | `access-report` | `567cb0e` |
| Every page of the history loaded the whole history with its contents | It is read 500 events at a time; same rule, order and totals | `history-pages` | `7b866d9` |
| That report counted a recovery that was only started as a new password | It counts completed ones | `access-report` | `78adc31` |

## Owner decisions

Given on 28 December 2026 and recorded in the [decision register](../requirements/decision-register.md#owner-decisions-on-the-independent-audit). Earlier records are never repaired by themselves: the app lists them, shows the result of a correction first, and records it only after approval ([rules](../requirements/business-rules.md#earlier-records-to-review), `record-review`).

| Decision | Status | Behaviour | Evidence | Commit |
|---|---|---|---|---|
| D1, history speed | Deferral approved and recorded | [Later version](future-versions.md). Limits on size and memory are in place | `history-pages` | `7b866d9` |
| D2, push messages | Deferral approved and recorded | [Later version](future-versions.md). Reminders inside Kost are unchanged | `dates-and-cleanup`, `pd-financial-regression` | `7b866d9` |
| R1, shared rules | Verified | [Who may change them](../backend/access-rules.md#changing-how-costs-are-shared) | `allocation-permission` | `2287d52` |
| R2, account recovery needs an independent factor | Verified | [Account recovery](../backend/security-and-threat-model.md#account-recovery) | `account-recovery`, `restore-accounts` | `2f3ad3b`, `63c60fa` |
| R3, covers by a third person | Verified | [Confirmation by both](../backend/group-accounting.md#a-cover-recorded-by-somebody-else) | `cover-proposals` | `4c23635` |
| R3, taking back a cover | Verified | [Confirmation by both](../backend/group-accounting.md#taking-back-a-cover) | `cover-reversals`, `accounting-rules.test.tsx` (web) | `41837a9` |
| R4, shares of a missed bill | Verified | [Rules](../requirements/business-rules.md#the-shares-of-a-missed-bill) | `historical-shares` | `1893385` |
| R5, whether an account exists | Verified | [Same answer, same work](../backend/security-and-threat-model.md#failed-sign-ins) | `sign-in-protection` | `ec082b2` |
| R6, waits after failed sign-ins | Verified | [Stored waits](../backend/security-and-threat-model.md#failed-sign-ins) | `sign-in-protection`, `restore-uploads` | `ec082b2` |

R1 to R4 and R6 add seven database migrations, and IVR-5 an eighth ([what each does](../deployment/local-upgrade.md#the-new-migrations)).

## What the two last decisions mean

The owner answered both remaining questions on 28 December 2026 (`PD-IPA-15`, `PD-IPA-16`). Both rules refuse when in doubt, and that has a price:

| Decision | What is no longer possible | What remains |
|---|---|---|
| R2 | An administrator opening an account whose owner has no two-factor sign-in and no recovery codes. That account is lost, and everyone must make new codes after the upgrade | The first activation trusts the administrator. Whoever controls the server, the database file and the keys can read and change everything. `cli:recover-admin` works for administrators only, on the server |
| R3 | One person taking back a cover, also one they recorded by mistake. If one of the two has no login or has left the group, the cover stays | One of the two still records a **new** cover alone when there is no debt the other way. A balance adjustment changes one person's group balance, with a reason. A settlement to somebody without an active login can be confirmed for them by an administrator or group manager who is not the one paying |

## Validation

On 28 December 2026, on Windows with synthetic data only. The two last decisions were checked with the suites they touch, not with the whole suite again.

| Check | Result |
|---|---|
| R2: recovery, account lifecycle, sign-in, restore of accounts, migrations, backups, uploads, keys, routes | All suites it touches passed (`63c60fa`) |
| R3: reversals 15, proposed covers and group accounting 22, and reconciliation, closed months, privacy, corrections, integrity check, migrations | All passed (`41837a9`) |
| Last batch on `10e533d`: 12 API suites cited in the review pack or run before the last migration | 119 passed |
| Web and shared suite | 320 passed |
| Browser and accessibility tests, now with the settlement page and reversals in three states | 10 passed in Chromium, 10 in WebKit |
| Upgrade, failure and rollback rehearsal, with the seven new migrations and a cover from before | All 8 scenarios passed |
| A copy of a database that another process was writing to, made with the owner's commands | Complete, passed both checks; made-up data, Windows PowerShell 5.1 |
| Type checks, lint, API description, schema against migrations | Passed |
| Corrections of IVR-1 to IVR-5: new suites (obligations 7, self-confirmation 9, eligibility 6, access 8, records 23) and 29 neighbouring API suites, each run on the correction it neighbours | All passed (`18e5b0d`) |
| Web suite, type check, lint and API description after them | 305 passed; the rest passed (`18e5b0d`) |
| Owner decision on IVR-5: policy 17, migration 3, one's own approval 8, restore of accounts 5, and 36 neighbouring API suites | All passed (`de85903`) |
| Web and shared suite, type check, lint, API description and both builds after it | 327 passed; the rest passed (`e7beda4`) |
| The system page with an unencrypted backup, in Chromium at 1280 and 320 pixels, light and dark, after B1 to B8 | Passed on synthetic data |
| Asking, approving, setting a salary and ending, in Chromium at 1280 and 320 pixels, light and dark | Passed on synthetic data |
| Upgrade, failure and rollback rehearsal with the eighth new migration and an open access from before | All 8 scenarios passed (`e7beda4`) |
| Decisions B1 to B8: `backup-privacy` 8, `private-share-lifecycle` 8, `restore-access-rights` 9, `export-privacy` 8, `activation-links` 7, and the neighbouring suites for backups, restores, keys, accounts, access, migrations, covers, corrections and history | All passed (`5366380`) |
| Web and shared suite, type checks, lint, API description and both builds after them | 327 passed; the rest passed (`5366380`) |
| Upgrade, failure and rollback rehearsal after them | All 8 scenarios passed (`5366380`) |
| Browser and accessibility suite, WebKit, and the whole API suite after them | Passed in Full validation on `0d7fff2` |
| Whole API suite | Last run on `1893385`, before these two decisions: 427 passed; run again in Full validation on `0d7fff2` |
| Full validation on Windows | Passed on `0d7fff2` on 30 December 2026, run by the owner: 20 steps passed, none failed, 7 container steps blocked; 331 web and shared tests, 609 API tests, 10 browser tests each in Chromium and WebKit, 8 upgrade scenarios |
| Log rotation rehearsal, dependency audits, version rules, two-build comparison | Passed in Full validation on `0d7fff2` |
| Container image, Compose, Portainer, scan | **BLOCKED**: Docker is not installed. The changed templates have never been started |
| An actual installation, a real proxy, a physical device | **Not checked** |
