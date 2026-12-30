// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { App } from "./App";
import { resolveApiBaseUrl, resolveApiMode } from "./api/config";
import {
  UI_LANGUAGE_STORAGE_KEY,
  UI_THEME_STORAGE_KEY,
} from "./auth/ui-preferences";

let mediaChangeListeners: Array<() => void> = [];
let prefersDark = false;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.lang = "nb";
  delete document.documentElement.dataset.theme;
  prefersDark = false;
  mediaChangeListeners = [];

  if (!document.querySelector('meta[name="theme-color"]')) {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = "#f3f5f3";
    document.head.appendChild(meta);
  }

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes("prefers-color-scheme: dark") ? prefersDark : false,
      media: query,
      addEventListener: vi.fn((_ev: string, fn: () => void) => {
        if (query.includes("prefers-color-scheme: dark")) {
          mediaChangeListeners.push(fn);
        }
      }),
      removeEventListener: vi.fn((_ev: string, fn: () => void) => {
        mediaChangeListeners = mediaChangeListeners.filter((l) => l !== fn);
      }),
    })),
  });
  window.scrollTo = vi.fn();
  location.hash = "#/home";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeWorkspaceFetch(opts: {
  initialized?: boolean;
  authenticated?: boolean;
  setupMode?: "interactive" | "bootstrap";
  activationVerified?: boolean;
  validActivationCode?: string;
  activationErrorCode?: "ACTIVATION_CODE_EXPIRED" | "ACTIVATION_CODE_LOCKED" | "ACTIVATION_CODE_CONSUMED";
  expireSetupSessionOnInit?: boolean;
  bootstrapTokenRequired?: boolean;
  rejectSetupToken?: boolean;
  setupDelayMs?: number;
  onInitialize?: (payload: Record<string, unknown>, token: string) => void;
}) {
  let initialized = opts.initialized ?? false;
  let authenticated = opts.authenticated ?? false;
  const setupMode = opts.setupMode ?? (opts.bootstrapTokenRequired ? "bootstrap" : "interactive");
  let activationVerified = opts.activationVerified ?? (setupMode === "bootstrap");
  let initCalls = 0;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/setup/status")) {
      const state = initialized
        ? "INITIALIZED"
        : setupMode === "bootstrap"
          ? "BOOTSTRAP_REQUIRED"
          : activationVerified
            ? "ACTIVATION_VERIFIED"
            : "ACTIVATION_REQUIRED";
      return jsonResponse({
        initialized,
        version: "3.0.0-alpha.1",
        setupMode,
        state,
        activationVerified,
        bootstrapTokenRequired: !initialized && setupMode === "bootstrap",
      });
    }
    if (url.endsWith("/setup/activate") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { code: string };
      if (opts.activationErrorCode) {
        const status =
          opts.activationErrorCode === "ACTIVATION_CODE_EXPIRED"
            ? 410
            : opts.activationErrorCode === "ACTIVATION_CODE_LOCKED"
              ? 423
              : 409;
        return jsonResponse(
          { code: opts.activationErrorCode, message: "Activation failed" },
          status,
        );
      }
      if (opts.validActivationCode && body.code !== opts.validActivationCode) {
        return jsonResponse(
          {
            code: "ACTIVATION_CODE_INVALID",
            message: "Invalid activation code",
            details: { remainingAttempts: 4 },
          },
          400,
        );
      }
      activationVerified = true;
      return jsonResponse({
        activated: true,
        state: "ACTIVATION_VERIFIED",
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        csrfToken: "csrf-setup-session",
      });
    }
    if (url.endsWith("/setup/initialize") && init?.method === "POST") {
      initCalls += 1;
      if (opts.setupDelayMs) {
        await new Promise((r) => setTimeout(r, opts.setupDelayMs));
      }
      if (opts.expireSetupSessionOnInit) {
        activationVerified = false;
        return jsonResponse(
          { code: "SETUP_SESSION_EXPIRED", message: "Setup session expired" },
          401,
        );
      }
      const headers = (init.headers ?? {}) as Record<string, string>;
      const token = headers["X-Setup-Token"] ?? "";
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      opts.onInitialize?.(body, token);
      if (opts.rejectSetupToken) {
        return jsonResponse(
          {
            code: "SETUP_TOKEN_INVALID",
            message: "Invalid setup token",
          },
          403,
        );
      }
      initialized = true;
      authenticated = true;
      return jsonResponse({ csrfToken: "csrf-setup-token" }, 201);
    }
    if (url.endsWith("/me/preferences") && init?.method === "PATCH") {
      return jsonResponse({ ok: true });
    }
    if (url.endsWith("/auth/me")) {
      if (!authenticated) return jsonResponse({ code: "UNAUTHENTICATED" }, 401);
      return jsonResponse({
        user: {
          id: "u-nora",
          participantId: "p-nora",
          householdId: "h-1",
          username: "nora",
          email: "nora@example.test",
          displayName: "Nora Nord",
          totpEnabled: false,
        },
        isAdmin: true,
        roleKeys: ["admin"],
      });
    }
    if (url.includes("/household/settings")) {
      return jsonResponse({ currencySymbol: "kr", timeZone: "Europe/Oslo", version: 1 });
    }
    if (url.includes("/household")) {
      return jsonResponse({ id: "h-1", name: "Nord Household" });
    }
    if (url.includes("/me/preferences")) {
      return jsonResponse({ language: "nb", theme: "light", accentColor: "#356953" });
    }
    if (url.includes("/participants")) {
      return jsonResponse({
        items: [{ id: "p-nora", displayName: "Nora Nord", status: "ACTIVE", version: 1 }],
      });
    }
    // Settlements in these tests stay within this debt, so that none of them leaves a credit.
    if (url.includes("/reconciliation")) return jsonResponse({ unmatchedFundingMinor: "0", participantBalances: [],
      peerDebts: [{ fromParticipantId: "p-ola", toParticipantId: "p-nora", amountMinor: "100000" }] });
    if (url.includes("/groups")) {
      return jsonResponse([
        {
          id: "g-shared",
          name: "Felles",
          type: "SHARED",
          version: 1,
          memberships: [{ participantId: "p-nora", status: "ACTIVE" }],
        },
      ]);
    }
    if (url.includes("/periods")) {
      return jsonResponse([{ periodKey: "2026-12", status: "OPEN" }]);
    }
    if (url.includes("/system/status")) {
      return jsonResponse({
        version: "3.0.0-alpha.1",
        database: { ok: true, latencyMs: 2 },
      });
    }
    return jsonResponse([]);
  });

  return { fetchMock, getInitCalls: () => initCalls };
}

describe("dual-mode real backend & redesigned auth/onboarding experience", () => {
  it("prevents accidental mock mode in production builds and normalizes API base URLs", () => {
    expect(resolveApiMode(undefined, "mock", true, "production")).toBe("real");
    expect(resolveApiMode(undefined, "real", false, "development")).toBe("real");
    expect(resolveApiMode(undefined, "mock", false, "development")).toBe("mock");
    expect(resolveApiMode(undefined, undefined, false, "test")).toBe("mock");
    expect(resolveApiBaseUrl("/api")).toBe("/api/v1");
    expect(resolveApiBaseUrl("/api/v1/")).toBe("/api/v1");
  });

  it("shows explicit backend connectivity error without mock fallback and supports pre-auth language/theme controls", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    // The client asks once more after a random 200-500 ms, and the first search by role in a file
    // takes a few hundred more. Together they came close to the one-second limit on a busy machine.
    vi.spyOn(Math, "random").mockReturnValue(0);
    render(<App mode="real" baseUrl="/api/v1" />);

    await screen.findByText("Kan ikke koble til serveren");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: "Kan ikke koble til serveren" })).toBeTruthy();
    expect(screen.queryByText("Oversikt, Emma")).toBeNull();
    expect(screen.getByRole("button", { name: "Prøv igjen" })).toBeTruthy();

    // Switch language globally before login via Globe selector
    fireEvent.click(screen.getByRole("button", { name: /Velg språk/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /English/i }));
    expect(
      screen.getByRole("heading", { name: "Cannot connect to backend" }),
    ).toBeTruthy();
    expect(localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)).toBe("en");
  });

  it("does not call the password wrong when sign-in is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/setup/status")) return jsonResponse({ initialized: true, version: "3.0.0-alpha.1", bootstrapTokenRequired: false });
      if (url.endsWith("/auth/login")) return jsonResponse({ code: "SIGN_IN_UNAVAILABLE", message: "Unavailable." }, 503);
      return jsonResponse({ code: "UNAUTHORIZED" }, 401);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    fireEvent.change(await screen.findByLabelText("Brukernavn eller e-post"), { target: { value: "nora" } });
    fireEvent.change(screen.getByLabelText("Passord"), { target: { value: "synthetic-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));
    expect((await screen.findByRole("alert")).textContent).toContain("ikke tilgjengelig akkurat nå");
  });

  it("drives the 3-step onboarding wizard with validation, value preservation, live language/theme switching, zero sensitive storage, and final submission", async () => {
    let capturedPayload: Record<string, unknown> = {};
    let capturedToken = "";
    const { fetchMock, getInitCalls } = makeWorkspaceFetch({
      initialized: false,
      bootstrapTokenRequired: true,
      onInitialize: (body, token) => {
        capturedPayload = body;
        capturedToken = token;
      },
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App mode="real" baseUrl="/api/v1" />);

    // Step 1 heading & clean non-technical setup key label
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Velkommen til Kost" }),
      ).toBeTruthy(),
    );
    expect(screen.getByText("Steg 1 av 3")).toBeTruthy();
    expect(screen.queryByText(/SETUP_BOOTSTRAP_TOKEN/)).toBeNull();
    expect(screen.getByLabelText("Oppsettsnøkkel")).toBeTruthy();

    // Step 1 inline validation blocks advancing when empty
    fireEvent.click(screen.getByRole("button", { name: "Fortsett" }));
    expect(screen.getByText("Dette feltet må fylles ut.")).toBeTruthy();
    expect(
      screen.getByText("Skriv inn oppsettsnøkkelen for å fortsette."),
    ).toBeTruthy();
    expect(getInitCalls()).toBe(0);

    // Fill Step 1 & verify visibility toggle on setup key
    fireEvent.change(screen.getByLabelText("Husholdningsnavn"), {
      target: { value: "Nord Household" },
    });
    const keyInput = screen.getByLabelText("Oppsettsnøkkel") as HTMLInputElement;
    expect(keyInput.type).toBe("password");
    fireEvent.change(keyInput, { target: { value: "secret-bootstrap-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Vis oppsettsnøkkel" }));
    expect(keyInput.type).toBe("text");

    // Advance to Step 2
    fireEvent.click(screen.getByRole("button", { name: "Fortsett" }));
    expect(
      screen.getByRole("heading", { name: "Administratorkonto" }),
    ).toBeTruthy();
    expect(getInitCalls()).toBe(0);

    // Step 2 inline validation catches short password (< 15 chars)
    fireEvent.change(screen.getByLabelText("Visningsnavn"), {
      target: { value: "Nora Nord" },
    });
    fireEvent.change(screen.getByLabelText("Brukernavn"), {
      target: { value: "nora" },
    });
    fireEvent.change(screen.getByLabelText("E-post (valgfritt)"), {
      target: { value: "nora@example.test" },
    });
    const pwInput = screen.getByLabelText("Passord") as HTMLInputElement;
    fireEvent.change(pwInput, { target: { value: "too-short" } });
    fireEvent.click(screen.getByRole("button", { name: "Fortsett" }));
    expect(
      screen.getByText(/Passordet må være minst 15 tegn/),
    ).toBeTruthy();

    // Enter valid >= 15 char password & verify live requirement indicator
    fireEvent.change(pwInput, {
      target: { value: "SuperSecurePassphrase2026!" },
    });
    expect(screen.getByText(/oppfyller kravet på minst 15 tegn/)).toBeTruthy();

    // Navigate back to Step 1 and verify values are preserved
    fireEvent.click(screen.getByRole("button", { name: "Tilbake" }));
    expect(
      (screen.getByLabelText("Husholdningsnavn") as HTMLInputElement).value,
    ).toBe("Nord Household");
    expect(
      (screen.getByLabelText("Oppsettsnøkkel") as HTMLInputElement).value,
    ).toBe("secret-bootstrap-token");

    // Advance Step 1 -> Step 2 -> Step 3
    fireEvent.click(screen.getByRole("button", { name: "Fortsett" }));
    expect((screen.getByLabelText("Brukernavn") as HTMLInputElement).value).toBe(
      "nora",
    );
    fireEvent.click(screen.getByRole("button", { name: "Fortsett" }));

    // Step 3 — Preferences
    expect(screen.getByRole("heading", { name: "Preferanser" })).toBeTruthy();
    expect(getInitCalls()).toBe(0);

    // Switch theme to Dark before login and verify immediate DOM + theme-color update
    fireEvent.click(screen.getByRole("button", { name: "Mørk" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(UI_THEME_STORAGE_KEY)).toBe("dark");
    expect(
      document
        .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
        ?.getAttribute("content"),
    ).toBe("#141a17");

    // Switch language globally to English and verify Step 3 + month names re-translate while preserving inputs
    fireEvent.click(screen.getByRole("button", { name: /Velg språk/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /English/i }));
    expect(screen.getByRole("heading", { name: "Preferences" })).toBeTruthy();
    expect(screen.getByText("First period:")).toBeTruthy();
    expect(localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)).toBe("en");

    // Verify ZERO sensitive data ever touches localStorage or sessionStorage
    const allLocal = JSON.stringify(localStorage);
    const allSession = JSON.stringify(sessionStorage);
    for (const secret of [
      "SuperSecurePassphrase2026!",
      "secret-bootstrap-token",
      "nora@example.test",
      "Nord Household",
    ]) {
      expect(allLocal).not.toContain(secret);
      expect(allSession).not.toContain(secret);
    }

    // Complete setup on final step
    fireEvent.click(screen.getByRole("button", { name: "Complete setup" }));

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Oversikt, Nora" }),
      ).toBeTruthy(),
    );
    expect(getInitCalls()).toBe(1);
    expect(capturedToken).toBe("secret-bootstrap-token");
    expect(capturedPayload).toMatchObject({
      householdName: "Nord Household",
      adminDisplayName: "Nora Nord",
      adminUsername: "nora",
      adminEmail: "nora@example.test",
      currencySymbol: "kr",
      language: "en",
    });
    expect(String(capturedPayload?.initialPeriodKey)).toMatch(
      /^\d{4}-(0[1-9]|1[0-2])$/,
    );
    expect(
      document.querySelector('.app-footer[data-api-mode="real"]'),
    ).toBeTruthy();
  });

  it("prevents duplicate setup submissions and handles invalid bootstrap token gracefully while preserving values", async () => {
    const { fetchMock, getInitCalls } = makeWorkspaceFetch({
      initialized: false,
      bootstrapTokenRequired: true,
      rejectSetupToken: true,
      setupDelayMs: 60,
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App mode="real" baseUrl="/api/v1" />);

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Velkommen til Kost" }),
      ).toBeTruthy(),
    );

    fireEvent.change(screen.getByLabelText("Husholdningsnavn"), {
      target: { value: "Test Husholdning" },
    });
    fireEvent.change(screen.getByLabelText("Oppsettsnøkkel"), {
      target: { value: "wrong-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fortsett" }));

    fireEvent.change(screen.getByLabelText("Visningsnavn"), {
      target: { value: "Nora Nord" },
    });
    fireEvent.change(screen.getByLabelText("Brukernavn"), {
      target: { value: "nora" },
    });
    fireEvent.change(screen.getByLabelText("Passord"), {
      target: { value: "ValidPassphrase12345!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fortsett" }));

    // Rapidly click Complete Setup twice -> only 1 POST /setup/initialize sent
    const submitBtn = screen.getByRole("button", { name: "Fullfør oppsett" });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    await waitFor(() =>
      expect(screen.getByText(/Ugyldig oppsettsnøkkel/)).toBeTruthy(),
    );
    expect(getInitCalls()).toBe(1);

    // Jump back to Step 1 via recovery link and confirm household name is preserved
    fireEvent.click(
      screen.getByRole("button", { name: /Gå til steg 1/i }),
    );
    expect(
      (screen.getByLabelText("Husholdningsnavn") as HTMLInputElement).value,
    ).toBe("Test Husholdning");
  });

  it("persists non-sensitive pre-auth theme & language across reloads and reacts to OS system theme changes", async () => {
    localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, "en");
    localStorage.setItem(UI_THEME_STORAGE_KEY, "system");
    prefersDark = false;

    const { fetchMock } = makeWorkspaceFetch({ initialized: true });
    vi.stubGlobal("fetch", fetchMock);

    render(<App mode="real" baseUrl="/api/v1" />);

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy(),
    );
    expect(document.documentElement.dataset.theme).toBe("light");

    // Simulate OS switching to dark mode while theme === "system"
    prefersDark = true;
    mediaChangeListeners.forEach((fn) => fn());
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("renders accessible auth shell landmarks, version footer, and full-width mobile-safe inputs", async () => {
    const { fetchMock } = makeWorkspaceFetch({
      initialized: false,
      bootstrapTokenRequired: true,
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Velkommen til Kost" }),
      ).toBeTruthy(),
    );

    expect(container.querySelector("header.auth-topbar")).toBeTruthy();
    expect(container.querySelector("main.auth-main")).toBeTruthy();
    expect(container.querySelector("footer.auth-footer")?.textContent).toContain(
      "Kost · v3.0.0-alpha.1",
    );
    const progress = screen.getByRole("progressbar", { name: "Fremdrift i oppsett" });
    expect(progress.getAttribute("aria-valuenow")).toBe("1");
    expect(progress.getAttribute("aria-valuemax")).toBe("3");
    const inputs = container.querySelectorAll("input.auth-input");
    expect(inputs.length).toBe(2);
  });

  it("drives interactive ActivationScreen with 6-digit paste, leading zeros, deployment help tabs, copy command, error states, and transition to interactive wizard without setup-key field", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { fetchMock } = makeWorkspaceFetch({
      initialized: false,
      setupMode: "interactive",
      activationVerified: false,
      validActivationCode: "004812",
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App mode="real" baseUrl="/api/v1" />);

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Velkommen til Kost" }),
      ).toBeTruthy(),
    );
    expect(
      screen.getByText("Aktiver installasjonen for å opprette husholdningen din."),
    ).toBeTruthy();
    expect(screen.queryByText(/\.env/)).toBeNull();
    expect(screen.queryByText(/SETUP_BOOTSTRAP_TOKEN/)).toBeNull();

    // Open deployment-specific help and verify Docker Compose (default), Portainer, Windows + Copy
    fireEvent.click(
      screen.getByRole("button", { name: /Hvordan får jeg en aktiveringskode/i }),
    );
    expect(
      screen.getByText("docker compose exec kost kost setup-code"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Kopier kommando" }));
    expect(writeText).toHaveBeenCalledWith(
      "docker compose exec kost kost setup-code",
    );

    fireEvent.click(screen.getByRole("tab", { name: "Portainer" }));
    expect(screen.getByText("kost setup-code")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Windows" }));
    expect(screen.getByText(".\\scripts\\kost-local.ps1 setup-code")).toBeTruthy();

    // Test invalid code displays remaining attempts
    const codeInput = screen.getByLabelText("Aktiveringskode") as HTMLInputElement;
    fireEvent.change(codeInput, { target: { value: "999 999" } });
    fireEvent.click(screen.getByRole("button", { name: "Aktiver Kost" }));
    await waitFor(() =>
      expect(screen.getByText(/4 forsøk igjen/)).toBeTruthy(),
    );

    // Switch language globally to English -> error re-translates cleanly
    fireEvent.click(screen.getByRole("button", { name: /Velg språk/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /English/i }));
    expect(screen.getByText(/4 attempts remaining/)).toBeTruthy();

    // Paste valid leading-zero code with space -> preserves "004812" and transitions to 3-step wizard
    fireEvent.change(screen.getByLabelText("Activation code"), {
      target: { value: "004 812" },
    });
    expect((screen.getByLabelText("Activation code") as HTMLInputElement).value).toBe(
      "004812",
    );
    fireEvent.click(screen.getByRole("button", { name: "Activate Kost" }));

    await waitFor(() =>
      expect(screen.getByText("Step 1 of 3")).toBeTruthy(),
    );
    // Setup key field MUST NOT appear in interactive wizard!
    expect(screen.queryByLabelText("Setup key")).toBeNull();
    expect(screen.queryByLabelText("Oppsettsnøkkel")).toBeNull();

    // Activation code NEVER persisted to browser storage
    expect(JSON.stringify(localStorage)).not.toContain("004812");
    expect(JSON.stringify(sessionStorage)).not.toContain("004812");
  });

  it("handles expired activation code and returns to activation screen if setup session expires during wizard submission", async () => {
    const { fetchMock: expiredFetch } = makeWorkspaceFetch({
      initialized: false,
      setupMode: "interactive",
      activationVerified: false,
      activationErrorCode: "ACTIVATION_CODE_EXPIRED",
    });
    vi.stubGlobal("fetch", expiredFetch);

    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() =>
      expect(screen.getByLabelText("Aktiveringskode")).toBeTruthy(),
    );
    fireEvent.change(screen.getByLabelText("Aktiveringskode"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aktiver Kost" }));
    await waitFor(() =>
      expect(screen.getByText(/Aktiveringskoden har utløpt/)).toBeTruthy(),
    );

    cleanup();

    // Now test setup session expiration during Step 3 submit -> returns to ActivationScreen with clear notice
    const { fetchMock: expSessionFetch } = makeWorkspaceFetch({
      initialized: false,
      setupMode: "interactive",
      activationVerified: true,
      expireSetupSessionOnInit: true,
    });
    vi.stubGlobal("fetch", expSessionFetch);

    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() =>
      expect(screen.getByText("Steg 1 av 3")).toBeTruthy(),
    );
    fireEvent.change(screen.getByLabelText("Husholdningsnavn"), {
      target: { value: "Solberg" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fortsett" }));
    fireEvent.change(screen.getByLabelText("Visningsnavn"), {
      target: { value: "Nora" },
    });
    fireEvent.change(screen.getByLabelText("Brukernavn"), {
      target: { value: "nora" },
    });
    fireEvent.change(screen.getByLabelText("Passord"), {
      target: { value: "ValidPassphrase12345!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fortsett" }));
    fireEvent.click(screen.getByRole("button", { name: "Fullfør oppsett" }));

    await waitFor(() =>
      expect(
        screen.getByText(/Aktiveringsøkten utløp før oppsettet ble fullført/),
      ).toBeTruthy(),
    );
    expect(screen.getByLabelText("Aktiveringskode")).toBeTruthy();
  });

  it("handles real-mode login, password visibility, 2FA TOTP paste, recovery code toggle, and sign-out cleanly", async () => {
    let authed = false;
    let lastTotp = "";
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/setup/status")) {
        return jsonResponse({
          initialized: true,
          version: "3.0.0-alpha.1",
          bootstrapTokenRequired: false,
        });
      }
      if (url.endsWith("/auth/login") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { totpCode?: string };
        if (!body.totpCode) {
          return jsonResponse(
            { code: "TOTP_REQUIRED", message: "Two-factor code required" },
            401,
          );
        }
        lastTotp = body.totpCode;
        authed = true;
        return jsonResponse({ csrfToken: "csrf-login-123" }, 200);
      }
      if (url.endsWith("/auth/logout") && init?.method === "POST") {
        authed = false;
        return jsonResponse({ loggedOut: true });
      }
      if (url.endsWith("/auth/me")) {
        if (!authed) return jsonResponse({ code: "UNAUTHORIZED" }, 401);
        return jsonResponse({
          user: {
            id: "u-nora",
            participantId: "p-nora",
            householdId: "h-1",
            username: "nora",
            email: "nora@example.test",
            displayName: "Nora Nord",
            totpEnabled: true,
          },
          isAdmin: true,
          roleKeys: ["admin"],
        });
      }
      if (url.includes("/participants")) {
        return jsonResponse({
          items: [{ id: "p-nora", displayName: "Nora Nord", status: "ACTIVE", version: 1 }],
        });
      }
      if (url.includes("/periods")) {
        return jsonResponse([{ periodKey: "2026-12", status: "OPEN" }]);
      }
      if (url.includes("/household/settings")) {
        return jsonResponse({ currencySymbol: "kr", timeZone: "Europe/Oslo" });
      }
      if (url.includes("/me/preferences")) {
        return jsonResponse({ language: "nb", theme: "light", accentColor: "#356953" });
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App mode="real" baseUrl="/api/v1" />);

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Logg inn" })).toBeTruthy(),
    );

    fireEvent.change(screen.getByLabelText("Brukernavn eller e-post"), {
      target: { value: "nora" },
    });
    const loginPw = screen.getByLabelText("Passord") as HTMLInputElement;
    expect(loginPw.type).toBe("password");
    fireEvent.change(loginPw, { target: { value: "Pass1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Vis passord" }));
    expect(loginPw.type).toBe("text");

    fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));

    // TOTP step appears cleanly on 401 TOTP_REQUIRED
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Tofaktorbekreftelse" }),
      ).toBeTruthy(),
    );

    // Toggle to recovery code and back to TOTP
    fireEvent.click(
      screen.getByRole("button", { name: "Bruk gjenopprettingskode" }),
    );
    expect(screen.getByLabelText("Gjenopprettingskode")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Bruk tofaktorkode i stedet" }),
    );

    // Paste formatted 6-digit code with space -> normalized to 6 digits and auto-submitted (UI-009)
    const otpInput = screen.getByLabelText("Tofaktorkode (6 siffer)");
    expect(screen.getByRole("button", { name: "Bekreft og logg inn" })).toBeTruthy();
    fireEvent.change(otpInput, { target: { value: "123 456" } });

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Oversikt, Nora" }),
      ).toBeTruthy(),
    );
    expect(lastTotp).toBe("123456");

    // Navigate to profile and sign out
    fireEvent.click(screen.getByRole("button", { name: /Åpne min profil/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Logg ut" })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Logg ut" }));

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Logg inn" })).toBeTruthy(),
    );
  });

  it("persists designated member role, segregated names (displayName in app, structured on profile), and admin salary confirmation for pre-account members", async () => {
    const participants: Array<Record<string, unknown>> = [
      {
        id: "p-nora",
        displayName: "Nora",
        firstName: "Nora",
        middleName: "Marie",
        lastName: "Nord",
        designatedRoleKey: "admin",
        isArchived: false,
        version: 1,
        user: {
          id: "u-nora",
          username: "nora",
          email: "nora@example.test",
          userRoles: [{ role: { key: "admin" } }],
        },
      },
    ];
    const salariesByPid: Record<string, { grossAnnualMinor: string; taxPercentBps: number }> = {
      "p-nora": { grossAnnualMinor: "70000000", taxPercentBps: 3000 },
    };
    const capturedSalaryPosts: Array<{ url: string; body: Record<string, unknown> }> = [];
    const capturedParticipantPosts: Array<Record<string, unknown>> = [];
    const accesses: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/access/temporary-admin")) {
        if (method === "POST") {
          accesses.push({
            ...(JSON.parse(String(init?.body)) as Record<string, unknown>), id: "ta-1", state: "ACTIVE", isException: true,
            createdAt: "2026-12-23T06:00:00Z", expiresAt: "2026-12-23T06:30:00Z",
            administrator: { userId: "u-nora", displayName: "Nora" }, person: { id: "p-kari", displayName: "Kari" },
          });
          return jsonResponse(accesses[0], 201);
        }
        return jsonResponse({ items: accesses });
      }
      if (url.includes("/setup/status")) {
        return jsonResponse({ initialized: true, state: "INITIALIZED" });
      }
      if (url.includes("/auth/me")) {
        return jsonResponse({
          id: "u-nora",
          participantId: "p-nora",
          householdId: "h-1",
          username: "nora",
          email: "nora@example.test",
          displayName: "Nora",
          firstName: "Nora",
          middleName: "Marie",
          lastName: "Nord",
          roles: [{ key: "admin" }],
          totpEnabled: false,
        });
      }
      if (url.includes("/household/settings")) {
        return jsonResponse({ currencySymbol: "kr", timeZone: "Europe/Oslo", version: 1 });
      }
      if (url.includes("/household")) {
        return jsonResponse({ id: "h-1", name: "Nord Household" });
      }
      if (url.includes("/me/preferences")) {
        return jsonResponse({ language: "nb", theme: "light", accentColor: "#356953" });
      }
      if (url.includes("/participants") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        capturedParticipantPosts.push(body);
        const created = {
          id: "p-kari",
          displayName: String(body.displayName || body.firstName || ""),
          firstName: String(body.firstName || ""),
          middleName: String(body.middleName || ""),
          lastName: String(body.lastName || ""),
          designatedRoleKey: String(body.designatedRoleKey || "participant"),
          isArchived: false,
          version: 1,
          user: null,
          accessPolicy: "NO_ACCOUNT",
        };
        participants.push(created);
        return jsonResponse(created, 201);
      }
      if (url.includes("/participants")) {
        return jsonResponse({ items: participants });
      }
      if (url.includes("/salaries/") && url.includes("/versions") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        capturedSalaryPosts.push({ url, body });
        const match = url.match(/\/salaries\/([^/]+)\/versions/);
        if (match?.[1]) {
          salariesByPid[match[1]] = {
            grossAnnualMinor: String(body.inputAmountMinor ?? "0"),
            taxPercentBps: Number(body.taxPercentBps ?? 0),
          };
        }
        return jsonResponse({ version: { id: "sv-1" }, notificationQueued: true }, 201);
      }
      if (url.includes("/salaries/me")) {
        const sal = salariesByPid["p-nora"];
        return jsonResponse({
          participantId: "p-nora",
          effectiveVersion: sal ?? null,
          profile: { versions: sal ? [sal] : [] },
        });
      }
      if (url.includes("/salaries/")) {
        const match = url.match(/\/salaries\/([^/?]+)/);
        const pid = match?.[1] ?? "";
        const sal = salariesByPid[pid];
        return jsonResponse({
          participantId: pid,
          effectiveVersion: sal ?? null,
          profile: { versions: sal ? [sal] : [] },
        });
      }
      if (url.includes("/notifications")) {
        return jsonResponse({
          items: [
            {
              id: "n-1",
              type: "SALARY_CHANGED_BY_ADMIN",
              titleKey: "notifications.salaryChangedByAdmin",
              paramsJson: JSON.stringify({ actorName: "Nora", validFrom: "2026-12-01" }),
              deepLink: "/income/salary",
              readAt: null,
              createdAt: "2026-12-23T06:00:00Z",
            },
          ],
          unreadCount: 1,
        });
      }
      if (url.includes("/reconciliation")) return jsonResponse({ unmatchedFundingMinor: "0", participantBalances: [], peerDebts: [] });      if (url.includes("/groups")) {
        return jsonResponse([
          {
            id: "g-shared",
            name: "Felles",
            type: "SHARED",
            version: 1,
            memberships: [{ participantId: "p-nora", status: "ACTIVE" }],
          },
        ]);
      }
      if (url.includes("/periods")) {
        return jsonResponse([{ periodKey: "2026-12", status: "OPEN" }]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App mode="real" baseUrl="/api/v1" />);

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Oversikt, Nora" })).toBeTruthy(),
    );

    // 1. Notifications dialog displays admin salary change notification
    fireEvent.click(screen.getByRole("button", { name: "Varsler" }));
    await waitFor(() =>
      expect(screen.getByText("Nora endret lønnen din")).toBeTruthy(),
    );
    fireEvent.keyDown(window, { key: "Escape" });

    // 2. Profile page shows full composed name in Profile Header (no separate read-only name rows),
    //    keeps structured First/Middle/Last fields separate in the Edit Profile modal,
    //    uses firstName as display name across the app, and renders Sikkerhet as its own tile
    fireEvent.click(screen.getByRole("button", { name: /Åpne min profil/ }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Nora Marie Nord" })).toBeTruthy(),
    );
    expect(screen.queryByText("Visningsnavn")).toBeNull();
    const securityCard = screen
      .getByRole("heading", { name: "Sikkerhet" })
      .closest(".card") as HTMLElement;
    expect(securityCard).toBeTruthy();
    // UI-001: Security card uses secondary status below 2FA label & compact numeric count without oversized pills
    expect(securityCard.querySelector(".chip")).toBeNull();
    const allProfileNavRows = Array.from(document.querySelectorAll(".profile-security-row"));
    expect(allProfileNavRows.length).toBeGreaterThanOrEqual(4);
    for (const row of allProfileNavRows) {
      expect(row.querySelector(":scope > .profile-security-row-inner")).toBeTruthy();
      expect(row.querySelector(".profile-security-chevron")).toBeTruthy();
    }
    expect(securityCard.querySelector(".profile-security-status-icon")).toBeTruthy();
    expect(securityCard.querySelector(".profile-security-status-text")?.textContent).toBe("Deaktivert");
    expect(securityCard.querySelector(".profile-security-count")?.textContent).toBe("0");
    expect(within(securityCard).queryByRole("button", { name: "Logg ut" })).toBeNull();
    expect(screen.getByRole("button", { name: "Logg ut" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rediger profil" }));
    const editDialog = screen.getByRole("dialog", { name: "Rediger profil" });
    expect((within(editDialog).getByLabelText("Fornavn *") as HTMLInputElement).value).toBe("Nora");
    expect((within(editDialog).getByLabelText("Mellomnavn") as HTMLInputElement).value).toBe("Marie");
    expect((within(editDialog).getByLabelText("Etternavn") as HTMLInputElement).value).toBe("Nord");
    fireEvent.click(within(editDialog).getByRole("button", { name: "Avbryt" }));

    // 3. Settings -> Household -> Add pre-account Member (only firstName required)
    location.hash = "#/settings/household";
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ny deltaker" })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ny deltaker" }));
    fireEvent.change(screen.getByLabelText("Fornavn *"), {
      target: { value: "Kari" },
    });
    fireEvent.click(screen.getByRole("combobox", { name: "Rolle" }));
    fireEvent.click(screen.getByRole("option", { name: "Medlem" }));
    fireEvent.click(screen.getByRole("button", { name: "Lagre" }));

    await waitFor(() => expect(capturedParticipantPosts.length).toBe(1));
    expect(capturedParticipantPosts[0]?.firstName).toBe("Kari");
    expect(capturedParticipantPosts[0]?.displayName).toBe("Kari");
    expect(capturedParticipantPosts[0]?.designatedRoleKey).toBe("member");

    // Kari renders as "Medlem" (NOT "Deltaker"). Her salary is neither asked for nor offered before the
    // administrator has opened it with a reason (PD-IPA-19).
    const ask = await screen.findByRole("button", { name: "Tilgang til privatøkonomien til Kari" });
    expect(screen.getByText("Medlem")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Definer lønn for Kari" })).toBeNull();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/salaries/p-kari"))).toBe(false);
    fireEvent.click(ask);
    expect(screen.getByText(/Kari har aldri hatt en brukerkonto/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Begrunnelse/), { target: { value: "Syntetisk registrering" } });
    fireEvent.click(screen.getByRole("combobox", { name: "Tilgang" }));
    fireEvent.click(screen.getByRole("option", { name: "Lese og endre" }));
    fireEvent.click(screen.getByRole("button", { name: "Åpne tilgang" }));
    await waitFor(() => expect(accesses).toMatchObject([{ targetParticipantId: "p-kari", reason: "Syntetisk registrering", accessLevel: "WRITE", scopeModules: ["salaries"], durationMinutes: 30 }]));

    // 4. Setting salary for Member opens explicit confirmation modal before posting adminConfirmed: true
    fireEvent.click(await within(await screen.findByRole("article", { name: /Nora → Kari: Åpen/ })).findByRole("button", { name: "Definer lønn for Kari" }));
    fireEvent.change(await screen.findByLabelText("Brutto årslønn"), {
      target: { value: "500000" },
    });
    fireEvent.change(screen.getByLabelText("Skatteprosent"), {
      target: { value: "28" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lagre" }));

    // Confirmation dialog must appear and no salary POST has been sent yet!
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Bekreft lønnsendring for medlem" }),
      ).toBeTruthy(),
    );
    expect(capturedSalaryPosts.length).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Bekreft og lagre" }));

    await waitFor(() => expect(capturedSalaryPosts.length).toBe(1));
    expect(capturedSalaryPosts[0]?.body.adminConfirmed).toBe(true);
    expect(capturedSalaryPosts[0]?.body.inputAmountMinor).toBe("50000000");
  });

  it("does not oscillate mobile compact header on short Settings pages (scroll spasm regression)", async () => {
    const originalMatchMedia = window.matchMedia;
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query.includes("max-width: 760px"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    const origScrollHeight = Object.getOwnPropertyDescriptor(
      document.documentElement,
      "scrollHeight",
    );
    Object.defineProperty(document.documentElement, "scrollHeight", {
      configurable: true,
      get: () => window.innerHeight + 90, // Barely taller than viewport (previously caused spasm!)
    });

    try {
      const { container } = render(<App mode="mock" />);
      location.hash = "#/settings/household";
      fireEvent(window, new HashChangeEvent("hashchange"));

      Object.defineProperty(window, "scrollY", { configurable: true, value: 80 });
      fireEvent.scroll(window);

      const topbar = container.querySelector(".topbar");
      expect(topbar?.classList.contains("topbar-compact")).toBe(false);
    } finally {
      vi.stubGlobal("matchMedia", originalMatchMedia);
      if (origScrollHeight) {
        Object.defineProperty(document.documentElement, "scrollHeight", origScrollHeight);
      }
      Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    }
  });
});

describe("real mode settlement figures", () => {
  const open = async (reconciliation: () => Response) => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("/reconciliation") ? reconciliation() : base(input, init)));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/settlements/settlement";
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Oppgjørssaldo" })).toBeTruthy());
    return screen.getByRole("heading", { name: "Oppgjørssaldo" }).closest(".card") as HTMLElement;
  };

  it("says figures are unavailable instead of estimating them in the browser", async () => {
    const card = await open(() => jsonResponse({ code: "FORBIDDEN", message: "No access" }, 403));
    expect(card.textContent).toContain("Serverberegningen er ikke tilgjengelig");
    expect(card.textContent).not.toContain("Ingen beregnet gjeld");
    expect(card.textContent).not.toContain("Illustrativt");
    expect(card.textContent).not.toContain("Bidrag minus ansvar");
  });

  it("shows the server's balances without calling them illustrative", async () => {
    const card = await open(() => jsonResponse({
      unmatchedFundingMinor: "0", peerDebts: [],
      participantBalances: [{ participantId: "p-nora", closingBalanceMinor: "12300", contributionsMinor: "12300", periodShareMinor: "0" }],
    }));
    expect(card.textContent).toContain("Beregnet av serveren");
    expect(card.textContent).not.toContain("Illustrativt");
    expect(card.textContent).toMatch(/Saldo/);
    expect(card.textContent).toContain("123");
  });
});

describe("real mode close dialog", () => {
  it.each([
    ["the server's shortfall, carried balances included", () => jsonResponse({
      unmatchedFundingMinor: "0", peerDebts: [],
      participantBalances: [
        { participantId: "p-nora", closingBalanceMinor: "-45600", contributionsMinor: "0", periodShareMinor: "0" },
        { participantId: "p-other", closingBalanceMinor: "90000", contributionsMinor: "0", periodShareMinor: "0" },
      ],
    }), /456/],
    ["a dash when the server gives no figures", () => jsonResponse({ code: "FORBIDDEN", message: "No access" }, 403), /–/],
  ] as const)("shows %s as missing contributions", async (_, reconciliation, shown) => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/reconciliation")) return reconciliation();
      if (url.includes("/periods") && !url.includes("/transactions")) return jsonResponse([{ periodKey: "2026-12", status: "OPEN" }]);
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/month/expenses";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("button", { name: "Avslutt periode" }));
    const line = (await screen.findByText("Manglende bidrag")).parentElement!;
    expect(line.querySelector("strong")!.textContent).toMatch(shown);
  });
});

describe("real mode post-close correction", () => {
  it("records a signed correction against a closed month without editing its bill", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const posts: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/corrections") && init?.method === "POST") {
        posts.push({ url, body: JSON.parse(String(init.body)) });
        return jsonResponse({ propagatedToPeriodKey: "2027-01" }, 201);
      }
      if (url.includes("/periods")) return jsonResponse([{ periodKey: "2026-12", status: "CLOSED" }]);
      if (url.includes("/expenses?")) return jsonResponse({ items: [{
        id: "e-1", name: "Synthetic closed bill", groupId: "g-shared", periodKey: "2026-12", dueDate: "2026-12-05",
        finalAmountMinor: "20000", expectedAmountMinor: "20000", version: 1, allocations: [], payments: [],
      }] });
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/month/expenses";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click((await screen.findAllByText("Synthetic closed bill"))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Korriger" }));
    const dialog = screen.getByRole("dialog", { name: "Korriger avsluttet måned" });
    fireEvent.click(within(dialog).getByRole("combobox", { name: /Endring/ }));
    fireEvent.click(screen.getByRole("option", { name: "Reduksjon" }));
    fireEvent.change(within(dialog).getByLabelText(/Beløp/), { target: { value: "50" } });
    fireEvent.change(within(dialog).getByLabelText(/Beskrivelse/), { target: { value: "Credit note" } });
    fireEvent.change(within(dialog).getByLabelText(/Begrunnelse/), { target: { value: "Supplier refunded" } });
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.url).toContain("/periods/2026-12/corrections");
    expect(posts[0]!.body).toMatchObject({
      referenceType: "EXPENSE", referenceId: "e-1", deltaMinor: "-5000",
      description: "Credit note", reason: "Supplier refunded",
    });
    expect(posts[0]!.body.idempotencyKey).toBeTruthy();
  });
});

describe("real mode closed statement", () => {
  it("shows the stored figures of a closed month, not a recalculation", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const snapshot = { periodKey: "2026-12", groups: { "g-shared": {
      groupName: "Synthetic shared", totalAllocatedExpensesMinor: "20000", totalExpensesPaidMinor: "15000",
      totalContributionsMinor: "5000", closingBalances: { "p-1": "-7500" }, shares: { "p-1": "10000" },
    } } };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/periods/2026-12")) return jsonResponse({
        revisions: [{ revisionNumber: 1, createdAt: "2026-12-20T10:00:00.000Z", createdByName: "Synthetic Admin",
          reason: null, snapshotJson: JSON.stringify(snapshot) }],
        sourceCorrections: [{ id: "c-1", description: "Synthetic credit note", deltaMinor: "-500" }],
      });
      if (url.endsWith("/periods")) return jsonResponse([{ periodKey: "2026-12", status: "CLOSED" }]);
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/reports/report";
    fireEvent(window, new HashChangeEvent("hashchange"));

    const group = await screen.findByRole("region", { name: "Synthetic shared" });
    const text = group.textContent!.replace(/\s/g, " ");
    expect(text).toContain("200,00 kr");
    expect(text).toContain("−75,00");
    expect(screen.getByRole("region", { name: "Korreksjoner" }).textContent).toContain("Synthetic credit note");
  });
});

describe("real mode transaction correction", () => {
  const transaction = {
    type: "PAYMENT", id: "pay-1", date: "2026-12-11", label: "Synthetic paid bill",
    originalAmountMinor: "10000", currentAmountMinor: "10000",
  };
  it("lets the user pick a transaction, review server figures, and records only after a current review", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const applied: Array<Record<string, string>> = [];
    let current = "10000";
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/transactions")) return jsonResponse({ items: [{ ...transaction, currentAmountMinor: current }] });
      if (url.endsWith("/transaction-corrections/preview")) return jsonResponse({
        mode: "REPLACE", currentAmountMinor: current, correctedAmountMinor: "8000",
        differenceMinor: String(8000 - Number(current)), originalDate: "2026-12-11", correctedDate: "2026-12-11",
        affectedPeriodKey: "2026-12", loanInstallment: false,
        effects: [{ code: "GROUP_PAID_TOTAL", deltaMinor: String(8000 - Number(current)) }],
      });
      if (url.endsWith("/transaction-corrections")) {
        const body = JSON.parse(String(init?.body)) as Record<string, string>;
        applied.push(body);
        if (body.expectedCurrentAmountMinor === "10000") {
          current = "9000";
          return jsonResponse({ code: "TRANSACTION_CHANGED", message: "Changed." }, 409);
        }
        return jsonResponse({ replayed: false, appliedToPeriodKey: "2026-12" }, 201);
      }
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/settlements";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("button", { name: "Korriger transaksjon" }));
    const dialog = screen.getByRole("dialog", { name: "Korriger transaksjon" });
    fireEvent.click(await within(dialog).findByRole("combobox", { name: "Transaksjon" }));
    fireEvent.click(await screen.findByRole("option", { name: /Synthetic paid bill/ }));

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Korrigert beløp" }), { target: { value: "80" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Begrunnelse" }), { target: { value: "Synthetic reason" } });
    expect(within(dialog).queryByRole("button", { name: "Registrer korreksjon" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Kontroller" }));
    const review = await within(dialog).findByRole("region", { name: "Kontroll før lagring" });
    expect(review.textContent!.replace(/\s/g, " ")).toContain("−20,00 kr");
    fireEvent.click(within(dialog).getByRole("button", { name: "Registrer korreksjon" }));

    // The record changed meanwhile: keep the draft, show the new value, require another review.
    expect((await within(dialog).findByRole("alert")).textContent).toContain("endret etter kontrollen");
    await waitFor(() => expect(within(dialog).getByRole("region", { name: "Opprinnelig transaksjon" }).textContent)
      .toContain("Gjeldende etter korreksjon"));
    expect((within(dialog).getByRole("textbox", { name: "Begrunnelse" }) as HTMLInputElement).value).toBe("Synthetic reason");
    expect(within(dialog).queryByRole("button", { name: "Registrer korreksjon" })).toBeNull();
    // The typed amount survives the reload; the server value does not replace it.
    expect((within(dialog).getByRole("textbox", { name: "Korrigert beløp" }) as HTMLInputElement).value).toBe("80");
    fireEvent.click(within(dialog).getByRole("button", { name: "Kontroller" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Registrer korreksjon" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Korriger transaksjon" })).toBeNull());
    expect(applied.map((body) => [body.expectedCurrentAmountMinor, body.correctedAmountMinor]))
      .toEqual([["10000", "8000"], ["9000", "8000"]]);
    expect(applied[0]!.idempotencyKey).not.toBe(applied[1]!.idempotencyKey);
  });
});

describe("real mode edit conflict", () => {
  it("compares the draft with the latest version and never saves over it unasked", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const record: Record<string, unknown> = {
      id: "e-1", name: "Synthetic bill", description: "", groupId: "g-shared", periodKey: "2026-12",
      dueDate: "2026-12-05", finalAmountMinor: "20000", expectedAmountMinor: "20000", amountState: "CONFIRMED",
      version: 1, allocations: [], payments: [],
    };
    const patches: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "PATCH" && url.endsWith("/expenses/e-1")) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patches.push(body);
        if (patches.length === 1) {
          // Someone else saved between opening the form and saving it.
          Object.assign(record, { name: "Their rename", finalAmountMinor: "25000", version: 2 });
        }
        if (body.version !== record.version) {
          return jsonResponse({ code: "VERSION_CONFLICT", message: "Changed.", currentVersion: record.version }, 409);
        }
        return jsonResponse({ ...record });
      }
      if (url.includes("/periods")) return jsonResponse([{ periodKey: "2026-12", status: "OPEN" }]);
      if (url.includes("/expenses?")) return jsonResponse({ items: [{ ...record }] });
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/month/expenses";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click((await screen.findAllByText("Synthetic bill"))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Rediger" }));

    const editor = () => screen.getByRole("dialog", { name: "Rediger utgift" });
    const value = (label: RegExp) => (within(editor()).getByRole("textbox", { name: label }) as HTMLInputElement).value;
    fireEvent.change(within(editor()).getByRole("textbox", { name: /^Navn/ }), { target: { value: "My rename" } });
    fireEvent.change(within(editor()).getByRole("textbox", { name: /Beskrivelse/ }), { target: { value: "My note" } });
    fireEvent.submit(editor().querySelector("form")!);

    const conflict = await screen.findByRole("dialog", { name: "Endret av noen andre" });
    const text = conflict.textContent!.replace(/\s/g, " ");
    expect(text).toContain("Endret av begge");
    expect(text).toContain("Their rename");
    expect(text).toContain("250,00 kr");
    expect(value(/^Navn/)).toBe("My rename");

    // Going back keeps the draft, and saving it again is still refused.
    fireEvent.click(within(conflict).getByRole("button", { name: "Lukk" }));
    expect(value(/Beskrivelse/)).toBe("My note");
    fireEvent.submit(editor().querySelector("form")!);
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]!.version).toBe(1);

    const again = await screen.findByRole("dialog", { name: "Endret av noen andre" });
    const reapply = within(again).getByRole("button", { name: "Bruk mine endringer på nytt" }) as HTMLButtonElement;
    expect(reapply.disabled).toBe(true);
    fireEvent.click(within(again).getByRole("radio", { name: "Navn: Ditt utkast" }));
    fireEvent.click(reapply);

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Endret av noen andre" })).toBeNull());
    expect(value(/^Navn/)).toBe("My rename");
    expect(value(/Beskrivelse/)).toBe("My note");
    expect(value(/Endelig beløp/).replace(/\s/g, "")).toBe("250,00");
    expect(patches).toHaveLength(2);

    fireEvent.submit(editor().querySelector("form")!);
    await waitFor(() => expect(patches).toHaveLength(3));
    expect(patches[2]).toMatchObject({ version: 2, name: "My rename", description: "My note", finalAmountMinor: "25000" });
  });
});

describe("about and diagnostics", () => {
  const open = async (overrides: (url: string) => Response | undefined) => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      overrides(String(input)) ?? base(input, init)));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
    location.hash = "#/settings/system";
    fireEvent(window, new HashChangeEvent("hashchange"));
  };

  it.each([
    ["nb", "Kopier diagnostikk", "Ukjent", "Kunne ikke kopiere diagnostikk"],
    ["en", "Copy diagnostics", "Unknown", "Could not copy diagnostics"],
  ])("reports unknown status in %s and copies only allow-listed fields", async (language, copy, unknown, refused) => {
    localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, language);
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await open((url) => {
      if (url.includes("/system/status")) return jsonResponse({ code: "NOT_FOUND" }, 404);
      if (url.includes("/me/preferences")) return jsonResponse({ language, theme: "light", accentColor: "#356953" });
      return undefined;
    });
    const button = await screen.findByRole("button", { name: copy });
    const card = button.closest(".card")!;
    expect(card.textContent).toContain(unknown);
    expect(card.textContent).not.toMatch(/tilkoblet\)|\(connected\)/);

    fireEvent.click(button);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(Object.keys(JSON.parse(writeText.mock.calls[0]![0]) as object).sort())
      .toEqual(["backendVersion", "frontendBuild", "mode"]);

    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(button);
    expect(await screen.findByText(refused)).toBeTruthy();
  });

  it("is not offered to a member without administrator rights", async () => {
    await open((url) => url.endsWith("/auth/me") ? jsonResponse({
      user: { id: "u-2", participantId: "p-2", username: "member" }, isAdmin: false, roleKeys: ["member"],
    }) : undefined);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Kopier diagnostikk" })).toBeNull());
  });
});

describe("real mode save failures", () => {
  it("repeats an unanswered settlement under the same operation identity, and a changed one under another", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const sent: Array<{ key: string | undefined; amount: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/settlements") && init?.method === "POST") {
        sent.push({
          key: (init.headers as Record<string, string>)["Idempotency-Key"],
          amount: (JSON.parse(String(init.body)) as { amountMinor: string }).amountMinor,
        });
        if (sent.length < 3) throw new TypeError("connection lost");
        return jsonResponse({ id: "s-1" }, 201);
      }
      if (String(input).includes("/participants")) return jsonResponse({ items: [
        { id: "p-nora", displayName: "Nora Nord", status: "ACTIVE", version: 1 },
        { id: "p-ola", displayName: "Ola Nord", status: "ACTIVE", version: 1 },
      ] });
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/settlements/settlement";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("button", { name: "Registrer oppgjør" }));
    const dialog = screen.getByRole("dialog", { name: "Registrer oppgjør" });
    const amount = within(dialog).getByRole("textbox", { name: /Beløp/ });
    const submit = () => fireEvent.submit(dialog.querySelector("form")!);
    fireEvent.change(amount, { target: { value: "50" } });
    submit();
    await within(dialog).findByRole("alert");
    submit();
    await waitFor(() => expect(sent).toHaveLength(2));
    await within(dialog).findByRole("alert");
    fireEvent.change(amount, { target: { value: "60" } });
    submit();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrer oppgjør" })).toBeNull());
    expect(sent.map((call) => call.amount)).toEqual(["5000", "5000", "6000"]);
    expect(sent[0]!.key).toBeTruthy();
    expect(sent[1]!.key).toBe(sent[0]!.key);
    expect(sent[2]!.key).not.toBe(sent[0]!.key);
  });

  it("keeps the form and its values, and explains the failure in the user's language inside it", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/corrections")) {
        return jsonResponse({ code: "NO_ACTIVE_PERIOD_FOR_CORRECTION", message: "An active OPEN period is required." }, 409);
      }
      if (url.includes("/periods")) return jsonResponse([{ periodKey: "2026-12", status: "CLOSED" }]);
      if (url.includes("/expenses?")) return jsonResponse({ items: [{
        id: "e-1", name: "Synthetic closed bill", groupId: "g-shared", periodKey: "2026-12", dueDate: "2026-12-05",
        finalAmountMinor: "20000", expectedAmountMinor: "20000", version: 1, allocations: [], payments: [],
      }] });
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/month/expenses";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click((await screen.findAllByText("Synthetic closed bill"))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Korriger" }));
    const dialog = screen.getByRole("dialog", { name: "Korriger avsluttet måned" });
    fireEvent.change(within(dialog).getByLabelText(/Beløp/), { target: { value: "50" } });
    fireEvent.change(within(dialog).getByLabelText(/Beskrivelse/), { target: { value: "Credit note" } });
    fireEvent.change(within(dialog).getByLabelText(/Begrunnelse/), { target: { value: "Supplier refunded" } });
    fireEvent.submit(dialog.querySelector("form")!);

    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe("Åpne en måned før du registrerer en korreksjon.");
    expect(document.activeElement).toBe(alert);
    expect((within(dialog).getByLabelText(/Beskrivelse/) as HTMLInputElement).value).toBe("Credit note");
  });

  it("asks for the password over the open form and keeps its values for the next attempt", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    let confirmed = false;
    let corrections = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/reauthenticate")) {
        if (!String(init?.body).includes("right synthetic password")) {
          return jsonResponse({ code: "INVALID_CREDENTIALS", message: "Password verification failed." }, 401);
        }
        confirmed = true;
        return jsonResponse({ reauthenticatedAt: "2026-12-25T12:00:00.000Z" });
      }
      if (url.includes("/corrections")) {
        corrections++;
        return confirmed ? jsonResponse({ id: "c-1" }, 201)
          : jsonResponse({ code: "REAUTH_REQUIRED", message: "Recent password confirmation is required." }, 403);
      }
      if (url.includes("/periods")) return jsonResponse([{ periodKey: "2026-12", status: "CLOSED" }]);
      if (url.includes("/expenses?")) return jsonResponse({ items: [{
        id: "e-1", name: "Synthetic closed bill", groupId: "g-shared", periodKey: "2026-12", dueDate: "2026-12-05",
        finalAmountMinor: "20000", expectedAmountMinor: "20000", version: 1, allocations: [], payments: [],
      }] });
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/month/expenses";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click((await screen.findAllByText("Synthetic closed bill"))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Korriger" }));
    const form = screen.getByRole("dialog", { name: "Korriger avsluttet måned" });
    fireEvent.change(within(form).getByLabelText(/Beløp/), { target: { value: "50" } });
    fireEvent.change(within(form).getByLabelText(/Beskrivelse/), { target: { value: "Credit note" } });
    fireEvent.change(within(form).getByLabelText(/Begrunnelse/), { target: { value: "Supplier refunded" } });
    fireEvent.submit(form.querySelector("form")!);

    const prompt = await screen.findByRole("dialog", { name: "Bekreft identiteten din" });
    const password = within(prompt).getByLabelText(/Ditt passord/) as HTMLInputElement;
    expect(document.activeElement).toBe(password);
    fireEvent.change(password, { target: { value: "wrong synthetic password" } });
    fireEvent.submit(prompt.querySelector("form")!);
    expect((await within(prompt).findByRole("alert")).textContent).toBe("Passordet eller koden er feil.");
    fireEvent.change(password, { target: { value: "right synthetic password" } });
    fireEvent.submit(prompt.querySelector("form")!);

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Bekreft identiteten din" })).toBeNull());
    expect(corrections).toBe(1);
    expect((within(form).getByLabelText(/Beskrivelse/) as HTMLInputElement).value).toBe("Credit note");
    fireEvent.submit(form.querySelector("form")!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Korriger avsluttet måned" })).toBeNull());
    expect(corrections).toBe(2);
  });
});

describe("real mode closed month payments", () => {
  it("books the payment in the open month, says so first, and leaves the bill's month alone", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/payments") && init?.method === "POST") {
        sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonResponse({ id: "p-1" }, 201);
      }
      if (url.endsWith("/periods")) {
        return jsonResponse([{ periodKey: "2026-12", status: "CLOSED" }, { periodKey: "2027-01", status: "OPEN" }]);
      }
      if (url.includes("/expenses?")) return jsonResponse({ items: [{
        id: "e-1", name: "Synthetic closed bill", groupId: "g-shared", periodKey: "2026-12", dueDate: "2026-12-05",
        finalAmountMinor: "20000", expectedAmountMinor: "20000", version: 1, allocations: [], payments: [],
      }] });
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/month/expenses";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("combobox", { name: /Periode/ }));
    fireEvent.click(await screen.findByRole("option", { name: /desember 2026/i }));
    fireEvent.click((await screen.findAllByText("Synthetic closed bill"))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Registrer betaling" }));
    const form = screen.getByRole("dialog", { name: "Registrer betaling" });
    expect(form.textContent).toMatch(/Bokføres i januar 2027/i);
    fireEvent.submit(form.querySelector("form")!);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ amountMinor: "20000", accountingPeriodKey: "2027-01" });
  });
});

describe("real mode partial outage", () => {
  it("says which part is missing and clears the notice once it loads", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    let failing = true;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/loans") && failing) return jsonResponse({ code: "INTERNAL", message: "Synthetic." }, 500);
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    const notice = screen.getByText(/Kunne ikke laste: lån/).closest<HTMLElement>("[role=status]")!;
    failing = false;
    fireEvent.click(within(notice).getByRole("button", { name: "Prøv igjen" }));
    await waitFor(() => expect(screen.queryByText(/Kunne ikke laste/)).toBeNull());
  });
});

describe("real mode reconnect", () => {
  const bill = (name: string) => jsonResponse({ items: [{
    id: "e-1", name, groupId: "g-shared", periodKey: "2026-12", dueDate: "2026-12-05",
    finalAmountMinor: "20000", expectedAmountMinor: "20000", version: 1, allocations: [], payments: [],
  }] });

  async function open() {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const server = { name: "First reading", reads: 0, hold: undefined as Promise<void> | undefined };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/periods") && !url.includes("/transactions")) return jsonResponse([{ periodKey: "2026-12", status: "OPEN" }]);
      if (url.includes("/expenses?")) {
        server.reads++;
        const name = server.name;
        const hold = server.hold;
        server.hold = undefined;
        await hold;
        return bill(name);
      }
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/month/expenses";
    fireEvent(window, new HashChangeEvent("hashchange"));
    await screen.findAllByText("First reading");
    return server;
  }

  it("starts by itself once the connection that was missing at start returns", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    let online = false;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!online) throw new TypeError("offline");
      return base(input, init);
    }));
    const listeners = vi.spyOn(window, "addEventListener");
    render(<App mode="real" baseUrl="/api/v1" />);
    await screen.findByRole("button", { name: /Prøv igjen/ }, { timeout: 3000 });
    // The button can be on screen before the effect that listens for the connection has run.
    await waitFor(() => expect(listeners.mock.calls.some(([type]) => type === "online")).toBe(true));
    online = true;
    fireEvent(window, new Event("online"));
    await screen.findByRole("heading", { name: /Oversikt/ });
  });

  it("reads again when the connection returns, and lets a slow earlier answer lose", async () => {
    const server = await open();
    let release!: () => void;
    server.hold = new Promise((resolve) => { release = resolve; });
    server.name = "Slow reading";
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(server.reads).toBe(2));
    server.name = "Latest reading";
    fireEvent(window, new Event("online"));
    await screen.findAllByText("Latest reading");
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Slow reading")).toBeNull();
    expect(screen.getAllByText("Latest reading").length).toBeGreaterThan(0);
  });

  it("waits while a form is open, and reads once it is closed", async () => {
    const server = await open();
    fireEvent.click(screen.getAllByText("First reading")[0]!);
    const dialog = await screen.findByRole("dialog");
    server.name = "Changed elsewhere";
    fireEvent(window, new Event("online"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.reads).toBe(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close / Lukk" }));
    await screen.findAllByText("Changed elsewhere");
  });
});

describe("real mode recorded operations", () => {
  async function open(hash: string, answer: () => Response) {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const sent: Array<{ path: string; key: string | undefined; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && /contributions\/coverage|extra-repayment/.test(url)) {
        sent.push({
          path: url.replace(/^.*\/api\/v1/, ""),
          key: (init.headers as Record<string, string>)["Idempotency-Key"],
          body: JSON.parse(String(init.body)) as Record<string, unknown>,
        });
        return answer();
      }
      if (url.includes("/participants")) return jsonResponse({ items: [
        { id: "p-nora", displayName: "Nora Nord", status: "ACTIVE", version: 1 },
        { id: "p-ola", displayName: "Ola Nord", status: "ACTIVE", version: 1 },
      ] });
      if (url.includes("/groups") && !url.includes("/reconciliation") && !url.includes("/repayment-plans")) return jsonResponse([{
        id: "g-shared", name: "Felles", type: "SHARED", version: 1,
        memberships: [{ participantId: "p-nora", status: "ACTIVE" }, { participantId: "p-ola", status: "ACTIVE" }],
      }]);
      if (url.includes("/loans/")) return jsonResponse({ scheduleVersions: [] });
      if (url.includes("/loans")) return jsonResponse([{
        id: "l-1", name: "Synthetic loan", groupId: "g-shared", originalPrincipalMinor: "10000000",
        currentActualBalanceMinor: "9000000", scheduledTermMinor: "200000", remainingMonths: 48, status: "ACTIVE",
      }]);
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = hash;
    fireEvent(window, new HashChangeEvent("hashchange"));
    return sent;
  }

  it("records who covered whom, and keeps the form when the server refuses", async () => {
    let refuse = true;
    const sent = await open("#/settlements/settlement", () => refuse
      ? jsonResponse({ code: "PERIOD_NOT_OPEN", message: "Period is not open." }, 409)
      : jsonResponse({ id: "cov-1" }, 201));
    fireEvent.click(await screen.findByRole("button", { name: "Registrer dekning" }));
    const dialog = screen.getByRole("dialog", { name: "Registrer dekning" });
    const submit = () => fireEvent.submit(dialog.querySelector("form")!);
    submit();
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Oppgi et gyldig beløp.");
    expect(sent).toEqual([]);

    fireEvent.change(within(dialog).getByRole("textbox", { name: /Beløp/ }), { target: { value: "25" } });
    submit();
    await waitFor(() => expect(sent).toHaveLength(1));
    await within(dialog).findByRole("alert");
    refuse = false;
    submit();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrer dekning" })).toBeNull());
    expect(sent[1]).toMatchObject({ path: "/contributions/coverage", body: {
      groupId: "g-shared", periodKey: "2026-12", coveredByParticipantId: "p-nora",
      coveredForParticipantId: "p-ola", amountMinor: "2500",
    } });
    expect(sent[1]!.key).toBeTruthy();
  });

  it("offers loan operations beside the schedule", async () => {
    const sent = await open("#/loans", () => jsonResponse({ id: "l-1" }, 201));
    fireEvent.click(await screen.findByRole("button", { name: /Se detaljer/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Ekstra avdrag" }));
    const dialog = screen.getByRole("dialog", { name: "Ekstra avdrag" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Beløp/ }), { target: { value: "1000" } });
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Ekstra avdrag" })).toBeNull());
    expect(sent).toEqual([expect.objectContaining({
      path: "/loans/l-1/extra-repayment",
      body: expect.objectContaining({ amountMinor: "100000", createLinkedExpense: true, adjustmentMode: "ADJUST_PAYMENT" }),
    })]);
  });
});

describe("real mode draft protection", () => {
  async function openDraft(save?: Promise<Response>) {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const server = { failMonth: false, failReload: false, settlements: 0 };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/periods") && !url.includes("/transactions")) {
        return jsonResponse([{ periodKey: "2026-11", status: "CLOSED" }, { periodKey: "2026-12", status: "OPEN" }]);
      }
      if (url.includes("/expenses?") && url.includes("2026-11") && server.failMonth) {
        return jsonResponse({ code: "INTERNAL", message: "Synthetic." }, 500);
      }
      if (url.endsWith("/settlements") && init?.method === "POST" && save) {
        server.settlements++;
        return save;
      }
      if (url.includes("/expenses?") && server.failReload) return jsonResponse({ code: "INTERNAL", message: "Synthetic." }, 500);
      if (url.includes("/participants")) return jsonResponse({ items: [
        { id: "p-nora", displayName: "Nora Nord", status: "ACTIVE", version: 1 },
        { id: "p-ola", displayName: "Ola Nord", status: "ACTIVE", version: 1 },
      ] });
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    return server;
  }
  const startSettlement = async () => {
    location.hash = "#/settlements/settlement";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("button", { name: "Registrer oppgjør" }));
    const dialog = screen.getByRole("dialog", { name: "Registrer oppgjør" });
    const amount = within(dialog).getByRole("textbox", { name: /Beløp/ }) as HTMLInputElement;
    fireEvent.change(amount, { target: { value: "50" } });
    return { dialog, amount, close: () => fireEvent.click(within(dialog).getByRole("button", { name: "Close / Lukk" })) };
  };
  const leaving = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("keeps a draft through back navigation and a refused dismissal", async () => {
    await openDraft();
    const form = await startSettlement();
    location.hash = "#/home";
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(form.amount.isConnected && form.amount.value).toBe("50");
    expect(leaving()).toBe(true);
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    form.close();
    expect(ask).toHaveBeenCalledWith("Forkaste ulagrede endringer?");
    expect(form.amount.isConnected).toBe(true);
    ask.mockReturnValue(true);
    form.close();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrer oppgjør" })).toBeNull());
    expect(leaving()).toBe(false);
  });

  it("cannot be dismissed while the save is on its way", async () => {
    let answer!: (response: Response) => void;
    await openDraft(new Promise<Response>((resolve) => { answer = resolve; }));
    const form = await startSettlement();
    fireEvent.submit(form.dialog.querySelector("form")!);
    const ask = vi.spyOn(window, "confirm");
    form.close();
    expect(ask).not.toHaveBeenCalled();
    expect(form.amount.isConnected).toBe(true);
    answer(jsonResponse({ id: "s-1" }, 201));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrer oppgjør" })).toBeNull());
  });

  it("sends one request however often save is pressed while it is on its way", async () => {
    let answer!: (response: Response) => void;
    const server = await openDraft(new Promise<Response>((resolve) => { answer = resolve; }));
    const form = await startSettlement();
    for (let press = 0; press < 3; press++) fireEvent.submit(form.dialog.querySelector("form")!);
    answer(jsonResponse({ id: "s-1" }, 201));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrer oppgjør" })).toBeNull());
    expect(server.settlements).toBe(1);
  });

  it("does not reload for a new build while a save is on its way", async () => {
    const meta = document.createElement("meta");
    meta.name = "kost-build-id";
    meta.content = "installed";
    document.head.append(meta);
    try {
      let answer!: (response: Response) => void;
      await openDraft(new Promise<Response>((resolve) => { answer = resolve; }));
      const api = globalThis.fetch;
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input) === "/build.json" ? jsonResponse({ buildId: "deployed", apiPrefix: "/api/v1" }) : api(input, init)));
      const form = await startSettlement();
      fireEvent.submit(form.dialog.querySelector("form")!);
      fireEvent(window, new Event("focus"));
      fireEvent.click(await screen.findByRole("button", { name: "Oppdater nå", hidden: true }));
      expect(screen.getByText("Lukk åpne skjemaer og vent til lagring er ferdig.")).toBeTruthy();
      expect(form.amount.value).toBe("50");
      answer(jsonResponse({ id: "s-1" }, 201));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrer oppgjør" })).toBeNull());
    } finally {
      meta.remove();
    }
  });

  it("says a change was saved when only the reload after it fails", async () => {
    const server = await openDraft(Promise.resolve(jsonResponse({ id: "s-1" }, 201)));
    const form = await startSettlement();
    server.failReload = true;
    fireEvent.submit(form.dialog.querySelector("form")!);
    await screen.findByText("Endringen er lagret. Last inn siden på nytt for å se den.");
    expect(screen.queryByRole("dialog", { name: "Registrer oppgjør" })).toBeNull();
    expect(server.settlements).toBe(1);
    expect(localStorage.getItem("kost.unconfirmed-operations")).toBeNull();
  });

  it("stays on the current month, and says so, when another cannot be loaded", async () => {
    const server = await openDraft();
    server.failMonth = true;
    const month = screen.getByRole("combobox", { name: "Periode" });
    fireEvent.click(month);
    fireEvent.click(await screen.findByRole("option", { name: /november 2026/i }));
    await waitFor(() => expect(document.body.textContent).toContain("Synthetic."));
    expect(month.textContent).toMatch(/des/i);
  });
});

describe("real mode saves without an answer, after a restart (PD-21)", () => {
  const KEY = "kost.unconfirmed-operations";
  type Answer = "lost" | "ok" | "refused" | "no-session";
  function server(answers: Answer[]) {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const state = {
      userId: "u-nora", recorded: new Set<string>(), sent: [] as string[], asked: [] as string[][],
      offline: false, session: true,
    };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/login")) { state.session = true; return jsonResponse({ csrfToken: "csrf-again" }); }
      if (!state.session && !url.endsWith("/setup/status")) return jsonResponse({ code: "SESSION_INVALID", message: "Session expired." }, 401);
      if (url.endsWith("/auth/me")) {
        return jsonResponse({
          user: { id: state.userId, participantId: "p-nora", householdId: "h-1", username: "nora", displayName: "Nora Nord" },
          isAdmin: true, roleKeys: ["admin"],
        });
      }
      if (url.endsWith("/operations/resolve")) {
        const { keys } = JSON.parse(String(init!.body)) as { keys: string[] };
        state.asked.push(keys);
        if (state.offline) throw new TypeError("connection lost");
        return jsonResponse({ operations: keys.map((key) => state.recorded.has(key)
          ? { key, status: "RECORDED", operation: "settlement", recordedAt: "2026-12-10T10:00:00Z" }
          : { key, status: "NOT_RECORDED" }) });
      }
      if (url.endsWith("/settlements") && init?.method === "POST") {
        const key = (init.headers as Record<string, string>)["Idempotency-Key"]!;
        const answer = answers[state.sent.length] ?? "ok";
        state.sent.push(key);
        if (answer === "no-session") { state.session = false; return jsonResponse({ code: "SESSION_INVALID", message: "Session expired." }, 401); }
        if (answer === "refused") return jsonResponse({ code: "VALIDATION_ERROR", message: "Refused." }, 400);
        state.recorded.add(key);
        if (answer === "lost") throw new TypeError("connection lost");
        return jsonResponse({ id: "s-1" }, 201);
      }
      if (url.includes("/participants")) return jsonResponse({ items: [
        { id: "p-nora", displayName: "Nora Nord", status: "ACTIVE", version: 1 },
        { id: "p-ola", displayName: "Ola Nord", status: "ACTIVE", version: 1 },
      ] });
      return base(input, init);
    }));
    return state;
  }
  const start = async () => {
    location.hash = "#/home";
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
  };
  async function fill(amount = "50") {
    location.hash = "#/settlements/settlement";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("button", { name: "Registrer oppgjør" }));
    const dialog = screen.getByRole("dialog", { name: "Registrer oppgjør" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Beløp/ }), { target: { value: amount } });
    return { dialog, submit: () => fireEvent.submit(dialog.querySelector("form")!) };
  }
  const references = () => JSON.parse(localStorage.getItem(KEY) ?? "[]") as Array<Record<string, unknown>>;
  const restart = async () => { cleanup(); sessionStorage.clear(); await start(); };
  const closed = () => waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrer oppgjør" })).toBeNull());

  it("says a lost save was recorded, stores only an opaque reference, and sends nothing again", async () => {
    const state = server(["lost"]);
    await start();
    const form = await fill();
    form.submit();
    form.submit();
    await within(form.dialog).findByRole("alert");
    expect(state.sent).toHaveLength(1);
    expect(references()).toEqual([{ owner: "u-nora", key: state.sent[0], at: expect.any(Number) }]);
    const stored = [localStorage, sessionStorage]
      .flatMap((store) => Array.from({ length: store.length }, (_, i) => store.getItem(store.key(i)!))).join(" ");
    for (const value of ["5000", "p-ola", "p-nora", "Ola", "csrf"]) expect(stored).not.toContain(value);

    await restart();
    await screen.findByText(/Oppgjør – er registrert/);
    expect(state.asked).toEqual([[state.sent[0]]]);
    expect(state.sent).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Lukk" }));
    expect(localStorage.getItem(KEY)).toBeNull();
    await restart();
    expect(screen.queryByText(/er registrert/)).toBeNull();
    expect(state.asked).toHaveLength(1);
  });

  it("says when nothing was recorded, and says nothing about saves that were answered", async () => {
    const state = server(["ok", "ok", "refused"]);
    await start();
    for (let turn = 0; turn < 2; turn++) {
      (await fill()).submit();
      await closed();
    }
    // The same payment twice on purpose: two identities, nothing left behind.
    expect(new Set(state.sent).size).toBe(2);
    const refused = await fill();
    refused.submit();
    await within(refused.dialog).findByRole("alert");
    expect(localStorage.getItem(KEY)).toBeNull();

    localStorage.setItem(KEY, JSON.stringify([{ owner: "u-nora", key: "never-arrived", at: 1 }]));
    await restart();
    await screen.findByText(/ble ikke registrert/);
    expect(state.asked).toEqual([["never-arrived"]]);
  });

  it("asks only for the account that sent it", async () => {
    const state = server(["lost"]);
    await start();
    const form = await fill();
    form.submit();
    await within(form.dialog).findByRole("alert");

    state.userId = "u-ola";
    await restart();
    await screen.findByRole("heading", { name: /Oversikt/ });
    expect(state.asked).toEqual([]);
    expect(screen.queryByText(/fikk ikke svar/)).toBeNull();
    expect(references()).toHaveLength(1);

    state.userId = "u-nora";
    await restart();
    await screen.findByText(/er registrert/);
  });

  it("does not set aside a save the open form will repeat after a new sign-in", async () => {
    const state = server(["no-session"]);
    await start();
    const form = await fill();
    form.submit();
    fireEvent.change(await screen.findByLabelText("Passord"), { target: { value: "synthetic password" } });
    fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));
    await screen.findByText(/Logget inn igjen/);
    expect(state.asked).toEqual([]);
    expect(state.sent).toHaveLength(1);
    form.submit();
    await closed();
    expect(state.sent[1]).toBe(state.sent[0]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("reports on a lost save when a different one replaces it, without waiting for a restart", async () => {
    const state = server(["lost", "ok"]);
    await start();
    const form = await fill();
    form.submit();
    await within(form.dialog).findByRole("alert");
    fireEvent.change(within(form.dialog).getByRole("textbox", { name: /Beløp/ }), { target: { value: "60" } });
    form.submit();
    await closed();
    await screen.findByText(/er registrert/);
    expect(state.asked).toEqual([[state.sent[0]]]);
  });

  it("warns when it cannot find out, and asks again on request", async () => {
    const state = server([]);
    state.offline = true;
    localStorage.setItem(KEY, JSON.stringify([{ owner: "u-nora", key: "unknown-outcome", at: 1 }]));
    await start();
    await screen.findByText(/vet ikke om en tidligere lagring/);
    state.offline = false;
    fireEvent.click(screen.getByRole("button", { name: "Sjekk igjen" }));
    await screen.findByText(/ble ikke registrert/);
    expect(state.sent).toEqual([]);
  });
});

describe("real mode expired session", () => {
  const password = "right synthetic password";
  async function editBill() {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const server = {
      session: true, userId: "u-nora", participantId: "p-nora", isAdmin: true,
      record: {
        id: "e-1", name: "Synthetic bill", description: "", groupId: "g-shared", periodKey: "2026-12",
        dueDate: "2026-12-05", finalAmountMinor: "20000", expectedAmountMinor: "20000", amountState: "CONFIRMED",
        version: 1, allocations: [], payments: [],
      } as Record<string, unknown>,
      patches: [] as Array<Record<string, unknown>>,
    };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/setup/status")) return base(input, init);
      if (url.endsWith("/auth/login")) {
        if (!String(init?.body).includes(password)) {
          return jsonResponse({ code: "INVALID_CREDENTIALS", message: "Invalid credentials." }, 401);
        }
        server.session = true;
        return jsonResponse({ csrfToken: "csrf-again" });
      }
      if (url.endsWith("/auth/logout")) {
        server.session = false;
        return jsonResponse({ loggedOut: true });
      }
      if (init?.method === "PATCH" && url.endsWith("/expenses/e-1")) server.patches.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      if (!server.session) return jsonResponse({ code: "SESSION_INVALID", message: "Session expired." }, 401);
      if (url.endsWith("/auth/me")) {
        return jsonResponse({
          user: { id: server.userId, participantId: server.participantId, householdId: "h-1", username: "nora", displayName: "Nora Nord" },
          isAdmin: server.isAdmin,
          roleKeys: [server.isAdmin ? "admin" : "member"],
        });
      }
      if (init?.method === "PATCH" && url.endsWith("/expenses/e-1")) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return body.version === server.record.version
          ? jsonResponse({ ...server.record })
          : jsonResponse({ code: "VERSION_CONFLICT", message: "Changed.", currentVersion: server.record.version }, 409);
      }
      if (url.includes("/periods")) return jsonResponse([{ periodKey: "2026-12", status: "OPEN" }]);
      if (url.includes("/expenses?")) return jsonResponse({ items: [{ ...server.record }] });
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/month/expenses";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click((await screen.findAllByText("Synthetic bill"))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Rediger" }));
    const dialog = screen.getByRole("dialog", { name: "Rediger utgift" });
    const name = within(dialog).getByRole("textbox", { name: /^Navn/ }) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "My rename" } });
    const save = () => fireEvent.submit(dialog.querySelector("form")!);
    return { server, dialog, name, save };
  }
  const expire = async (form: Awaited<ReturnType<typeof editBill>>) => {
    form.server.session = false;
    form.save();
    await screen.findByRole("heading", { name: "Logg inn" });
  };
  const signIn = (secret = password) => {
    fireEvent.change(screen.getByLabelText("Passord"), { target: { value: secret } });
    fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));
  };
  const stored = () => [localStorage, sessionStorage]
    .flatMap((store) => Array.from({ length: store.length }, (_, i) => `${store.key(i)}=${store.getItem(store.key(i)!)}`))
    .join("\n");

  it("keeps the draft in memory through a failed and a successful sign-in, and sends nothing by itself", async () => {
    const form = await editBill();
    await expire(form);
    expect(screen.getByText(/Økten er utløpt/)).toBeTruthy();
    expect((screen.getByLabelText("Brukernavn eller e-post") as HTMLInputElement).value).toBe("nora");
    // Still there, but neither visible nor reachable.
    expect(form.name.isConnected).toBe(true);
    expect(form.dialog.closest("[inert]")).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Rediger utgift" })).toBeNull();

    signIn("wrong synthetic password");
    await screen.findByRole("alert");
    expect(form.name.value).toBe("My rename");
    expect(stored()).not.toContain("My rename");

    // Someone else saves while this session is out.
    Object.assign(form.server.record, { name: "Their rename", version: 2 });
    signIn();
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Logg inn" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "Rediger utgift" })).toBe(form.dialog);
    expect(form.name.value).toBe("My rename");
    await screen.findByText(/Logget inn igjen/);
    expect(form.server.patches).toHaveLength(1);
    expect(stored()).not.toContain("My rename");
    expect(stored()).not.toContain(password);

    form.save();
    const conflict = await screen.findByRole("dialog", { name: "Endret av noen andre" });
    expect(conflict.textContent).toContain("Their rename");
    expect(form.server.patches[1]!.version).toBe(1);
  });

  it.each([
    ["another account signs in", { userId: "u-ola", participantId: "p-ola" }, /En annen bruker logget inn/],
    ["a right has been taken away", { isAdmin: false }, /Tilgangen din er endret/],
  ])("discards the draft when %s", async (_label, change, notice) => {
    const form = await editBill();
    await expire(form);
    Object.assign(form.server, change);
    signIn();
    await screen.findByText(notice);
    expect(form.name.isConnected).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Rediger utgift" })).toBeNull();
    expect(form.server.patches).toHaveLength(1);
  });

  it("discards the draft when the person gives it up at the sign-in screen", async () => {
    const form = await editBill();
    await expire(form);
    form.server.session = true;
    fireEvent.click(screen.getByRole("button", { name: "Logg ut og forkast utkastet" }));
    await waitFor(() => expect(form.name.isConnected).toBe(false));
    expect(screen.getByRole("heading", { name: "Logg inn" })).toBeTruthy();
    expect(screen.queryByText(/Økten er utløpt/)).toBeNull();
    signIn();
    await screen.findByRole("heading", { name: /Oversikt/ });
    expect(screen.queryByRole("dialog", { name: "Rediger utgift" })).toBeNull();
  });

  it("repeats a save refused for lack of a session under the same operation identity, only when asked", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const keys: Array<string | undefined> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/settlements") && init?.method === "POST") {
        keys.push((init.headers as Record<string, string>)["Idempotency-Key"]);
        return keys.length === 1
          ? jsonResponse({ code: "SESSION_INVALID", message: "Session expired." }, 401)
          : jsonResponse({ id: "s-1" }, 201);
      }
      if (String(input).includes("/participants")) return jsonResponse({ items: [
        { id: "p-nora", displayName: "Nora Nord", status: "ACTIVE", version: 1 },
        { id: "p-ola", displayName: "Ola Nord", status: "ACTIVE", version: 1 },
      ] });
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/settlements/settlement";
    fireEvent(window, new HashChangeEvent("hashchange"));
    fireEvent.click(await screen.findByRole("button", { name: "Registrer oppgjør" }));
    const dialog = screen.getByRole("dialog", { name: "Registrer oppgjør" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /Beløp/ }), { target: { value: "50" } });
    fireEvent.submit(dialog.querySelector("form")!);
    fireEvent.change(await screen.findByLabelText("Passord"), { target: { value: "synthetic password" } });
    fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));
    await screen.findByText(/Logget inn igjen/);
    expect(keys).toHaveLength(1);
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Registrer oppgjør" })).toBeNull());
    expect(keys[1]).toBe(keys[0]);
    expect(keys[0]).toBeTruthy();
  });

  it("discards the draft when the account is signed out in another tab", async () => {
    const form = await editBill();
    fireEvent(window, new StorageEvent("storage", { key: "kost.session-change", newValue: "signed-out:1" }));
    await screen.findByRole("heading", { name: "Logg inn" });
    expect(form.name.isConnected).toBe(false);
  });
});

describe("real mode backup encryption", () => {
  it("turns encryption off only after the consequence is accepted, and on again", async () => {
    const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
    const state = { enabled: true, keyConfigured: true, keyId: "0011223344556677" };
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/backups/encryption") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { enabled: boolean };
        sent.push(body);
        state.enabled = body.enabled;
        return jsonResponse(state);
      }
      if (url.includes("/system/status")) {
        return jsonResponse({ version: "3.0.0-alpha.1", database: { ok: true, latencyMs: 2 }, backupEncryption: { ...state } });
      }
      if (/\/backups(\?|$)/.test(url)) {
        const backup = { sizeBytes: 2048, createdAt: "2026-12-01T03:00:00.000Z", status: "VERIFIED" };
        return jsonResponse({ items: [
          { ...backup, id: "sealed", fileName: "fixture-sealed.sqlite.kostenc", isEncrypted: true, availability: "DOWNLOAD", trigger: "SCHEDULED" },
          { ...backup, id: "plain", fileName: "fixture-plain.sqlite", isEncrypted: false, availability: "SERVER_ONLY", trigger: "PRE_RESTORE" },
        ] });
      }
      return base(input, init);
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
    location.hash = "#/settings/system";
    fireEvent(window, new HashChangeEvent("hashchange"));
    // What the app may hand out is told apart from what only the server's operator can fetch.
    const table = await screen.findByRole("table", { name: "Sikkerhetskopier som er laget" });
    const [, sealed, plain] = within(table).getAllByRole("row");
    expect(sealed!.textContent).toMatch(/^01\.12\.2026 04:00Automatisk2 KBKryptert$/);
    expect(plain!.textContent).toMatch(/^01\.12\.2026 04:00Før gjenoppretting2 KBIkke kryptertBare på serveren$/);
    // Encryption is on for new backups, and the earlier one is still shown for what it is.
    expect(screen.getByText("På")).toBeTruthy();
    fireEvent.click(within(plain!).getByRole("button", { name: "Detaljer om kopien fra 01.12.2026 04:00" }));
    const details = screen.getByRole("dialog", { name: "Sikkerhetskopi" });
    expect(details.textContent).toContain("fixture-plain.sqlite");
    expect(details.textContent).toContain("Ikke kryptert");
    fireEvent.click(within(details).getByRole("button", { name: "Lukk" }));
    expect(screen.getByText(/Bare den som drifter serveren, kan hente dem/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Slå av kryptering" }));
    expect(screen.getByText(/hvem som helst med tilgang til filen på serveren lese alt/)).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Bekreft: slå av" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("checkbox", { name: /ukrypterte sikkerhetskopier/ }));
    fireEvent.click(confirm);
    fireEvent.click(await screen.findByRole("button", { name: "Slå på kryptering" }));
    await screen.findByRole("button", { name: "Slå av kryptering" });
    expect(sent).toEqual([{ enabled: false, acknowledgeUnencrypted: true }, { enabled: true }]);
  });
});

describe("incompatible server", () => {
  it("stops before loading or writing anything and says what to do", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonResponse({ initialized: true, version: "9.0.0", apiContract: 9, minimumWebContract: 9 });
    }));
    render(<App mode="real" baseUrl="/api/v1" />);
    await waitFor(() => expect(screen.getByText(/Appen er eldre enn serveren/)).toBeTruthy());
    expect(screen.getByRole("heading", { name: "Versjonene passer ikke sammen" })).toBeTruthy();
    expect(calls.every((url) => url.endsWith("/setup/status"))).toBe(true);
  });
});

it("warns administrators about a failed background job and shows when each last succeeded", async () => {
  const base = makeWorkspaceFetch({ initialized: true, authenticated: true }).fetchMock;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("/system/status")) return jsonResponse({
      version: "3.0.0-alpha.1", database: { ok: true, latencyMs: 2 },
      lastSuccessfulBackup: { createdAt: "2026-12-09T03:00:00.000Z" },
      jobs: [
        { name: "backup", state: "failed", lastSuccessAt: "2026-12-08T03:00:00.000Z", lastFailureAt: "2026-12-10T03:00:00.000Z" },
        { name: "alerts", state: "ok", lastSuccessAt: "2026-12-10T01:00:00.000Z", lastFailureAt: null },
        { name: "retention", state: "none", lastSuccessAt: null, lastFailureAt: null },
      ],
    });
    return base(input, init);
  }));
  render(<App mode="real" baseUrl="/api/v1" />);
  await waitFor(() => expect(screen.getByRole("heading", { name: /Oversikt/ })).toBeTruthy());
  // The other notice asks for recovery codes, which this account does not have.
  const [codes, jobs, ...more] = screen.getAllByRole("status");
  expect(more).toEqual([]);
  expect(codes!.textContent).toContain("Lag gjenopprettingskoder");
  expect(jobs!.textContent).toContain("Sikkerhetskopiering (feilet)");
  expect(jobs!.textContent).not.toContain("Varsler");
  fireEvent.click(screen.getByRole("button", { name: "Vis status" }));
  expect(await screen.findByText("Siste sikkerhetskopi")).toBeTruthy();
  expect(screen.getByText("Sikkerhetskopiering")).toBeTruthy();
  expect(screen.getByText("Feilet")).toBeTruthy();
  expect(screen.getByText("Ingen vellykket kjøring ennå")).toBeTruthy();
  expect(document.body.textContent).toContain("Sist vellykket 08.12.2026");
});
