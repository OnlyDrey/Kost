# Decision register

The conversations are consolidated in the functional/non-functional requirements and business rules. Later answers win over earlier conflicting options. Requirements are frozen subject to explicit UI feedback and new approvals (8G). This document distinguishes approved decisions from unresolved questions; it is not a license to silently change requirements.

## Resolved conflicts

| Earlier requirement | Later decision | Source |
|---|---|---|
| Budget module, spending import | No separate budget module in first stable version; expected amounts on expenses | 8A |
| Simulations | No speculative salary or new loan simulation; actual condition changes and forecasts remain | 2, 6G |
| Multiple currencies / exchange rates | One household display symbol only, editable without conversion | 6G |
| Salary figures on allocation | Only share/percentage, salary separately protected; explain indirect inference | 8A, 8F |
| Both deficit means debt | Shortfalls remain missing contributions unless another participant actually covered them | 8A, 8C |
| Direct bill payments implicitly credited | Payment marked on bill; contribution is separate by default with explicit opt-in linked contribution (`PD-01`) | 6G, 8A, Owner PD-01 |
| Paid expenses in open month keep old allocation on salary change | **Superseded by `PD-09` (`INFERRED-02` Alt A):** effective salary changes recalculate all eligible open-period income-dependent allocations including paid expenses, while preserving actual payment records | Owner PD-09 |
| Fixed 10-char password minimum | **Superseded by `PD-14` (`INFERRED-07` Alt C):** 15 chars minimum for password-only accounts, 8 chars when TOTP is actively enforced, configurable global lockout bounds | Owner PD-14 |
| Several open months | One active month; admin re-opening freezes active month while editing historical period | 5, 6G |
| End-of-month missing payments/amounts | Allowed after checklist warnings and confirmation | 5, 8C |
| Recurrence on absent calendar day | Clamp to last valid day; preserve anchor | 8G |
| Auto paid after late final amount | Manual confirmation required if deadline passed while final amount unknown; explicit responsible payer mandatory (`PD-08`) | 8G, Owner PD-08 |
| 0 amount indistinguishable from unknown | Explicit confirmed zero; requires no payment | 8G |
| History retention uncertain | Unlimited by default; separate configurable technical/security log retention | 6D |
| Admin universal private access | Default deny, reason, re-auth, expiry, approval by the affected person, exception for people who never had an account, strict private audit isolation (`PD-07`, `PD-12`, `PD-IPA-17` to `PD-IPA-21`) | 6D, 6G, 8F, Owner PD-07/PD-12, 2026-12-28 |
| Logo/rebrand | D4 navbar and favicon, original S5 PWA icon, no admin rebrand, personal accent on inline logo | 9 and subsequent selections |
| Test automation | Agents run targeted checks, developer full local suites, CI automated, no weakening tests | 6G |
| Technology/framework | React/TS/Vite, NestJS/Node, SQLite/Prisma, pnpm modular monolith, Docker first | 6A–6B |
| Repository | Independent clean v3.0.0 branch; start frontend and docs first, backend afterwards | latest project decision |

## Approved product decisions (BR-OPEN-01..07 & INFERRED-01..07 — CLOSED)

All 14 backend product decisions were formally reviewed and approved by the product owner on 2026-12-21, implemented in `@kost/api`, and verified by automated regression tests (see [owner-decisions-br-open.md](../backend/owner-decisions-br-open.md)):

| Decision ID | Original ID | Approved Alternative | Approved Behavior Summary | Status |
|---|---|---|---|---|
| **PD-01** | `BR-OPEN-01` | **B — Explicit linked contribution** | Separate payment/contribution by default; opt-in `creditAsContribution: true` requires explicit payer & auth, atomically links & reverses contribution without double counting. | Closed (Implemented & Verified) |
| **PD-02** | `BR-OPEN-02` | **B — Group-first reconciliation + settlement suggestion** | Own carried deficit cleared first -> current share -> individual credit; non-mutating informational `settlementSuggestions` surfaced when credit and peer debt coexist. | Closed (Implemented & Verified) |
| **PD-03** | `BR-OPEN-03` | **A — Explicit principal + separate extra repayment** | Partial loan payments require explicit `loanPrincipalMinor`; validate component sums & scheduled cap; overpayments never auto-reduce principal (use explicit extra repayment). | Closed (Implemented & Verified) |
| **PD-04** | `BR-OPEN-04` | **D — Flexible tax treatment + employment expiry validation** | Per-component `PRE_TAX`/`POST_TAX` (default `POST_TAX`); expired `activeTo` blocks new income-dependent allocations (`422 SALARY_EMPLOYMENT_EXPIRED`) until resolved via update, new salary version, confirmation (`POST /salaries/:id/confirm-basis`), or alternative rule. | Closed (Implemented & Verified) |
| **PD-05** | `BR-OPEN-05` | **A — Strict allocation validation + deterministic rounding** | Reject invalid sums/weights/fixed overflow without silent fallback; largest-remainder rounding with ascending `participantId` tie-breaker. | Closed (Implemented & Verified) |
| **PD-06** | `BR-OPEN-06` | **A — Active-period correction with financial reconciliation** | Closed snapshots remain immutable; corrections attribute historical allocation shares to the active open period's reconciliation once, supporting positive/negative/reversal entries. | Closed (Implemented & Verified) |
| **PD-07** | `BR-OPEN-07` | **A — Owner sharing, scoped temp admin, former-member history** | Owner-controlled read-only private shares; scoped temp admin (default READ; who approves is decided by `PD-IPA-17` to `PD-IPA-21`); former members keep read-only access to own records `<= validTo`. | Closed (Implemented & Verified) |
| **PD-08** | `INFERRED-01` | **B — Explicit responsible payer required** | `autoMarkPaid` strictly requires an explicit, active, group-authorized `responsiblePayerId`; job never falls back to owner and emits structured warnings if payer becomes invalid. | Closed (Implemented & Verified) |
| **PD-09** | `INFERRED-02` | **A — Recalculate all eligible open-period allocations (incl. paid)** | **Supersedes paid-expense allocation lock in open month:** salary changes recalculate eligible open-period income allocations (including paid bills), logging `ExpenseAllocationRevision` while preserving actual payments and closed snapshots. | Closed (Implemented & Verified) |
| **PD-10** | `INFERRED-03` | **A — Optional atomic old-loan closure + overlap warning** | Default manual old-loan closure with explicit `REFINANCING_POTENTIAL_DOUBLE_COUNT` overlap warnings; opt-in `closeOldLoans: true` atomically marks old loans `REFINANCED` preserving full history. | Closed (Implemented & Verified) |
| **PD-11** | `INFERRED-04` | **A — Raw payment reconciliation** | Unmatched group funding uses raw uncapped actual payment totals; overpayments reported separately without fabricating peer debt. | Closed (Implemented & Verified) |
| **PD-12** | `INFERRED-05` | **A — Strict private audit visibility** | Admins without explicit share or active temp-admin access receive zero private audit records, counts, or search hits. | Closed (Implemented & Verified) |
| **PD-13** | `INFERRED-06` | **C — Configurable renewal & cancellation alerts** | Independent renewal & cancellation deadline reminders with configurable lead days, authorized recipients, user prefs, and automatic rescheduling on date change. | Closed (Implemented & Verified) |
| **PD-14** | `INFERRED-07` | **C — Conditional password policy & configurable lockout** | Min 15 chars password-only / min 8 chars with active TOTP (upgrade required before disabling TOTP); no arbitrary character-class rules; application-scoped configurable lockout bounds (`3..20` attempts, `5..1440` min). | Closed (Implemented & Verified) |

## Owner decisions of 2026-12-26

The owner's instruction numbered these PD-01 to PD-04. They are recorded as PD-15 to PD-18 because PD-01 to PD-14 above are already in use. Implementation status is in the [plan](../development/TECHNICAL_IMPLEMENTATION_PLAN.md).

| Decision ID | Instruction ID | Approved behavior |
|---|---|---|
| **PD-15** | PD-01 | When a session expires during editing, keep the unsaved draft in memory only, ask the same person to sign in again and restore the editor. Clear it on sign-out, account switch or identity mismatch. Revalidate before saving; never replay a financial mutation automatically. |
| **PD-16** | PD-02 | Optional authenticated encryption of backups, on by default for new installations. What may be downloaded is decided by `PD-IPA-22` to `PD-IPA-24`. An administrator may turn it off after being told the consequence. Keys are kept apart from backups and can be rotated. No silent fallback to unencrypted output; existing settings and backups are not changed. |
| **PD-17** | PD-03 | A payment for a closed period is registered in the active period without reopening, keeps its actual date and a reference to the obligation and its period, and leaves the closed statement unchanged. |
| **PD-18** | PD-04 | Push is deferred until local implementation and security checks are complete, and needs explicit final approval. No merge, tag, release or deployment. |
| **PD-19** | — | ARM64 is outside the mandatory scope of v3.0.0. AMD64 is the required container platform; ARM64 is not a release gate and is not advertised until really verified. |
| **PD-20** | — | Recovery copies are removed automatically after 30 days by default; the period is configurable and the cleanup can be turned off. The latest verified copy is always kept, copies needed by an unfinished upgrade, rollback or restore are never removed, only recognised Kost artifacts are touched, and permissions stay restrictive. |

| **PD-21** | — | Duplicate protection for financial writes continues across browser restarts. The browser keeps only opaque operation references; the server's operation status is authoritative and scoped to the account that sent them. Nothing uncertain is replayed automatically, and intentional repeated payments remain possible. |

Choices made within PD-21: a reference is the account ID, the random operation identity and a time, at most 50, in `localStorage`; it covers the writes the server keeps a receipt for (loan closure, approvals and reversals are protected by record state instead); looking up an identity with no receipt sets it aside so a late request cannot post.

Choices made within PD-20: "latest verified" is applied to each kind of copy separately, and copies newer than it are kept too. Recorded backups (manual, scheduled, pre-restore) are not recovery copies here and keep their existing rules.

## Owner approvals of 2026-12-26: O1, O5 and O6

Given by the owner after the choices were presented in the [acceptance checklist](../testing/manual-acceptance.md#o-decisions).

| Item | Approved behavior |
|---|---|
| **O1** | Keep the Debian base image. Remove unnecessary set-user-ID and set-group-ID permissions and unused packages by supported methods, keep runtime behaviour, the non-root user, the commands and the hardening, and document the remaining findings for the owner's acceptance. No finding is suppressed or accepted automatically. |
| **O5.1** PD-06 | A correction to a payment in a closed month that was not credited as a contribution is added to the open month's paid total. It moves the group's unmatched funding and no personal balance. Where the payment was credited as a contribution, the payer's contributions move too. |
| **O5.2** Corrections (25 December) | A settlement correction changes the debt between the two people by the difference, in the open month, and only someone who may confirm the settlement may make it. A payment in the open month is corrected by reversing it and recording it again. A corrected payment can no longer be reversed, only corrected again. A correction is refused if the amount changed after you reviewed it. Original records and closed statements are never edited. |
| **O5.3** PD-15 session expiry | The draft comes back only if the user, participant and household are the same and no role, administrator right or group has been lost; otherwise it is discarded with a notice. It lives only in that tab's memory, so closing or reloading the tab loses it. Signing out in another tab discards it. |
| **O5.4** PD-16 encryption | An upgraded installation stays unencrypted until you turn encryption on. The local upgrade's recovery set stays unencrypted, so that a rollback works with the older code; it sits beside the database, which is not encrypted either. The container's pre-migration set follows the setting. A restore keeps the current setting, not the one in the restored data. A password backup is sealed with its password whatever the setting; since `PD-IPA-22` only the server command makes one. JSON exports and `cli:backup --plaintext` are readable. |
| **O5.5** PD-17 closed-month payments | At most what is still owed can be paid, so a bill cannot be paid twice. It takes the right to correct a closed month (writing periods in that group) as well as the right to record payments. A settlement still pending when a month closes is booked in the month it is confirmed in. A debt between two people is one running balance, so a later settlement does not point at one closed month. |
| **O5.6** Debts across months | Debts are worked out from all records up to the month shown. After upgrading, a debt that was never recorded as settled reappears in the open month; where money was handed over, record a settlement. |
| **O5.7** PD-20 recovery copies | Thirty days by default (`RECOVERY_RETENTION_DAYS`, 0 turns it off; needs the scheduler). The newest verified copy of **each kind** stays, and any newer than it. Nothing is removed while an upgrade or rollback is unfinished, and only recognised Kost folders are touched. Recorded backups are not recovery copies: scheduled ones keep their own retention, and manual and pre-restore ones are never removed automatically, although they now hold images too. |
| **O5.8** PD-21 duplicate protection | The browser keeps the account ID, a random operation identity and a time, at most 50, in `localStorage`. It covers writes the server keeps a receipt for; closing a loan, approvals and reversals are protected by the record's state instead. Asking about an identity the server never received sets it aside, so a late request cannot post and you enter it again. Receipts do not expire. |
| **O5.9** Own name | Editing your own name uses the same version check and conflict resolution as other records. This replaces the choice to build it without one. |
| **O6.1** Jobs | All five jobs count as non-critical, automatic payment and backup included: a failure leaves work undone, not figures wrong. *Stalled* after one hour; *overdue* after two days without success on a server up for more than an hour. The warning is for administrators, on the overview and under System and data (called Data and system until 30 December 2026). No new notification: a failed backup already sends one. |
| **O6.2** Logs | 10 MB means 10 × 1024 × 1024 bytes. Each start begins new files. Age counts from a file's last line. Cleanup happens only while Kost runs. A log another program holds grows past the limit until released. The settings are in `app/apps/api/.env`, and the log folder is limited to your account and the system. Containers keep their runtime's rotation (10 MB, three files). |
| **O6.3** Backups | Improve upload and restore: ordinary JSON requests stay at 2 MB; a separate configurable backup upload limit, 250 MB by default; streamed multipart upload into protected temporary storage, without loading backup files into memory; an authenticated manifest that detects missing, replaced, reordered or unexpected parts; encryption, backward compatibility and command-line restore kept; temporary files removed after success, failure and interruption. |
| **Restore** | Uploaded databases and backup sets are untrusted input: strict, version-aware schema validation that rejects unexpected tables, columns, indexes, views, triggers and migration states, with integrity and foreign-key checks, before active data is replaced. |
| **Validation** | All routine validation runs locally. No workflow starts by itself, and none is started without the owner's approval ([validation](../development/validation.md)). |

## Owner decisions on the independent audit

Given on 28 December 2026. Progress is in [the remediation record](../development/REMEDIATION_PROGRESS.md).

| Decision | Approved behavior |
|---|---|
| **PD-IPA-01** | An installation that ran an earlier version within reach of others is treated as possibly disclosed. Keys, passwords, sessions and two-factor sign-in are replaced by the owner, never automatically. Clean logs are not taken as proof. |
| **PD-IPA-02** | Only the latest closed month can be reopened. Earlier months are corrected in the open one. The server enforces it and the app explains why. |
| **PD-IPA-03** | A cover moves the group balances when it is recorded, not when it is repaid, and counts once ([rules and examples](../backend/group-accounting.md)). |
| **PD-IPA-04** | New loans, fixed expenses and subscriptions are billed from the open month unless a later start is chosen. Nothing is dated back into a closed month. |
| **PD-IPA-05** | Bills missed by earlier versions are found and proposed, sure and doubtful ones apart. Each correction needs approval after its result is shown; it is booked in the open month, once, with a trace ([rules](business-rules.md#earlier-records-to-review)). |
| **PD-IPA-06** | A settlement may exceed the debt. The rest becomes a credit for the payer, shown apart from debts and before the settlement is confirmed; suggestions take it into account. |

Given later the same day, on the deferrals and residual risks of the first remediation round. All are built or recorded; [status and evidence](../development/REMEDIATION_PROGRESS.md#owner-decisions). Two questions that came up while building them were answered the same day, as PD-IPA-15 and PD-IPA-16.

| Decision | Approved behavior |
|---|---|
| **PD-IPA-07** (R1) | Changing shared allocation rules needs a permission given for that group or, for rules every group uses, for the household. Membership alone is not enough ([rules](../backend/access-rules.md#changing-how-costs-are-shared)). |
| **PD-IPA-08** (R2) | An administrator starts account recovery and never sets or sees the new password. The credential works once and for a short time, two-factor sign-in stays on. The waiting period first built for accounts without a second factor is replaced by PD-IPA-15. |
| **PD-IPA-09** (R3) | A cover recorded by somebody who is neither payer nor beneficiary has no effect until both have confirmed it. |
| **PD-IPA-10** (R4) | A bill that was left out is shared by the rule that applied in its own month when that is known. Otherwise a person must choose, and the choice is marked as such. |
| **PD-IPA-11** (R5) | Sign-in, activation and recovery do not reveal through answers or work done whether an account exists. |
| **PD-IPA-12** (R6) | Waits after failed sign-ins survive a restart. |
| **PD-IPA-13** (D1) | Faster opening of a very long history is left for a [later version](../development/future-versions.md). Limits on page size and resource use stay. |
| **PD-IPA-14** (D2) | Push messages are left for a [later version](../development/future-versions.md). Reminders are shown inside Kost. |

Given on 2026-12-28, on the two questions left open by the decisions above.

| Decision | Approved behavior |
|---|---|
| **PD-IPA-15** (R2) | Recovery of an account needs an independent factor that its owner controls: a two-factor code or a recovery code. An administrator can start and cancel a recovery, but administrative authority alone never opens an account. Two-factor sign-in stays optional. No waiting period, approval or notice replaces the factor, and without one the recovery is refused ([rules and limits](../backend/security-and-threat-model.md#account-recovery)). |
| **PD-IPA-16** (R3) | Reversing a confirmed cover needs approval from both people it concerns. Until then nothing changes, and nobody can approve for somebody else ([rules](../backend/group-accounting.md#taking-back-a-cover)). |

Given on 2026-12-28, on the question the independent verification left open (IVR-5): who may open private finances to an administrator. They apply to reading and changing alike, and replace what PD-07 said about temporary administrator access.

| Decision | Approved behavior |
|---|---|
| **PD-IPA-17** | With an active account, only the affected person can approve temporary access. No administrator can approve it for them. |
| **PD-IPA-18** | With a deactivated account, nobody can. The person must have the account back and approve themselves. |
| **PD-IPA-19** | For somebody who has never had an account, an administrator can open temporary access with a reason, an end and a record in the history. |
| **PD-IPA-20** | Deactivating an account ends all temporary access to its owner's finances. Reactivating it restores nothing. |
| **PD-IPA-21** | Administrative privileges alone never open the private finances of somebody who has, or has had, an account. When it is not known whether there was one, nothing opens. When somebody gets an account, access under PD-IPA-19 ends and they decide from then on. |

[How it works, and what it cannot stop](../backend/access-rules.md#temporary-access).

Given later on 2026-12-28, on the last question: the ways around those decisions, through backups, exports, restores and accounts (B1 to B8). They limit PD-16 and PD-07 where they differ. [What was built](../development/REMEDIATION_PROGRESS.md#backup-and-privacy-decisions-b1-to-b8).

| Decision | Approved behavior |
|---|---|
| **PD-IPA-22** (B1) | Kost hands out only backups encrypted with a key that the server holds, never one that the person downloading can open by their own means. |
| **PD-IPA-23** (B2) | An administrator may turn encryption of backups on and off in the app. That decides how new files are stored on the server, never what may be downloaded. |
| **PD-IPA-24** (B3) | Existing unencrypted backups are kept as they are. They cannot be downloaded through Kost. |
| **PD-IPA-25** (B4) | An export follows the same rules as ordinary access: what the person may read at that moment, and nothing else. |
| **PD-IPA-26** (B5) | Restoring in the app stays, with renewed sign-in and validation, and never brings back access that has ended. |
| **PD-IPA-27** (B6) | Deactivating an account ends every private share its owner has given. Reactivating it brings none back; the owner decides anew. |
| **PD-IPA-28** (B7) | Activation links stay: short-lived, for one use and one account. They must be delivered privately to the person they are for. |
| **PD-IPA-29** (B8) | Somebody who runs the server, with the operating system, the database and the keys, can read and change everything. That limit is accepted and documented. Kost restricts users and administrators, not the operator. |

Choices made within them: a password-protected backup is made with the server command only, since an administrator who sets the password can open the file; a file sent to the app for a restore must be sealed or signed with a key of the server, so plain and password-protected files take the server command; an activation link lasts at most 72 hours.

## Owner decisions on publishing

Given on 31 December 2026. How they are carried out is in [releasing Kost](../deployment/release.md).

| Decision | Approved behavior |
|---|---|
| **PD-REL-01** | A controlled beta, a stable public release and running a household on Docker are three approvals. None implies another. The requirements for a stable release are unchanged. |
| **PD-REL-02** | A beta may be published for isolated testing while manual acceptance is open. It requires passed container validation on Linux and passed image security checks: no critical finding, no high finding that has a fix, and no known security defect that makes testing unsafe. For a beta this replaces the rule in `NFR-09` that any high finding blocks. |
| **PD-REL-03** | It is built, validated and published by a manually started workflow to `ghcr.io/onlydrey/kost`, for `linux/amd64`. What is published has the digest of what was validated. No `latest`, no GitHub Release, no workflow that starts by itself. |
| **PD-REL-04** | High findings that remain are accepted by the owner, explicitly, after the scan of the actual image. **For a beta, replaced by `PD-REL-11` and `PD-REL-12`.** |
| **PD-REL-05** | Originally private; superseded by PD-REL-16. |
| **PD-REL-06** | `main` stays the default branch. It gets a minimal file that makes the workflow startable, and its automatic triggers become manual, once the owner has authorized that change. |
| **PD-REL-07** | A4 is done with the published beta on a disposable, isolated Docker machine, after a rehearsal with synthetic data ([procedure](../testing/restore-acceptance.md)). |
| **PD-REL-08** | Independent security verification stays mandatory before a household runs on Docker and before a stable release ([what is open](../testing/security-review.md#what-is-still-to-be-verified)). |
| **PD-REL-09** | At most 24 hours of data may be lost. Copying backups off the host by hand is temporary, and the objective is not claimed as met until frequency and copying are verified. Automatic copying off the host must work before a household runs on Docker. |
| **PD-REL-10** | The present Windows installation stays as it is, and its prepared update is deferred. A2 and A5 are carried out by the owner. |
| **PD-REL-11** | The repository owner's own start of the manual workflow authorizes building and publishing that beta. There is no separate reviewer, environment or approval of the digest. The workflow checks that the owner started the run and each repeated attempt, and publishes when every check has passed. |
| **PD-REL-12** | An image with a critical finding, or a high one that has a fix, is never published. High findings without a fix are always reported, and allowed only under a documented [risk policy](../deployment/release.md#the-risk-policy) that the owner has approved. |
| **PD-REL-13** | The first risk policy is approved, for distributing betas and for isolated testing only, and expires on 31 March 2027. Critical findings, high ones with a fix and high ones it does not name still stop publication, and so does an expired policy. Every accepted finding is reported in the build summary. The findings in the C++ runtime are assessed again before a household uses the image. Publishing a beta authorizes neither production use nor a stable release. |
| **PD-REL-14** | Originally deferred; implemented under PD-REL-17. |
| **PD-REL-15** | On 1 January 2027 the owner added one exception to the risk policy: CVE-2026-72896 in `libssl3t64`, `openssl` and `openssl-provider-legacy` ([assessment](../backend/dependency-advisory-assessment.md#cve-2026-72896-added-1-january-2027)). The limits of `PD-REL-13` apply: betas and isolated testing only, until 31 March 2027, and no production use. The complete container checks and the scan of the finished image must pass before a beta is published. |

## Remaining open validation gates

- **BR-OPEN-08 Brand deployment:** verify actual iOS/Android launcher asset caching and mask-safe rendering on device; do not alter accepted D4/S5 geometry without approval. PWA icon is original S5 default colors; favicon is D4. Browser favicon adapts to system dark; user accent applied to in-app SVG.

## Process

Review WP-00 before frontend implementation. Missing reversible technical choices can be decided and documented as ADRs; product-owner review required for new scope, business rules, security model changes or changed branding. After UI review, record feedback without reopening unrelated consolidated requirements.


### Owner changes, 2 January 2027

| Decision | Approved behavior |
|---|---|
| **PD-REL-16** | The distributable image may be public so others can deploy independent installations. This grants no access to the owner's production installation or data. Replace the private-package workflow requirement with anonymous access verification against the tested digest. |
| **PD-REL-17** | Enter only the base `x.x.x` and select a channel. Alpha/beta use the highest published number for that base/channel plus one, starting at 1. Existing tags remain immutable. Stable acceptance and the scope of the beta risk policy are unchanged. See ADR 0008 for concurrency, retries and metadata propagation. |


### Deployment simplification, 2 January 2027

| Decision | Approved behavior |
|---|---|
| **PD-REL-18** | One minimal `deploy/docker-compose.yml` serves Docker Compose and pulls the published image. Three operator-supplied values are required; optional settings are documented separately. Remove duplicate deployment files. |
| **PD-REL-19** | Alpha/beta get a moving channel tag for the newest validated release, in addition to immutable exact version tags. No rebuild is required; channel and exact version identify the same tested digest. Stable publication, `latest` and risk-policy scope stay unchanged. |

### Deployment scope cleanup, 2 January 2027

| Decision | Approved behavior |
|---|---|
| **PD-REL-20** | Docker Compose is the only documented container deployment path. Remove the retired management-interface help, dedicated acceptance scenario and associated documentation. Preserve environment propagation, volume retention and data-survival verification in Compose deployment/redeployment checks. Windows local setup remains available. |
