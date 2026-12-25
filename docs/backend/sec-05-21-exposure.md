# SEC-05-21 — private groups in period history

**Status:** fixed in commit `87e43e2`; [regressions](../../app/apps/api/test/period-privacy.spec.ts). Not released: no version of Kost v3 has been tagged.

## What was wrong

Period responses were built for the whole household and returned unfiltered:

| Request | Who could call it | What it could show from other people's private groups |
| --- | --- | --- |
| `GET /api/v1/periods/{month}/close-checklist` | every role (`periods:read`) | expense names, paid and due amounts, pending settlements with both names, unmatched group funding, missing contributions; open and closed months |
| `GET /api/v1/periods/{month}` | every role | the stored statement of each closed month: per-group totals and balances, and later corrections |
| Close month response | `periods:write`, which members have | the same as the two above |
| `GET /api/v1/periods`, `/periods/active` | every role | record counts only |

The web client used the close checklist in the "close month" dialog, so a member could see these items on screen during ordinary use. It did not display the period statement before the fix.

## When an installation was exposed

All of these must hold:

1. It ran a build of the `v3.0.0` branch that does not contain `87e43e2`.
2. At least two people had a login.
3. Someone had a private group with expenses, settlements or contributions in a month.
4. Another person opened the close-month dialog, or requested one of the responses above, for that month.

A household with one login, or without private groups, was not exposed. The `main` branch does not contain the v3 application.

**It cannot be established from the application whether anyone saw the data.** Reads are not recorded in the audit or security logs. A reverse proxy log, if kept, can show that a period path was requested, but not reliably by whom.

## Recommended owner actions

1. Upgrade every installation to a build containing `87e43e2` before adding logins or private groups, and take a backup first.
2. Check whether the conditions apply. On a **copy** of the database, this prints counts only, no names or amounts:

   ```sql
   SELECT (SELECT COUNT(*) FROM users WHERE is_active = 1) AS active_logins,
          (SELECT COUNT(*) FROM financial_groups WHERE type = 'PRIVATE') AS private_groups,
          (SELECT COUNT(*) FROM period_revisions) AS stored_statements;
   ```

3. If they apply, tell the owners of private groups that other household members may have been able to see item names and amounts from those groups, and for which months the installation ran the earlier build.
4. Nothing needs repair: stored history was always complete and correct, only the responses were unfiltered. Do not edit or delete closed months.
5. The fix is local until the branch is pushed. A remote copy of `v3.0.0` from before `87e43e2` still has the flaw; do not build a deployment from it. Pushing is the owner's decision.

Whether this requires any notification beyond the household is the owner's assessment; Kost is self-hosted and sends nothing to a third party.
