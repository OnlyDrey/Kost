# Access rules

Who may read and change what. The server enforces every rule here; the screens only hide what would be refused. Decisions: PD-07 (private data), PD-12 (audit).

## Roles

| Area | Administrator | Group manager | Member | Viewer |
|---|---|---|---|---|
| Expenses, templates, subscriptions, payments, contributions, settlements, loans | read and write in shared groups | read and write in own groups | read and write in own groups | read in own groups |
| Allocation rules of one shared group | read and write | read and write in own groups | read; write with a grant for that group | read in own groups |
| Allocation rules for the whole household, category defaults | read and write | read | read | read |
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
- Whoever asks for access never approves it. The two **people** are compared, not the two accounts, and they are read when it is approved. Nothing is approved when it is not certain who one of them is. A person has one account, and the database refuses a second.
- **What this cannot stop:** an administrator can register a new person, give that person an administrator account and approve with it. To Kost these are two people. It leaves traces (the new person, the account and the approval are all in the history, and the affected person sees the access), but it is not prevented. Whether the affected person's own approval should be needed is [open](../requirements/decision-register.md#open-question-from-the-independent-verification).

## Changing how costs are shared

Belonging to a group does not give the right to change its allocation rules (`PD-IPA-07`). The right comes from:

- the administrator or group manager role, or a role made by an administrator that includes `allocation_rules` / `write`, in the groups the person belongs to;
- a grant to one person in one shared group, given under *Settings > Household and access > Who may change the allocation* and withdrawn in the same place;
- owning a private group.

Rules without a group are used by every group, so only an administrator changes them, or somebody whose role or grant covers the whole household.

The same right is needed for everything that has the same effect: making a rule, adding a version, choosing a group's default rule, and refinancing in a shared group, which makes a rule for the new loan. A category's default rule needs the household-wide right. Rules cannot be deleted; a new version replaces the old from its date, and that date cannot be in a closed month. Each change is in the history with who made it.

Choosing one of the existing rules for a bill, template or loan is part of recording it and needs only the right to record. The rule must belong to the same group or to the whole household.

Nobody can give a grant for something they may not do themselves, also when they manage the group.

## History

An event is shown only when a rule says the reader may see it. Unknown kinds of event are hidden, also from administrators.

- An event about a group is shown to those who can read that group.
- An event about someone's salary, cards or private debts is shown to that person only.
- Household events (settings, users, registers, months) are shown to administrators, and to others where the area is open to them.

## Corrections of closed months

A correction belongs to the group and month of the record it corrects. Naming another group is refused, and so is a record from another month. Without named shares, it follows the shares stored with the original record, to the smallest currency unit.

## Tests

- [access-misuse.spec.ts](../../app/apps/api/test/access-misuse.spec.ts) tries every shape of grant, request, role and correction as each role, including grants left by earlier versions.
- [allocation-permission.spec.ts](../../app/apps/api/test/allocation-permission.spec.ts) covers who may change allocation rules, and the ways around it.
- [household-authz.spec.ts](../../app/apps/api/test/household-authz.spec.ts), [period-privacy.spec.ts](../../app/apps/api/test/period-privacy.spec.ts) and [security-and-auth-hardening.spec.ts](../../app/apps/api/test/security-and-auth-hardening.spec.ts) cover ordinary use, private groups and temporary access.
- [route-inventory.spec.ts](../../app/apps/api/test/route-inventory.spec.ts) fails when a new route has no access rule.
- [correction-shares.spec.ts](../../app/apps/api/test/correction-shares.spec.ts) covers corrections for 3, 6 and 7 participants.
