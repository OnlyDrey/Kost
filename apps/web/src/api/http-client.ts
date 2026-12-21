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

export class HttpClient {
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

  async request<T>(
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    options: {
      body?: unknown;
      headers?: Record<string, string>;
      idempotent?: boolean;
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

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        credentials: "include",
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch {
      throw new ApiError({
        status: 0,
        code: "BACKEND_UNREACHABLE",
        message: "Cannot reach Kost backend API.",
        isNetworkError: true,
      });
    }

    const text = await response.text();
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
      throw new ApiError({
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
    }

    return (parsed ?? undefined) as T;
  }
}
