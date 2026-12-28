# Financial verification of a database copy

`cli:verify-db --financial` compares the records of a Kost database with each other and with the approved rules. It opens the file read-only, repairs nothing, and prints counts only. How to make a safe copy and run it is in [the upgrade guide](../deployment/local-upgrade.md#5-check-earlier-bills-and-loans).

**It cannot say that the accounts are right.** It finds records that contradict each other or a rule. An amount that was entered wrongly, a bill that nobody entered, or a change that was made consistently everywhere looks the same as a correct one.

| Group | Meaning | Effect |
|---|---|---|
| `violations` | The records contradict each other or a rule that applied when they were made | `ok` is false and the exit code is 1 |
| `warnings` | Probably wrong, or allowed by an earlier version and refused today | None |
| `review` | The records alone cannot decide | None |

With `--details`, `records` lists the IDs behind each count below. That output is private.

## Covers, repayments, corrections and statements

These were added after the independent verification (IVR-4), in [`record-checks.ts`](../../app/apps/api/src/cli/record-checks.ts). Each has a damaged example in [`verify-records.spec.ts`](../../app/apps/api/test/verify-records.spec.ts).

| Count | Group | What it proves | What it cannot tell |
|---|---|---|---|
| `paidInstallmentsWithoutPayment` | violation | A loan installment is marked paid, but no payment for it exists | Whether the money was paid to the lender |
| `paidInstallmentsUnderpaid` | warning | Less is recorded as paid than the bill says | Whether the bill was raised after it was paid, which earlier versions allowed |
| `coversRecordedForOthers` | violation | A cover was recorded by somebody who is not in it, without both people's answers, after that rule was installed | Who recorded it, if the recorder was changed too |
| `oppositeCoversWithoutConfirmation` | violation | One person recorded a cover that reduced their own debt in its month or a later one, after that rule was installed. Judged by what was recorded before it | The order of two records from the same millisecond |
| `coversNotAsConfirmed` | violation | A cover or reversal has another group, month or bill than both confirmed | Changes made to the proposal as well |
| `recordsOutsideTheirMonth` | violation | A bill, contribution, cover, settlement or adjustment names one month and belongs to another | — |
| `conflictingOpenMonths` | violation | More than one month is open or waiting, or a month waits without an older one being reopened | — |
| `settlementsWithoutApprover` | violation | A repayment counts, but nobody is recorded as having confirmed it | Whether the money was received |
| `settlementsConfirmedByPayer` | warning | Whoever paid also confirmed. Earlier versions allowed it when the receiver could not sign in | Whether the receiver's login was closed for that purpose; the history shows it |
| `correctionsForOutsiders` | warning | A correction that still counts is on somebody who has never been in the group or had a share in it | Whether a member had joined only after the corrected month |
| `closedStatementsDiffer` | violation | A closed month's shares, contributions or balances no longer follow from the records, or its statement cannot be read. Only statements made since covers move the balances | Which of the two was changed |
| `olderStatementsDiffer` | review | The same for the shares in statements from before that | Anything about their balances |

A rule is applied from the time its migration was installed, as the database records it. If that time is missing, the rule is not checked. Balances are not compared for a month when an earlier one was closed again after it; `olderMonthsClosedAgain` names that case. Two people in the register who are one in reality cannot be found by any check.
