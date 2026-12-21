# Logical data model (review draft)

This is a logical relational model for product review, not a Prisma schema or migration. Use snake_case; public UUID IDs; explicit FK constraints, check/unique constraints, enum/domain validation, dates as date-only local strings/dates where supported, timestamps as UTC; minor-unit integers (SQLite 64-bit). One household per installation. Currency symbol preference changes display only. Record version for optimistic locking. Preserve historical references and snapshots; avoid destructive cascades. Final field-level schema, indexes and constraints require backend work package review.

## Entity groups

| Tables | Key fields / relationships |
| --- | --- |
| households, household_settings | household id, name, time_zone, displayed_currency_symbol, operational settings |
| participants, users, user_preferences | participant household id/display name/archive; user link optional unique, username/email/normalized, password hash, active status; locale/language/theme/accent/preferences, dashboard layout, saved filters |
| sessions, invitations, totp_secrets, recovery_codes, security_events | user ref, hashed token/code, created/expiry/revocation, encrypted secret, actor/context; no plaintext reset/password/TOTP in audit |
| roles, permissions, user_roles, role_grants, access_grants, access_requests, temporary_admin_access | scope/type/object/reference/action/field/effect, effective interval, reason, creator/approval, expiry, group reference; deny precedence |
| financial_groups, group_memberships | group household/name/description/type/status/default allocation rule; participant, effective interval, status/role; snapshot static names retained |
| categories, vendors, payment_methods, register_visuals | stable household IDs, name/description/archive, artwork mode (auto/icon/text/image; text stores initials), background color (auto/transparent/#RRGGBB) and image reference; automatic fallback without display preferences; category default rule |
| salary_profiles, salary_versions, salary_components, salary_period_actuals | participant unique employment, agreement gross annual/monthly, normalized gross annual minor units, percent, valid_from, reason, static component rows; month actual net, expected snapshot |
| allocation_rules, allocation_rule_versions, allocation_rule_members | rule name/scope/effective from, method, member participant/weight/percent/fixed amount, remainder method, version |
| periods, period_revisions, period_salary_snapshots, period_share_snapshots | local period key, status, closed_at, closed_by, revision, snapshot metadata, salary/allocations/due/balance snapshots; single active open constraint; append revisions |
| expense_templates, recurrence_rules, template_lines, template_versions | template group/owner, amount state/estimate/actual, rule/nullable category/vendor/method, recurrence anchor/interval/start/end/count/pause, auto-pay flag, history |
| expenses, expense_lines, expense_allocations, expense_payments, payment_reversals | stable occurrence identity (template + occurrence), period by due date, owner/group/nullable category/vendor/method/rule version, final/estimate nullable, lines, participant shares, payer, actual date, reversal link/reason, row version |
| contributions, coverage_attributions, settlements, settlement_approvals, balance_adjustments, repayment_plans | group, participant, period, actual date, amount, counterpart, reason; coverage evidence links not inferred bank transactions; settlement status, sender/receiver, approvals/reversal, resulting ledger-like entries; **open rule validation required** |
| loans, loan_borrowers, loan_terms, loan_rule_versions, loan_schedule_versions, loan_installments, loan_principal_events, loan_deferrals | loan type/model, lender/ref, initial/current known balance, separate term/rest rules, dates/nominal/effective interest and fee, schedule revision, term principal/interest/fee, actual principal events unique source, rate/extra/deferral/correction history |
| refinancing_inputs, credit_cards, private_loans, private_loan_payments | new loan allocation input/shared/individual debt, optional external reference; card vendor/limit/rate/due/linked invoice and carried debt; private direction/counterparty/purpose/start/due/initial/principal payments |
| subscriptions, subscription_price_versions | expense template link, renewal/end/binding/cancellation, provider/owner/URL, effective price history |
| saved_reports, notification_preferences, notifications, push_subscriptions, import_jobs, backup_records, background_jobs, audit_events | authorized report configuration, user/device/type/delivery, job idempotency/due/status, backup provenance/integrity, append-only actor/old/new/date/reason, protected access |

```mermaid
erDiagram
 HOUSEHOLDS ||--o{ PARTICIPANTS : contains
 PARTICIPANTS ||--o| USERS : optionally_authenticates
 HOUSEHOLDS ||--o{ FINANCIAL_GROUPS : contains
 FINANCIAL_GROUPS ||--o{ GROUP_MEMBERSHIPS : contains
 PARTICIPANTS ||--o{ GROUP_MEMBERSHIPS : joins
 PARTICIPANTS ||--o| SALARY_PROFILES : owns
 SALARY_PROFILES ||--o{ SALARY_VERSIONS : versions
 SALARY_VERSIONS ||--o{ SALARY_COMPONENTS : includes
 ALLOCATION_RULES ||--o{ ALLOCATION_RULE_VERSIONS : versions
 ALLOCATION_RULE_VERSIONS ||--o{ ALLOCATION_RULE_MEMBERS : assigns
 PARTICIPANTS ||--o{ ALLOCATION_RULE_MEMBERS : economic_share
 HOUSEHOLDS ||--o{ PERIODS : contains
 PERIODS ||--o{ PERIOD_REVISIONS : preserves
 PERIODS ||--o{ EXPENSES : due_in
 EXPENSE_TEMPLATES o|--o{ EXPENSES : generates
 EXPENSES ||--o{ EXPENSE_LINES : includes
 EXPENSES ||--o{ EXPENSE_ALLOCATIONS : allocates
 ALLOCATION_RULE_VERSIONS ||--o{ EXPENSE_ALLOCATIONS : basis
 EXPENSES ||--o{ EXPENSE_PAYMENTS : paid_by
 FINANCIAL_GROUPS ||--o{ CONTRIBUTIONS : funds
 PARTICIPANTS ||--o{ CONTRIBUTIONS : makes
 FINANCIAL_GROUPS ||--o{ SETTLEMENTS : reconciles
 SETTLEMENTS ||--o{ SETTLEMENT_APPROVALS : confirms
 LOANS ||--o{ LOAN_SCHEDULE_VERSIONS : revises
 LOAN_SCHEDULE_VERSIONS ||--o{ LOAN_INSTALLMENTS : schedules
 LOAN_INSTALLMENTS o|--o| EXPENSES : generates
 LOANS ||--o{ LOAN_PRINCIPAL_EVENTS : reconciles
 SUBSCRIPTIONS o|--|| EXPENSE_TEMPLATES : generates
 PRIVATE_LOANS ||--o{ PRIVATE_LOAN_PAYMENTS : repaid
```

## Invariants to enforce

Unique username/email where defined, stable group keys/memberships, one current valid salary/employment, valid rule versions and members, expense occurrence uniqueness, unique principal posting per payment, atomic settlement and reverse events, one household/active month, preserved snapshots/closed state. Role/permission references validated, private history cannot leak. Check integer sign/range and dates; validate group and ownership relationships in transactions. Audit actor survives account deletion via static fields. Avoid storing derived totals as authoritative independent mutable fields; snapshots and journal/correction events intentional. Index filter keys and stable cursor fields. Prototype data never becomes migration input. Final data model and physical ERD must be reviewed during backend design.
