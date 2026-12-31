@AGENTS.md

## Where to work (permanent)

- `Kost-dev`, a clone with its own Git folder and package store, is the only active development repository. If the open folder is another one, stop before the first change and say so.
- Never develop in the production repository: no edits, builds, tests, package installs, restarts or Git operations that change it. Never open its database or settings.
- Never modify production, recovery, rollback or quarantined dependency files.
- Production operations are done by the owner. Give explicit PowerShell 5.1 commands and do not run them.
- Filesystem permissions are not the only safeguard. A development tool may run with the owner's own rights, so follow these rules also where nothing would stop you.
- Use synthetic data only, for development and for tests.
- Leave the machine's global pnpm configuration unchanged. In `Kost-dev`, set `pnpm_config_store_dir` to its own store, `pnpm_config_package_import_method=copy` and `CI=true` in each shell before the first pnpm command.
- Tracked files hold no private infrastructure details, local production paths, incident information or household data. The audit report and the folder `private/` stay out of Git. Do not quote them in commits or documents.

## Git (permanent)

- Make atomic local commits of completed and verified functionality. Stage files by name, never with `git add .` or `git add -A`.
- Push only when the owner has authorized that push. Never force-push. If a fast-forward is not possible, stop and explain.
- Before a push, scan the whole outgoing history, messages included, for private information and secrets.
- Never merge into `main`, create a release or tag, or publish a container image without explicit approval.

## Validation is local (permanent)

- All routine validation runs locally with `scripts/validate.ps1`; see [validation](docs/development/validation.md).
- No GitHub Actions workflow may start automatically. `workflow_dispatch` is the only trigger. Never start a workflow without the owner's explicit approval. Starting the beta workflow with a version publishes that version when every check passes.
- Run targeted tests (`-Mode Quick`) during development and before each commit, and `-Mode Standard` at meaningful milestones. Keep `-Mode Full` for release candidates and major architectural changes.
- Give the owner the commands for long-running tests instead of starting them.
- Docker validation runs on Linux: in the manual GitHub workflow, or on a disposable Linux Docker host. Never on the Windows development machine.
- A missing prerequisite is BLOCKED, never PASS. Report blocked checks as blocked.

## Current state, 31 December 2026

Update this section when it changes; the details are in [the handover](docs/development/HANDOVER.md).

- Remote `v3.0.0`: the commit that records the approval of the risk policy (`PD-REL-13`). Remote `main`: `e68e6e6`. Production: `0d7fff2`, on Windows; it stays there, and the prepared update to `3e3e4ce` is deferred.
- The controlled beta `3.0.0-beta.1` is not published. The image builds. A run without a version must first pass the container checks and the scan of the finished image ([status](docs/development/HANDOVER.md)). The owner's own start of the workflow now authorizes publishing; the [risk policy](docs/deployment/release.md#the-risk-policy) is approved for betas and isolated testing only, until 31 March 2027, with CVE-2026-72896 added on 1 January 2027 (`PD-REL-15`). Never add a finding to it without the owner's approval.
- A beta, a stable release and Docker for a household are [three approvals](docs/deployment/release.md#three-approvals-kept-apart). None implies another.
- Acceptance of the production upgrade to `0d7fff2` is complete: the owner has confirmed Stages 9 and 10.
- Public release is NOT READY. Docker validation, parts V-1 to V-4 of [the independent verification](docs/testing/security-review.md#what-is-still-to-be-verified), and A2, A4 and A5 are outstanding. The 24-hour limit on lost data is not met yet.
- Finding and decision status is in [the remediation record](docs/development/REMEDIATION_PROGRESS.md). Report it as X of 29, apart from the 44 work packages.
- Work on [the later-version list](docs/development/future-versions.md) is deferred by the owner. Do not start it. That includes automatic version numbers.

## Progress reporting

Use structured Markdown status reports with headings, bullet points and a progress bar, not single-sentence updates. Never pause or wait for approval after reporting.

Report at work package boundaries, after significant validation results and when blockers arise. Keep reports concise but informative, about 100–200 words, and do not repeat unchanged details unnecessarily. Keep a visible task list with the native task tools when they are available.

```markdown
## Development progress

**Progress: X/Y verified (Z%)**
`████████░░░░░░░░░░░░`

- Verified: X
- Implemented, awaiting validation: X
- In progress: X
- Pending: X
- Blocked: X
- Deferred: X
- Release readiness: READY / NOT READY

### Completed since last update
- Task ID – functionality and outcome.

### Validation
- PASS – successful checks and test counts.
- FAIL – failed checks and reason.
- PENDING – checks not yet performed.
- BLOCKED – checks requiring external action.

### Currently working on
- Task ID and description.
- Current implementation or verification activity.

### Next up
- Next 2–3 work packages.

### Blockers and risks
- Outstanding blockers, security findings or decisions.
- State "None" when applicable.

### Git
- Latest commit hash and message.
- Uncommitted changes, if any.
- Push and deployment status.
```

Reporting rules:

- Take task counts and verification evidence from `docs/development/TECHNICAL_IMPLEMENTATION_PLAN.md`; never estimate. X is the rows with status `Verified`. Y is all rows except `Deferred` and `Not applicable`. `Implemented` is awaiting validation and `Planned` is pending.
- The bar has 20 cells; filled cells are 20 × X / Y rounded.
- Never count implemented but unverified work as verified.
- Distinguish new test results from previously accepted evidence.
- Keep the denominator consistent and explain any change of scope.
- Keep implemented, verified and release-ready apart. Release is `READY` only when the external gates have passed too.
