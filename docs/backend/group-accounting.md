# Group accounting: balances, covers, debts and credits

How Kost decides who owes what in a shared group. The rules are implemented once, in `computeGroupPeriodReconciliation` (`app/apps/api/src/domain/expenses-and-settlements.ts`), and checked with these same examples in `app/apps/api/test/group-accounting.spec.ts`. All figures are invented.

## Three different things

| Term | Meaning | Between |
|---|---|---|
| Group balance | What a person has put into the group compared with their share of the bills | A person and the group |
| Debt | What a person owes another because of a cover | Two people |
| Credit | What a person has paid another beyond the debt | Two people |

A person's group balance for a month:

```text
closing = opening + contributions + adjustments + covers received − covers given − share − corrections
```

The opening balance is the closing balance of the month before. A negative balance is a shortfall, and the recommended contribution is exactly that shortfall.

## Rules that always hold

1. **A cover is counted once.** It moves the amount between two group balances when it is recorded, and creates a debt of the same size between the two people. The group no longer asks for it.
2. **The group's total does not change.** Covers and settlements leave the sum of all balances as it was.
3. **A settlement never changes a group balance.** It only reduces the debt between two people.
4. **Debt and credit are separate.** A settlement beyond the debt leaves the debt at zero and gives the payer a credit. A debt never becomes negative.
5. **A credit belongs to one pair in one group.** The next cover between the same two people in that group uses it first. Private debts and other groups are not touched.
6. **Shortfall alone is not a debt.** If two people have both paid too little, they owe the group, not each other.
7. **Closed statements are not rewritten.** Whatever happens later is booked in the open month.

## Examples

### Cover and repayment

A bill of 1,000 is shared equally by A and B. A contributes 1,000 and covers 500 for B.

| Step | A's balance | B's balance | B owes A |
|---|---:|---:|---:|
| Before the cover | +500 | −500 | 0 |
| Cover of 500 recorded | 0 | 0 | 500 |
| B repays 200 | 0 | 0 | 300 |
| B repays 300 | 0 | 0 | 0 |
| Next month opens | 0 | 0 | 0 |

### Paying too much

B owes A 1,000 and pays 1,200.

| Step | B owes A | B's credit with A |
|---|---:|---:|
| Before | 1,000 | 0 |
| B pays 1,200 | 0 | 200 |
| A covers 150 for B | 0 | 50 |
| A covers 300 for B | 250 | 0 |

If A pays the 200 back instead, that is a settlement from A to B, and the credit is gone.

### Taking something back

- **A cover** is taken back when both people in it have confirmed ([below](#taking-back-a-cover)). It gets an opposite cover in the open month: the amount returns to the two group balances and the debt disappears. If B had already repaid it, B has a credit with A.
- **A settlement** is corrected in amount, down to zero. If 1,200 is corrected to 900, B owes 100 again and has no credit.
- **A contribution** is taken back while its month is open. A contribution that belongs to a payment follows that payment. After the month is closed, the balance is corrected with an adjustment.

### A cover recorded by somebody else

When neither of the two people records it, the cover is a proposal (`PD-IPA-09`). So is a cover that one of the two records while there is a debt the other way between them, because it would undo that debt without the other's word (`PD-IPA-16`). The debt counts whether it lies in the month of the cover or in a later one: a cover in a reopened month carries into the months after it. A proposal is kept apart from the covers, so no balance, debt, credit, suggestion or statement counts it.

| Step | A's balance | B's balance | B owes A |
|---|---:|---:|---:|
| Before | +500 | −500 | 0 |
| C proposes that A covers 500 for B | +500 | −500 | 0 |
| A confirms | +500 | −500 | 0 |
| B confirms too, and the cover is recorded | 0 | 0 | 500 |

- Each person answers for themselves, in any order. Whoever proposes and is one of the two has answered for themselves. Neither the proposer nor an administrator can answer for somebody else. Somebody who cannot sign in, or may only read, cannot be part of a proposal; the other person then records the cover, unless there is a debt the other way.
- Either of the two can reject it. The proposer or an administrator can withdraw it.
- A change of person, amount, month, bill or reason needs both answers again. So does a change of the bill it is about: its amount, the share that is covered, or that it was cancelled. For a cover that would reduce a debt the other way, so does any change in that debt, in any of the months.
- The second answer checks everything once more: both people's access, the proposer's access, the month and the bill. The cover is recorded once, however many times or at the same time the answers arrive.
- If the month closes first, nothing is recorded in it. The proposer moves the proposal to the open month, both answer again, and the original month stays visible. Closing a month warns about proposals that wait.
- Once recorded it is a cover like any other: it can be repaid, and taken back when both confirm.

### Taking back a cover

A cover stands until both people in it have confirmed that it is taken back (`PD-IPA-16`). Anyone who may record contributions in the group can propose it, with a reason. B owes A 500 after A's cover for B, and has repaid 200:

| Step | A's balance | B's balance | B owes A | B's credit with A |
|---|---:|---:|---:|---:|
| Before | 0 | 0 | 300 | 0 |
| C proposes to take the cover back | 0 | 0 | 300 | 0 |
| A confirms | 0 | 0 | 300 | 0 |
| B confirms too, and the reversal is recorded | +500 | −500 | 0 | 200 |

Both see the original cover, what they owe each other before and after, and who has yet to answer.

| Shown as | Meaning |
|---|---|
| Reversal requested | Proposed; nobody has answered |
| Awaiting participant confirmations | One of the two has confirmed |
| Approved and posted | Both have confirmed, and the opposite cover is in the open month |
| Rejected | One of the two said no; the cover stands |
| Cancelled | Withdrawn by the proposer or an administrator; the cover stands |
| No longer valid | It can no longer be posted: the cover is already taken back, or somebody involved lost access |

- **Whole or not at all.** Only the month and the reason of the proposal can change, and that needs both answers again.
- **Checked again at the second answer:** the cover, both people's access, the proposer's access, the month, and what the two owe each other. If a repayment, cover or correction between them came in between, the answers are cleared and both see the new effect first.
- **A repayment that waits for its receiver** must be confirmed or rejected first, because it rests on the debt.
- **What was already repaid** is not reversed. It becomes a credit, as for any payment beyond the debt.
- **A closed month keeps its statement.** The reversal is recorded in the open month. If the original month is closed, proposing it also needs the right to change periods. Nothing can be proposed or confirmed while a closed month is reopened.
- **It happens once.** The reversal's identity follows from the cover, so repeated or simultaneous answers record one.
- **Without both, not at all.** If one of the two cannot sign in or has left the group, the cover cannot be taken back. An administrator cannot answer for them. That includes a cover that one of the two recorded alone by mistake: the other has to agree that it goes.
- **Other ways are closed.** A cover cannot be edited or deleted, and an opposite cover between the two becomes a proposal. Two records are not reversals and stay available: an adjustment changes one person's group balance, with a reason in the history, and leaves the debt; a settlement is confirmed by its receiver, or, if the receiver has no active login, by an administrator or group manager who gives a reason. Whoever paid never confirms it or changes its confirmed amount for the receiver, whatever their role and whether or not the receiver can sign in. Without anybody else to confirm, it waits.

### Both have paid too little

A and B each owe the group 500. Both have a shortfall of 500, and neither owes the other.

## Months closed by earlier versions

Earlier versions created the debt but did not move the group balances, so a repaid cover was demanded again. The statements of those months stay as they were closed. The open month does not change by itself either.

Kost lists such covers as earlier records to review. When a person approves one, two balance adjustments are booked in the open month, and the cover is not listed again. If the latest closed month is reopened and closed, its covers are handled by the current rules, without counting an approved one twice.

## Which month can be reopened

Only the latest closed month (`PD-IPA-02`). The open month waits, read-only, and gets its opening balances from the new statement when the month is closed again. Older months are corrected in the open month. A bill whose correction is already booked in a later month cannot be changed or cancelled while its month is reopened, because the difference would count twice.

## Who can take part

Payers, contributors and both parties of a settlement, cover or adjustment must belong to the group. A former member can settle old debts, but cannot pay bills or contribute with a date after leaving.

### Corrections of a closed month

A correction can only be put on people whom the records connect to it. Being in the household, or a member of the group today, is not enough. The connection is found in this order and stored with the correction and in the history:

| Stored as | The person |
|---|---|
| `RECORD` | is in the record that is corrected: a share, a payment, the contribution, or either side of the settlement |
| `MONTH` | had a share, payment, contribution, cover or adjustment in the group that month |
| `MEMBER` | was a member at some time while the month was open, according to the history |

- A former member can therefore be part of a correction, and somebody who came after the month was closed cannot. A settlement that month gives no part in the month's bills.
- If one person has no such connection, the whole correction is refused.
- If the history cannot tell who was a member, Kost does not guess. An adjustment in the open month, with a reason, is then the way to correct a balance.
- When the shares of a bill that was left out are stated by a person in the record review, the same people are offered. There the person's own decision settles what the history cannot tell, and the bill is marked as decided by hand.
- A correction made earlier can always be taken back, whoever it was for.
