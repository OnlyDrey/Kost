# Non-functional requirements

| ID | Acceptance requirement |
| --- | --- |
| NFR-01 | Modular monolith with independently testable financial domain engines. TypeScript strict, ESLint/Prettier, controlled dependencies, standardized contract errors, automated API contract and module-dependency validation; no uncontrolled any. Reproducible versioned lockfile. |
| NFR-02 | English snake_case database tables/columns, FK/check/unique constraints, transactions, migrations, public UUIDs and UTC timestamps; date-only local dates/periods. SQLite single instance, portable Prisma model with PostgreSQL migration path; no silent data truncation. |
| NFR-03 | Server-managed sessions with secure cookies, CSRF protection, password hashing using reviewed adaptive algorithm (`scrypt`), conditional password length policy (min 15 chars password-only / min 8 chars with active TOTP, no arbitrary composition rules — `PD-14`), global application-scoped configurable brute-force lockout protection (`3..20` attempts, `5..1440` min), rate-limit login/abuse, input validation and authorization on all endpoints. TOTP/recovery secrets encrypted, never logged. Password reset temporary and one-time. Re-auth critical tasks. No trust in frontend scope/permissions. |
| NFR-04 | SQLite protected persistent filesystem, encrypted authentication secrets, optional password-encrypted backups; TLS at deployment proxy for non-loopback access. No mandatory external dependency or telemetry. Never store sensitive financial data in PWA cache; require network to read or mutate production finances. |
| NFR-05 | Optimistic concurrency with record versions, conflict response and review UX. Idempotent generation, payment posting, financial commands and missed scheduled jobs, unique constraints. Accounting invariants checked atomically. Durable tamper-resistant application audit (no direct editing even by admin via UI), log technical vs security events separately; administrator with filesystem access remains outside app protection. |
| NFR-06 | Economic history unlimited default; configurable technical/security log retention, structured logs, bounded size/rotation. Security audit: successful/failed auth, password/2FA changes, rights, accounts, permanent deletions, rejected access, restore/security settings. No secret/financial amount leakage in push and log messages. |
| NFR-07 | WCAG 2.2 AA target, keyboard and screen reader support, visible focus, contrast and status labels not color alone, accessible amount/date formatting. Test responsive layouts and touch input; no page overflow. |
| NFR-08 | Docker AMD64 + ARM64 after real verification, multi-stage non-root container, graceful shutdown, no socket access, explicit persistent volume/bind mounts, health check, background scheduling inside NestJS and maintenance mode. No sensitive appdata in container filesystem. External network/remote access configured outside Kost. |
| NFR-09 | GHCR and Docker Hub release via approved tags, latest stable only, beta and exact semver tags. Verified upgrade/backup/restore and repeatable builds; release blocked by critical/high security vulnerabilities, failed validation or known blockers. |
| NFR-10 | Norwegian Bokmål and English UI with i18n; locale per user; household display currency symbol and sensible currency placement; no rate conversion, numeric values unaffected. Fonts served locally. Code and tech docs in English. |
| NFR-11 | GitHub/public repo GPL-3.0, no real data, deterministic and generated fixtures, separate test DBs; risk-based tests strict critical domain coverage. Quick PR checks/full CI before release; full manual/device verification where required. Automated dependency updates gated by tests/review. |
| NFR-12 | Backend remains authority for permissions, calculation, schedule, transaction and snapshots. Mocks are never installed as production server; seed data explicitly fictional. Guard against duplicate action requests and cross-scope cache leaks. |

## Critical re-auth

Permanent deletion, closed period re-open, admin privilege change, own security settings change, restore, full backup download and temporary private admin access. Admin accounts recover via documented container CLI. Exact security parameter selection must be reviewed before production. All technical settings are environment-controlled; household/application preferences UI controlled with permission validation.

## Performance and availability

Use sensible paging, indexes, bounded background work and avoid full data reload on simple UI updates. Measure baseline using synthetic datasets and real device validation during release; no invented latency or scale promise. No connection to bank or external account service. Backup consistency and recovery verified before declaring stable.
