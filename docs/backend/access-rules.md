# Access rules

Who may read and change what. The server enforces every rule here; the screens only hide what would be refused. Decisions: PD-07 and PD-IPA-17 to 21 (private data), PD-12 (audit).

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

"Own groups" are groups where the person is an active member, including their private group. An administrator does **not** see anyone's private data by being an administrator, also not that of somebody without an account.

## Ways to open more

| Way | Who gives it | What it opens | Ends |
|---|---|---|---|
| Grant in a shared group | an administrator, or that group's manager | one named area (read or write) in that group | on expiry, or when the giver or an administrator removes it |
| Grant in one's own private group | the owner | reading one named area of it | on expiry, when the owner removes it, or when the owner's account is deactivated |
| Household-wide grant | an administrator | participants, registers or months | on expiry or removal |
| Private share (PD-07) | the owner | **reading** a salary, card, private debt or private group | on expiry, when the owner removes it, or [when the owner's account is deactivated](#when-an-account-is-closed) |
| [Temporary access](#temporary-access) | the person themselves, when an administrator asks. For somebody who has **never** had an account: an administrator, with a reason | the named areas of one person's private data, for reading, or for reading and changing | after the set time, when the person or an administrator ends it, or when an account changes |
| Access request | the requester asks; someone else with authority over the group decides | the same as a grant from the person who decides | as a grant |

Rules for all of them:

- Nobody gives access to themselves or approves their own request.
- A grant names one area. Grants for all areas or all actions are refused.
- A grant never opens private data. Only the owner's share or temporary access does, and that is checked again on every read. Grants left from earlier versions that break this rule have no effect.
- A denial limited to a group counts only in that group. An administrator cannot be locked out by a denial.
- Changing roles, giving or removing a grant, sharing private data, deciding a request, and asking for, taking or answering temporary access all need a renewed sign-in.
- The affected person sees temporary access and access changes in their security events.
- Whoever asks for access never approves it. The two **people** are compared, not the two accounts, and they are read when it is approved. Nothing is approved when it is not certain who one of them is. A person has one account, and the database refuses a second.

## Temporary access

An administrator can ask to see, or to see and change, one person's private finances for 5 minutes to 4 hours. Who opens them depends on that person's account, read each time (`PD-IPA-17` to `PD-IPA-21`):

| The person | Who can open | Otherwise |
|---|---|---|
| Has an active account | **Only that person**, for reading and for changing | Nothing opens. No other administrator can approve, however new or old |
| Has a deactivated account, or is archived | Nobody | `ACCESS_OWNER_DEACTIVATED`, until they have the account back and approve themselves |
| Has an account that was never activated | Nobody | `ACCESS_OWNER_NOT_ACTIVATED`, until they activate it and approve themselves |
| Has never had an account | An administrator, at once, with a reason and an end | — |
| Has no account now, and it is not known whether there was one | Nobody | `ACCESS_OWNER_HISTORY_UNKNOWN`. Give them an account; then they decide |

- **What is approved is fixed:** the account that asked, the person, the areas, reading or changing, and the duration. Anything else, also more time, is a new request. Asking again replaces the request that was waiting.
- The time runs from the approval. A request nobody answers lapses after 7 days.
- **It ends** when the time is up; when the person or any administrator ends it; when the person's account is deactivated or the person archived; when the one who asked stops being an administrator; when the person gets an account; and at a restore or the upgrade that brought this rule. It never comes back by itself: a reactivated account starts with nothing open.
- **Whether it counts is judged at every use**, from the approval, the approver and the state of the account at that moment. An approval recorded for anybody but the person counts for nothing. A request already being answered when the access ends can finish; it takes milliseconds.
- **The exception for people without an account** exists because nobody could answer for them, such as a child. It gives no standing right: also setting their salary needs an open access with a reason and an end. It is not for somebody who had an account, however it went away.
- **Whether somebody has had an account** is stored on the person when they are registered and changes once, for good, when an account is made or an invitation accepted, together with ending what was open. It is never worked out from names or addresses. An account cannot be deleted while the person has records, and access counts as a record.
- Everything is in the history and the security events: asked, approved, rejected, opened by exception, ended and why, run out, an account that came, and attempts that were refused. They hold the reason and areas, never amounts. The notice to the person says who asks, and nothing more.

A person's own [private share](#ways-to-open-more) is something else. They chose to show it, for reading only, and can end it at any time.

**What this cannot stop.** Kost cannot tell whether one human controls two accounts. That no longer matters for private finances, since a second administrator cannot approve. It does matter who receives the activation link of a new account, because that person answers for it. Whoever runs the server can read and change everything, also who approved what ([administrator and server operator](security-and-threat-model.md#administrator-and-server-operator)).

## When an account is closed

Deactivating an account, archiving its person or deleting it ends, in the same transaction (`PD-IPA-20`, `PD-IPA-27`):

- all temporary access to its owner's private finances;
- every private share its owner has given: salary, cards, private debts, private history and private groups, also through a grant in the private group;
- requests that only the owner could have answered.

The records stay in the history as ended, with the reason. Nothing comes back with the account: after a reactivation, also one with the server command, the owner shares anew. While an account is not in use, its shares count for nothing, whatever the database says. That also covers shares left open by earlier versions.

Memberships of shared groups, shares of bills, debts and grants in shared groups are ordinary records and are not touched.

## Exports, reports and search

An export is another way of reading, with the same rules (`PD-IPA-25`). There is no wider export for administrators.

| Way out | Takes | Holds |
|---|---|---|
| Data export, `GET /data/export` | the right to export data | each kind of record (groups, bills, templates, loans, registers) only when the person may read that kind, and only from groups they may read it in. A group whose export is refused is left out |
| Report file, `GET /reports/export.csv` | the right to export reports | bills in the groups the person may both export reports from and read bills in |
| Search and forecasts | sign-in; for forecasts the right to read reports or loans | the kinds and groups the person may read |

- Rights are read when the export is made. Temporary access counts for the areas it names and only until it ends; for the report file it must cover both reports and bills, and allow changes, since that file was never part of access for reading.
- Records are never handed out with a field missing. Where a field is refused, the record is.
- Salaries, cards and private debts are in no export.
- An export is made for the one who asks and is not kept on the server. A file that has been downloaded cannot be called back.
- `cli:backup` and other server commands are not exports. They are for [whoever runs the server](security-and-threat-model.md#administrator-and-server-operator).

## Backups

A backup holds the whole household, so an administrator cannot get one they can read out of Kost (`PD-IPA-22` to `PD-IPA-24`): only files that a key of the server has sealed are handed out ([what can be downloaded](../deployment/backup-and-restore.md#what-can-be-downloaded-implemented-behaviour)). A restore cannot bring back access that has ended ([access and restores](../deployment/backup-and-restore.md#access-and-restores)).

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

- [export-privacy.spec.ts](../../app/apps/api/test/export-privacy.spec.ts) covers every export, report and search for each kind of reader; [private-share-lifecycle.spec.ts](../../app/apps/api/test/private-share-lifecycle.spec.ts) what ends with an account; [backup-privacy.spec.ts](../../app/apps/api/test/backup-privacy.spec.ts) what can be downloaded; [restore-access-rights.spec.ts](../../app/apps/api/test/restore-access-rights.spec.ts) what a restore cannot bring back; [activation-links.spec.ts](../../app/apps/api/test/activation-links.spec.ts) activation links.
- [access-misuse.spec.ts](../../app/apps/api/test/access-misuse.spec.ts) tries every shape of grant, request, role and correction as each role, including grants left by earlier versions.
- [temporary-access-policy.spec.ts](../../app/apps/api/test/temporary-access-policy.spec.ts) covers temporary access for each kind of account, changes of accounts, and approval or access at the same moment as such a change. [temporary-access-migration.spec.ts](../../app/apps/api/test/temporary-access-migration.spec.ts) covers what the upgrade ends and whom it treats as never having had an account; [access-self-approval.spec.ts](../../app/apps/api/test/access-self-approval.spec.ts) covers approving one's own request.
- [allocation-permission.spec.ts](../../app/apps/api/test/allocation-permission.spec.ts) covers who may change allocation rules, and the ways around it.
- [household-authz.spec.ts](../../app/apps/api/test/household-authz.spec.ts), [period-privacy.spec.ts](../../app/apps/api/test/period-privacy.spec.ts) and [security-and-auth-hardening.spec.ts](../../app/apps/api/test/security-and-auth-hardening.spec.ts) cover ordinary use, private groups and temporary access.
- [route-inventory.spec.ts](../../app/apps/api/test/route-inventory.spec.ts) fails when a new route has no access rule.
- [correction-shares.spec.ts](../../app/apps/api/test/correction-shares.spec.ts) covers corrections for 3, 6 and 7 participants.
