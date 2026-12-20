<!-- LOGO -->
<h1 align="center">
  <img src="assets/branding/app.png" alt="Kost app icon" width="200">
  <br>Kost
</h1>
<p align="center">
  <b>Household finance</b> · Shared costs, salary, payments, settlements and debt.
  <br>
  <br>
  <a href="docs/README.md">Documentation</a>
  ·
  <a href="docs/README.md#quick-start">Quick Start</a>
  ·
  <a href="docs/deployment/docker.md">Build &amp; Deployment</a>
  ·
  <a href="docs/requirements/functional-requirements.md">Features</a>
  ·
  <a href="docs/development/development-guide.md">Development</a>
  ·
  <a href="https://github.com/OnlyDrey/Kost/releases">GitHub Releases</a>
</p>

---

## Overview

Kost is a self-hosted household finance planning and administration application. It replaces a spreadsheet-based workflow for salary, shared expense allocation, payments, contributions, settlements and debt. It is not a receipt tracker, bank account ledger, bank integration or investment application.

**Development target:** 3.0.0 (initial development version: 3.0.0-alpha.1). The `v3.0.0` branch is a new, independent codebase; the existing branches and releases remain untouched.

## Current status

Foundation documentation and the approved visual identity are being established for review. No production frontend, API, database, installer or Docker image is available from this branch yet. The existing Kost Concept v0.16 is a visual and workflow reference, not production code.

The implementation is frontend-first: React/TypeScript/Vite, reusable UI components, a typed API boundary and fictional mock data. After review, build the NestJS/Prisma/SQLite backend separately and replace the mock transport. Do not use the prototype as a financial engine. See [HANDOVER.md](HANDOVER.md) before contributing.

## Start here

- [Product specification](docs/product/product-specification.md)
- [Functional requirements](docs/requirements/functional-requirements.md)
- [Business rules](docs/requirements/business-rules.md)
- [Non-functional requirements](docs/requirements/non-functional-requirements.md)
- [Decision register](docs/requirements/decision-register.md)
- [Architecture](docs/architecture/overview.md) and [logical data model](docs/architecture/data-model.md)
- [API contract plan](docs/api/api-specification.md)
- [Design system and UX](docs/design/design-system.md), [navigation](docs/design/navigation.md), [branding](docs/design/branding.md)
- [Implementation plan](docs/development/implementation-plan.md), [developer guide](docs/development/development-guide.md)
- [Test strategy](docs/testing/test-strategy.md), [acceptance criteria](docs/testing/acceptance-criteria.md)
- [Docker and deployment](docs/deployment/docker.md), [backup and restore](docs/deployment/backup-and-restore.md)
- [Repository agent instructions](AGENTS.md)

All implementation and technical documentation are in English. The first stable release supports Norwegian Bokmål and English. Code is licensed under GPL-3.0 (see [LICENSE](LICENSE)); third-party assets retain their respective license and notices.

Do not use real household information in development fixtures, tests, screenshots or published artifacts.
