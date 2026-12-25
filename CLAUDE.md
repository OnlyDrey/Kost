@AGENTS.md

## Progress reporting

Report progress without pausing: never wait for approval after an update.

- Keep a visible task list with the native task tools when they are available, showing completed, in-progress, pending and blocked tasks. Without them, carry the list in the update itself.
- Send a short update when starting and when completing a work package. After each completed functionality, include the verification result and commit hash.
- Report significant blockers immediately and continue independent work.
- Keep three states apart: implemented (code written), verified (acceptance criteria proven) and release-ready (external gates passed too).
- Calculate progress from the task rows in `docs/development/TECHNICAL_IMPLEMENTATION_PLAN.md`. X is the rows with status `Verified`; Y is all rows except `Deferred` and `Not applicable`. Never estimate a percentage.
- Keep each update under 80 words, in this format:

**Progress: X/Y work packages verified (Z%)**
- Completed: ...
- Current: ...
- Activity: ...
- Next: ...
- Blockers: ...
- Latest commit: ...
