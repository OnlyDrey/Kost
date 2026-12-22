# Local Workspace Migration Guide (`REPO-001`)

> **Who needs this guide?** Local Windows installations created before the `REPO-001` relocation, where ignored local files live under legacy paths (`apps/api/.env`, `apps/web/.env.local`, `apps/api/data/kost-integration.db`).  
> **Docker Compose / Portainer users:** **No database migration is required.** Container volume mounts (`/data/kost.db`, `/backups`) and internal container paths are unchanged.

---

## 1. What changed

The pnpm application workspace moved from the repository root into `app/`:

| Local file / directory | Previous path | New path |
|---|---|---|
| Backend environment | `apps/api/.env` | `app/apps/api/.env` |
| Frontend environment | `apps/web/.env.local` | `app/apps/web/.env.local` |
| SQLite database (+ `-wal`/`-shm`/`-journal`) | `apps/api/data/kost-integration.db` | `app/apps/api/data/kost-integration.db` |
| Local backups & uploads | `apps/api/data/backups/`, `apps/api/data/uploads/` | `app/apps/api/data/backups/`, `app/apps/api/data/uploads/` |
| Runtime logs & PID state | `.kost-runtime/` | `.kost-runtime/` *(unchanged)* |

Because `DATABASE_URL="file:../data/kost-integration.db"` in `.env` is relative to `prisma/schema.prisma`, migrating `apps/api/.env` and `apps/api/data/*` into `app/apps/api/` preserves the exact database path and encryption keys without rewriting secrets.

---

## 2. Exact PowerShell migration commands (Windows PowerShell 5.1)

Run from the repository root (`C:\Users\arkasa\Git\Kost`):

```powershell
# 1. Stop any running Kost services cleanly (use your elevated terminal if Kost was started elevated)
.\scripts\kost-local.ps1 stop

# 2. Install dependencies inside the new app/ workspace using the frozen lockfile
Push-Location app; pnpm install --frozen-lockfile; Pop-Location

# 3. Preview what will be migrated (read-only dry run; modifies nothing)
.\scripts\kost-local.ps1 migrate-local -DryRun

# 4. Copy existing .env files, SQLite database (+ companion WAL/SHM/journal), backups, and uploads
#    Verifies SHA-256 checksums before/after, aborts on any conflict, and preserves legacy originals for rollback
.\scripts\kost-local.ps1 migrate-local

# 5. Regenerate Prisma Client inside app/ and ensure all migrations are applied (non-destructive)
.\scripts\kost-local.ps1 migrate

# 6. Start Kost and verify health, readiness, and API proxy
.\scripts\kost-local.ps1 start
.\scripts\kost-local.ps1 status
```

### Safety protections built into `migrate-local`
- Refuses to run while managed Kost processes or listeners on ports `3001`/`5173` are active.
- Scans all destination paths before copying; if any destination file already exists with a different SHA-256 hash, **aborts immediately without overwriting**.
- Repeatable/idempotent: files already matching SHA-256 at the destination are skipped cleanly (`[SKIP-IDENTICAL]`).
- Preserves your original legacy files under `apps/` untouched as an immediate rollback copy.
- `start`, `init-env`, and `migrate` detect pending legacy `apps/api/.env` files and refuse to silently generate new secrets or create a new empty database.

---

## 3. Rollback procedure

Because `migrate-local` copies files and preserves your original `apps/` local files untouched:

1. Stop Kost: `.\scripts\kost-local.ps1 stop`
2. If you want to revert to the pre-`REPO-001` commit, check out the previous commit (`git checkout <pre-repo-001-sha>`). Your original `apps/api/.env`, `apps/web/.env.local`, and `apps/api/data/kost-integration.db` remain intact at their legacy paths.
3. Once you have verified your migrated installation under `app/` works as expected (login, household data, history, avatar, backups), you may optionally archive or delete the leftover untracked legacy `apps/` directory and old root `node_modules/` folder.
