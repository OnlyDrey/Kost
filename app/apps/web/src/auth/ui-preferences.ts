export type UiLanguage = "nb" | "en";
export type UiTheme = "light" | "dark" | "system";

export const UI_LANGUAGE_STORAGE_KEY = "kost.ui.language";
export const UI_THEME_STORAGE_KEY = "kost.ui.theme";

const LIGHT_THEME_COLOR = "#f3f5f3";
const DARK_THEME_COLOR = "#141a17";

function safeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readStoredLanguage(): UiLanguage {
  const stored = safeStorage()?.getItem(UI_LANGUAGE_STORAGE_KEY);
  if (stored === "nb" || stored === "en") return stored;
  if (
    typeof document !== "undefined" &&
    document.documentElement.lang.toLowerCase().startsWith("en")
  ) {
    return "en";
  }
  return "nb";
}

export function writeStoredLanguage(lang: UiLanguage): void {
  try {
    safeStorage()?.setItem(UI_LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage quota or private browsing errors
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = lang;
  }
}

export function readStoredTheme(): UiTheme {
  const stored = safeStorage()?.getItem(UI_THEME_STORAGE_KEY);
  if (stored === "light" || stored === "dark" || stored === "system") {
    return stored;
  }
  return "system";
}

export function writeStoredTheme(theme: UiTheme): void {
  try {
    safeStorage()?.setItem(UI_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function resolveEffectiveTheme(theme: UiTheme): "light" | "dark" {
  if (theme === "light" || theme === "dark") return theme;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "light";
}

export function applyThemeToDocument(theme: UiTheme): "light" | "dark" {
  const effective = resolveEffectiveTheme(theme);
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = effective;
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (meta) {
      meta.content =
        effective === "dark" ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
    }
  }
  return effective;
}
