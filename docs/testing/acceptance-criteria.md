# Acceptance criteria

All FR/NFR IDs apply for target stable release; trace requirements in test names/features. Frontend phase accepts realistic mock workflows, formal production acceptance must verify server authorization, accuracy, persistence and real deployments. Reports and UI cannot claim real financial results before backend rule validation.

## Critical scenario checklist

| AC | Tests and expected result |
| --- | --- |
| AC-01 | FR-001–007 / NFR-03–06: Member sees own and assigned groups only; denied fields and aggregate/export/search cannot leak; temporary admin reason/expiry/re-auth and audit; deactivated user has no session; former participant limited history; last admin protected. |
| AC-02 | FR-010–013: Annual/monthly salary equivalent, histories and first backward basis retained, actual net independent; private salary hidden from allocation, dynamic invalid blocked; multi-person allocated minor amounts sum exactly including rounding/tie. |
| AC-03 | FR-020–025: anchor 31 Jan -> last Feb -> 31 Mar; repeated generation no duplicates; pause keeps existing; unknown vs zero distinct; expected variable marked, late actual requires confirmation. Paid bill amount increase becomes partial with same payments, overpayment explicit, reversal auditable. |
| AC-04 | FR-030–033: subscriptions renew/end linked templates; all register types edit name/description and artwork, Auto/icon/initials/image and single automatic artwork with text; custom HEX validation, automatic ink contrast, transparent/theme backgrounds, both theme previews and proportional image fit; name initials when no category or usable artwork, no registry-only descriptions leak into financial lists, full-width mobile fields, independent live search across all objects, five items per page. |
| AC-05 | FR-040–043: two underfunded participants show shortfalls, not peer debt; all paid/covered one participant identifies real creditor and debtor exactly; unmatched group amount displayed; surplus/deficit carry according approved priority; receiver-confirmation pending vs confirmed/partial with two matching balances; non-login proxy audited. |
| AC-06 | FR-044–045: default active month, exactly one open, close checklist confirms warnings, report snapshot stable, late correction no destructive overwrite, admin re-open freezes active and requires re-auth, immutable versions carried forward. |
| AC-07 | FR-050–056: schedule sum/actual vs expected, full payment principal posted once, partial explicit principal, extra payment linked, rate/deferral/history, reconciliation, separate term/rest allocation, refinance new with old manually archived, card debt no double count, lent/borrowed separate, incoming principal not salary. |
| AC-08 | FR-060–065: dashboard widgets reorder/reset, links preserve period/scope, reports filters/comparison/share no grant, forecasts with estimated markers and 12–60-month limits, versioned self-format data import, exports with permissions, audit and notifications. |
| AC-09 | FR-070–072: desktop/mobile navigates same sections, center mobile +, chevron scope & seven-char period, theme toggles, search at top, submenu expand and modal return, input heights, full dd.MM.yyyy date display and manual picker, ISO storage, logo opens Home, profile entry on both breakpoints, accent-tinted dark surfaces, long-name responsive rows, tabs consistent visible focus, all labels nb/en, no clipping; D4/S5 exact, appropriate icon fallback. |
| AC-10 | FR-073–074 / NFR-08–09: clean Docker install and first-setup wizard, persistent bind/named volume, non-root, health/jobs/logs, backups pre migration/critical and periodic, authenticated maintenance restore integrity; verified upgrade and both architectures when declared; latest only stable. |

## Release gate

All mandatory functionality implemented, economic precision verified incl. unresolved-rule approvals; critical tests, CI, vulnerability checks and production data integrity pass; no known critical/high security vulnerability or blocking bug; visual desktop/mobile and accessibility accepted; actual install/upgrade/restore/device PWA validated, docs accurate; user approves release. Never equate UI demo acceptance with stable release readiness.
