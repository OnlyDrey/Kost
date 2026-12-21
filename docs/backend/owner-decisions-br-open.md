# Kost v3.0.0 — Unresolved Product Decisions Requiring Owner Approval

This consolidated report extracts all open business rules (`BR-OPEN-01` through `BR-OPEN-07`) from [decision-register.md](../requirements/decision-register.md), [business-rules.md](../requirements/business-rules.md), and [functional-requirements.md](../requirements/functional-requirements.md), plus additional product-behavior defaults inferred during backend implementation (`INFERRED-01` through `INFERRED-07`).

No decision in this document has been finalized autonomously. Existing safe backend behavior is preserved pending explicit product-owner approval.

---

## Part A — Formal Open Business Rules (`BR-OPEN-01` – `BR-OPEN-07`)

### 1. `BR-OPEN-01` — Pooled Funding Reconciliation & Unmatched Group Coverage

- **Original requirement & source**: `FR-040`, `FR-041` ([functional-requirements.md](../requirements/functional-requirements.md)), *Contributions and settlement* ([business-rules.md](../requirements/business-rules.md)), `BR-OPEN-01` ([decision-register.md](../requirements/decision-register.md)).
- **Why unresolved**: Approved rules prohibit fabricating peer debt when two participants both underfund a group and prohibit treating a financial group as a real bank account, but do not yet define how to reconcile pooled spending when bills are marked paid even though recorded contributions do not cover them (e.g., someone paid a bill directly from personal funds without recording a contribution or coverage attribution).
- **Current implemented backend behavior**:
  - `computeGroupPeriodReconciliation` (`apps/api/src/domain/expenses-and-settlements.ts`) strictly separates `groupShortfallMinor`, `unmatchedFundingMinor = max(0, totalExpensesPaidMinor - totalContributionsMinor)`, and `peerDebts`.
  - Simultaneous underfunding produces `peerDebts: []`.
  - Genuine peer debt is created **only** from explicit `CoverageAttribution` records (`POST /api/v1/contributions/coverage`) minus `CONFIRMED` settlements.
  - Pre-close checklist emits warning `UNMATCHED_GROUP_FUNDING` when `unmatchedFundingMinor > 0`.
- **Realistic NOK example**:
  - Shared group *Husholdning* has `20 000 kr` in expenses for December (Emma's share `11 000 kr`, Jon's share `9 000 kr`).
  - Both bills (`20 000 kr`) are marked **Paid** (Emma actually paid the `12 000 kr` mortgage from her personal account and the `8 000 kr` food bill from the shared pool).
  - Recorded contributions are Emma `8 000 kr`, Jon `4 000 kr` (total `12 000 kr`).
  - Result today: Emma shortfall `3 000 kr`, Jon shortfall `5 000 kr`, `unmatchedFundingMinor = 8 000 kr`, `peerDebts = []` — unless Emma explicitly records a coverage attribution or contribution.
- **Resolution alternatives**:
  1. **Alternative A — Explicit Attribution Only (current behavior)**: Never auto-link direct bill payments to contributions or peer debt; show `unmatchedFundingMinor` warning and let users explicitly record either a `Contribution` (if they funded the group) or a `CoverageAttribution` (if they covered a specific participant's share).
  2. **Alternative B — Opt-in Direct-Payment Credit Prompt**: Keep default separation, but allow an explicit boolean flag (`creditAsContribution: true`) on `POST /expenses/:id/payments` so paying a bill directly from personal money atomically creates a linked `Contribution` for the payer (preventing duplicate credit via a 1-to-1 link).
  3. **Alternative C — Automatic Pooled Surplus-to-Deficit Matching When Fully Paid**: If all bills in the group are paid and total contributions match total expenses, automatically match participants with positive surplus against participants with negative deficit as peer debt (still zero peer debt when both are in deficit).
- **Recommended alternative**: **Alternative B (Explicit Attribution + Opt-in 1-to-1 Linked Contribution Flag)** combined with Alternative A's strict unmatched-funding warning. It preserves the approved rule that payments never *silently* create contributions while removing double data-entry friction when a household member pays a shared bill directly from a personal account, and never fabricates peer debt.
- **Financial & functional consequences**:
  - Alt A: Highest accounting purity, zero accidental double counting, but requires two registrations when someone pays a shared bill personally.
  - Alt B: Preserves accounting purity and prevents double credit via a DB link, adds a single opt-in flag; reversing the payment must atomically reverse the linked contribution.
  - Alt C: Reduces manual coverage entries when one person over-contributes, but risks creating unintended peer debt when one person intentionally prepays future months as personal credit (`FR-043`).
- **Must existing implementation change?**:
  - Alt A: **No** (already implemented).
  - Alt B: **Yes** (add nullable `linkedPaymentId` FK on `Contribution` + opt-in flag on payment DTO + atomic reversal coupling).
  - Alt C: **Yes** (add conditional surplus-to-deficit matching branch in `computeGroupPeriodReconciliation`).

---

### 2. `BR-OPEN-02` — Carry-Forward Balance Priority Ordering

- **Original requirement & source**: `FR-040`, `FR-043` ([functional-requirements.md](../requirements/functional-requirements.md)), `BR-OPEN-02` ([decision-register.md](../requirements/decision-register.md)).
- **Why unresolved**: It is approved that positive surplus extinguishes a participant's own carried deficit before becoming a new credit, and that group balances and peer debts stay separate. However, the exact priority ordering when all four coexist — (1) prior carried group deficit, (2) current-month share, (3) existing peer debt to another member, and (4) forward individual credit — has not been formally signed off.
- **Current implemented backend behavior**:
  - Group funding position is computed per participant as `closing = opening + contributions + adjustments - periodShare`.
  - If `opening < 0` (prior deficit), new contributions extinguish the deficit first, then cover `periodShare`, and any positive remainder becomes `carryForwardCreditMinor` (`closing > 0`).
  - Peer debt (`CoverageAttribution` minus `CONFIRMED` `Settlement`) is tracked completely separately from group carry-forward balances and is never auto-offset by group surplus.
- **Realistic NOK example**:
  - Jon enters January with a carried group deficit of `-2 000 kr` from December, owes Emma `1 500 kr` in confirmed peer debt, and has a January group share of `10 000 kr`.
  - Jon contributes `13 000 kr` to the group in January.
  - Result today: `2 000 kr` clears Jon's carried deficit, `10 000 kr` covers January's share, `1 000 kr` carries forward as Jon's February credit, and Jon's `1 500 kr` peer debt to Emma remains `1 500 kr` until settled directly.
- **Resolution alternatives**:
  1. **Alternative A — Strict Group-First Isolation (current behavior)**: Priority within group is `1. Own carried group deficit → 2. Current period share → 3. Individual group credit`. Peer debts remain strictly separate and require explicit settlement.
  2. **Alternative B — Deficit → Current Share → Suggested Peer-Debt Offset → Credit**: Same accounting as Alt A, except the API also exposes a non-mutating `suggestedSettlementFromSurplusMinor` prompt whenever a participant holds both a group credit and an outstanding peer debt in the same group.
  3. **Alternative C — Automatic Peer-Debt Offset From Group Surplus**: Automatically convert a participant's group credit into a settlement toward their peer debt in the same group at period close.
- **Recommended alternative**: **Alternative A (or B if UI guidance is desired)**. Automatically converting group credit into peer settlement (Alt C) violates `FR-042`'s explicit settlement/receiver-approval rule and blurs group funding with peer transfers.
- **Financial & functional consequences**:
  - Alt A: Clean, deterministic, never mutates peer obligations without explicit user confirmation.
  - Alt B: Same accounting safety as Alt A with clearer user guidance.
  - Alt C: Simplifies end-of-month balances but bypasses explicit settlement confirmation and complicates audit trails.
- **Must existing implementation change?**:
  - Alt A: **No** (already implemented).
  - Alt B: **Minor** (add read-only computed field in reconciliation response).
  - Alt C: **Yes** (add close-time settlement generation logic).

---

### 3. `BR-OPEN-03` — Partial Loan Installment Breakdown, Overpayments & Schedule Conventions

- **Original requirement & source**: `FR-050`, `FR-051`, `FR-052` ([functional-requirements.md](../requirements/functional-requirements.md)), `BR-OPEN-03` ([decision-register.md](../requirements/decision-register.md)).
- **Why unresolved**: Approved rules prohibit inferring actual principal from cash alone on a partial loan payment, but do not yet define: (a) how an *overpaid* scheduled loan installment affects principal vs prepayment, (b) whether interest/fee fields are mandatory alongside principal on partial payments, and (c) standard day-count/rounding conventions (Norwegian 30/360 vs monthly `rate/12`, half-up vs lender truncation) per loan.
- **Current implemented backend behavior**:
  - Full payment (`paid >= finalAmount`) on a loan-linked installment posts the scheduled `installment.principalMinor` **once** (no extra principal automatically added for overpayments unless explicitly supplied via `loanPrincipalMinor` or `POST /loans/:id/extra-repayment`).
  - Partial payment (`paid < finalAmount`) requires explicit `loanPrincipalMinor` (rejects with `400 PARTIAL_LOAN_PRINCIPAL_REQUIRED` if omitted); `loanInterestMinor` and `loanFeeMinor` are optional.
  - Interest calculation uses monthly nominal rate `balance * (nominalRateBps / 10000) / 12` with `ROUND_HALF_UP` to nearest øre and exact final-installment reconciliation.
- **Realistic NOK example**:
  - Mortgage installment #1 is `18 900 kr` (`12 000 kr` interest, `50 kr` fee, `6 850 kr` principal).
  - Case 1 (Partial): Household pays `10 000 kr` on due date. Backend rejects unless caller specifies `loanPrincipalMinor` (e.g., `0 kr` if bank applies cash to fee + interest first).
  - Case 2 (Overpayment): Household pays `20 000 kr` (`1 100 kr` over scheduled term). Currently only `6 850 kr` scheduled principal is posted; the `1 100 kr` overpayment is flagged as `OVERPAID` on the expense without auto-reducing loan principal.
- **Resolution alternatives**:
  1. **Alternative A — Explicit Principal on Partial + Separate Extra-Repayment for Overpayment (current behavior)**: Partial payment requires `loanPrincipalMinor` (interest/fee optional); overpayment on an installment does NOT auto-reduce principal (user records extra repayment or explicit `loanPrincipalMinor`); monthly `rate/12` `ROUND_HALF_UP`.
  2. **Alternative B — Full Mandatory Waterfall Breakdown on Partial + Overpayment Surplus to Principal**: Partial payment must specify `principal + interest + fee === amountMinor`; overpayment above scheduled term automatically adds the excess to `loanPrincipalMinor` if explicitly confirmed.
  3. **Alternative C — Configurable Per-Loan Interest & Allocation Policy**: Add per-loan settings for day-count convention (`MONTHLY_12`, `ACTUAL_365`, `30_360`), rounding mode, and partial-payment priority (`FEE_INTEREST_PRINCIPAL` vs `EXPLICIT_ONLY`).
- **Recommended alternative**: **Alternative A** for v3.0.0, with **Alternative B's sum validation** (`if interest + fee + principal are all supplied, assert sum === amountMinor`). Keeping `rate/12` + manual lender reconciliation (`POST /loans/:id/reconcile`) covers real-world Norwegian bank rounding drift without over-engineering day-count matrices.
- **Financial & functional consequences**:
  - Alt A: Simple, deterministic, zero guessed principal; occasional 1–5 kr bank rounding drift handled via explicit reconciliation.
  - Alt B: Stricter breakdown integrity, slightly more form input on partial payments.
  - Alt C: Matches exact bank formulas across lenders, increases loan setup complexity and testing matrix.
- **Must existing implementation change?**:
  - Alt A: **No** (optional minor sum check if all three breakdown fields are passed).
  - Alt B / Alt C: **Yes** (schema/DTO + schedule engine updates).

---

### 4. `BR-OPEN-04` — Salary Tax Basis, Pre-Tax vs Post-Tax Components & Employment Dates

- **Original requirement & source**: `FR-010`, `FR-011` ([functional-requirements.md](../requirements/functional-requirements.md)), `BR-OPEN-04` ([decision-register.md](../requirements/decision-register.md)).
- **Why unresolved**: `FR-010` specifies fixed gross salary, flat tax percentage, and named fixed additions/deductions (including union dues), without explicitly specifying whether additions/deductions apply pre-tax or post-tax by default, whether union dues reduce taxable income, or whether inactive employment dates (`activeTo`) automatically zero out allocation salary basis.
- **Current implemented backend behavior**:
  - Each `SalaryComponent` has an explicit `taxTreatment: "PRE_TAX" | "POST_TAX"`, defaulting to `POST_TAX` (matching the existing frontend demo formula `round((gross/12)*(1 - tax%)) + components`).
  - Formula: `taxableMonthly = max(0, grossMonthly + preTaxNet)`, `tax = taxableMonthly * taxPercent`, `expectedNet = grossMonthly + preTaxNet - tax + postTaxNet`.
  - Allocation (`INCOME` mode) always uses **gross annual salary** (`grossAnnualMinor`), ignoring components and tax, and blocks if `grossAnnualMinor <= 0`.
  - `activeFrom` / `activeTo` on `SalaryProfile` are stored as informational employment metadata and do not automatically zero salary on allocation.
- **Realistic NOK example**:
  - Emma earns `720 000 kr/year` (`60 000 kr/month`), `31%` flat tax, `500 kr/month` union deduction, and `1 200 kr/month` pension deduction.
  - If both are `POST_TAX`: tax = `60 000 * 31% = 18 600 kr` → expected net = `60 000 - 18 600 - 500 - 1 200 = 39 700 kr`.
  - If pension (`1 200 kr`) is `PRE_TAX` and union (`500 kr`) is `POST_TAX`: taxable = `58 800 kr`, tax = `18 228 kr` → expected net = `58 800 - 18 228 - 500 = 40 072 kr` (difference: `+372 kr/month`).
- **Resolution alternatives**:
  1. **Alternative A — Explicit Per-Component `PRE_TAX` / `POST_TAX` with `POST_TAX` Default (current behavior)**: Users mark each component as pre-tax or post-tax (defaulting to post-tax). Allocation strictly uses gross annual salary.
  2. **Alternative B — Strictly Post-Tax Only (Simplified Model)**: Remove `PRE_TAX` option so all named additions/deductions apply strictly after flat tax estimation (`expectedNet = gross/12 * (1 - tax%) ± components`), keeping the model minimal (non-payroll per `FR-010`).
  3. **Alternative C — Enforce Employment Active Dates on Allocation**: Keep Alt A, plus treat a participant whose `SalaryProfile.activeTo < asOfDate` as having `0 kr` salary (which blocks `INCOME` allocation until a manual rule is chosen or a new salary version is entered).
- **Recommended alternative**: **Alternative A** (keep per-component `PRE_TAX`/`POST_TAX` with `POST_TAX` default; keep `activeTo` informational unless a `0 kr` salary version is explicitly recorded with an effective date). This accurately models Norwegian pension/union deductions while staying far below a payroll system.
- **Financial & functional consequences**:
  - Alt A: Accurate expected net pay for both pre-tax pension and post-tax union/canteen deductions; matches demo default when `taxTreatment` is omitted.
  - Alt B: Simpler UI, less accurate for pre-tax deductions.
  - Alt C: Prevents stale salary usage after job end, but could unexpectedly block monthly allocations if a user forgets to update `activeTo`.
- **Must existing implementation change?**:
  - Alt A: **No** (already implemented).
  - Alt B: **Minor** (restrict enum to `POST_TAX`).
  - Alt C: **Minor** (add `activeTo` check in `SalariesService.getGrossAnnualSalariesAsOf`).

---

### 5. `BR-OPEN-05` — Complex Allocation Validation, Overflow & Tie-Breaking Policy

- **Original requirement & source**: `FR-012`, `FR-013` ([functional-requirements.md](../requirements/functional-requirements.md)), `BR-OPEN-05` ([decision-register.md](../requirements/decision-register.md)).
- **Why unresolved**: Approved methods include `WEIGHT`, `FIXED_PLUS_REMAINDER`, and `COMBINED`, but formal rules for fixed amounts exceeding the bill total, percentages not summing to 100%, zero weights, negative/zero totals, and deterministic tie-breaking for fractional øre remainders require explicit sign-off.
- **Current implemented backend behavior**:
  - Strictly validates and **blocks with 400/422** (NEVER silently falls back):
    - `PERCENT`: sum of basis points must equal `10000` (`100.00%`).
    - `FIXED`: sum of fixed amounts must equal `totalMinor` exactly.
    - `FIXED_PLUS_REMAINDER` / `COMBINED`: rejects if `sum(fixed) > totalMinor`; distributes `totalMinor - sum(fixed)` using `remainderMethod` (`EQUAL` | `INCOME` | `PERCENT` | `WEIGHT`).
    - `INCOME`: rejects if any active participant has missing or `<= 0` salary.
    - `WEIGHT`: rejects negative weights or total weight `<= 0`.
  - Remainder rounding: Largest-remainder (Hamilton) method in 28-digit decimal; exact fractional ties break deterministically by ascending `participantId` UUID.
- **Realistic NOK example**:
  - Shared bill is `1 000,01 kr` (`100 001 øre`) split equally across Emma (`uuid-1...`), Jon (`uuid-2...`), and Alex (`uuid-3...`): each gets `333,33 kr`, with `2 øre` remainder (`0.666...` tied 3 ways) assigned `+1 øre` to the first two sorted UUIDs (`333,34 kr`, `333,34 kr`, `333,33 kr`, exact sum `1 000,01 kr`).
  - Mixed rule: Emma pays fixed `800 kr`, remainder split by income. If a monthly bill drops to `600 kr` (`sumFixed 800 > total 600`), the backend currently rejects (`400 ALLOCATION_FIXED_EXCEEDS_TOTAL`) and asks for explicit manual rule selection.
- **Resolution alternatives**:
  1. **Alternative A — Strict Reject on Overflow + Ascending Participant ID Tie-Break (current behavior)**: Reject any overflow/mismatch with explicit error codes; break exact remainder ties deterministically by ascending `participantId`.
  2. **Alternative B — Strict Reject on Overflow + Designated Remainder Recipient**: Same strict validation, but allow an optional `remainderParticipantId` on the rule (falling back to ascending `participantId` when unset) so rounding øre doesn't depend on random UUID sort order.
  3. **Alternative C — Proportional Scaling When Fixed Exceeds Total**: If fixed amounts exceed a smaller-than-expected variable bill, proportionally scale down the fixed amounts instead of blocking.
- **Recommended alternative**: **Alternative A** (or **B** as an optional enhancement). Alternative C violates the approved principle ("Invalid basis must block and provide explicit manual fallback, never silently substitute").
- **Financial & functional consequences**:
  - Alt A: 100% deterministic, reproducible, zero silent substitution, exact minor-unit sum invariant.
  - Alt B: Same guarantees plus human-controllable rounding recipient.
  - Alt C: Avoids manual intervention on unusually low variable bills, but silently alters an explicit fixed-amount agreement.
- **Must existing implementation change?**:
  - Alt A: **No** (already implemented).
  - Alt B: **Minor** (optional field on `AllocationRuleVersion`).
  - Alt C: **Yes** (modify `FIXED_PLUS_REMAINDER` overflow path).

---

### 6. `BR-OPEN-06` — Post-Close Corrections & Multi-Month Cascading Propagation

- **Original requirement & source**: `FR-045` ([functional-requirements.md](../requirements/functional-requirements.md)), `BR-OPEN-06` ([decision-register.md](../requirements/decision-register.md)).
- **Why unresolved**: Approved rules require preserving immutable closed-period snapshots while propagating traceable deltas to the active period, and allowing admin-only re-authenticated historical reopen (freezing the current open period). However, exact behavior when a correction hits an older closed month with **multiple closed months in between** (e.g., correcting October in January when November and December are already closed) is not yet signed off.
- **Current implemented backend behavior**:
  - `POST /api/v1/periods/:periodKey/corrections` keeps all closed `PeriodRevision` snapshots untouched, creates an immutable `PeriodCorrection` referencing the closed `sourcePeriod`, and links it to the **currently active `OPEN` period** (`targetActivePeriodId`).
  - Intermediate closed periods (e.g., November, December) are **not** re-opened or rewritten.
  - Re-opening an older closed period via `POST /api/v1/periods/:periodKey/reopen` freezes the active period (`FROZEN`), allows edits, and appends a new `PeriodRevision` (`revisionNumber + 1`) on re-close without automatically cascading revisions into later closed periods.
- **Realistic NOK example**:
  - October (`2026-10`) closed with an estimated electricity bill of `2 000 kr`. November (`2026-11`) and December (`2026-12`) are also closed; January (`2027-01`) is active.
  - Final utility bill for October arrives at `2 450 kr` (`+450 kr` delta).
  - Current behavior: A `+450 kr` `PeriodCorrection` is recorded referencing `2026-10` and linked to active period `2027-01`. Snapshots for `2026-10`, `2026-11`, and `2026-12` remain unchanged.
- **Resolution alternatives**:
  1. **Alternative A — Catch-Up Delta Directly Into Active Period (current behavior, accounting journal model)**: Never rewrite intermediate closed months; record a correction referencing the original closed period and apply its balance impact directly in the current active open period (and optionally auto-create a matching `BalanceAdjustment` or adjustment expense in the active period).
  2. **Alternative B — Sequential Revision Cascade**: When an older closed period is corrected or reopened, automatically append a new `PeriodRevision` (`v2`) to every subsequent closed period up to the active month so carry-forward snapshots match end-to-end.
  3. **Alternative C — Restrict Corrections to Most Recent Closed Month Only**: Allow `PeriodCorrection` only against the immediately preceding closed month; older months require admin reopen + explicit manual carry-forward adjustment in the active month.
- **Recommended alternative**: **Alternative A (extended so a `PeriodCorrection` with a `groupId` / participant split automatically factors into the active period's group reconciliation delta)**. It mirrors real accounting journal practice: closed books stay closed, audit lineage is 100% transparent, and intermediate historical reports never silently shift.
- **Financial & functional consequences**:
  - Alt A: Cleanest audit trail; historical monthly reports stay immutable; active month reflects exact cash catch-up. Note: currently `PeriodCorrection` is persisted and linked to the active period, and needs owner decision on whether it should automatically alter `computeGroupPeriodReconciliation` totals for the active period or stay an explicit ledger entry paired with an adjustment.
  - Alt B: Keeps every historical carry-forward chain strictly continuous across revisions, but causes past printed/exported monthly reports to change revision numbers retroactively.
  - Alt C: Simplifies edge cases, but creates friction for late utility/tax adjustments arriving 2–3 months later.
- **Must existing implementation change?**:
  - Alt A (informational delta): **No**. Alt A (auto-included in active period reconciliation): **Yes** (add optional `groupId`/`participantId` or allocation split on `PeriodCorrection` and include in `computeGroupPeriodReconciliation`).
  - Alt B / Alt C: **Yes**.

---

### 7. `BR-OPEN-07` — Operational Permissions: Private Sharing, Deactivated/Former Members & Deletion

- **Original requirement & source**: `FR-004`, `FR-005`, `FR-006`, `FR-007` ([functional-requirements.md](../requirements/functional-requirements.md)), `BR-OPEN-07` ([decision-register.md](../requirements/decision-register.md)).
- **Why unresolved**: Several fine-grained authorization boundaries were explicitly held for final approval: (a) who can share a user's private objects, (b) exact historical read scope for a deactivated or former group member, (c) whether temporary admin access is read-only or allows mutations, and (d) exact deletion eligibility rules.
- **Current implemented backend behavior**:
  - **Private sharing**: Only Admins (or Group Managers for shared groups they manage) can create `AccessGrant` rows; ordinary users cannot directly self-share their private group via `POST /access/grants` yet.
  - **Deactivated user vs former group member**: Deactivating a `User` immediately revokes all sessions and blocks login (`401`). Setting a `GroupMembership` to `INACTIVE` removes that user from `getAccessibleGroupIds` for future/current group-wide data.
  - **Temporary admin access**: Currently grants both `read` and `write` access to the target participant's private resources during the time-limited window (default 30 min, re-auth + reason required, revocable, visible to target user in access history).
  - **Permanent deletion**: `DELETE /participants/:id` (admin + re-auth) permanently deletes ONLY unused participants with zero financial records; participants with any history return `409 PARTICIPANT_HAS_HISTORY` (must archive instead).
- **Resolution alternatives**:
  1. **Alternative A — Strict Owner-Controlled Private Sharing + Read-Only Temp Admin + Former-Member Own-History Endpoint**:
     - Private resource owner (and only owner) can grant/revoke read-only sharing of their own private group/salary to another household user.
     - Temporary admin access defaults to **read-only** (`read` only), with an explicit `allowWrite: boolean` flag (default `false`) logged prominently if support mutation is needed.
     - Former (`INACTIVE`) group members retain a scoped view of **only their own** historical `ExpenseAllocation`, `ExpensePayment`, `Contribution`, and `Settlement` rows from periods while they were active, with zero access to other members' or post-departure group data.
  2. **Alternative B — Read/Write Temp Admin + Admin-Managed Sharing (current behavior)**: Keep current temp-admin read/write access and admin-managed grants; deactivated members lose all group views.
  3. **Alternative C — Strict Read-Only Temp Admin Only**: Temporary admin access can **never** mutate private financial records (only inspect/export for support or troubleshooting).
- **Recommended alternative**: **Alternative A**. It aligns most faithfully with `FR-001` ("explicitly share only allowed scope"), `FR-005` ("deactivated member retains historic own shares, payments and settlements only; no group-wide data thereafter"), and `FR-006` (principle of least privilege for temporary admin access).
- **Financial & functional consequences**:
  - Alt A: Strongest privacy & least-privilege guarantees; empowers users to share their own private group/salary voluntarily without needing an admin; satisfies `FR-005` former-member historical transparency.
  - Alt B: Simpler admin model, weaker privacy UX for self-sharing and broader blast radius for temp admin sessions.
  - Alt C: Prevents accidental admin edits to private finances, but blocks admin-assisted repair of a locked/inactive user's private records.
- **Must existing implementation change?**:
  - Alt A: **Yes** (allow owner self-sharing on `POST /access/grants`, add `accessLevel: "READ" | "WRITE"` default `READ` on `TemporaryAdminAccess`, add former-member own-history filter).
  - Alt B: **No** (already implemented).
  - Alt C: **Minor** (restrict temp admin bypass in `AuthorizationService` to `action === "read"`).

---

## Part B — Additional Product Rules Inferred With Technical Defaults (Requiring Confirmation)

The following product-facing behaviors were implemented with maintainable defaults because existing specifications did not state a single binding rule:

### 8. `INFERRED-01` — Automatic Payment Payer Fallback & Payment Date
- **Current behavior**: When household `autoPaymentEnabled` and expense `autoMarkPaid` are both enabled, `NotificationsAndJobsService.runAutoPaymentJob` records `paymentDate = expense.dueDate` and attributes `payerParticipantId = expense.responsiblePayerId ?? expense.ownerParticipantId`.
- **Example (NOK)**: A `749 kr` internet bill due `2026-12-27` has `autoMarkPaid = true` and no `responsiblePayerId`. The job runs on `2026-12-28` and records `749 kr` paid on `2026-12-27` by the bill's creator.
- **Alternatives**:
  1. **(Current / Recommended)**: Fall back to `ownerParticipantId` and use `expense.dueDate` as `paymentDate` (clearly flagged `isAutoMarked: true`).
  2. Require explicit `responsiblePayerId` on any expense with `autoMarkPaid = true` (reject creation/toggle otherwise).
- **Implementation impact**: Alt 1 = none; Alt 2 = add DTO/service validation when `autoMarkPaid = true`.

### 9. `INFERRED-02` — Salary Change Effect on Already-Paid Expenses in the Open Month
- **Current behavior**: `FR-012` specifies that salary changes update the open month only (closed months keep snapshots). Currently, recording a new `SalaryVersion` updates future calculations but does **not** automatically rewrite `ExpenseAllocation` rows on existing open-month bills (flagged as `DEF-005` during QA-01).
- **Example (NOK)**: Emma pays the `18 900 kr` mortgage on Dec 15 under an `INCOME` rule (`55.4% / 44.6%`). On Dec 20 she records a raise effective Dec 1 (`58.0% / 42.0%`).
- **Alternatives**:
  1. **(Recommended)**: Recalculate **all** non-cancelled expenses in the active `OPEN` period (both paid and unpaid) using `INCOME` rules, because the open month is not yet settled/closed and group reconciliation uses the active month's agreed salary basis.
  2. Recalculate **unpaid** open-period expenses only; leave already-paid open-period expenses frozen at their shares when paid (paralleling `FR-022` for template price changes).
- **Implementation impact**: **Yes** — both alternatives require adding open-period allocation recalculation inside `SalariesService.addSalaryVersion`.

### 10. `INFERRED-03` — Refinancing Old-Loan Closure & Interim Double-Count Window
- **Current behavior**: `POST /api/v1/loans/refinance` creates the new independent `REFINANCED` loan and leaves old loans `ACTIVE` with a reminder to manually close them (`POST /api/v1/loans/:id/close`) per `FR-053`. Until closed, dashboard `totalDebtMinor` sums both old and new loans.
- **Example (NOK)**: Replacing a `2 000 000 kr` mortgage + `200 000 kr` car loan with a new `2 210 000 kr` refinanced loan temporarily displays `4 410 000 kr` total debt until the two old loans are closed.
- **Alternatives**:
  1. **(Recommended)**: Keep manual closure as the default (`closeOldLoans: false`), **and** support an explicit opt-in `closeOldLoans: true` confirmation flag that atomically marks referenced old loans `status = "REFINANCED"` (retaining full history) in the same transaction; also expose a dashboard warning if a `RefinancingRecord` references still-`ACTIVE` old loans.
  2. Always keep manual closure separate (current behavior) with no automatic close option.
- **Implementation impact**: Alt 1 = minor update to `LoansService.executeRefinance` + dashboard warning; Alt 2 = none.

### 11. `INFERRED-04` — Overpayment Treatment in Group `unmatchedFundingMinor`
- **Current behavior**: If a `10 000 kr` bill is accidentally overpaid (`11 000 kr` recorded), allocations stay on `10 000 kr`, `overpaidMinor = 1 000 kr` is flagged, and `computeGroupPeriodReconciliation` compares raw `totalExpensesPaidMinor (11 000 kr)` against contributions (`10 000 kr`), showing `1 000 kr` unmatched funding.
- **Alternatives**:
  1. **(Current / Recommended)**: Compare actual cash paid (`11 000 kr`) against contributions so the `1 000 kr` cash outflow discrepancy is visibly flagged until the overpayment is reversed or funded.
  2. Cap `totalExpensesPaidMinor` per expense at `finalAmountMinor` (`10 000 kr`) and surface `totalOverpaidMinor` separately.
- **Implementation impact**: Alt 1 = none; Alt 2 = minor update in `PaymentsService.computeGroupReconciliationInternal`.

### 12. `INFERRED-05` — Central Audit Visibility of Other Users' Private Events
- **Current behavior**: `FR-006` prohibits default admin private access, and `FR-063` provides a central History view. During QA-01 we identified `DEF-003` (audit endpoint needed stricter private-scope filtering).
- **Example (NOK)**: Jon updates his private salary from `580 000 kr` to `620 000 kr` or records a private loan repayment of `5 000 kr`.
- **Alternatives**:
  1. **(Recommended)**: Completely hide other users' private-module and private-group audit entries from both ordinary members and Administrators unless the viewer is the owner or holds active `TemporaryAdminAccess` (or explicit grant).
  2. Show redacted placeholder rows to Administrators (e.g., `"Private record updated — hidden"` without amounts or subjects).
- **Implementation impact**: Alt 1 will be enforced as part of `DEF-003` hardening unless owner prefers Alt 2.

### 13. `INFERRED-06` — Subscription Alert Triggers & Alert Recipients
- **Current behavior**: Background job notifies **all active members** of the linked expense group `5` days before bill due date and `14` days before `nextRenewalDate` (zero monetary amounts in payload).
- **Example (NOK)**: Shared *Stream+* subscription (`179 kr/mo`) has `bindingEndDate = 2027-03-01`, `cancellationDeadline = 2027-02-01`, `nextRenewalDate = 2027-03-01`. Currently only `nextRenewalDate` triggers an alert.
- **Alternatives**:
  1. **(Recommended)**: Also trigger alerts before `cancellationDeadline` (using `subscriptionLeadDays`) and notify all active group members (or only `responsiblePayerId` if user prefers).
  2. Keep alerts on `nextRenewalDate` only (current behavior).
- **Implementation impact**: Alt 1 = minor addition in `NotificationsAndJobsService.runAlertsJob`; Alt 2 = none.

### 14. `INFERRED-07` — Default Account Lockout & Password Strength Policy
- **Current behavior**: Minimum password length `10` characters (max `128`, non-whitespace); `5` consecutive failed login attempts trigger a `15`-minute account lockout; re-authentication window defaults to `10` minutes (configurable in household settings).
- **Alternatives**:
  1. **(Current / Recommended)**: Keep 10-char minimum (NIST SP 800-63B aligned, no arbitrary symbol rules) and 5-attempt / 15-min lockout (also covering failed TOTP attempts).
  2. Make lockout threshold & duration configurable in `HouseholdSettings` (admin UI).
- **Implementation impact**: Alt 1 = none (plus TOTP lockout fix `DEF-010`); Alt 2 = add 2 columns to `HouseholdSettings`.
