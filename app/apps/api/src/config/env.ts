import { existsSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { z } from "zod";

const booleanString = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === "boolean") return val;
    return val.toLowerCase() === "true" || val === "1";
  });

/**
 * Whose X-Forwarded-* headers count: nobody (false), the machine that connects (true), or only
 * the listed proxies. Without a list, anyone who can reach the port directly chooses their own
 * address in rate limits and security logs.
 */
const trustedProxies = z
  .union([z.boolean(), z.string()])
  .transform((value, ctx): boolean | string[] => {
    if (typeof value === "boolean") return value;
    const text = value.trim().toLowerCase();
    if (["", "false", "0"].includes(text)) return false;
    if (["true", "1"].includes(text)) return true;
    const list = text.split(",").map((entry) => entry.trim()).filter(Boolean);
    const known = (entry: string) => {
      if (["loopback", "linklocal", "uniquelocal"].includes(entry)) return true;
      const [address, prefix, ...rest] = entry.split("/");
      const version = isIP(address!);
      return version > 0 && !rest.length &&
        (prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) >= 1 && Number(prefix) <= (version === 4 ? 32 : 128)));
    };
    if (!list.every(known)) {
      ctx.addIssue({ code: "custom", message: "TRUST_PROXY must be true, false or a comma-separated list of proxy addresses" });
      return z.NEVER;
    }
    return list;
  });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  HOST: z.string().min(1).default("127.0.0.1"),
  DATABASE_URL: z.string().min(1).default("file:../data/kost-dev.db"),
  DATA_DIR: z.string().min(1).default("./data"),
  BACKUP_DIR: z.string().min(1).default("./data/backups"),
  UPLOAD_DIR: z.string().min(1).default("./data/uploads"),
  APP_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "APP_ENCRYPTION_KEY must be a 64-char hex string (32 bytes)")
    .default("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
  // Keys this one replaced: they open two-factor secrets and backup signatures made before the change.
  APP_ENCRYPTION_PREVIOUS_KEYS: z
    .string()
    .regex(/^\s*([0-9a-fA-F]{64}(\s*,\s*[0-9a-fA-F]{64})*)?\s*$/, "APP_ENCRYPTION_PREVIOUS_KEYS must be 64-char hex strings separated by commas")
    .default(""),
  // Seals backups (PD-16). Kept apart from APP_ENCRYPTION_KEY and from the backups themselves.
  BACKUP_ENCRYPTION_KEY: z
    .string()
    .regex(/^([0-9a-fA-F]{64})?$/, "BACKUP_ENCRYPTION_KEY must be a 64-char hex string (32 bytes)")
    .default(""),
  BACKUP_ENCRYPTION_PREVIOUS_KEYS: z
    .string()
    .regex(/^\s*([0-9a-fA-F]{64}(\s*,\s*[0-9a-fA-F]{64})*)?\s*$/, "BACKUP_ENCRYPTION_PREVIOUS_KEYS must be 64-char hex strings separated by commas")
    .default(""),
  KOST_SETUP_MODE: z.enum(["interactive", "bootstrap"]).default("interactive"),
  SETUP_BOOTSTRAP_TOKEN: z.string().optional().default(""),
  STATIC_WEB_DIR: z.string().optional().default(""),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  COOKIE_SECURE: booleanString.default(false),
  COOKIE_SAME_SITE: z.enum(["strict", "lax", "none"]).default("lax"),
  TRUST_PROXY: trustedProxies.default(false),
  RATE_LIMIT_TTL_MS: z.coerce.number().int().min(1000).default(60000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  SCHEDULER_ENABLED: booleanString.default(true),
  // Days before an old upgrade or restore copy may be removed (PD-20); 0 keeps them all.
  RECOVERY_RETENTION_DAYS: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().min(0).max(3650).default(30),
  ),
  JSON_BODY_LIMIT: z.string().default("2mb"),
  // Largest backup file the restore upload accepts. It is streamed to disk, not held in memory.
  BACKUP_UPLOAD_LIMIT: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().regex(/^\s*[1-9]\d*\s*(kb|mb|gb)\s*$/i, "BACKUP_UPLOAD_LIMIT must be a size such as 250mb")
      .default("250mb")
      .transform((value) => {
        const [, size, unit] = /(\d+)\s*(kb|mb|gb)/i.exec(value)!;
        return Number(size) * 1024 ** ({ kb: 1, mb: 2, gb: 3 }[unit!.toLowerCase() as "kb" | "mb" | "gb"]);
      }),
  ),
});

export type AppEnv = z.infer<typeof envSchema>;

const DEV_DEFAULT_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

let cachedEnv: AppEnv | null = null;
let dotenvLoaded = false;

/**
 * Loads key=value pairs from local apps/api/.env without overriding
 * already-set process environment variables. Skipped during automated tests.
 */
export function loadLocalDotenvIfPresent(): void {
  if (dotenvLoaded || process.env.NODE_ENV === "test") return;
  dotenvLoaded = true;
  // A named file is the only one read, so that no other installation's settings are picked up.
  const named = process.env.KOST_ENV_FILE;
  const candidates = named ? [resolve(named)] : [
    resolve(process.cwd(), ".env"),
    resolve(process.cwd(), "apps/api/.env"),
  ];
  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue;
    const content = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (!/^[A-Z0-9_]+$/i.test(key) || process.env[key] !== undefined) continue;
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
    break;
  }
}

export function loadEnv(raw?: Record<string, string | undefined>): AppEnv {
  if (!raw) {
    loadLocalDotenvIfPresent();
  }
  const source = raw ?? process.env;
  const parsed = envSchema.parse(source);
  if (parsed.NODE_ENV === "production" && parsed.APP_ENCRYPTION_KEY === DEV_DEFAULT_KEY) {
    throw new Error(
      "Refusing to start in production with the default development APP_ENCRYPTION_KEY.",
    );
  }
  if (parsed.BACKUP_ENCRYPTION_KEY && parsed.BACKUP_ENCRYPTION_KEY.toLowerCase() === parsed.APP_ENCRYPTION_KEY.toLowerCase()) {
    throw new Error("BACKUP_ENCRYPTION_KEY must differ from APP_ENCRYPTION_KEY.");
  }
  // The development origin is never assumed for a real installation.
  if (parsed.NODE_ENV === "production" && !source.CORS_ORIGINS?.trim()) {
    throw new Error("CORS_ORIGINS must name the origin the app is opened from in production.");
  }
  if (
    parsed.KOST_SETUP_MODE === "bootstrap" &&
    parsed.SETUP_BOOTSTRAP_TOKEN.trim().length < 16
  ) {
    throw new Error(
      "KOST_SETUP_MODE=bootstrap requires SETUP_BOOTSTRAP_TOKEN to be explicitly set (minimum 16 characters).",
    );
  }
  return parsed;
}

/** Settings that work but leave a real installation less protected than its operator may think. */
export function startupWarnings(env: AppEnv): string[] {
  if (env.NODE_ENV !== "production") return [];
  const warnings: string[] = [];
  if (!env.COOKIE_SECURE) {
    warnings.push("COOKIE_SECURE is false: a sign-in made without HTTPS sends its cookie unprotected. Set COOKIE_SECURE=true when Kost is opened over HTTPS.");
  }
  if (env.CORS_ORIGINS.split(",").some((origin) => /^http:\/\/(?!localhost\b|127\.|\[::1\])/i.test(origin.trim()))) {
    warnings.push("CORS_ORIGINS contains an http:// address: sign-in details and amounts are readable on the network. Use HTTPS.");
  }
  return warnings;
}

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
