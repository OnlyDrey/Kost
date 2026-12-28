# Financial Calculations & Precision Specification (Backend)

## 1. Monetary Representation & Precision

- **Database storage**: 64-bit signed integer minor units (`BigInt` in Prisma → SQLite `INTEGER` / PostgreSQL `BIGINT`). Example: `1250.50 kr` = `125050n`. Avoids both IEEE 754 binary floating-point errors and 32-bit signed integer overflow on multi-million mortgages.
- **API wire format**: Signed integer minor-unit decimal strings (e.g. `"125050"`, `"-5000"`). All responses pass through `BigIntSerializationInterceptor`.
- **Percentages & interest rates**: Integer basis points (`bps`) where `10000 = 100.00%`, `510 = 5.10%`.
- **Intermediate math**: `decimal.js` configured to `precision: 28`, `ROUND_HALF_UP`, rounding strictly at domain boundaries.
- **Currency display symbol**: Household setting (`kr`, `€`, `$`, `£`) affects presentation only and **never** converts or reinterprets persisted numeric values.

## 2. Dates, Time Zones & Recurrence

- **Event / audit timestamps**: UTC ISO-8601 (`DateTime`).
- **Calendar dates** (due dates, payment dates, effective dates): Date-only ISO strings (`YYYY-MM-DD`).
- **Financial periods**: 7-character `YYYY-MM` keys derived strictly from expense due date (`dueDate.slice(0, 7)`).
- **Household time zone**: Validated IANA time zone (default `Europe/Oslo`) governs "today" for overdue/job evaluation.
- **Recurrence**: Supports `DAY`, `WEEK`, `MONTH`, `YEAR` with arbitrary integer intervals (`1..365`), start date, optional end date, optional max occurrence count, and preserved calendar anchor day (`Jan 31 → Feb 28/29 → Mar 31`). Unique `occurrence_key = "<templateId>:<dueDate>"` enforces idempotent generation; monthly and yearly templates count as billed when any key for that month exists.

## 3. Allocation Engine & Invariants (`src/domain/allocation.ts`)

- **Precedence**: Explicit expense/loan rule → Category default rule (skipped when `categoryId === null`) → Financial group default rule.
- **Methods**: `EQUAL`, `INCOME`, `PERCENT`, `FIXED`, `SINGLE`, `WEIGHT`, `FIXED_PLUS_REMAINDER`, `COMBINED`.
- **Rounding & tie-breaking**: Exact proportional shares computed in 28-digit decimal; floored to minor units; remaining minor units distributed 1 each by descending fractional remainder with ascending `participantId` tie-breaking.
- **Invariant**: `sum(shareMinor) === totalMinor` strictly asserted after every calculation (including negative reversals).
- **No silent fallback**: Missing or zero income in `INCOME` mode, percentages `!== 10000 bps`, fixed sum mismatch/overflow, or zero weights return explicit `400`/`422` errors requiring explicit manual resolution.
- **Salary privacy**: Allocation responses include `shareMinor`, `sharePercentBps`, and `indirectSalaryInferenceNotice` without ever returning private gross salary amounts.

## 4. Loans, Amortization & Refinancing (`src/domain/loans.ts`)

- **Models**: `ANNUITY`, `SERIAL`, `INTEREST_FREE`, `INTEREST_ONLY`, `STANDALONE`.
- **Invariants**:
  - Final installment reconciles `closingBalanceMinor` to exactly `0n` for amortizing loans (`sum(principalMinor) === openingPrincipalMinor`).
  - Full payment on a loan-linked installment posts scheduled principal **once** (enforced by unique `loan_principal_events.source_payment_id`).
  - Partial payment on a loan-linked installment requires explicit `loanPrincipalMinor` (`BR-OPEN-03`).
  - Extra repayments create a `LoanPrincipalEvent` (and optional linked expense) and regenerate the schedule (`SHORTEN_TERM` or `ADJUST_PAYMENT`).
  - One service bills (`modules/billing/billing.service.ts`) and one changes schedules (`loan-schedule.service.ts`). Occurrence keys are `loan:<loanId>:<YYYY-MM>` and `<templateId>:<dueDate>`.
  - After every change: `balance = unpaid principal on bills + planned principal − deferred interest still to be added`. `test/loan-lifecycle.spec.ts` checks this after each step of whole loan lives.
  - The payment is kept while the balance is the planned one and the rate is unchanged. It is worked out again over the remaining months after a rate change, added interest or an unplanned balance; with `SHORTEN_TERM` it is kept and the end moves.
  - Refinancing computes weighted ownership percentages across shared + individual old debts + fees (`RESULTING_SPLIT` or `OVERRIDE`) without automatically deleting old loans (`FR-053`).

## 5. Contributions, Settlements & Period Lifecycle

- **Strict separation**: Expense payments, group contributions, funding coverage attributions, and direct peer settlements are distinct entities.
- **No fabricated peer debt**: Simultaneous underfunding by two participants produces individual `groupShortfallMinor` values and `peerDebts: []`. Genuine peer debt arises ONLY from explicit `CoverageAttribution` records minus `CONFIRMED` settlements. A cover also moves the two group balances, and settling beyond the debt gives `settlementCredits`; see [group accounting](group-accounting.md).
- **Paying a closed month's bill** (`PD-17`): the request names the open month (`accountingPeriodKey`). The payment keeps its actual date and its bill; its paid total, any linked contribution and the group's paid figure belong to the named month, and the closed statement is not rewritten. The amount may not exceed what is still owed. Installment principal and status follow the ordinary posting rules. Reversal and correction follow the month the payment was booked in. It takes the same rights as other payments plus `periods:write`, and is refused while an old month is reopened. A settlement still pending at closing is booked in the open month when it is confirmed. Automatic payment never posts into a closed month.
- **Debts stay until settled**: a debt is calculated from every cover, confirmed settlement and settlement correction up to the month shown, so closing a month does not remove it. Closing balances per participant are unaffected.
- **Unmatched funding**: `unmatchedFundingMinor = max(0, totalExpensesPaidMinor - totalContributionsMinor)` is surfaced explicitly (`BR-OPEN-01`).
- **Carry-forward**: Positive contributions extinguish own carried deficit before creating forward credit (`BR-OPEN-02`).
- **Closed-period immutability**: Closing freezes allocations and appends an immutable `PeriodRevision` JSON snapshot; post-close corrections append traceable `PeriodCorrection` deltas to the active period; admin-only re-authenticated reopen temporarily sets the current active period to `FROZEN` and restores it upon re-closing.
