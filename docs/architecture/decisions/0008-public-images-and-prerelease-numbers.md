# ADR 0008: Public images and automatically numbered prereleases

**Date:** 2027-01-02. **Status:** accepted under owner decisions PD-REL-16 and PD-REL-17.

## Decision

- GHCR distributes public application images. Access to a running household installation and its persistent data remains independent. No production configuration or secrets belong in an image.
- The manual workflow accepts a base version and channel. Empty base means checks only. Stable remains blocked until its existing release requirements are separately met.
- The request job reads the complete registry tag list through the pinned crane client and chooses the highest published number for the exact base/channel plus one, or one for the first publication. Denied access and network failures stop allocation; only a genuinely absent package counts as empty.
- One job output freezes that version for the whole run. Each disposable checkout prepares manifests, API/web constants, image metadata and deployment templates before building. No development version bump is committed. The OpenAPI comparison allows the selected version alone to differ.
- Publication runs serialize through one concurrency group without cancelling the active run. Only a published image consumes a number. A repeated publishing job keeps its original number and digest. An external collision fails the immutable-tag guard; it never retags another image.
- Anonymous verification uses an empty credential store and checks the digest and remote integrity. A failure after pushing does not mean nothing was published; retain the publication record.
- The main-branch starter mirrors the inputs so GitHub displays the correct manual form. It still refuses to build or publish from main.

## Limits

The image is tested once and transferred unchanged, as in ADR 0007. Owner checks, dependency checks, image scan thresholds, risk-policy expiry and release requirements remain. The approved risk policy is beta-only; implementing alpha numbering does not extend it to alpha or stable. Private packages must be made public by the operator; this workflow does not change package settings.
