import { PendingOperations } from "./pending-operations";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly isNetworkError: boolean;
  readonly details?: Record<string, unknown>;
  readonly currentVersion?: number;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    isNetworkError?: boolean;
    details?: Record<string, unknown>;
    currentVersion?: number;
  }) {
    super(options.message);
    this.name = "ApiError";
    this.status = options.status;
    this.code = options.code;
    this.isNetworkError = Boolean(options.isNetworkError);
    this.details = options.details;
    this.currentVersion = options.currentVersion;
  }
}

export function randomIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `k-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function readCookie(name: string): string {
  if (typeof document === "undefined" || !document.cookie) return "";
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return "";
}

/** A refusal that means the session is gone, not that a password or a right was wrong. */
export const isSessionLost = (error: unknown) =>
  error instanceof ApiError && error.status === 401 &&
  ["SESSION_INVALID", "UNAUTHENTICATED", "HTTP_401"].includes(error.code);

export class HttpClient {
  /** Told once per refused request, so the app can ask for a new sign-in wherever it happened. */
  onSessionLost?: () => void;
  /** Unanswered writes that survive a browser restart as opaque references (PD-21). */
  readonly operations = new PendingOperations();
  private csrfToken = "";
  private setupCsrfToken = "";

  constructor(private readonly baseUrl: string) {}

  setCsrfToken(token: string) {
    this.csrfToken = token;
  }

  setSetupCsrfToken(token: string) {
    this.setupCsrfToken = token;
  }

  getCsrfToken(path = ""): string {
    if (path.startsWith("/setup")) {
      return (
        readCookie("kost_setup_csrf") ||
        this.setupCsrfToken ||
        readCookie("kost_csrf") ||
        this.csrfToken
      );
    }
    return readCookie("kost_csrf") || this.csrfToken;
  }

  /** A read that did not get through is tried once more, after a short random pause. Writes never are. */
  async request<T>(
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    options: {
      body?: unknown;
      headers?: Record<string, string>;
      idempotent?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    try {
      return await this.send<T>(method, path, options);
    } catch (error) {
      if (method !== "GET" || !(error instanceof ApiError) || error.code !== "BACKEND_UNREACHABLE") throw error;
      await new Promise((resolve) => setTimeout(resolve, 200 + Math.random() * 300));
      if (options.signal?.aborted) throw error;
      return this.send<T>(method, path, options);
    }
  }

  private async send<T>(
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    options: {
      body?: unknown;
      headers?: Record<string, string>;
      idempotent?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<T> {
    const url = `${this.baseUrl}${path.startsWith("/") ? path : "/" + path}`;
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...options.headers,
    };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (method !== "GET") {
      const csrf = this.getCsrfToken(path);
      if (csrf) headers["X-CSRF-Token"] = csrf;
      if (options.idempotent) {
        headers["Idempotency-Key"] = randomIdempotencyKey();
      }
    }
    // Noted before it leaves, so that a restart while it is on its way is covered too.
    const identity = headers["Idempotency-Key"] ?? (options.body as { idempotencyKey?: unknown } | undefined)?.idempotencyKey;
    const tracked = method === "POST" && typeof identity === "string" ? this.operations.begin(path, identity) : undefined;

    let response: Response;
    let text: string;
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    const deadline = setTimeout(abort, method === "GET" ? 15_000 : 60_000);
    try {
      response = await fetch(url, {
        method,
        credentials: "include",
        signal: controller.signal,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
      text = await response.text();
    } catch {
      tracked?.unanswered();
      throw new ApiError({
        status: 0,
        code: controller.signal.aborted ? "REQUEST_INTERRUPTED" : "BACKEND_UNREACHABLE",
        message: "Cannot reach Kost backend API.",
        isNetworkError: true,
      });
    } finally {
      clearTimeout(deadline);
      options.signal?.removeEventListener("abort", abort);
    }
    let parsed: Record<string, unknown> | undefined;
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // Non-JSON response (e.g. proxy 502 HTML page)
      }
    }

    if (!response.ok) {
      const isProxyDown = response.status === 502 || response.status === 503 || response.status === 504;
      const refusal = new ApiError({
        status: response.status,
        code:
          typeof parsed?.code === "string"
            ? parsed.code
            : isProxyDown
              ? "BACKEND_UNREACHABLE"
              : `HTTP_${response.status}`,
        message:
          typeof parsed?.message === "string"
            ? parsed.message
            : isProxyDown
              ? "Kost backend service is temporarily unavailable."
              : `Request failed (${response.status})`,
        isNetworkError: isProxyDown,
        details:
          parsed?.details && typeof parsed.details === "object"
            ? (parsed.details as Record<string, unknown>)
            : undefined,
        currentVersion:
          typeof parsed?.currentVersion === "number"
            ? parsed.currentVersion
            : undefined,
      });
      // A server error or an ended session says nothing certain; a reused identity means something is recorded.
      if (response.status >= 500 || isSessionLost(refusal)) tracked?.unanswered();
      else if (refusal.code !== "IDEMPOTENCY_KEY_REUSED") tracked?.refused();
      if (isSessionLost(refusal)) this.onSessionLost?.();
      throw refusal;
    }

    if (response.status !== 204 && text && parsed === undefined) {
      tracked?.unanswered();
      throw new ApiError({ status: 502, code: "INVALID_RESPONSE", message: "Kost returned an invalid response." });
    }
    tracked?.confirmed();
    return (parsed ?? undefined) as T;
  }
}
