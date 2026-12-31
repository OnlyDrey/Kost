# ADR 0007: The tested image is published, not a second build

**Date:** 2026-12-31. **Status:** accepted for controlled betas (PD-REL-03); not yet used. Changed the same day: the separate approval of each digest is gone (PD-REL-11).

## Context

A beta is tested and scanned, and then published. The image that is published must be the one that was tested, under the same digest. Building again gives another digest. So can pushing again from `docker save`, because Docker compresses the layers anew. GitHub's jobs run on separate machines, so a registry inside the testing job does not exist for the publishing one. The testing job runs a lot of code and should not be able to write packages.

## Decision

- The testing job pushes the image to a throwaway registry, which fixes the manifest, the compressed layers and so the digest, and exports it from there as an OCI layout with `crane`, pinned by checksum.
- The layout is handed over as a workflow artifact, and the digest separately as a job output.
- The publishing job alone may write packages. It runs only when every other job has passed, checks once more that the owner started this attempt, checks every part of the layout against the digest, copies it to GHCR with `crane`, and compares the digest there.
- The owner's start of the workflow is the authorization. Which high findings may remain is written down beforehand, in a [risk policy](../../../scripts/image-risk-policy.json) that the scan gate enforces.
- The image is built without provenance attestations. They would turn the digest into that of an index with a second entry.

## Not chosen

- **A GitHub environment with a required reviewer, and an approval that names the digest:** built first, and removed by the owner's decision. The same person started the run and approved it.
- **Pushing to GHCR first and tagging after the checks:** the untested image would already be published, and the testing job would need the right to write packages.
- **`docker save` and `docker load`:** the digest is not kept.
- **`skopeo`:** does the same as `crane`, but its version follows the runner image and cannot be pinned by checksum as easily.

## Consequences

- The artifact holds a complete image and can be downloaded from a public repository until it expires, after 14 days. It holds public code and no secret.
- An image that was not published is not reused. The next run has a digest of its own.
- Nobody looks at the scan before a beta is published, so a finding that is not in the policy must stop the run.
- Signed provenance is not offered. A stable release may want it, and it can be attached to the digest afterwards.
