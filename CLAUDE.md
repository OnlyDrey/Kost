@AGENTS.md

## Validation is local (permanent)

- All routine validation runs locally with `scripts/validate.ps1`; see [validation](docs/development/validation.md).
- No GitHub Actions workflow may start automatically. `workflow_dispatch` is the only trigger. Never start a workflow without the owner's explicit approval.
- Targeted tests (`-Mode Quick`) before each commit, `-Mode Standard` at milestones, `-Mode Full` before release acceptance. Do not run the whole suite for every commit.
- A missing prerequisite is BLOCKED, never PASS. Report blocked checks as blocked.

## Audit remediation (until the owner lifts it)

- Work only in a separate worktree on `remediation/ipa`. The owner's installation runs from the main working copy: do not edit, build, test or restart there, and never open its database.
- Commit locally. No push, merge, tag, publication or deployment; earlier push approval is suspended.
- Finding and decision status is in [the remediation record](docs/development/REMEDIATION_PROGRESS.md). Report it as X of 29, apart from the 44 work packages.
- Work on [the later-version list](docs/development/future-versions.md) is deferred by the owner. Do not start it.
- The audit report and the folder `private/` stay out of Git. Do not quote them in commits or documents.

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
