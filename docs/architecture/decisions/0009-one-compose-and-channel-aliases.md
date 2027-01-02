# ADR 0009: One deployment Compose file and moving prerelease aliases

**Date:** 2027-01-02. **Status:** accepted under PD-REL-18/19.

## Decision

One `deploy/docker-compose.yml` pulls the published integrated image and works in Docker Compose and Portainer. Delete separate Portainer and backend-only deployment templates; internal validation and restore-acceptance fixtures are retained. Require only the app key, a distinct backup key and the HTTPS origin from the operator. Inherit paths and ordinary runtime defaults from the image, while retaining readiness, encrypted-backup support, named storage, local binding, proxy/cookie settings, bounded logging and container hardening. Document optional settings separately. Existing custom optional environment entries must be retained explicitly when migrating a copied template.

The default image uses the `beta` channel alias. Publishing an exact alpha/beta version remains immutable. After it is fully verified, a separate final step assigns the matching moving channel alias to that same manifest digest, with no build or repacking. Alias version labels are compared numerically to avoid downgrading on older repeated runs. Conflicting digests for one version, malformed metadata and failed registry reads stop updates. Existing workflow serialization remains required.

## Consequences

Operators may pin an exact version or digest through KOST_IMAGE. Pulling a moving channel does not update a running container by itself; updating still requires pull and recreation. Stable latest, release acceptance and security gates are unchanged. The first publication using this workflow establishes the alias; until then beta.2 remains usable by its exact tag. The source change does not mutate GHCR tags or production installations.
