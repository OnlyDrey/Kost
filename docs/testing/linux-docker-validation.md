# Container validation on a Linux Docker server

**Optional.** The container part of [Full validation](../development/validation.md) normally runs in the [manual workflow](../deployment/release.md#publishing-a-controlled-beta). This is the same on a Linux AMD64 machine of your own with Docker, for finding a fault more quickly or without GitHub. It runs [`scripts/validate-container.sh`](../../scripts/validate-container.sh), which has **not yet been run on a Docker host**: treat a first failure as possibly the script's own and send back the log. The upgrade it tests starts from an earlier build, so it also runs the seven migrations added after the audit.

## What it needs

- Linux AMD64, Docker Engine, Git, and a user in the `docker` group. Node, pnpm and the Compose plugin are not needed on the server.
- Network access to Docker Hub and to the GitHub release downloads of the scanners.
- Ports 33001, 33101, 33211 and 5000 free on the loopback address.

The test runner container gets the Docker socket, which is equal to root on that machine. It runs only the scripts in this repository.

## 1. Copy the code to the server

In PowerShell on the development machine, from the repository root. A bundle carries one branch with its history, including commits that are not pushed, and nothing else. The candidate is on `v3.0.0`:

```powershell
git status --short
git bundle create "$env:TEMP\kost-v3.bundle" v3.0.0
scp "$env:TEMP\kost-v3.bundle" user@server:kost-v3.bundle
```

`git status` must print nothing: a bundle holds commits only. Replace `user@server` with your own.

## 2. Run

On the server:

```bash
git clone --branch v3.0.0 ~/kost-v3.bundle ~/kost-validation
cd ~/kost-validation
git log -1 --oneline
bash scripts/validate-container.sh
echo "exit $?"
```

To include the restore of a backup made on Windows, make one there with `node scripts\synthetic-backup.mjs <new folder>` (after `pnpm api:build` in `app/`), copy the folder to the server and set `KOST_RESTORE_SET` to its absolute path. Without it that part is reported as BLOCKED.

For a later candidate, copy a new bundle over the old one, then `git -C ~/kost-validation pull --ff-only`.

| Step | What it shows |
|---|---|
| image build, earlier image | The candidate builds, and an earlier build to upgrade from |
| Compose and Portainer files parse | The shipped deployment files are valid |
| container acceptance and isolated stack | Setup, persistence, restart, SIGTERM and kill during writes, encrypted backup, restore, interrupted restore, restore of an uploaded file, wrong and missing keys, full disk, upgrade, failed migration and rollback, read-only root filesystem, 256 MB of memory, and that nothing in the image can gain rights |
| Compose and Portainer deployments | **BLOCKED on a shared server**, see below |
| SBOM and vulnerability scan | Fails on any critical finding and on a high one that has a fix; lists the other high ones |
| release rehearsal | The version's tags name one digest that pulls back as the tested image; nothing is published |

Exit code 0 means every step passed, 1 that a step failed, 2 that a step was only blocked. **A blocked step is not a passed step.** On a shared server the expected result is exit 2 with only the deployments step blocked, and the restore from Windows if no set was given.

A single step can be repeated, for example `bash scripts/validate-container.sh acceptance`.

## 3. Send back the results

```bash
cd ~/kost-validation/.validation/container
cat summary.txt
grep -E "^(FAIL|[0-9]+ passed)" acceptance.log
tail -n 60 scan.log
```

The folder also holds `sbom.spdx.json`, `vulnerabilities.json` and `release-record.json`. Keep it with the release. The logs hold synthetic data only; the checks fail if a generated key or password reaches a container log.

## What it uses, and cleanup

| Kind | Names |
|---|---|
| Containers | `kost-acceptance-*`, `kost-validation-*`, `kost-a4-check-*`, `kost-rehearsal-registry` |
| Volumes | `kost-acceptance-*`, `kost-validation_data`, `kost-validation_backups`, `kost-a4-check_*` |
| Networks | `kost-acceptance-net`, `kost-validation_isolated`, `kost-a4-check_isolated` |
| Images | `kost-validation:candidate`, `:earlier`, `:runner`, `127.0.0.1:5000/kost` |

The isolated Compose stack is [`deploy/validation/compose.yml`](../../deploy/validation/compose.yml). Remove the test resources, and only those:

```bash
cd ~/kost-validation
bash scripts/validate-container.sh cleanup
```

It leaves the base images, the build cache and the results. When you no longer need them: `rm -rf ~/kost-validation ~/kost-v3.bundle`. Do not use `docker system prune` for this; it removes other projects' resources too.

## Compose and Portainer deployments

This step runs the shipped files as written: container `kost-app`, port 3001, and Portainer with the Docker socket. Run it **only on a throwaway machine**, such as a new virtual machine that you delete afterwards:

```bash
KOST_DISPOSABLE_HOST=yes bash scripts/validate-container.sh
```

It refuses to run where a `kost-app` container or a `kost_` volume exists, or where one of its ports is busy. Release acceptance needs this step to pass.
