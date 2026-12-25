/** The release version. A test keeps it equal to every package manifest. */
export const APP_VERSION = "3.0.0-alpha.1";

/**
 * Compatibility between a web build and this server. Raise API_CONTRACT when a
 * change needs a newer web build to be safe; raise MIN_WEB_CONTRACT when older
 * web builds must stop writing.
 */
export const API_CONTRACT = 1;
export const MIN_WEB_CONTRACT = 1;
