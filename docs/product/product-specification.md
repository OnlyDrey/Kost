# Product specification

## Purpose and boundaries

Kost provides a central household finance workspace: record agreed pay, recurring/one-off bills, allocation rules, payments, loans and contributions; close months with traceable snapshots; see obligations, settlement balances and forecasts. It is not a bank, receipt scanner, transaction categorizer, savings tracker or budgeting app. The monthly workflow should minimize registration after setup.

Primary personas: household member, administrator, read-only viewer, group manager and non-login financial participant. One household per deployment; arbitrary number of participants and financial groups. Private expenses belong to individuals; shared expenses belong to groups. A user sees only effective authorized scope; administration does not imply automatic private access.

## Core workflows

1. First setup: choose language, displayed currency symbol, time zone, household and admin; invite users, create participants and groups, set registers and assignments.
2. Register agreed gross annual/monthly salary, fixed tax estimate, components and history; use gross salary for allocation.
3. Create recurring templates or individual bills and optional invoice lines, assign an economic group, allocation and payment method.
4. Open the active month, generate eligible occurrences once, identify unknown estimates, update actual amounts, register one or more payments and contributions separately.
5. View allocation percentages and each participant's due, actual contributions, opening balance, remaining amount and genuine debt to another participant. Resolve paid/unfunded discrepancies explicitly.
6. Register repayments and settlements; sender-initiated settlements require receiver approval, receiver-initiated entries self-confirm.
7. Close a month manually after a warning checklist; preserve history and report revisions. Admin-only re-open, recorded and re-authenticated.
8. Maintain loans, loan schedules, private debts/receivables, subscriptions and refinanced debt; track forecast obligations and actual balances.
9. Filter/search reports, export permitted information and manage personal presentation preferences.

## Scope of release 3.0.0

All approved functionality in the functional requirements, updated for rounds 8A–8G; not an MVP with core business areas omitted. Frontend-first delivery is a development phase, not a stable release. No bank integrations, bank account registry, real receipt upload, actual transaction categorization, independent budget, savings goals/assets, or speculative loan/salary simulations. Estimates and debt projections remain required. Own-format imports and full backups only. Historical Excel remains reference; no import is planned.

Product UI: Norwegian Bokmål and English; personal accent selection, light/dark/system, mobile-first workflows, desktop, browser and installable PWA. A single household chooses a displayed currency symbol (kr, €, $, £); no exchange rates or conversion. Display changes do not reinterpret historical stored numeric amounts.

## Success

A household can open, register, review and close a month; contributions and actual expense payments are distinct, allocations reconcile to the last minor unit, shared debts are never fabricated merely from missing contributions, and historical values stay reproducible. The UI feels focused rather than accounting-heavy. Production quality and security acceptance are mandatory before stable release.
