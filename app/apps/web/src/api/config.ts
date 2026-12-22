export type ApiMode = "mock" | "real";

export function resolveApiMode(
  override?: ApiMode,
  envMode = import.meta.env.VITE_KOST_API_MODE as string | undefined,
  isProd = import.meta.env.PROD,
  viteMode = import.meta.env.MODE,
): ApiMode {
  if (override === "mock" || override === "real") return override;
  const normalized = envMode?.trim().toLowerCase();
  if (normalized === "real") return "real";
  if (normalized === "mock") {
    // Prevent accidental mock mode in production deployments unless explicitly built for test/dev.
    if (isProd && viteMode === "production") {
      return "real";
    }
    return "mock";
  }
  if (viteMode === "test") return "mock";
  return isProd ? "real" : "mock";
}

export function resolveApiBaseUrl(
  raw = import.meta.env.VITE_KOST_API_BASE_URL as string | undefined,
): string {
  const value = (raw ?? "/api/v1").trim().replace(/\/+$/, "");
  if (!value || value === "/api") return "/api/v1";
  return value;
}
