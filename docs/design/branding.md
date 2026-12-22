# Kost visual identity

## Approved design

The product name is **Kost** (capital K, no trailing period). Use Inter, with a modern, minimal Nordic Finance visual direction. The brand identity is fixed for the installation; personal accent colors may change the in-app logo, not the approved default installed icon.

| Context | Asset |
| --- | --- |
| Desktop sidebar and mobile header | Ledger Round D4 symbol with the Kost wordmark |
| Browser favicon | D4 symbol, without wordmark |
| PWA / home screen / Apple touch icon | Original S5 Abstract Layers, centered Kost wordmark |
| Optional decorative surfaces | Original S5 diagonal rounded layers, without duplicating the wordmark |

### Ledger Round D4

Source: [ledger-d4.svg](../assets/branding/ledger-d4.svg). Use an inline SVG component in the web package when implemented.

The two identical 21 × 10-unit shapes retain the approved rounded ends and one square lower corner each. Their centers are offset horizontally by 11 units (5.5 units on either side of the overall center), with a vertical gap of 5 units. Overall mark bounds are 32 × 25 units. Preserve this geometry, including on mobile and collapsed navigation. The mark uses `currentColor`, inherited from the contrast-aware accent token. Default accent: `#386c56`. In dark mode use the existing lighter accent ink for readability.

### Original S5 — Abstract Layers

Source: [abstract-layers-s5.svg](../assets/branding/abstract-layers-s5.svg). This is the approved original S5, not the later L1 reinterpretation.

- View box: 100 × 100; outer corner radius 22.
- Background: `#202b26`.
- Layer group: rotation **−42°** about (50, 50).
- Four unchanged layer fills: `#3c5b4a`, `#33483d`, `#2b4034`, `#466752`. Preserve the single subtle outline on the first layer only (`#a9cbb9`, width 0.6, opacity 0.25).
- Wordmark: centered, Inter Bold (700), 31 SVG units, letter spacing −1.3, color `#edf3ef`.
- Do not apply the D4 symbol or additional decorative elements inside S5. Do not alter the layer positions, radii, colors or wordmark proportions without explicit approval.

Keep the canonical SVG editable. Render PNGs with Inter Bold available locally. The supplied 192 × 192 and 512 × 512 PNGs are ordinary manifest icons, not maskable icons. The supplied 180 × 180 PNG is served unchanged at the conventional root path /apple-touch-icon.png and explicitly linked with sizes="180x180". The branded asset remains available at its original path. The favicon is D4 in the default green (with a lighter system-dark SVG variant); a 32 × 32 PNG provides a fallback.

## Implementation and acceptance

- Keep the wordmark and symbol consistent on desktop and mobile.
- Check the logo in light, dark and system themes and with every permitted personal accent.
- Preserve the approved D4 proportions, S5 composition, and clear legibility at small sizes.
- Confirm the favicon, manifest, PNG dimensions and iOS Apple touch icon resolve without errors.
- Revalidate on real iOS and Android installation. Browsers and installed PWA launchers may retain previously installed icon assets; an ordinary reload may not update the home-screen icon. Reinstall if an existing icon is retained, without deleting application data unless a backup is available.
- Do not add offline financial data caching or expose private financial information through branding assets.

These approved assets are canonical for Kost v3. The original S5 PNG at `docs/assets/branding/app.png` is the README logo. The frontend must integrate the manifest, favicon and Apple touch assets in its build. No icon variants may replace the approved originals without approval.
