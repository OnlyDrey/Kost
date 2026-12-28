# Economic business rules

This document defines invariant requirements, not a validated production financial engine. See open decisions before implementing complex cases.

## Money, dates and history

Persist amounts as integers in minor units (e.g. 125050 for 1250.50). Use high-precision decimal calculation (not binary floating point); round only at domain boundaries. For allocation compute exact shares, floor absolute minor-unit values, allocate remaining minor units by descending remainder using a stable ID for ties; preserve signed total on reversals. Sum equals expense amount exactly. API representation should support precision beyond JS safe integer (decimal string candidate; see API specification). Never conflate unknown amount (null + explicit state) with confirmed zero. A zero bill requires no actual payment. Negative corrections are separate auditable events, not silent mutation.

UTC instants for audit and events; date-only ISO YYYY-MM-DD for due/payment and effective dates; period key YYYY-MM. Household time zone governs dates and scheduling, locale only presentation. Due date determines expense period, payment date is actual. Recurrence uses start anchor and interval in days/weeks/months/years; e.g. monthly Jan 31 → Feb 28/29 → Mar 31, not Mar 28. Pauses/end dates/number of payments stop future generation, do not cancel existing expenses. Generation is unique by template and occurrence identity; repeated opens and missed jobs are idempotent.

Historical data preserve static name, values, allocations, period context, salary basis and rule version alongside references. Snapshots and/audit are not directly edited. Correct via recorded actions; retain revised versions. Closed month never recomputes in place unless authorized re-open creates a new snapshot version.

## Income and allocation

One individual employment and one agreed gross salary basis per participant. Annual/monthly input normalizes to gross annual, fixed tax percent and named recurring components with explicit per-component tax treatment (`PRE_TAX` or `POST_TAX`, default `POST_TAX`, `PD-04`) support expected net. Actual net payout editable separately without itemized payslip. New salary date, reason, old/new gross and automatic percent change. No holiday pay or half-tax special logic. First recorded salary applies backward before its date (unless explicitly corrected); history/snapshots immutable. Expired employment (`activeTo` before calculation date) blocks new income-dependent allocations (`SALARY_EMPLOYMENT_EXPIRED`) until resolved via updated employment dates, a new effective salary version, explicit basis confirmation, or an alternative allocation rule (`PD-04`), without affecting finalized closed periods. When an effective salary change affects an open period, recalculate all eligible income-dependent allocations in that period — **including fully or partially paid expenses and income-allocated loan installments** — recording auditable allocation revisions while keeping all actual payment records, contributions, settlements, and closed-period snapshots strictly untouched (`PD-09`, superseding earlier open-month paid-allocation lock). Missing/invalid basis blocks dynamic allocation — allow explicit manual rule choice. Display only percentages and attributable amounts to group members without salary permission; disclose indirect inference.

Priority: explicit expense/loan rule > category > group default. Category is optional on expenses, recurring templates and subscriptions; skip the category rule when absent. Uncategorized expenses remain in totals and category reports. Support equal splits, gross-income proportions, manual percentages, fixed amounts, fully assigned one participant, weighted, fixed + dynamic rest, combinations. Validate completeness/eligibility and sum; no automatic fallback. More than two people. Separate loan rest-debt rule and installment rule. Rules versioned with effective dates; date and actor logged. Changing a shared rule needs a permission given for the group or the household (`PD-IPA-07`), and a new version cannot start in a closed month. Recalculate unpaid generated expense after template price change in open month and future; keep paid occurrence amounts until intentional edit. Manual expense amount change even on paid bill retains actual payment records and recomputes status.

## Expense status / payment

Expense one total with optional invoice lines auto-summing. Fixed/variable recurring, subscription, one-off or loan-generated. Variable unknown uses user-entered explicit estimate for forecast and allocation (marked estimated); replace with actual on confirmation. Mark expected/planned/canceled/awaiting actual appropriately. Payment status derived from known amount and valid payment totals: unpaid, partial, paid, overpaid separately indicated, overdue conditional on due date and incomplete; do not make canceled/zero/unknown bill falsely overdue or paid. Record multiple payments, actual date, payer and amount; reverse invalid payment with actor/date/reason and no destructive overwrite. Preserve payments if amount changes. Auto-mark payment at due date only when configured, a confirmed amount exists, and an explicit, active, group-authorized responsible payer is configured (`PD-08` — never fall back to owner/creator/admin; surface structured warnings if the payer becomes invalid); missed auto registration with late confirmed amount needs manual confirmation. No bank verification; label automatic payments as user-defined assumption.

## Contributions and settlement

[Group accounting](../backend/group-accounting.md) states the rules for balances, covers, debts and credits with worked examples (`PD-IPA-03`, `PD-IPA-06`). In short: a cover moves the amount between the two group balances when it is recorded, or, if somebody else recorded it, when both people have confirmed it (`PD-IPA-09`); a settlement only changes the debt between two people, and what is paid beyond the debt is the payer's credit.

No bank account register. Contributions are independent actual registrations (group, participant, amount, date, period), many per month. Paying a bill directly records payment on expense without creating a contribution by default; an explicit opt-in (`creditAsContribution: true`, `PD-01`) with explicit payer and dual authorization atomically creates a persistently linked contribution that is also reversed if the payment is reversed, preventing duplicate credit. Contribution tracks whether participant has funded the economic share, not a bank balance. Keep **group shortfall** and **peer settlement debt** distinct; both participants can have missing contributions but they cannot both owe each other for the same obligation. Peer debits and credits match to last minor unit; only recognize confirmed coverage for another, not theoretical shortage. Coverage recorded by somebody else, and every reversal of coverage, takes effect only when both people it concerns have confirmed (`PD-IPA-09`, `PD-IPA-16`; [group accounting](../backend/group-accounting.md#taking-back-a-cover)). For multiple participants represent directional obligations and linked allocation/coverage. Unmatched group funding is calculated from raw actual payment totals (uncapped at expense obligation, `PD-11`), with overpayments reported separately; if payments exceed contributions, display unresolved difference and allow recording who covered it; no fabricated creditor. If all contributions inadequate, show each missing amount. Group-first carry-forward priority (`PD-02`): extinguish own carried personal deficit first, cover current period share, and preserve remaining surplus as individual credit; when individual credit and outstanding peer debt coexist, surface a non-mutating informational settlement suggestion (`suggestedAmount <= min(credit, peerDebt)`) without auto-creating settlements or reducing credit. Group cash is illustrative recorded funding only, not actual balance. Show prior saldo, new share and recommended contribution separately. No implicit debt created across groups.

Direct settlement: amount/date/from/to/group/description, optional partial settlements; adjustments to both opposing balances, no new expense or salary income. Sender-initiated pending until recipient confirmation; recipient-initiated auto-approved. Non-login recipient: authorized proxy confirmation with reason/audit. Optional approval for other group actions configurable; cannot bypass required settlement receiving-party approval. Manual balance adjustment requires reason, records old/new values. Do not treat pending items as confirmed. Cumulative debt/settlement must not be double-counted with monthly due.

## Month lifecycle

One active open month per household. On open, generate recurring occurrences by due date and relevant anchors; one unique occurrence. Manual close checklist: missing actual amounts, unpaid/partially paid expense, missing contribution, reconciliation discrepancy, pending approvals. Allow closure after warnings and confirmation; preserve unknowns and all bills in original period. Late actual payment/amount correction referencing closed period is recorded as a separate authorized correction preserving original and intermediate closed-period snapshots, attributing the delta via historical allocation context (or explicit authorized shares) and applying it once to active-period financial reconciliation (`PD-06`), with auditable compensating reversals supported. Only an administrator can reopen the latest closed month, after new authentication and with a reason (`PD-IPA-02`); older months are corrected in the open month. While it is open, the current month is read-only; there is never more than one open month. Reports include revision/time and estimate warnings.

Months are opened in order: the next month to open is always the one after the latest, so that no month is left unbilled.

## Billing recurring expenses and loans

- A new template, subscription or loan is billed from the open month, or from a later month the user chooses. A start in the past never bills a closed month; for a loan, the remaining number of installments is counted from the open month (`PD-IPA-04`).
- Every occurrence is billed once. Monthly and yearly templates have one occurrence a month, so a changed due day applies from the next bill. A cancelled bill is not made again.
- Bills are made when a month opens, and at once in the open month when something new could be billed there: a new template, subscription or loan, a resumed template, or a changed loan.
- A changed template amount reaches the open month's unpaid bills that still have the former amount. An amount that somebody has set on the bill stays.
- A subscription price applies to bills due on or after its date, never earlier.
- A bill with money paid on it cannot be cancelled; reverse the payments first.
- A template made from an expense starts in the following month, because the expense is the bill for its own month.

### Renewal reminders

A subscription's renewal date moves on by whole billing intervals once it has passed, so each renewal gives its own reminder. The cancellation deadline belongs to one agreement and is not moved; the user sets the next one.

### Changes to a loan

- What is owed always equals the principal on unpaid bills plus the principal that is still planned. A new schedule continues after the last billed month; it never leaves out a month or starts the term over.
- A rate change or deferral that begins in the open month changes that month's bill while it is unpaid. If the bill is paid, a rate change applies from the next month and the deferral must start later. A bill with the lender's own figures is never changed.
- A rate change takes effect on its date, also when it is recorded in advance. The last month stays unless the user chooses to keep the payment.
- A deferral adds its months at the end. The interest is either billed each month or added to the debt that month.
- An extra repayment is a bill in the open month, shared by the loan's rule. It cannot include principal that is already on an unpaid bill. Cancelling that bill restores the principal and the plan.
- Changing the amount of a loan bill requires the principal, interest and fee. Cancelling an unpaid loan bill spreads its principal over the remaining months.
- A loan ends when nothing is owed, and is active again if a payment is reversed. The lender's balance may also reopen a closed loan. A refinanced loan stays ended.

### Earlier records to review

Earlier versions could leave out a bill, plan a loan wrongly or count a cover twice. Kost lists what it finds for people who may change the group, and never corrects anything by itself (`PD-IPA-05`).

- An item is *confirmed* when the records alone show the mistake. It is *possible* when there may be a good reason, for example a similar bill entered by hand, an edited template or a loan that has ended.
- Every choice is shown first with the figures it leads to. If the records change before the approval, the approval is refused.
- **A missed bill** is recorded in the open month under the key of the month it belongs to, so it cannot be made twice. It is due on the same day of the open month, shared [as its own month would have shared it](#the-shares-of-a-missed-bill), and never marked as paid by itself. If a later loan schedule already includes its principal, the rest of the loan is planned again.
- **A wrong loan plan** is planned again from the first month without a bill. The loan keeps its last month, or returns to the last month it had before it was lengthened by mistake.
- **A cover from before covers moved the balances** becomes two balance adjustments in the open month.
- **Leaving an item as it is** needs a reason, and the item is not listed again. It does not change the balance of a loan; an installment paid outside Kost is registered by reconciling the loan.
- Closed months keep their reports. Every decision is made once, in one transaction, and is kept in the history with who, when and why.

### The shares of a missed bill

A bill left out of a closed month gets the shares it would have had then, not today's (`PD-IPA-10`). Only what was recorded before the month was closed counts:

- the rule chosen on the bill, its category or its group at that time, read back from the history,
- the version of that rule in force on the due date, and the salaries entered by then,
- the people who were members of the group then. A former member gets their share; somebody who joined later does not.

If another bill in the closed month under the same rule was shared differently, the month's own report is trusted and the rule is not.

When the records are silent or disagree, nothing is guessed. The reason is shown, and a person who may change how the group shares its costs states the shares as parts, for example 1 and 1, or 60 and 40. Anybody who is or has been a member can have a part. That happens when:

- no rule applied, or the history does not say which one,
- the members at that time cannot be read back,
- the rule shares by income and a salary was not entered by then,
- the rule or the members changed while the month was open,
- the closed report disagrees.

Before the approval the original month, the open month it is recorded in, the basis (*the rule in force then* or *chosen by hand*) and every person's share are shown. The bill keeps its original month and its basis. A later change of its amount is shared the same way, and salary changes do not reach it. Choosing another rule for it is a new choice by a person.

## Loans and private debt

Loan type/model: mortgage, vehicle, consumer, refinancing, student, credit-card debt, private/rent-free; annuity, serial, interest-free, interest-only/deferral, standalone debt. Separate legal borrower from economic participants. Full schedule principal/interest/fee/remaining amount. Track expected balance from schedule, actual balance from registered actual principal and documented reconciliation. When fully paid generated installment, post actual scheduled principal **once** (never auto-applying overpayment excess to principal; require explicit extra repayment, `PD-03`); for partial payment require explicit actual principal breakdown (`loanPrincipalMinor`) and validate component totals without exceeding payment or scheduled principal. Extra principal is separate expense linked to loan, reduces actual balance and updates plan; allow choose effect on term/payment. Rate change effective date, choose resulting term/payment; deferrals with interest-only or accrued interest. Keep history of terms. Refinancing: new independent loan with manual old-loan closure by default plus explicit opt-in atomic old-loan closure (`closeOldLoans: true`, `PD-10`) preserving full history; when old loans remain active alongside the refinancing loan, surface explicit potential double-counting overlap warnings; record shared/prior personal principal and calculate weighted distribution based on shared allocation and personal principal; fees default to resulting split with explicit override. Do not double count old debt/new debt. Credit card monthly bill one variable expense; carried credit card principal separately managed, avoid recognizing the same balance both as expense and payoff. Private money lent or borrowed (user or external contact), initial and remaining principal, optional planned and irregular actual repayments. Outbound cash may appear as expense; incoming principal reduces receivable, not income/salary. No speculative simulation. Loan forecast full remaining term, expense forecast 12 months default up to 60; label estimates and end commitments.
