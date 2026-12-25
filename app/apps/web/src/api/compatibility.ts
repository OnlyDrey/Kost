/** The release version. An API test keeps it equal to every package manifest. */
export const WEB_VERSION = "3.0.0-alpha.1";

/** The API contract this web build was written against, and the oldest server it can use. */
export const WEB_CONTRACT = 1;
export const MIN_API_CONTRACT = 1;

/** A server from before the contract was declared is contract 1. */
export function incompatibleWith(server: { apiContract?: number; minimumWebContract?: number }): "server-older" | "web-older" | null {
  if ((server.minimumWebContract ?? 1) > WEB_CONTRACT) return "web-older";
  if ((server.apiContract ?? 1) < MIN_API_CONTRACT) return "server-older";
  return null;
}
