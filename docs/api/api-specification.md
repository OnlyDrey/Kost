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

## Financial commands (remediation candidate)

- `PATCH /loans/:id`: requires the current `version` and `name`, accepts nullable `vendorId`. Principal, schedules, history and allocation links stay unchanged; use recorded rate-change, deferral, reconcile or repayment commands for financial changes.
- `PATCH /credit-cards/:id`: accepts the same metadata plus limit, nominal rate and due day. Ownership, carried debt and invoice links stay unchanged.
- `PATCH /groups/:id`: a shared group accepts the desired active `memberParticipantIds` and current version. Removed members remain in history with an end date. Private membership cannot be replaced.
- On close, submit the `checklistVersion` returned by the reviewed checklist. A supplied stale value returns a conflict. Legacy callers may still submit the acknowledgement boolean.
- For financial posting, retry the same request with the same `Idempotency-Key`. A distinct intent needs a different key. Current authorization still applies to replay.
- `POST /api/v1/operations/resolve` with `{ "keys": [...] }` (1–50) answers, for the caller's own identities only, `RECORDED` (with the operation name and time) or `NOT_RECORDED`. An identity answered `NOT_RECORDED` is refused from then on with `409 OPERATION_ABANDONED`; a new intent uses a new identity. It never posts anything. The writes covered are listed in `recordedOperations` in `packages/contracts`.
- Expense, loan and card creation consume a keyed receipt with the record and audit event. Allocation edits append a version effective on the supplied date; the previous rule identity and allocated expense history stay intact. The real refinancing editor submits a reviewed server preview. Existing loans remain open unless closure is explicitly selected; stale principal is rejected instead of closing a changed balance.
- Real expense reads use `isCancelled`, `isReversed` and `shareMinor`; cancellation sends the current expense `version`.
- The paged vendor response includes `canWrite` for inline creation. Register artwork uses the lowercase `artworkKind` values and the field `artworkColor`. Creation still requires `registers:write`; the capability is not authorization to bypass the server.

## Implemented account lifecycle (December 2026)

These routes are live under `/api/v1`; see [generated OpenAPI](../backend/openapi.json). A participant ID is not a user ID. `GET /participants` returns the financial identity, `accountStatus` and nullable linked user. An outstanding legacy invitation can be pending without a user. Only admins see session counts, TOTP state and pending expiry. Other members' email addresses are not participant directory fields.

| Route | Contract |
| --- | --- |
| POST /participants/:id/account | Admin, recent verification. Supply username, optional email, roleKeyOrId and expiresInHours. Links the participant once, provisions preferences/role and a private group if absent, supersedes invitations, returns user ID, version and one-time activation path/token. |
| POST /users/:id/activation/reissue or /revoke | Admin, recent verification, pending account only. Reissue replaces previous credentials; revocation does not enable or delete the account. |
| POST /auth/activate-account or /auth/password-reset/confirm | Public, throttled. Submit token and newPassword. A recovery also needs totpCode or recoveryCode (`RECOVERY_PROOF_REQUIRED` without), and with recoveryCode takes `removeTotp`. Only the appropriate account state is accepted. Sign in separately. |
| GET /users/username-availability | Authenticated hint only; username and optional excludeUserId. The database decides conflicts on save. |
| PATCH /users/:id or /me/profile | Admin or self respectively. Send changed username/email only; null or empty email clears it. Use the returned user version for subsequent admin edits. Recent verification for identity changes. |
| PATCH /users/:id/status | Admin, recent verification, isActive boolean. Cannot bypass activation, enable an archived participant, disable oneself or remove the last active admin. |
| POST /auth/password-reset/issue | Admin, recent verification, another active userId. Returns a one-time reset path/token. `NO_RECOVERY_FACTOR` (409) when the account has neither two-factor sign-in nor usable recovery codes. See [account recovery](../backend/security-and-threat-model.md#account-recovery). |
| GET or DELETE /users/:id/recovery; POST /auth/recovery/cancel | Admin sees or stops an open recovery; the member stops their own. |
| GET /users/:id/sessions; DELETE /sessions/:id | Admin session inventory; revoke one's own session or, as administrator, one in the same household. Session IDs are not bearer tokens. |

Handle `REAUTH_REQUIRED` with `POST /auth/reauthenticate` (password plus TOTP if enabled), then retry the intended operation. Refresh before retrying version conflicts. Never log response bodies containing credentials.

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
