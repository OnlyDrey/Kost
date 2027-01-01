# Test strategy

Risk-based coverage; strict critical financial and security tests. Tests alongside implementation. Confirmed bugs get regression tests when practical. Do not downscope assertions to pass. Deterministic fictional households plus generated test data, separate DBs; no production snapshots or real household files.

| Type | Coverage |
| --- | --- |
| Unit / property | money exact total, all rule variants, invalid percentages/basis, recurrence leap/end month/idempotency, date handling, salary effective dates, closure/snapshot immutability, payments/overpayment/reverse, funding balances & corrections, loan schedule/actual principal/reconciliation |
| UI / component | forms/control sizing, dates, number/currency formatting, keyboard/focus/accessible names, themes and contrasts, status visibility, route and focus restoration, search/filters, editable artwork, five-item pages, profile navigation, full date validation, long-name layout, dynamic dark palettes |
| Contract | typed client and mock parity, server DTO validation/generated OpenAPI drift, errors/capabilities/version/duplicate request, inaccessible object/field disclosure |
| Backend integration | SQLite FK/unique constraints/transactions, migrations, multi-request conflicts, permission deny precedence, private/expiry/access export, auth/reset/TOTP/session revocation/last admin, audit immutability, versioned backup/restore, jobs catchup |
| Playwright E2E | Chromium/Firefox/WebKit desktop, mobile Chromium/WebKit: create/open month, template generation, amount edit after pay, reverse, contribution/settlement approval, loan/extra payment, restore/upgrade; no claims beyond actual verified environment |
| Accessibility | automated checks plus manual keyboard/screen reader/contrast/mobile safe-area and zoom; WCAG 2.2 AA target |
| Performance / stability | synthetic larger list/report workloads, bounded memory/jobs, concurrency SQLite, container restart recovery |
| Docker/release | smoke health, non-root, volumes, migration/upgrade/restore, AMD64/ARM64 real verification, security/dependency/image scan, reproducible tags |

Validation is local ([validation](../development/validation.md)): targeted tests with typechecks and lint before a commit, the whole application at milestones, and Full validation incl. container, migration/restore, browser, accessibility and vulnerability scanning before release. GitHub Actions is started by hand only. Report commands/versions/pass/fail/blocked/skips; review independently and fix confirmed defects. No stable when critical/high security issues or known blocking failures exist.

## Browser tests

`app/apps/api/test/browser-*.spec.ts` drive the built web app in a real browser against the real API on a disposable database with synthetic data. They cover layout at seven widths, session renewal, updates, a save whose answer was lost across a browser restart, and accessibility: an axe-core scan of every screen and the expense dialog for WCAG 2.0 to 2.2 A and AA rules at 320 and 1280 px in both themes and with every offered accent, plus signing in and adding an expense with the keyboard alone. An automated scan does not replace a screen-reader check. They are skipped unless `KOST_PLAYWRIGHT_PATH` is set. From `app/`:

```powershell
pnpm.cmd build
pnpm.cmd exec playwright install chromium webkit
$env:KOST_PLAYWRIGHT_PATH='playwright'; $env:KOST_BROWSER='chromium'  # then 'webkit'
cd apps/api; pnpm.cmd exec vitest run test/browser-
```

Set `KOST_WEB_DIST` to test a build written somewhere else, and `KOST_BROWSER_PORT` to run two browsers side by side. A failed accessibility test adds the address, the heading shown, failed requests and browser errors to its message, without query strings, tokens or request contents. Its screenshot goes to the folder in `KOST_BROWSER_FAILURES`, or `kost-browser-failures` in the temporary folder; the workflow keeps it as an artifact for seven days. A desktop WebKit engine is not evidence for Safari on a physical iPhone.
