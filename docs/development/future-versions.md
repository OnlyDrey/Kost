# Left for a later version

Work that the product owner has approved leaving out of 3.0.0 or asked for at a later time. Nothing here is scheduled or started. Findings that are not on this page are either done or still block the release; see the [remediation record](REMEDIATION_PROGRESS.md).

## Faster opening of a long history (D1, PD-IPA-13, part of IPA-26)

- **Now.** Who may see an event depends on its contents, so the server reads the whole matching history for each page, 500 events at a time, and returns the page and the total.
- **Effect.** The history page opens more slowly as the history grows: about 0.15 seconds for 6,000 events on a development machine, and in proportion after that. Nothing else becomes slower, and no figure is affected.
- **Limits that stay.** At most 200 events in an answer, at most 500 held while reading, the general request limit per address, and the daily [clean-up](../backend/security-and-threat-model.md#clean-up-of-old-records) of everything that is not financial history.
- **To do.** Store the group and the owner of each event in columns of their own, fill them in for earlier events, and let the database choose the page. The rule in [`audit.controller.ts`](../../app/apps/api/src/modules/audit/audit.controller.ts) stays the reference: both must give the same answer for every kind of event, including unknown ones.
- **Worth doing when** opening the history takes more than a second.

## Push messages (D2, PD-IPA-14, part of IPA-29)

- **Now.** Reminders are made by a daily job and shown inside Kost. A push subscription can be stored through the API, but nothing sends to it and the app does not offer it.
- **Effect.** Nobody is told about anything while Kost is closed. That includes the notice that an administrator has started an [account recovery](../backend/security-and-threat-model.md#account-recovery). No protection depends on it.
- **To do.** Keys for sending, a sender with retries, consent per device, and removal of dead subscriptions. Messages must not contain amounts or names, because they pass through the browser maker's servers. A home server must be allowed to make outgoing connections.
- **Before starting,** decide whether this is wanted at all for one household.

## Automatic version numbers and build channels

Implemented on the owner's instruction of 2 January 2027; see [release workflow](../deployment/release.md#version-and-tags) and ADR 0008. The workflow accepts a base version and channel, numbers alpha and beta from published GHCR tags, and prepares the same version in every job. Empty version means validation only. Stable remains blocked pending its separate release acceptance. The beta risk policy does not cover alpha.
