// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { App } from "./App";
import { resolveApiBaseUrl, resolveApiMode } from "./api/config";

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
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

describe("dual-mode real backend frontend integration", () => {
  it("prevents accidental mock mode in production builds and normalizes API base URLs", () => {
    expect(resolveApiMode(undefined, "mock", true, "production")).toBe("real");
    expect(resolveApiMode(undefined, "real", false, "development")).toBe("real");
    expect(resolveApiMode(undefined, "mock", false, "development")).toBe("mock");
    expect(resolveApiMode(undefined, undefined, false, "test")).toBe("mock");
    expect(resolveApiBaseUrl("/api")).toBe("/api/v1");
    expect(resolveApiBaseUrl("/api/v1/")).toBe("/api/v1");
  });

  it("shows a backend connectivity error in real mode without silently falling back to mock data", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    render(<App mode="real" baseUrl="/api/v1" />);

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Kan ikke koble til serveren" }),
      ).toBeTruthy(),
    );
    expect(screen.queryByText("Oversikt, Emma")).toBeNull();
    expect(screen.getByRole("button", { name: "Prøv igjen" })).toBeTruthy();
  });

  it("drives first-run setup with X-Setup-Token and hydrates real workspace after initialization", async () => {
    let initialized = false;
    let capturedSetupToken = "";
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/setup/status")) {
        return jsonResponse({ initialized, bootstrapTokenRequired: true });
      }
      if (url.endsWith("/setup/initialize") && init?.method === "POST") {
        capturedSetupToken =
          (init.headers as Record<string, string>)["X-Setup-Token"] ?? "";
        initialized = true;
        return jsonResponse({ csrfToken: "csrf-setup-token" }, 201);
      }
      if (url.endsWith("/auth/me")) {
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
        return jsonResponse({ currencySymbol: "kr", timeZone: "Europe/Oslo" });
      }
      if (url.includes("/household")) {
        return jsonResponse({ id: "h-1", name: "Nord Household" });
      }
      if (url.includes("/me/preferences")) {
        return jsonResponse({ language: "nb", theme: "LIGHT", accentColor: "#356953" });
      }
      if (url.includes("/participants")) {
        return jsonResponse({
          items: [{ id: "p-nora", displayName: "Nora Nord", status: "ACTIVE", version: 1 }],
        });
      }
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
        return jsonResponse({ version: "3.0.0-alpha.1", database: "SQLite (connected)" });
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App mode="real" baseUrl="/api/v1" />);

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Førstegangsoppsett" }),
      ).toBeTruthy(),
    );

    fireEvent.change(
      screen.getByLabelText("Oppsettsnøkkel (SETUP_BOOTSTRAP_TOKEN)"),
      { target: { value: "secret-bootstrap-token" } },
    );
    fireEvent.change(screen.getByLabelText("Husholdningsnavn"), {
      target: { value: "Nord Household" },
    });
    fireEvent.change(screen.getByLabelText("Visningsnavn"), {
      target: { value: "Nora Nord" },
    });
    fireEvent.change(screen.getByLabelText("Brukernavn"), {
      target: { value: "nora" },
    });
    fireEvent.change(screen.getByLabelText("Passord (minst 15 tegn)"), {
      target: { value: "SuperSecurePassphrase2026!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fullfør oppsett" }));

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Oversikt, Nora" }),
      ).toBeTruthy(),
    );
    expect(capturedSetupToken).toBe("secret-bootstrap-token");
    expect(screen.getByText("Backend API")).toBeTruthy();
  });

  it("handles real-mode login, 2FA TOTP challenge, and sign-out cleanly", async () => {
    let authed = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/setup/status")) {
        return jsonResponse({ initialized: true, bootstrapTokenRequired: false });
      }
      if (url.endsWith("/auth/login") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { totpCode?: string };
        if (!body.totpCode) {
          return jsonResponse(
            { code: "TOTP_REQUIRED", message: "Two-factor code required" },
            401,
          );
        }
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
        return jsonResponse({ language: "nb", theme: "LIGHT", accentColor: "#356953" });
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
    fireEvent.change(screen.getByLabelText("Passord"), {
      target: { value: "Pass1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));

    // TOTP step appears on 401 TOTP_REQUIRED
    await waitFor(() =>
      expect(screen.getByLabelText("Tofaktorkode (6 siffer)")).toBeTruthy(),
    );
    fireEvent.change(screen.getByLabelText("Tofaktorkode (6 siffer)"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Oversikt, Nora" }),
      ).toBeTruthy(),
    );

    // Navigate to profile and sign out
    fireEvent.click(screen.getByRole("button", { name: "Åpne min profil" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Logg ut" })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Logg ut" }));

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Logg inn" })).toBeTruthy(),
    );
  });
});
