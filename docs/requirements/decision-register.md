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
| Admin universal private access | Default deny, reason, re-auth, expiry (30 minutes default), read-only default + non-self-approved write, strict private audit isolation (`PD-07`, `PD-12`) | 6D, 6G, 8F, Owner PD-07/PD-12 |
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
| **PD-07** | `BR-OPEN-07` | **A — Owner sharing, scoped temp admin, former-member history** | Owner-controlled read-only private shares; scoped temp admin (default READ, non-self-approved WRITE); former members keep read-only access to own records `<= validTo`. | Closed (Implemented & Verified) |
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
| **PD-16** | PD-02 | Optional authenticated encryption of backups, on by default for new installations. An administrator may turn it off after being told the consequence. Keys are kept apart from backups and can be rotated. No silent fallback to unencrypted output; existing settings and backups are not changed. |
| **PD-17** | PD-03 | A payment for a closed period is registered in the active period without reopening, keeps its actual date and a reference to the obligation and its period, and leaves the closed statement unchanged. |
| **PD-18** | PD-04 | Push is deferred until local implementation and security checks are complete, and needs explicit final approval. No merge, tag, release or deployment. |
| **PD-19** | — | ARM64 is outside the mandatory scope of v3.0.0. AMD64 is the required container platform; ARM64 is not a release gate and is not advertised until really verified. |
| **PD-20** | — | Recovery copies are removed automatically after 30 days by default; the period is configurable and the cleanup can be turned off. The latest verified copy is always kept, copies needed by an unfinished upgrade, rollback or restore are never removed, only recognised Kost artifacts are touched, and permissions stay restrictive. |

| **PD-21** | — | Duplicate protection for financial writes continues across browser restarts. The browser keeps only opaque operation references; the server's operation status is authoritative and scoped to the account that sent them. Nothing uncertain is replayed automatically, and intentional repeated payments remain possible. |

Choices made within PD-21: a reference is the account ID, the random operation identity and a time, at most 50, in `localStorage`; it covers the writes the server keeps a receipt for (loan closure, approvals and reversals are protected by record state instead); looking up an identity with no receipt sets it aside so a late request cannot post.

Choices made within PD-20: "latest verified" is applied to each kind of copy separately, and copies newer than it are kept too. Recorded backups (manual, scheduled, pre-restore) are not recovery copies here and keep their existing rules.

## Remaining open validation gates

- **BR-OPEN-08 Brand deployment:** verify actual iOS/Android launcher asset caching and mask-safe rendering on device; do not alter accepted D4/S5 geometry without approval. PWA icon is original S5 default colors; favicon is D4. Browser favicon adapts to system dark; user accent applied to in-app SVG.

## Process

Review WP-00 before frontend implementation. Missing reversible technical choices can be decided and documented as ADRs; product-owner review required for new scope, business rules, security model changes or changed branding. After UI review, record feedback without reopening unrelated consolidated requirements.
