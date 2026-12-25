# API contract plan (draft)

## Register artwork contract

Send lowercase artwork kind values and use `artworkColor` when creating or updating a register entry. The frontend regression covers both paths.

REST JSON with OpenAPI generated and verified from real server DTOs. Frontend-first: use a transport interface and typed schemas that model server records, actions, errors and result capabilities. Endpoints below are candidate contracts, not implemented or verified. Use consistent versioned prefix (proposed `/api/v1`). No mock API deployed in production. Browser uses same-origin session cookie; csrf protection and effective permissions enforced by API.

## Common types and conventions

- Public ID UUID, stable references. Money JSON signed integer minor-unit string (e.g. `"125050"`) proposal to avoid precision loss; UI formatter/parsers centralized; no exchange rate/unit reinterpretation. Unknown = nullable final amount + explicit expected amount state. Precision/percent decimal strings.
- Calendar date YYYY-MM-DD, period YYYY-MM, UTC timestamp ISO 8601. Display locale independent from stored value.
- API envelope proposal: collections `items` with stable pagination and filtered total; mutation returns authoritative object with version; error `{code,message,fieldErrors?,currentVersion?,requestId}` with localized presentation by stable code. No sensitive data in default error details.
- Optimistic mutation version, idempotency key for repeated commands, server validates all fields, membership, ownership, private visibility and open-period state. `409` for version/idempotency conflict; re-auth required structured error; field validation codes, permission denied and unauthenticated distinct. Ensure hidden objects not exposed through lookup/errors.
- Aggregations returned by server are authorization-scoped with visibility context; derived fields and status authoritative. API operations require per-action capabilities to display controls, but capability hint does not substitute server-side checks.

## Candidate resources and commands

| Resource | Candidate operations |
| --- | --- |
| `/setup`, `/auth`, `/sessions`, `/me` | status/setup; login/logout/reset/2fa/challenge/re-auth; list/revoke sessions; profile/preferences |
| `/participants`, `/users`, `/groups`, `/roles`, `/access` | scoped list, create/edit/archive, membership, grant/revoke, requests/approval, temporary access and effective permissions |
| `/registers/{type}` | search/list/create/edit/archive/artwork (auto/icon/text/image), validated background (auto/transparent/#RRGGBB), validated optional image upload |
| `/salaries`, `/allocation-rules` | list/details, new effective version, actual net payout, preview share (not private amounts), rule validation and history |
| `/periods` | list/active/detail/snapshot revision/create/open/close-checklist/close/reopen; authorized period corrections |
| `/expenses`, `/recurring-templates` | filters/list/create/edit/cancel/duplicate/template-from-expense, lines/status/history, payment commands, pause/stop |
| `/expenses/{id}/payments` | register actual payment, reverse with reason, value/date/actor/payer/optional actual loan principal breakdown |
| `/contributions`, `/settlements` | list/register, coverage reconciliation, pending approvals/confirm/reject, partial repayments, balance adjustment and plans |
| `/loans`, `/credit-cards`, `/private-loans` | lists/details/conditions/history/terminate, schedules, actual principal correction, extra principal, deferral, refinancing input/preview, private repayment |
| `/subscriptions` | list/link template/create/edit/price versions/renewal/end |
| `/dashboard`, `/reports`, `/forecast`, `/search` | scoped metrics/detail links, report filters/saved layouts/share, formatted export, forecast bounds, global search |
| `/audit`, `/notifications`, `/system`, `/backup`, `/import` | scope access/audit listing, read mark/preferences/device, status/health/job state, start/download/restore, own-format version validation/import |

## Example logical DTO (proposal)

```ts
type MoneyMinor = string;
type CalendarDate = string;
interface ExpenseView {
  id: string;
  version: number;
  period: string;
  dueDate: CalendarDate;
  groupId: string | null;
  ownerId: string | null;
  title: string;
  amount: { finalMinor: MoneyMinor | null; expectedMinor: MoneyMinor | null };
  paidMinor: MoneyMinor;
  remainingMinor: MoneyMinor | null;
  overpaidMinor: MoneyMinor;
  status: string; // final contract validated enum
  capabilities: { mayEdit: boolean; mayPay: boolean; mayReverse: boolean };
}
```

Types need schema validation, not just TypeScript. Confirm field-level access and scope semantics in contracts; bank integration is excluded. Frontend mock adapters return coherent fixture records and support mutation, errors, pending approval/closed period state. Provide contract tests for real adapter and mock, generate OpenAPI when server implemented. Final API and migration are backend acceptance deliverables.
