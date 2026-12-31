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

- **Now.** (`PD-REL-14`) The version is written by hand in several files, and a check fails when they differ. The workflow publishes only the beta that its commit names.
- **Asked for by the owner:**
  - Three channels: alpha, beta and stable.
  - Two inputs when a build is started: the channel and the base version (`x.x.x`).
  - The next available version is found automatically, from the versions already published. Each base version and channel counts for itself.
  - That version is carried through the whole application: web app, API, metadata, manifests and image.
- **Limits that stay.** Started by hand only. A published tag is never overwritten, two runs never get the same version, and the image that is published is the one that was tested. Each channel keeps its own checks. A stable release keeps [its own requirements](../deployment/release.md#publishing-a-stable-release); choosing the channel does not replace them.
- **To decide first.** How stable stays locked until its requirements are met, whether the number of a build that was never published is used again, whether `rc` goes away, and how a run that only checks is asked for.
- **Before starting,** `3.0.0-beta.1` must be built and validated.
