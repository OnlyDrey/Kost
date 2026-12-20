# Decision register

The conversations are consolidated in the functional/non-functional requirements and business rules. Later answers win over earlier conflicting options. Requirements are frozen subject to explicit UI feedback and new approvals (8G). This document distinguishes decisions from unresolved questions; it is not a license to silently change requirements.

## Resolved conflicts

| Earlier requirement | Later decision | Source |
|---|---|---|
| Budget module, spending import | No separate budget module in first stable version; expected amounts on expenses | 8A |
| Simulations | No speculative salary or new loan simulation; actual condition changes and forecasts remain | 2, 6G |
| Multiple currencies / exchange rates | One household display symbol only, editable without conversion | 6G |
| Salary figures on allocation | Only share/percentage, salary separately protected; explain indirect inference | 8A, 8F |
| Both deficit means debt | Shortfalls remain missing contributions unless another participant actually covered them | 8A, 8C |
| Direct bill payments implicitly credited | Payment marked on bill, contribution is separate and explicit | 6G, 8A |
| Several open months | One active month; admin re-opening freezes active month while editing historical period | 5, 6G |
| End-of-month missing payments/amounts | Allowed after checklist warnings and confirmation | 5, 8C |
| Recurrence on absent calendar day | Clamp to last valid day; preserve anchor | 8G |
| Auto paid after late final amount | Manual confirmation required if deadline passed while final amount unknown | 8G |
| 0 amount indistinguishable from unknown | Explicit confirmed zero; requires no payment | 8G |
| History retention uncertain | Unlimited by default; separate configurable technical/security log retention | 6D |
| Admin universal private access | Default deny, reason, re-auth, expiry (30 minutes default), audit history | 6D, 6G, 8F |
| Logo/rebrand | D4 navbar and favicon, original S5 PWA icon, no admin rebrand, personal accent on inline logo | 9 and subsequent selections |
| Test automation | Agents run targeted checks, developer full local suites, CI automated, no weakening tests | 6G |
| Technology/framework | React/TS/Vite, NestJS/Node, SQLite/Prisma, pnpm modular monolith, Docker first | 6A–6B |
| Repository | Independent clean v3.0.0 branch; start frontend and docs first, backend afterwards | latest project decision |

## Open business decisions / validation gates

These are blocking for definitive financial implementation of the affected behaviour, not for illustrative UI. Do not present them as approved. The mock should label unresolved behavior as illustrative and show explicit manual decisions rather than invent rules.

- **BR-OPEN-01 Funding reconciliation:** allocation/contribution balances must not identify peer debt unless money was actually covered for another. Specify and approve reconciliation of pooled payments, unidentified funding, unallocated excess, and cases (both underpay, all paid but contributions short, unpaid bills, all participants met expected share yet cash short). Explicit funding coverage per participant and unmatched amount are candidates; no bank ledger.
- **BR-OPEN-02 Carry-forward priority:** decide exact ordering when negative carried balances, excess contributions, group funding shortfall, peer debt and existing credits coexist. Approved: reduce own carried deficit before treating excess as a new credit; separate group outstanding and peer debt.
- **BR-OPEN-03 Partial loan terms:** loan payment must specify actual principal; confirm interest/fee allocation policy for incomplete/overpaid installment, actual balance corrections, capitalized interest, lender rounding and schedule conventions per loan. Do not infer an actual principal amount from cash alone.
- **BR-OPEN-04 Salary tax basis and components:** fixed total percentage, named fixed additions/deductions; clarify which deductions occur before/after tax, treatment of zero salary and active employment dates. Prototype net estimate is illustrative until approved.
- **BR-OPEN-05 Complex allocation:** approved methods include weighted, fixed + dynamically distributed remainder, combined rules. Define validation and behavior for sums exceeding 100%, fixed amounts exceeding total, zero weights and same-rank ties. Invalid basis must block and provide explicit manual fallback, never silently substitute.
- **BR-OPEN-06 Post-close corrections:** agree exact accounting entry/snapshot revision process for final amount changes, late payments, payout adjustments, historical re-opening and propagated deltas, particularly multiple closed months following one correction.
- **BR-OPEN-07 Operational permissions:** finalize detailed effective permissions for managing private sharing, historical former-group access, temporary admin access and user-deletion constraints before implementing backend authorization.
- **BR-OPEN-08 Brand deployment:** verify actual iOS/Android launcher asset caching and mask-safe rendering on device; do not alter accepted D4/S5 geometry without approval. PWA icon is original S5 default colors; favicon is D4. Browser favicon adapts to system dark; user accent applied to in-app SVG.

## Process

Review WP-00 before frontend implementation. Missing reversible technical choices can be decided and documented as ADRs; product-owner review required for new scope, business rules, security model changes or changed branding. After UI review, record feedback without reopening unrelated consolidated requirements.
