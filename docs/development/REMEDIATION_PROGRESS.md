# Remediation of the independent pre-release audit

Plan and progress for the 29 findings (IPA-01 to IPA-29) of the audit of 28 December 2026. The audit report itself is kept outside the repository. This page says what was changed and how it is checked; it leaves out how a finding could be used against an installation that is not upgraded.

**Release remains NOT READY.** All commits are on the local branch `remediation/ipa` and not published.

| | Findings |
|---|---|
| Verified | 25 |
| Implemented, awaiting validation | 2 (IPA-01, IPA-25) |
| Deferred in part, awaiting owner approval | 2 (IPA-26, IPA-29) |
| In progress, pending or blocked | 0 |

**Verified** means that the regression named here fails on the earlier behaviour or covers it, passes on synthetic data, and that the neighbouring suites pass. It does not mean that Full validation, the container checks or the owner's acceptance have been done. These counts are separate from the [technical readiness plan](TECHNICAL_IMPLEMENTATION_PLAN.md), whose 44 work packages are unchanged.

## Findings

Tests are in [`app/apps/api/test`](../../app/apps/api/test) unless another place is given.

| ID | Severity, confidence | Blocks release | Change | Status | Evidence | Commit | Left |
|---|---|---|---|---|---|---|---|
| IPA-01 | Critical, confirmed | Yes | The Windows installation runs one production server, on the machine itself by default, that serves only the built web app and the API | **Implemented, awaiting validation** | `static-delivery`, `dev-server.test.ts` (web), [upgrade rehearsal](../../scripts/test-upgrade-recovery.ps1) | `e3c4374` | The owner's upgrade, key and password replacement, and the check from outside |
| IPA-02 | Critical, confirmed | Yes | A grant names one area of a shared group, never private data, and nobody approves their own request | Verified | `access-misuse` | `c01bba1` | Independent review |
| IPA-03 | High, confirmed | Yes | Administrators reach private data only through temporary access; access changes need a renewed sign-in | Verified | `access-misuse` | `c01bba1` | Independent review |
| IPA-04 | High, confirmed | Yes | New loans, templates and subscriptions are billed in the open month or from a chosen later one | Verified | `recurring-billing`, `loan-lifecycle`, `accounting-rules.test.tsx` (web) | `eac5615`, `ef0694a` | — |
| IPA-05 | High, confirmed | Yes | A loan change continues after the last billed month; no month disappears | Verified | `loan-lifecycle` | `eac5615` | — |
| IPA-06 | High, confirmed | Yes | A loan change keeps the remaining term unless told otherwise | Verified | `loan-lifecycle`, `recurring-billing` | `eac5615` | — |
| IPA-07 | High, confirmed | Yes | A change in a billed month takes effect after it | Verified | `loan-lifecycle` | `eac5615` | — |
| IPA-08 | High, confirmed | Yes | Only the latest closed month can be reopened, and its changes reach the open one | Verified | `group-accounting`, `accounting-rules.test.tsx` (web) | `f0b750f`, `ef0694a` | — |
| IPA-09 | High, confirmed | Yes | A cover counts once, when it is recorded | Verified | `group-accounting` | `f0b750f` | — |
| IPA-10 | High, confirmed | Yes | A bill with payments cannot be cancelled | Verified | `recurring-billing` | `eac5615` | — |
| IPA-11 | Medium, confirmed | No | A loan bill is changed by principal, interest and fee together | Verified | `loan-lifecycle`, `accounting-rules.test.tsx` (web) | `eac5615`, `ef0694a` | — |
| IPA-12 | Medium, confirmed | No | A template edit leaves an amount that was set on the bill | Verified | `recurring-billing`, `accounting-rules.test.tsx` (web) | `eac5615`, `ef0694a` | — |
| IPA-13 | Medium, confirmed | No | Reconciling to zero ends the loan; an ended loan takes no changes | Verified | `loan-lifecycle` | `eac5615` | — |
| IPA-14 | Medium, confirmed | No | An extra repayment is shared by the loan's rule and can be taken back | Verified | `loan-lifecycle` | `eac5615` | — |
| IPA-15 | Medium, confirmed | No | A correction follows the shares stored with the record, to the last minor unit | Verified | `correction-shares` | `f19157c` | — |
| IPA-16 | Medium, confirmed | No | A correction belongs to the group and month of its record | Verified | `access-misuse` | `f19157c` | — |
| IPA-17 | Medium, confirmed | Yes | History shows an event only when a rule says that the reader may see it | Verified | `access-misuse` | `c01bba1` | Independent review |
| IPA-18 | Medium, confirmed | No | Money in a group concerns its members only; paying too much gives a credit | Verified | `group-accounting`, `accounting-rules.test.tsx` (web) | `f0b750f`, `ef0694a` | — |
| IPA-19 | Medium, confirmed | No | The read-only integrity check finds the loan, billing and balance defects above | Verified | `verify-financial` | `8f23495` | The owner runs it on the recovery copy |
| IPA-20 | Medium, confirmed | No | A price applies from its date | Verified | `recurring-billing` | `eac5615` | — |
| IPA-21 | Low, confirmed | No | One bill per template and month, also after the due day changes | Verified | `recurring-billing` | `eac5615` | — |
| IPA-22 | Low, confirmed | No | Months open in order | Verified | `recurring-billing` | `eac5615` | — |
| IPA-23 | Low, confirmed | No | Longer waits per address, one answer to every refused sign-in, all password checks counted | Verified | `sign-in-protection`, `auth` | `ef075cc` | See R6 |
| IPA-24 | Low, confirmed | No | The renewal date moves on, so every renewal is announced | Verified | `dates-and-cleanup` | `ef075cc` | — |
| IPA-25 | Low, confirmed | No | Unused settings removed, templates publish on the host itself, start-up warnings | **Implemented, awaiting validation** | `foundation`, `static-delivery` | `e3c4374` | Container checks on Linux |
| IPA-26 | Low, probable | No | Notifications, spent links and job runs are cleaned up | **Deferred in part, awaiting owner approval** | `dates-and-cleanup` | `ef075cc` | D1 below |
| IPA-27 | Low, probable | No | Default dates follow the household's time zone | Verified | `dates-and-cleanup` | `ef075cc` | — |
| IPA-28 | Low, confirmed | No | A very large salary change is saved without a percentage | Verified | `dates-and-cleanup` | `ef075cc` | — |
| IPA-29 | Informational, unverified | No | Costlier password and recovery-code hashes; "shorten the term" works for every repayment model; no loan starts in a past month | **Deferred in part, awaiting owner approval** | `sign-in-protection`, `loan-lifecycle` | `ef075cc`, `eac5615` | D2 below |

## Found while fixing

| Defect | Change | Evidence | Commit |
|---|---|---|---|
| "Edit" on a contribution recorded a second one in the real app | It can be taken back while its month is open, and entered again | `group-accounting`, `accounting-rules.test.tsx` (web) | `ef0694a` |
| Replacing the application key would have locked out everyone with two-factor sign-in | Earlier keys are kept for reading; `rotate-keys` and `kost reseal-secrets` replace it | `key-rotation` | `b7cc4c1` |
| Nothing showed who had signed in from where, or what access was in force | A read-only report | `access-report` | `567cb0e` |

## Owner decisions

Given on 28 December 2026 and recorded in the [decision register](../requirements/decision-register.md#owner-decisions-on-the-independent-audit). Earlier records are never repaired by themselves: the app lists them, shows the result of a correction first, and records it only after approval ([rules](../requirements/business-rules.md#earlier-records-to-review), `record-review`).

## Waiting for the owner

**Proposed deferrals.** Neither is accepted until the owner says so.

| ID | What is left | Consequence of waiting |
|---|---|---|
| D1 (IPA-26) | History pages are cut from the full list in memory. Cutting them in the database needs the visibility rules rewritten as queries, which is a risk to privacy so close to release. | A long history opens more slowly. No wrong or private data. |
| D2 (IPA-29) | Push subscriptions can be stored, but nothing sends push messages. | Reminders appear only inside Kost. |

**Residual risks.** Each needs *accept* or *change* in the [acceptance checklist](../testing/manual-acceptance.md#o-decisions).

| ID | Risk |
|---|---|
| R1 | Any member can add a version to an allocation rule that belongs to the whole household and is used by several groups. |
| R2 | An administrator can take over an account by resetting its password. The person is signed out and it is in their security history. |
| R3 | Anyone who may record contributions in a group can record that one member covered another, without either confirming, and with more than the shortfall. It can be taken back. |
| R4 | A bill that is recorded after having been missed is shared by the rule in force in the open month, not the one of the month it belongs to. The preview shows the shares. |
| R5 | Until their next sign-in, accounts with an older password hash are checked slightly faster than unknown names, which can reveal that they exist. |
| R6 | Longer waits are kept in memory. A restart clears them, and somebody who changes address can still lock an account for 15 minutes at a time. |

## Validation

On `567cb0e`, 28 December 2026, on Windows with synthetic data only:

| Check | Result |
|---|---|
| Web and shared suite, in one run | 312 passed. Split over three processes at once, one test missed its one-second limit for the first drawing; it passed alone and in the whole run |
| API suite | 423 passed; 10 browser tests skipped here and run in the next row |
| Browser and accessibility tests | 10 passed in Chromium, 10 in WebKit |
| Upgrade, failure and rollback rehearsal | All 8 scenarios passed (on `b7cc4c1`; the script is the same) |
| Type checks, lint, web and API build, committed API description | Passed |
| Full validation | **Not run.** The owner runs it |
| Log rotation rehearsal, dependency audits, version rules, two-build comparison | **Not run** on this branch |
| Container image, Compose, Portainer, scan | **BLOCKED**: Docker is not installed. The changed templates have never been started |
| An actual installation, a real proxy, a physical device | **Not checked** |
