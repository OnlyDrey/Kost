# Restoring a backup on a disposable Docker machine (A4)

The procedure for [acceptance item A4](manual-acceptance.md#a-your-own-installation): a real backup, fetched from its off-host copy, is restored in a published beta image on a machine that is erased afterwards. The owner carries it out. Nobody else sees the backup, the keys or the figures.

**Status: not performed.** The [container checks](../../scripts/test-container.mjs) cover the same restore with synthetic data (`--restore-set`), and they have not run in a container yet.

| A4 requires | Where |
|---|---|
| The encrypted backup comes from the off-host copy, not from the server | [4](#4-the-real-restore) |
| The keys come from the password manager | [4](#4-the-real-restore) |
| Database integrity and images | [3](#3-restore-and-check), steps 3 and 6 |
| Password and two-factor sign-in; sessions from before are gone | [3](#3-restore-and-check), steps 4 and 6 |
| One closed month compared | [4](#4-the-real-restore) |
| The installation in use is not touched | [1](#1-the-machine), [4](#4-the-real-restore) |
| Everything is erased | [5](#5-erase-everything) |

## 1. The machine

A new virtual machine that is used for this only. Debian 13, 2 virtual CPUs, 4 GB of memory, 32 GB of disk.

- **Encrypted disk.** Choose "Guided - use entire disk and set up encrypted LVM" in the installer. Swap is then encrypted too.
- **No copies of it.** No snapshots, no backup job, no replication, and memory ballooning off. In Proxmox, clear "Backup" on the disk and leave the machine out of every backup job.
- **A network of its own.** In the hypervisor's firewall, allow SSH in from your own computer only, and block everything towards the network where the installation in use runs. Leave the way out to the internet open until step 2 is done.
- **Docker Engine and the Compose plugin** from [Docker's own repository](https://docs.docker.com/engine/install/debian/). No Portainer, no other container.

Do not use a machine that runs, or will run, a household's Kost.

## 2. The image

The package is private, so the machine needs a token to read it. On GitHub, make a **classic** token with the scope `read:packages` only, that expires tomorrow. Take the digest from the publication record of the workflow run.

```bash
umask 077
mkdir ~/a4 && cd ~/a4
read -rsp 'Token: ' TOKEN; echo
printf '%s' "$TOKEN" | docker login ghcr.io -u <github-user> --password-stdin; unset TOKEN
docker pull ghcr.io/onlydrey/kost@sha256:<digest>
docker logout ghcr.io
docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' ghcr.io/onlydrey/kost@sha256:<digest>
```

The last line must print the commit in the publication record. Then delete the token on GitHub, copy [`deploy/acceptance/compose.yml`](../../deploy/acceptance/compose.yml) to `~/a4/compose.yml`, and **block all traffic out of the machine** in the hypervisor's firewall. Check it from the machine; both must fail:

```bash
curl -m 5 https://github.com
curl -m 5 http://<address of the installation in use>:<port>
date -u      # must be right to within half a minute, or two-factor codes are refused
```

## 3. Restore and check

First with synthetic data, all the way through [step 5's first command](#5-erase-everything). On the Windows development machine, from the repository root, after `pnpm api:build` in `app/`:

```powershell
node scripts\synthetic-backup.mjs $env:TEMP\kost-a4-synthetic
scp -r $env:TEMP\kost-a4-synthetic\server user@machine:a4/incoming
scp $env:TEMP\kost-a4-synthetic\restore.env user@machine:a4/a4.env
```

On the machine:

```bash
cd ~/a4
a4() { docker compose --env-file ~/a4/a4.env -f ~/a4/compose.yml "$@"; }
echo "KOST_A4_IMAGE=ghcr.io/onlydrey/kost@sha256:<digest>" >> a4.env
echo "KOST_A4_BACKUP=$(cd incoming && ls -d *.kostenc *.kostset 2>/dev/null | head -n 1)" >> a4.env
grep KOST_A4 a4.env                        # one image and one file name
sudo chown -R 1001:1001 incoming           # the user the container runs as
```

| | Command | Expected |
|---|---|---|
| 1 | `a4 run --rm -e APP_ENCRYPTION_KEY=$(openssl rand -hex 32) -e BACKUP_ENCRYPTION_KEY=$(openssl rand -hex 32) restore` | `Restore failed`: other keys do not open it |
| 2 | `a4 run --rm restore` | `Restore verified`, and the number of images restored |
| 3 | `a4 run --rm verify --restorable` and `a4 run --rm verify --financial` | Accepted; and `"ok":true`, or only findings you already know from the installation in use |
| 4 | The command below | `0` |
| 5 | `a4 up -d`, then `a4 ps` | `healthy`, on `127.0.0.1:33201` only |

```bash
a4 run --rm --entrypoint node verify -e 'const {DatabaseSync}=require("node:sqlite");console.log(new DatabaseSync("/data/kost.db").prepare("SELECT count(*) AS open FROM sessions WHERE revoked_at IS NULL").get().open)'
```

**6. Sign in.** Open a tunnel from your own computer and leave it running:

```powershell
ssh -N -L 33201:127.0.0.1:33201 user@machine
```

For the synthetic backup, let the script sign in and compare. It must print PASS on every line:

```powershell
node scripts\synthetic-backup.mjs verify $env:TEMP\kost-a4-synthetic http://127.0.0.1:33201
```

**Go on only when every step gave the expected result.** Then erase the synthetic run: `a4 --profile tools down -v`, `sudo rm -rf ~/a4/incoming ~/a4/a4.env`.

## 4. The real restore

1. Fetch the newest backup **from the off-host copy**, not from the server: the `.kostset` file, or the `.kostenc` file with its `.uploads` folder and `.uploads.sha256.json`. Make the folder with `mkdir ~/a4/incoming` and copy the backup into it with `scp`. Note its date and time: that is how much would have been lost.
2. Take the keys from the password manager. They are typed without being shown and do not reach the command history. If the installation has earlier keys and the backup is older than the change, add them the same way as `APP_ENCRYPTION_PREVIOUS_KEYS` and `BACKUP_ENCRYPTION_PREVIOUS_KEYS`.

   ```bash
   cd ~/a4; umask 077; : > a4.env
   for name in APP_ENCRYPTION_KEY BACKUP_ENCRYPTION_KEY; do
     read -rsp "$name: " VALUE; echo; printf '%s=%s\n' "$name" "$VALUE" >> a4.env
   done; unset VALUE
   ```

3. Do the four commands under "On the machine" and steps 1 to 5 above. The first `echo` line and `a4()` are the same.
4. Open `http://127.0.0.1:33201` through the tunnel, in a private browser window.

| Check | Expected |
|---|---|
| Sign in with the right password and a wrong code | Refused |
| Sign in with the password and a code from your authenticator | Works |
| Profile pictures and other images | Shown |
| One closed month: total, each person's share, contributions and settlements | The same figures as in the installation in use, which you only look at |
| Loan balances, and the newest entry before the backup | As expected for the time of the backup |
| System and data | Scheduled jobs have not run here |
| The installation in use, afterwards | Healthy, and nothing new in its history from this test |

If something differs, stop. Turn the machine off rather than erasing it, and pass on only the step and an error text without names or figures.

## 5. Erase everything

```bash
a4 --profile tools down -v
docker volume ls -q; docker ps -aq          # both empty
sudo rm -rf ~/a4
lsblk -o NAME,FSTYPE | grep crypto_LUKS     # the encrypted partition, for example sda5
sudo cryptsetup luksErase /dev/<partition>  # asks for YES; the disk can never be opened again
sudo poweroff -f
```

Then delete the machine **with its disk** in the hypervisor, and confirm that no snapshot or backup of it exists. Close the private window and the tunnel, delete `$env:TEMP\kost-a4-synthetic`, and check that the token is gone from GitHub.

## 6. Record

Write down the date, the image digest, the age of the backup, how long steps 2 to 5 took, and pass or fail for each line, without names or figures. A4 is passed when every line passed with the real backup. That says a backup can be restored. It does not show that backups are made and copied off the host often enough ([recovery point](../deployment/release.md#before-docker-runs-a-household)).
