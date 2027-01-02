<!-- LOGO -->
<h1 align="center">
  <img src="docs/assets/branding/app.png" alt="Kost app icon" width="200">
  <br>Kost
</h1>
<p align="center">
  <b>Household finance</b> · Shared costs, salary, payments, settlements and debt.
  <br>
  <br>
  <a href="docs/README.md">Documentation</a>
  ·
  <a href="#quick-start">Quick Start</a>
  ·
  <a href="docs/deployment/docker.md">Docker &amp; Portainer</a>
  ·
  <a href="docs/requirements/functional-requirements.md">Features</a>
  ·
  <a href="docs/development/development-guide.md">Development</a>
  ·
  <a href="https://github.com/OnlyDrey/Kost/releases">GitHub Releases</a>
</p>

---

## Overview

Kost is a self-hosted household finance planning and administration application. It replaces spreadsheet-based workflows for salary, shared expense allocation, payments, contributions, settlements and debt. It is not a receipt tracker, bank account ledger, bank integration or investment application.

**Development branch:** `v3.0.0` (version `3.0.0-beta.1`). The application workspace (React + Vite PWA, NestJS + Prisma + SQLite API, shared packages and pnpm lockfile) lives under [`app/`](app/).

> **Deployment status:** Interactive activation, backend/frontend integration, and Windows local lifecycle validation are implemented and tested on `v3.0.0`. The previous beta passed CI container acceptance and was published. The simplified shared Compose file and channel alias changes still need their own runtime validation; production acceptance and physical iOS PWA checks remain separate. See [HANDOVER.md](docs/development/HANDOVER.md) for current verification status.

## Quick start

Kost uses a deployment-independent **interactive activation** flow (`KOST_SETUP_MODE=interactive` by default). You do not need to manually edit `.env` files to retrieve a bootstrap token.

### Docker Compose or Portainer

Use [`deploy/docker-compose.yml`](deploy/docker-compose.yml) for either tool. It pulls the published image and contains only the standard deployment settings. Supply three values: `APP_ENCRYPTION_KEY`, a different `BACKUP_ENCRYPTION_KEY`, and the exact HTTPS address in `CORS_ORIGINS`.

```bash
docker compose -f deploy/docker-compose.yml pull
docker compose -f deploy/docker-compose.yml up -d
docker compose -f deploy/docker-compose.yml exec kost kost setup-code
```

For Portainer, paste that same Compose file into a Stack and run `kost setup-code` in the container console. See [setup, updates and advanced options](docs/deployment/docker.md). The beta channel alias is created at the first publication with the updated workflow; until then set `KOST_IMAGE=ghcr.io/onlydrey/kost:3.0.0-beta.2`.

### Windows PowerShell 5.1 (local development & testing)

Requires Node.js 24 and pnpm (see the pinned `packageManager` in [`app/package.json`](app/package.json)). All lifecycle commands run directly from the repository root:

```powershell
corepack enable
Push-Location app; pnpm install --frozen-lockfile; Pop-Location
.\scripts\kost-local.ps1 init-env
.\scripts\kost-local.ps1 migrate
.\scripts\kost-local.ps1 start
.\scripts\kost-local.ps1 setup-code
```

> **Upgrading an existing local installation?** Follow [Local Workspace Migration](docs/deployment/local-workspace-migration.md) (`.\scripts\kost-local.ps1 migrate-local`) so your existing local `.env` files and SQLite database are preserved safely.

### Isolated frontend demo (mock mode)

```powershell
.\scripts\kost-local.ps1 start-mock
# or directly from the application workspace:
Push-Location app; pnpm dev; Pop-Location
```

Open `http://localhost:5173`. **Do not enter real financial data in mock mode.**

## Validation

Validation runs locally; GitHub Actions is started by hand only. See [validation](docs/development/validation.md).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Quick      # before a commit
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Standard   # at a milestone
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\validate.ps1 -Mode Full       # before release
```

## Repository layout

```text
Kost/
├── .github/workflows/  # Manual-only workflows (routine validation is local)
├── app/                # pnpm workspace (apps/api, apps/web, packages/*)
├── deploy/             # Docker Compose & Portainer stack manifests
├── docs/               # Specifications, architecture, backend QA, guides & branding
├── scripts/            # Windows PowerShell 5.1 lifecycle & migration helpers
├── .env.example        # Safe environment variable template
├── AGENTS.md           # Development agent instructions
└── README.md
```

## Documentation

Browse the full [Documentation Index](docs/README.md) or jump directly to:

- [Development handover & current status](docs/development/HANDOVER.md)
- [Docker & Portainer deployment](docs/deployment/docker.md) and [local workspace migration](docs/deployment/local-workspace-migration.md), [upgrading a local installation](docs/deployment/local-upgrade.md), [running Kost safely on Windows](docs/deployment/windows-production.md)
- [Backend integration, runtime & operations guide](docs/backend/integration-and-runtime-guide.md)
- [Product specification](docs/product/product-specification.md), [functional requirements](docs/requirements/functional-requirements.md), and [business rules](docs/requirements/business-rules.md)
- [Architecture overview](docs/architecture/overview.md) and [design system](docs/design/design-system.md)
- [Repository agent instructions](AGENTS.md)

All implementation and technical documentation are in English; the UI supports Norwegian Bokmål and English. Code is licensed under GPL-3.0 (see [LICENSE](LICENSE)); third-party assets retain their respective licenses and notices.

