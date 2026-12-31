# ADR 0006: No privileged programs or unused tools in the runtime image

**Date:** 2026-12-26. **Status:** accepted by the owner (decision O1); awaiting container validation.

## Context

The image scan reports High findings without a Debian fix, most of them in packages the server never runs. The owner decided to keep the Debian base, remove unnecessary set-user-ID and set-group-ID permissions and unused packages by supported methods, and judge what remains.

## Decision

The runtime stage, after creating the `kost` user:

- purges `mount`, `adduser`, `passwd`, `apt`, `libapt-pkg7.0`, `sqv` and `debian-archive-keyring` with `dpkg --purge`, without any force option. None is essential or protected, and nothing kept in the image depends on them.
- removes every set-user-ID and set-group-ID bit on the image's file system.

The one forced removal stays the one of [ADR 0005](0005-runtime-image-without-perl.md).

## Correction, 2026-12-31

The first list left out `adduser`, which is in the base image and depends on `passwd`, so `dpkg` rightly refused to remove `passwd` and the image could not be built ([run 53020480726](https://github.com/OnlyDrey/Kost/actions/runs/53020480726)). `adduser` creates accounts and is not used in the container either; it goes too. The list was then checked against the package database of the base image, with the packages the Dockerfile adds: nothing that stays depends on anything that goes, apart from Perl. A build has not confirmed it yet.

No force option was added. If a later base image brings another package that needs one of these, the build must stop again.

## Not done

- `util-linux`, `bsdutils`, `login`, the ncurses packages and `bash` are essential or protected. Removing them means forcing what Debian does not support.
- The system SQLite library and ACL library are needed by packages that stay.
- Libraries that only the removed packages used stay where their removal would gain nothing and risk a broken image.

## Consequences

- Nothing in the container can gain rights through a set-user-ID program, also when it is started without the shipped `no-new-privileges` setting.
- Packages cannot be installed or accounts changed inside the container. An image built on top of Kost must start from a Debian base.
- The [container checks](../../../scripts/test-container.mjs) require both properties and must pass before this image is published.
- To revert, remove the two lines from the Dockerfile.
