# Development handover

Branch: `v3.0.0` (independent repository history). Target: `3.0.0-alpha.1`.

## Current phase

WP-00 foundation requirements, design and branding: **ready for product-owner review**. This commit is documentation and approved asset source, not an application release. The root commit is the user's `8083281a6f2cbd88177c9febb51a5ae8649b4c5c`. Existing branches must not be modified.

## Inputs

- Requirements rounds 1–6G, UI feedback 7A, functional decisions 8A–8G and visual identity round 9 plus iterations; latest explicit decisions supersede older ones.
- Kost Concept v0.16: visual/workflow reference. Do not wholesale copy its native JavaScript or sample financial calculations. The approved exact D4 and original S5 SVGs and raster assets are in `assets/branding/`.
- Source Excel is reference only. Do not import or publish it or actual personal data.

## Next actions

1. Obtain review of consolidated decisions and blockers in the [decision register](docs/requirements/decision-register.md). Minor technical decisions can be made and documented; do not invent unresolved accounting rules.
2. WP-01: initialize TypeScript/pnpm packages, frontend shell, code quality/test configs, reproducible lockfile. Build shared contracts and mock boundary first.
3. WP-02: implement reusable components, design tokens, navigation, i18n and accessible mobile layouts. Reuse approved assets. Review screens.
4. WP-03–WP-06: implement all frontend workflows with coherent fictional data and contract-test mocks. No backend claims. Then acceptance and agent handover.
5. Backend phase: NestJS and database; complete financial/auth/authorization invariants before production; replace mock transport.

Run and document targeted tests as each package is built. There are no app commands in this foundation state. No production Docker release, PWA installation, real authorization or backend tests have been run or claimed. Full project documentation will be refined alongside implementation, with review before phase transitions.
