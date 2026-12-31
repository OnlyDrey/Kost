# Kost Documentation Index

Welcome to the Kost v3.0.0 documentation. Before contributing, read [README.md](../README.md), [AGENTS.md](../AGENTS.md), and [HANDOVER.md](development/HANDOVER.md).

## Quick links

- **Application workspace**: [`app/`](../app/) (`app/apps/api`, `app/apps/web`, `app/packages/*`)
- **Local Windows lifecycle**: [`scripts/kost-local.ps1`](../scripts/kost-local.ps1) (run from repository root)
- **Production deployment manifests**: [`deploy/`](../deploy/)

## Documentation by category

| Category | Documents |
| --- | --- |
| **Product & Requirements** | [Product specification](product/product-specification.md), [Functional requirements](requirements/functional-requirements.md), [Business rules](requirements/business-rules.md), [Non-functional requirements](requirements/non-functional-requirements.md), [Decision register](requirements/decision-register.md) |
| **Architecture & API** | [Architecture overview](architecture/overview.md), [Logical data model](architecture/data-model.md), [ADR-0001 Foundation](architecture/decisions/0001-foundation.md), [ADR-0002 Backend isolation](architecture/decisions/0002-backend-isolation-and-persistence.md), [API contract plan](api/api-specification.md), [Generated OpenAPI spec](backend/openapi.json) |
| **Design & Branding** | [Branding](design/branding.md), [Design system](design/design-system.md), [Navigation](design/navigation.md), [Canonical branding assets](assets/branding/) |
| **Deployment & Operations** | [Running Kost safely on Windows](deployment/windows-production.md), [Upgrading on Windows](deployment/local-upgrade.md), [Docker & Portainer guide](deployment/docker.md), [Releasing Kost](deployment/release.md), [Local workspace migration](deployment/local-workspace-migration.md), [Backup & restore](deployment/backup-and-restore.md), [Backend integration & runtime guide](backend/integration-and-runtime-guide.md), [Docker validation procedure](backend/docker-validation-procedure.md), [Operations & deployment](backend/operations-and-deployment.md) |
| **Backend Verification & Security** | [Backend tracker](backend/README.md), [Verification report](backend/verification-report.md), [Security & threat model](backend/security-and-threat-model.md), [Dependency advisory assessment](backend/dependency-advisory-assessment.md), [Approved owner decisions](backend/owner-decisions-br-open.md), [Financial calculations](backend/financial-calculations.md), [Requirements traceability](backend/requirements-traceability.md), [API verification matrix](backend/api-verification-matrix.md), [Defect register](backend/defect-register.md) |
| **Development & Testing** | [Development handover](development/HANDOVER.md), [Audit remediation](development/REMEDIATION_PROGRESS.md), [Development guide](development/development-guide.md), [Implementation plan](development/implementation-plan.md), [Frontend handoff](development/frontend-handoff.md), [Test strategy](testing/test-strategy.md), [Acceptance criteria](testing/acceptance-criteria.md), [Manual acceptance](testing/manual-acceptance.md), [Restoring a backup on a disposable machine](testing/restore-acceptance.md) |
