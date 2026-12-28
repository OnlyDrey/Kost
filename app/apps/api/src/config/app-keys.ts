import type { AppEnv } from "./env";

/**
 * The application key and the ones it replaced, the active one first. Only the active key seals and
 * signs; the others open what was made before a key change.
 */
export function applicationKeys(env: Pick<AppEnv, "APP_ENCRYPTION_KEY" | "APP_ENCRYPTION_PREVIOUS_KEYS">): string[] {
  return [env.APP_ENCRYPTION_KEY, ...env.APP_ENCRYPTION_PREVIOUS_KEYS.split(",").map((key) => key.trim()).filter(Boolean)];
}
