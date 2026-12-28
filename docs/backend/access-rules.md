# Access rules

Who may read and change what. The server enforces every rule here; the screens only hide what would be refused. Decisions: PD-07 (private data), PD-12 (audit).

## Roles

| Area | Administrator | Group manager | Member | Viewer |
|---|---|---|---|---|
| Expenses, templates, subscriptions, payments, contributions, settlements, loans, allocation rules | read and write in shared groups | read and write in own groups | read and write in own groups | read in own groups |
| Overview, reports | shared groups | own groups | own groups | own groups |
| Group details and members | read and write in shared groups | read; write in groups they manage | read | read |
| Months: close, reopen, correct | yes; corrections only in groups they can write in | same | same | read |
| Registers | read and write | read and write | read | read |
| Users, roles, household settings, backups | yes | no | no | no |
| Own salary, cards and private debts | read and write | read and write | read and write | read |
| Someone else's salary, cards, private debts and private group | no | no | no | no |
| History (audit) | shared groups, household events and own | own groups and own | own groups and own | own groups and own |

"Own groups" are groups where the person is an active member, including their private group. An administrator does **not** see anyone's private data by being an administrator.

## Ways to open more

| Way | Who gives it | What it opens | Ends |
|---|---|---|---|
| Grant in a shared group | an administrator, or that group's manager | one named area (read or write) in that group | on expiry, or when the giver or an administrator removes it |
| Grant in one's own private group | the owner | reading one named area of it | on expiry, or when the owner removes it |
| Household-wide grant | an administrator | participants, registers or months | on expiry or removal |
| Private share (PD-07) | the owner | **reading** a salary, card, private debt or private group | on expiry, or when the owner removes it |
| Temporary access (PD-07) | an administrator, for themselves, with a reason | reading one person's private data; writing needs approval by someone else | after the set time, or when the person or an administrator ends it |
| Access request | the requester asks; someone else with authority over the group decides | the same as a grant from the person who decides | as a grant |

Rules for all of them:

- Nobody gives access to themselves or approves their own request.
- A grant names one area. Grants for all areas or all actions are refused.
- A grant never opens private data. Only the owner's share or temporary access does, and that is checked again on every read. Grants left from earlier versions that break this rule have no effect.
- A denial limited to a group counts only in that group. An administrator cannot be locked out by a denial.
- Changing roles, giving or removing a grant, sharing private data, deciding a request and taking temporary access all need a renewed sign-in.
- The affected person sees temporary access and access changes in their security events.

## History

An event is shown only when a rule says the reader may see it. Unknown kinds of event are hidden, also from administrators.

- An event about a group is shown to those who can read that group.
- An event about someone's salary, cards or private debts is shown to that person only.
- Household events (settings, users, registers, months) are shown to administrators, and to others where the area is open to them.

## Corrections of closed months

A correction belongs to the group and month of the record it corrects. Naming another group is refused, and so is a record from another month. Without named shares, it follows the shares stored with the original record, to the smallest currency unit.

## Tests

- [access-misuse.spec.ts](../../app/apps/api/test/access-misuse.spec.ts) tries every shape of grant, request, role and correction as each role, including grants left by earlier versions.
- [household-authz.spec.ts](../../app/apps/api/test/household-authz.spec.ts), [period-privacy.spec.ts](../../app/apps/api/test/period-privacy.spec.ts) and [security-and-auth-hardening.spec.ts](../../app/apps/api/test/security-and-auth-hardening.spec.ts) cover ordinary use, private groups and temporary access.
- [route-inventory.spec.ts](../../app/apps/api/test/route-inventory.spec.ts) fails when a new route has no access rule.
- [correction-shares.spec.ts](../../app/apps/api/test/correction-shares.spec.ts) covers corrections for 3, 6 and 7 participants.
