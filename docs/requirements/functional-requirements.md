# Functional requirements

Consolidated from requirement rounds 1–6G, rounds 7A/8A–8G, round 9 and subsequent prototype feedback. Later explicit answers supersede earlier ones. IDs are stable acceptance traceability keys. All listed requirements are target stable scope; backend-only functionality remains unimplemented during frontend development. See [business rules](business-rules.md) and [decision register](decision-register.md) for details.

## Household, user and privacy

| ID | Requirement |
| --- | --- |
| FR-001 | One household per deployment; create any number of participants (with or without login), private ownership and shared economic groups. Users may belong to several groups. Private objects private by default; explicitly share only allowed scope. |
| FR-002 | Local username or email plus password (min 15 chars password-only, min 8 chars with active TOTP, no arbitrary composition rules, upgrade required before disabling TOTP, configurable global lockout bounds — `PD-14`), admin create or one-time manually shareable invitation, optional TOTP and recovery codes. An administrator starts recovery of an account with a one-time code and never sets or sees the password; the owner proves who they are with a two-factor or recovery code, and without either the account cannot be recovered in the application (`PD-IPA-08`, `PD-IPA-15`). Secure CLI admin recovery, no mandatory email/SaaS. No public self-signup. |
| FR-003 | Profile: display name, avatar, email, password, 2FA, theme, language, regional format, notifications, dashboard layout, current sessions; remembered trusted device, configurable duration, revoke sessions, login history. |
| FR-004 | Administrator, Member, Viewer, Group Manager and custom roles. Combine grants except explicit deny wins. Rights per group/user/module/action/object/sensitive field/report/export; immediate enforcement. Default member sees own and explicitly granted groups only. |
| FR-005 | Group membership/access editing, owner-controlled revocable read-only private resource sharing (`PD-07`), access request/approval by admin/authorized manager, optional expiry; display effective permissions and audit. Deactivated/former group member retains read-only access to own historic shares, payments, contributions, and settlements up to membership end date (`validTo`) only; no post-departure or mutating access (`PD-07`). Preserve participant ID and historical names when user no longer has login. |
| FR-006 | Admin no default private access. Re-authenticated reasoned time-limited scoped temporary private access (stated duration, 5 minutes to 4 hours, default READ-only — `PD-07`). The affected person approves both READ and WRITE; only for a person known never to have had an account does an administrator open it, with reason and expiry (`PD-IPA-17` to `PD-IPA-21`). A notification and the access history inform the affected person. Private audit events are strictly hidden from unauthorized admins (`PD-12`). Last administrator protected. Permanent deletion only after re-auth, repeated confirmation and preserved historical values; unused test account deletable, used participants archived. |
| FR-007 | Role matrix, group memberships, effective rights, approval requests, active sessions, permission and security history. Aggregates, reports, search, exports and notifications never leak unauthorized data; disclose that results are visibility-scoped. |

## Income and allocation

| ID | Requirement |
| --- | --- |
| FR-010 | One employment per individual, gross annual or monthly fixed salary, flat tax rate, named fixed additions/deductions with explicit `PRE_TAX`/`POST_TAX` treatment (default `POST_TAX`) including union; expected net and optionally actual net payout; expired employment (`activeTo`) blocks new income-dependent allocations until resolved (`PD-04`). No itemized payslips, holiday pay, half tax or other income sources. |
| FR-011 | Effective-dated salary, tax and component change history (reason, automatic percentage increase, old/new, actor). First salary applies backward before its first date subject to historical corrections. |
| FR-012 | Versioned allocation rules at group default/category/individual expense/loan; priority explicit > category > group. Equal, agreed gross annual-income ratio, manual %, fixed amount, 100% one, weight, fixed + dynamic rest, combined rules; arbitrary participants. Effective salary changes recalculate eligible open-period income-dependent allocations including paid bills while preserving actual payments and recording allocation revisions (`PD-09`); invalid dynamic basis blocks strictly without fallback (`PD-05`). |
| FR-013 | In allocation UI show calculated share percentages and allocated amounts not private gross salary. Disclose indirect inference; group shares visible where authorized. Separate rest-debt and term-payment loan rules. Deterministic cent rounding, sum exact. |

## Expense, recurrence and payment

| ID | Requirement |
| --- | --- |
| FR-020 | Independent expense instances: name/description, amount, unknown/estimate/final, due date, group/private owner, optional category (no category by default), vendor, rule, payment method, responsible payer separate from allocation participants; optional invoice lines sum to one total. |
| FR-021 | Recurring templates for fixed/variable bills, subscriptions and loan-linked terms; independent one-off expenses. Create template from bill; duplicate. Weekly/bi-monthly/quarterly/half-yearly/yearly and arbitrary X days/weeks/months/years. Anchor day, start date, optional end/count, pause/deactivate. Generate once when opening period. |
| FR-022 | Change template amount for open unpaid instance + future; paid existing instance unchanged unless explicitly edited. Preserve already generated instances when paused/stopped. Unknown final with manual expected amount; confirmed zero distinct. |
| FR-023 | Due date determines period; record actual payment date. Payment statuses: unpaid, partial, paid, overdue, awaiting amount, expected, planned, canceled, with overpayment amount display. Allow multiple payers/payments; payment does not silently create contribution, with explicit opt-in linked contribution (`creditAsContribution: true`, atomic creation & reversal — `PD-01`). |
| FR-024 | User-configured auto-mark paid at due date only with confirmed amount and an explicit, active, group-authorized responsible payer (`PD-08`); manual otherwise. If final amount confirmed after due, require explicit manual confirmation. Reversal with history/reason, edit actual bill even paid and recompute status without removing payments. |
| FR-025 | Expense filters/search/sort (due by default), details plus allocations/history/payments; bulk status actions respecting closed period and validation. Quick add, edit, duplicate, create template, date typing or picker. All user-facing calendar dates use dd.MM.yyyy, including typed input; ISO date storage, ISO machine-readable exports and YYYY-MM periods remain unchanged. |

## Subscriptions and registers

| ID | Requirement |
| --- | --- |
| FR-030 | Subscription module linked to expense templates: vendor, name, owner, price history, billing interval, next renewal, binding, cancellation deadline, website, start/end; independent configurable renewal and cancellation deadline alerts with configurable lead times, authorized recipients, and automatic rescheduling on date change (`PD-13`); manual cancel. |
| FR-031 | Shared reusable custom categories, vendors, payment methods, editable description visible only in register, consistent automatic artwork and text presentation. Payment method is presentation metadata only (eFaktura, AvtaleGiro, Vipps, card, bank transfer seed options). |
| FR-032 | Artwork per register item: Auto, searchable Lucide icon, up to two initials, or uploaded optional image. Explicit artwork supports Auto/Transparent/custom background, preset palette, full HEX input and color picker, contrasting generated foreground, proportional image fit and light/dark preview. Automatically resolve a single illustration with the vendor/category/initials fallback defined in the design system; retain object names as text. No separate text/image/both display preference. Edit/remove image, show preview, safe validation. |
| FR-033 | Separate settings register pages with consistent tab navigation, five visible items per page, local live search, matching count and clear, search all records incl. hidden rows; group and user lists share this reusable behavior. |

## Contributions, settlement and month cycle

| ID | Requirement |
| --- | --- |
| FR-040 | Record arbitrary actual contributions per participant/group/period; no bank accounts. Independently record payments on expenses. Show new share, previous balance, paid amount, still missing and recommended contribution; positive excess or negative deficit carries forward. |
| FR-041 | Genuine peer debt only when a participant actually covered another share, not merely both participants underfunding. Indicate missing/unresolved group coverage from raw actual payment totals (`PD-11`) when paid bills and contributions diverge or expense unpaid, allow explicit funding attribution (`PD-01`). Show directional creditor/debtor and amount. Use Oppgjørssaldo / settlement balance; not Mellomværende. |
| FR-042 | Multiple partial direct settlements, date, amount, from/to, group, description; update both balances, no new expense. Sender initiates -> pending receiver confirmation; receiver initiates -> automatically confirmed; authorized proxy with reason for non-login recipient. Group/action approval configurable for other actions. |
| FR-043 | Group-first carry-forward priority (`PD-02`): extinguish own deficit first, cover current share, carry surplus as individual credit; surface non-mutating informational settlement suggestions when individual credit and peer debt coexist. Direct payment/adjustment, reduced/increased next contribution, multi-month repayment plan and reasoned manual balance adjustment. Separate group balances; no duplicate cash credit. |
| FR-044 | One active open month, automatic new template instances, global month YYYY-MM and local override. Previous/next, month/year list; default active. Month workspace tabs overview, expenses, contributions, settlement, including expected/actual income, full bills, status, shares, previous/new balances. |
| FR-045 | Manual close with consolidated warnings for unpaid/missing/unknown bills, missing contributions, pending/discrepant coverage; permit confirmation. Closed period read-only report + immutable original snapshot. Late payments/final amounts recorded as traceable corrections preserving closed snapshots and applying attributed historical shares once to active-period financial reconciliation (`PD-06`), with auditable reversals. Admin-only historical re-open after re-auth, temporarily freeze current active month, audit reason. |

## Debt, credit cards, refinanced and private loans

| ID | Requirement |
| --- | --- |
| FR-050 | Loan types: mortgage, car, consumer, refinanced, student, credit card debt, private/interest-free; annuity, serial, interest free, interest only/deferral, standalone debt. Name/lender, ref, original/current principal, nominal/effective rate, scheduled term amount/fee, due day, start/end/remaining term, borrowers, allocation rules. |
| FR-051 | Full term schedule principal, interest, fees, remaining; automatic monthly expense link, expected balance vs actual principal payments/corrections; full payment posts scheduled term principal once (overpayments never auto-reduce principal — `PD-03`); partial payment requires explicit actual principal with strict component validation. |
| FR-052 | Effective-dated rate and conditions history, separate actual principal correction and manual reconciliation. Extra repayment as linked separate expense with principal reduction and schedule update. Choose shorten term or change payment; defer periods with interest payments or accrued interest; auditable. |
| FR-053 | Refinancing new independent loan, manual old-loan closure by default with explicit potential double-counting overlap warnings plus optional opt-in atomic old-loan closure (`closeOldLoans: true`, `PD-10`) retaining full history. Input shared and individual old debts, calculate new rule or manual rule, finance fees by allocation default override allowed. Prevent double counting. |
| FR-054 | Credit card name/vendor/limit/due/rate/owner/rule; monthly invoice one variable expense, carried debt separate; track repayment without double-counting. |
| FR-055 | Separate private money lent vs borrowed; external counterpart or registered participant, name/purpose, initial/remaining principal, optional agreed schedule, loan and due dates; planned and irregular actual transfers. Outgoing may be expense; incoming reduces receivable, not salary. |
| FR-056 | Forecast debt full remaining schedule; show expected expenses, end dates and debt-free projection, no speculative simulation. General expense forecast default 12 max 60 months with explicit estimated variable values. |

## Dashboard, reports, data and alerts

| ID | Requirement |
| --- | --- |
| FR-060 | Separate personal dashboard and month workspace. Scope tabs/selector personal, household and permitted groups. KPI expected/actual net, total/shares, actual contributions, previous saldo, remaining contribution, total/share debt, unpaid and upcoming; each compact metric links to relevant filtered views. Components visibility/order customizable and reset; graph categories/shares/status/income vs expenses. |
| FR-061 | Reports monthly/yearly, category including uncategorized expenses, allocation per user, contributions, settlement, salary development, debt, subscription. Filter date range, group, participant, category, type, payment state; compare prior month, same last year, year/year or custom. Export CSV, xlsx, PDF, print; save/share report configuration without granting data access. |
| FR-062 | Forecast upcoming expense timeline, end of commitments, monthly table and debt/expense charts; disclose partial/estimate data. Global search limited by authorized access, quick actions, filters, column sort/visibility/order/width/pin and saved table layouts, pagination/virtualization as needed. |
| FR-063 | Central History destination with text, event/object type and actor filters; old/new values, UTC timestamps, stable actor references, reason where applicable for salary, tax, conditions, prices, allocation, expense, contributions/payments, balance, rights and all relevant changes; strict private audit isolation (`PD-12`). Archive over delete; static historical references; no direct history edits. |
| FR-064 | Alerts upcoming due and overdue, fixed configurable lead days; independent configurable subscription renewal and cancellation deadline alerts (`PD-13`), dashboard + in-app notification center, opt-in PWA push per device/type, deep link, no sensitive amounts. No separate security notifications; log security events. |
| FR-065 | Own versioned import/export of financial objects (validated preview/atomic application), complete download backup and restore. No general import or Excel migration, bank integrations, budget module, expense receipt uploads, asset tracking, saving goals or simulations. |

## UI, setup and system

| ID | Requirement |
| --- | --- |
| FR-070 | Responsive desktop sidebar with visible submenu, mobile bottom Home/Month/+ /Expenses/More, expandable submenu (notification dismissal returns to More). Same navigation hierarchy, global period and scope controls with chevrons, search dialog top, quick theme switching. No duplicate scope selector in More. Personal profile shortcut is at the bottom of More and desktop sidebar; Kost logo returns to Home. |
| FR-071 | Global + compact contextual quick menu; concise detail panel or separate complex page/form, mobile full-screen complex or simple bottom sheet. Return to previous view with filters/scroll on save/dismiss. Primary payment first, secondary edit + trailing overflow menu. |
| FR-072 | Separate personal profile entry and appearance settings, household/access, registers, data/system settings. Themes system/light/dark, contrast-tested personal accents, Inter served locally, regional preferences, Norwegian Bokmål/English, household displayed symbol kr/€/USD symbol/£ without conversion. Dedicated D4 branding and original S5 icon. |
| FR-073 | Initial environment technical setup plus web wizard household/admin; tech config env, application config UI; household IANA time zone and currency display symbol (administrator-only; no conversion), backup schedule/retention, log level, jobs schedule, operational failure notification settings. Version check manual install, no auto-update. |
| FR-074 | Docker healthcheck/health endpoint, operational system UI status last backup, background jobs, database, logs, version; backup daily/automatic before migration/critical operation, manual download, retention, password encryption optional, external persistent backup, UI/CLI restore with authentication/maintenance. |

See [acceptance criteria](../testing/acceptance-criteria.md). Additional details and constraints in design, business rules and non-functional requirements.
