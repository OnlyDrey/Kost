# ADR 0001 — Independent v3, frontend-first modular architecture

Status: Accepted product direction; detailed contracts review required.

## Context

Existing Kost development versions are incomplete and have different codebases. Concept v0.16 is a design/workflow reference. The user explicitly approved a new orphan branch, frontend and docs first, backend after. User-approved requirements rounds 1–9 remain in force except documented supersession.

## Decision

Use branch `v3.0.0` and a clean source tree; don't merge or copy historical implementation wholesale. Build React/TypeScript/Vite UI, shared typed contracts and mock transport; implement production NestJS/Prisma/SQLite separately. Keep calculations independent of transport and database. Preserve exact D4 and original S5 identity, use Inter and user accent. Use pnpm workspaces, English code/docs, GPL-3.0.

## Consequences

Frontend is testable without running an API and can be handed to a backend agent. Mock-only behaviors must be marked as such; no production access/security claims. Actual API/DB migration remains separate work. No change to old branches/tags. No stable release before all mandatory requirements and quality gates pass.
