# ADR 0005: No Perl in the runtime image

**Date:** 2026-12-26. **Status:** accepted, reversible.

## Context

Debian marks `perl-base` essential, so it is in `node:24-trixie-slim`. The image scan reported two critical findings in it with no Debian fix (CVE-2026-151128 and CVE-2026-151129), besides three high ones. Kost runs a shell entry point and Node; nothing in the image runs Perl.

## Decision

The runtime stage removes the package with `dpkg --purge --force-remove-essential --force-depends perl-base`, next to the removal of the Node package managers.

## Consequences

- `apt-get install` no longer works reliably inside the final image, because package configuration scripts need Perl. An image built on top of Kost must install its packages from a Debian base instead.
- The [container checks](../../../scripts/test-container.mjs) must pass on every change to the image, as before.
- To revert, remove the `dpkg` line. The findings return until Debian publishes fixes.
