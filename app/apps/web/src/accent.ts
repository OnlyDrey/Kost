/** The light theme's darkest surface that accent-coloured text sits on. */
const SURFACE_MUTED = "#edf1ee";

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const luminance = (rgb: number[]) => {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const mix = (a: number[], b: number[], share: number) => a.map((value, i) => Math.round(value * share + b[i]! * (1 - share)));

/** WCAG contrast ratio between two colours. */
export function contrast(a: number[], b: number[]) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/**
 * The chosen accent, darkened only as far as needed for text at WCAG AA: as text on the light
 * theme's muted and accent-tinted surfaces, and behind white button text. Colours that already
 * pass, the default among them, are returned unchanged.
 */
export function readableAccent(hex: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const chosen = channels(hex);
  for (let keep = 100; keep >= 0; keep -= 2) {
    const accent = mix(chosen, [0, 0, 0], keep / 100);
    const tinted = mix(accent, channels(SURFACE_MUTED), 0.12);
    if (contrast(accent, tinted) >= 4.5 && contrast(accent, [255, 255, 255]) >= 4.5) {
      return keep === 100 ? hex : `#${accent.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return "#000000";
}
