# ADR 0007: The tested image is published, not a second build

**Date:** 2026-12-31. **Status:** accepted for controlled betas (PD-REL-03); not yet used.

## Context

A beta is tested, scanned and accepted by the owner, and then published. The image that is published must be the one that was accepted, under the same digest. Building again gives another digest. So can pushing again from `docker save`, because Docker compresses the layers anew. GitHub's jobs run on separate machines, so a registry inside the testing job does not exist for the publishing one. The testing job runs a lot of code and should not be able to write packages.

## Decision

- The testing job pushes the image to a throwaway registry, which fixes the manifest, the compressed layers and so the digest, and exports it from there as an OCI layout with `crane`, pinned by checksum.
- The layout is handed over as a workflow artifact, and the digest separately as a job output.
- The publishing job alone may write packages. It runs in a GitHub environment with a required reviewer, checks every part of the layout against the digest, copies it to GHCR with `crane`, and compares the digest there.
- The reviewer's comment must name the digest. That makes the acceptance of the remaining findings explicit, and ties it to one image.
- The image is built without provenance attestations. They would turn the digest into that of an index with a second entry.

## Not chosen

- **Pushing to GHCR first and tagging after approval:** the untested image would already be published, and the testing job would need the right to write packages.
- **`docker save` and `docker load`:** the digest is not kept.
- **`skopeo`:** does the same as `crane`, but its version follows the runner image and cannot be pinned by checksum as easily.

## Consequences

- The artifact holds a complete image and can be downloaded from a public repository until it expires, after 14 days. It holds public code and no secret.
- A rejected or expired image is not reused. The next run has a digest of its own.
- Signed provenance is not offered. A stable release may want it, and it can be attached to the digest afterwards.
