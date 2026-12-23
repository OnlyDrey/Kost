// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import {
  CurrencyInput,
  DateField,
  MobileFilterDrawer,
  Select,
  formatLocalizedDate,
  formatMoneyInputValue,
  parseFlexibleDateInput,
  parseMoneyInput,
} from "@kost/ui";
import { createMockApi } from "@kost/mock-api";
import { App } from "./App";
import { LoginScreen } from "./auth/AuthScreens";
import { ApiError } from "./api/http-client";
import type { RealBackendClient } from "./api/real-adapter";

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    }),
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  location.hash = "";
});

function makeAuthChrome(lang: "nb" | "en" = "nb") {
  return {
    lang,
    onChangeLang: vi.fn(),
    theme: "light" as const,
    onChangeTheme: vi.fn(),
    version: "3.0.0-alpha.1",
    t: (nb: string, en: string) => (lang === "en" ? en : nb),
  };
}

describe("UI-009 through UI-015 Round 2 Mobile & Form Refinements", () => {
  it("UI-009: renders 6-digit single-input TOTP with leading zeros, auto-submit, no redundant callout, no retry loop, expired handling, recovery mode, and ArrowLeftRight/KeyRound secondary actions", async () => {
    const loginCalls: Array<{
      identifier: string;
      totpCode?: string;
      recoveryCode?: string;
    }> = [];
    let mode: "requireTotp" | "failInvalid" | "failExpired" | "succeed" =
      "requireTotp";

    const fakeClient = {
      login: vi.fn(async (payload) => {
        loginCalls.push({
          identifier: payload.identifier,
          totpCode: payload.totpCode,
          recoveryCode: payload.recoveryCode,
        });
        if (!payload.totpCode && !payload.recoveryCode) {
          throw new ApiError({
            status: 401,
            code: "TOTP_REQUIRED",
            message: "TOTP required",
          });
        }
        if (mode === "failInvalid") {
          throw new ApiError({
            status: 401,
            code: "TOTP_INVALID",
            message: "Invalid TOTP",
          });
        }
        if (mode === "failExpired") {
          throw new ApiError({
            status: 401,
            code: "CHALLENGE_EXPIRED",
            message: "Expired",
          });
        }
        return { authenticated: true };
      }),
    } as unknown as RealBackendClient;

    const onAuth = vi.fn();
    render(
      <LoginScreen
        client={fakeClient}
        onAuthenticated={onAuth}
        {...makeAuthChrome("nb")}
      />,
    );

    fireEvent.change(screen.getByLabelText("Brukernavn eller e-post"), {
      target: { value: "nora" },
    });
    fireEvent.change(screen.getByLabelText("Passord"), {
      target: { value: "StrongPassword2026!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Tofaktorbekreftelse" }),
      ).toBeTruthy(),
    );

    // Exact instruction copy & NO redundant informational alert callout
    expect(
      screen.getByText("Skriv inn koden fra autentiseringsappen din."),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();

    // Single logical input with 6 visual slots + autofill attributes
    const codeInput = screen.getByLabelText(
      "Tofaktorkode (6 siffer)",
    ) as HTMLInputElement;
    expect(codeInput.getAttribute("inputmode")).toBe("numeric");
    expect(codeInput.getAttribute("autocomplete")).toBe("one-time-code");
    expect(document.querySelectorAll(".activation-slot")).toHaveLength(6);

    // Secondary actions below primary button: Left = Bytt konto (ArrowLeftRight), Right = Bruk gjenopprettingskode (KeyRound)
    const actionsRow = document.querySelector(".auth-secondary-actions")!;
    const secondaryButtons = within(actionsRow as HTMLElement).getAllByRole(
      "button",
    );
    expect(secondaryButtons).toHaveLength(2);
    expect(secondaryButtons[0]!.textContent).toContain("Bytt konto");
    expect(
      secondaryButtons[0]!.querySelector(".lucide-arrow-left-right"),
    ).toBeTruthy();
    expect(secondaryButtons[0]!.querySelector(".lucide-arrow-left")).toBeNull();
    expect(secondaryButtons[1]!.textContent).toContain(
      "Bruk gjenopprettingskode",
    );
    expect(secondaryButtons[1]!.querySelector(".lucide-key-round")).toBeTruthy();

    // 1. Failed verification on auto-submitted leading-zero code -> must NOT loop
    mode = "failInvalid";
    fireEvent.change(codeInput, { target: { value: "004 819" } });
    expect(codeInput.value).toBe("004819");
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Ugyldig bekreftelseskode",
      ),
    );
    expect(loginCalls).toHaveLength(2);
    expect(loginCalls[1]!.totpCode).toBe("004819");

    // Re-rendering or blurring with same failed code does NOT trigger a retry loop
    fireEvent.blur(codeInput);
    await new Promise((r) => setTimeout(r, 30));
    expect(loginCalls).toHaveLength(2);

    // 2. Expired challenge error renders clear localized message
    mode = "failExpired";
    fireEvent.change(codeInput, { target: { value: "00481" } });
    fireEvent.change(codeInput, { target: { value: "004812" } });
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Bekreftelsesøkten utløp",
      ),
    );

    // 3. Recovery code mode must NOT auto-submit on typing
    fireEvent.click(
      screen.getByRole("button", { name: "Bruk gjenopprettingskode" }),
    );
    const recInput = screen.getByLabelText("Gjenopprettingskode");
    const countBeforeRec = loginCalls.length;
    fireEvent.change(recInput, { target: { value: "ABCD-EFGH" } });
    await new Promise((r) => setTimeout(r, 30));
    expect(loginCalls.length).toBe(countBeforeRec);

    // 4. Switch account discards challenge and returns to login flow
    fireEvent.click(screen.getByRole("button", { name: "Bytt konto" }));
    expect(screen.getByRole("heading", { name: "Logg inn" })).toBeTruthy();
    expect(screen.queryByLabelText("Tofaktorkode (6 siffer)")).toBeNull();

    // 5. Re-enter TOTP and complete via valid auto-submit
    mode = "succeed";
    fireEvent.click(screen.getByRole("button", { name: "Logg inn" }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Tofaktorbekreftelse" }),
      ).toBeTruthy(),
    );
    const secondInput = screen.getByLabelText("Tofaktorkode (6 siffer)");
    fireEvent.change(secondInput, { target: { value: "009123" } });
    await waitFor(() => expect(onAuth).toHaveBeenCalledTimes(1));
    expect(loginCalls.at(-1)?.totpCode).toBe("009123");
  });

  it("UI-010: MobileFilterDrawer preserves filters on dismissal, resets cleanly, and renders bottom-sheet handle", () => {
    let appliedValue = "active";
    function Harness() {
      const [open, setOpen] = useState(true);
      const [draft, setDraft] = useState(appliedValue);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open filters
          </button>
          <MobileFilterDrawer
            open={open}
            title="Filter expenses"
            activeCount={draft ? 1 : 0}
            resetLabel="Reset"
            applyLabel="Apply"
            closeLabel="Close filters"
            onReset={() => {
              setDraft("");
              appliedValue = "";
            }}
            onApply={() => {
              appliedValue = draft;
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
          >
            <input
              aria-label="Draft filter"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </MobileFilterDrawer>
        </>
      );
    }

    render(<Harness />);
    const dialog = screen.getByRole("dialog", { name: "Filter expenses" });
    expect(dialog.querySelector(".sheet-handle")).toBeTruthy();

    // Modify draft then dismiss via Escape -> must NOT apply changes
    fireEvent.change(within(dialog).getByLabelText("Draft filter"), {
      target: { value: "overdue" },
    });
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(appliedValue).toBe("active");

    // Reopen and apply -> applies cleanly
    fireEvent.click(screen.getByRole("button", { name: "Open filters" }));
    const reopened = screen.getByRole("dialog", { name: "Filter expenses" });
    fireEvent.change(within(reopened).getByLabelText("Draft filter"), {
      target: { value: "paid" },
    });
    fireEvent.click(within(reopened).getByRole("button", { name: "Apply" }));
    expect(appliedValue).toBe("paid");
  });

  it("UI-011: Select renders spaced option list with keyboard navigation, selection indicator, and overlay portal", () => {
    const onChange = vi.fn();
    render(
      <div role="dialog" aria-label="Container">
        <Select
          label="Category"
          value="b"
          onChange={onChange}
          options={[
            { value: "a", label: "Housing" },
            { value: "b", label: "Transport" },
            { value: "c", label: "Utilities" },
          ]}
        />
      </div>,
    );

    const trigger = screen.getByRole("combobox", { name: "Category" });
    fireEvent.click(trigger);

    const listbox = screen.getByRole("listbox", { name: "Category" });
    expect(listbox.classList.contains("select-options")).toBe(true);
    expect(listbox.closest('[role="dialog"]')).toBeTruthy();
    const opts = within(listbox).getAllByRole("option");
    expect(opts).toHaveLength(3);
    expect(opts[1]!.getAttribute("aria-selected")).toBe("true");
    expect(opts[1]!.querySelector(".lucide-check")).toBeTruthy();

    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("c");
  });

  it("UI-014: parses and formats NB/EN currency values, sanitizes pastes, displays configured currency symbol, and preserves unknown vs zero", () => {
    expect(parseMoneyInput("0,00", "nb")).toBe(0);
    expect(parseMoneyInput("1 250,50", "nb")).toBe(125050);
    expect(parseMoneyInput("1 250,50 kr", "nb")).toBe(125050);
    expect(Number.isNaN(parseMoneyInput("12,345", "nb"))).toBe(true);

    expect(parseMoneyInput("0.00", "en")).toBe(0);
    expect(parseMoneyInput("1,250.50", "en")).toBe(125050);
    expect(parseMoneyInput("€1,250.50", "en")).toBe(125050);
    expect(Number.isNaN(parseMoneyInput("12.345", "en"))).toBe(true);

    expect(formatMoneyInputValue(0, "nb")).toBe("0,00");
    expect(formatMoneyInputValue(125050, "nb")).toBe("1 250,50");
    expect(formatMoneyInputValue(0, "en")).toBe("0.00");
    expect(formatMoneyInputValue(125050, "en")).toBe("1,250.50");

    function CurrencyHarness() {
      const [val, setVal] = useState("");
      return (
        <CurrencyInput
          aria-label="Test amount"
          currency="€"
          locale="en"
          placeholder="Unknown"
          value={val}
          onChange={setVal}
        />
      );
    }

    render(<CurrencyHarness />);
    const input = screen.getByLabelText("Test amount") as HTMLInputElement;
    const adornment = document.querySelector(".currency-adornment")!;
    expect(adornment.getAttribute("data-currency")).toBe("€");
    expect(input.value).toBe("");

    // Blurring empty unknown field MUST NOT convert it into 0
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(input.value).toBe("");

    // Typing explicit zero formats cleanly as 0.00 without losing zero state
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.blur(input);
    expect(input.value).toBe("0.00");

    // Pasting currency-decorated amount normalizes cleanly
    fireEvent.paste(input, {
      clipboardData: { getData: () => "€ 2,450.75" },
    });
    expect(input.value).toBe("2,450.75");
  });

  it("UI-012 & UI-014: New Expense form renders expected-amount helper text, configured currency adornment, and keeps non-currency fields plain", () => {
    const api = createMockApi();
    location.hash = "#/expenses/list";
    render(<App api={api} />);

    fireEvent.click(screen.getByRole("button", { name: "Ny utgift" }));
    const dialog = screen.getByRole("dialog", { name: "Ny utgift" });

    // Helper text matches business rule
    expect(
      within(dialog).getByText(
        "Forventet beløp brukes frem til endelig beløp er registrert.",
      ),
    ).toBeTruthy();

    const finalInput = within(dialog).getByLabelText(
      "Endelig beløp",
    ) as HTMLInputElement;
    const expectedInput = within(dialog).getByLabelText(
      "Forventet beløp",
    ) as HTMLInputElement;
    expect(finalInput.placeholder).toBe("Ukjent");
    expect(finalInput.value).toBe("");
    expect(expectedInput.value).toBe("0,00");

    const adornments = dialog.querySelectorAll(".currency-adornment");
    expect(adornments.length).toBe(2);
    expect(adornments[0]!.getAttribute("data-currency")).toBe("kr");

    // Save with empty final amount & non-zero expected -> preserves amount: null
    fireEvent.change(within(dialog).getByLabelText("Navn"), {
      target: { value: "Estimated Bill" },
    });
    fireEvent.change(expectedInput, { target: { value: "850,50" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));

    const saved = api.read().expenses.find((e) => e.name === "Estimated Bill");
    expect(saved?.amount).toBeNull();
    expect(saved?.expected).toBe(85050);

    // Loans form: percentage & months must NOT have currency adornments
    cleanup();
    location.hash = "#/loans/loans";
    render(<App api={api} />);
    fireEvent.click(screen.getByRole("button", { name: "Nytt lån" }));
    const loanDialog = screen.getByRole("dialog");
    expect(
      within(loanDialog)
        .getByLabelText("Nominell rente (%)")
        .closest(".currency-input-wrap"),
    ).toBeNull();
    expect(
      within(loanDialog)
        .getByLabelText("Måneder")
        .closest(".currency-input-wrap"),
    ).toBeNull();
    expect(
      within(loanDialog)
        .getByLabelText("Opprinnelig gjeld")
        .closest(".currency-input-wrap"),
    ).toBeTruthy();
  });

  it("UI-015: DateField uses localized placeholders and Intl formatting, clears optional dates, preserves date across locale switch, and prevents UTC timezone day shifts", () => {
    // Pure UTC date-only regression checks (boundary dates + leap day + invalid date)
    expect(formatLocalizedDate("2027-01-01", "nb")).toBe("1. jan. 2027");
    expect(formatLocalizedDate("2026-12-22", "nb")).toBe("22. des. 2026");
    expect(formatLocalizedDate("2027-01-01", "en")).toBe("Jan 1, 2027");
    expect(formatLocalizedDate("2026-12-22", "en")).toBe("Dec 22, 2026");
    expect(parseFlexibleDateInput("29.02.2028")).toBe("2028-02-29");
    expect(parseFlexibleDateInput("31.02.2026")).toBe("");
    expect(parseFlexibleDateInput("22. des. 2026")).toBe("2026-12-22");
    expect(parseFlexibleDateInput("Dec 22, 2026")).toBe("2026-12-22");

    function DateHarness() {
      const [locale, setLocale] = useState<"nb" | "en">("nb");
      const [iso, setIso] = useState("");
      return (
        <div>
          <button
            type="button"
            onClick={() => setLocale((l) => (l === "nb" ? "en" : "nb"))}
          >
            Toggle locale
          </button>
          <span data-testid="iso-val">{iso}</span>
          <DateField
            label="From date"
            locale={locale}
            required={false}
            value={iso}
            onChange={setIso}
          />
        </div>
      );
    }

    render(<DateHarness />);
    const textbox = screen.getByRole("textbox", {
      name: "From date",
    }) as HTMLInputElement;
    expect(textbox.placeholder).toBe("Velg dato");
    expect(textbox.placeholder).not.toContain("dd.MM.yyyy");

    // Pick date via native calendar -> localized Norwegian display + canonical ISO
    const nativeDate = screen.getByLabelText(
      "Kalender – From date",
    ) as HTMLInputElement;
    fireEvent.change(nativeDate, { target: { value: "2027-01-01" } });
    expect(screen.getByTestId("iso-val").textContent).toBe("2027-01-01");
    expect(textbox.value).toBe("1. jan. 2027");

    // Switch locale NB -> EN -> canonical ISO preserved, display updates immediately
    fireEvent.click(screen.getByRole("button", { name: "Toggle locale" }));
    expect(screen.getByTestId("iso-val").textContent).toBe("2027-01-01");
    expect(textbox.value).toBe("Jan 1, 2027");

    // Clear optional date via accessible clear button -> English placeholder shown
    fireEvent.click(screen.getByRole("button", { name: "Clear From date" }));
    expect(screen.getByTestId("iso-val").textContent).toBe("");
    expect(textbox.value).toBe("");
    expect(textbox.placeholder).toBe("Select date");
  });

  it("UI-009 (EN) & UI-013: renders exact English 2FA copy and enforces single non-duplicated safe-area & dropdown spacing tokens in shared CSS", async () => {
    const fakeClient = {
      login: vi.fn(async () => {
        throw new ApiError({
          status: 401,
          code: "TOTP_REQUIRED",
          message: "TOTP required",
        });
      }),
    } as unknown as RealBackendClient;

    render(
      <LoginScreen
        client={fakeClient}
        onAuthenticated={vi.fn()}
        {...makeAuthChrome("en")}
      />,
    );

    fireEvent.change(screen.getByLabelText("Username or email"), {
      target: { value: "nora" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "StrongPassword2026!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Two-factor verification" }),
      ).toBeTruthy(),
    );
    expect(
      screen.getByText("Enter the code from your authenticator app."),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Verify and sign in" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Switch account" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Use recovery code" }),
    ).toBeTruthy();

    // Shared CSS invariants for UI-010, UI-011, UI-013
    const css = readFileSync(resolve(__dirname, "styles.css"), "utf8");
    expect(css).toContain("--safe-top: env(safe-area-inset-top, 0px);");
    expect(css).toContain("--safe-bottom: env(safe-area-inset-bottom, 0px);");
    expect(css).toMatch(/\.select-options\s*\{[\s\S]*?gap:\s*6px;/);
    expect(css).toMatch(/\.select-popover\s*\{[\s\S]*?padding:\s*8px;/);
    expect(css).toContain("animation: sheet-slide-up");
    expect(css).toContain("scroll-padding-bottom: 24px;");
    expect(css).toContain("height: var(--vv-height, 100dvh);");
    expect(css).toContain('.overlay[data-keyboard-open="true"]');
  });

  it("Real-backend salary hydration & persistence: reads effectiveVersion/profile.versions from GET /salaries/me and saves via POST /salaries/:id/versions", async () => {
    let storedGross = "0";
    let storedTaxBps = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (url.includes("/auth/me")) {
        return json({
          userId: "u1",
          participantId: "p1",
          householdId: "h1",
          username: "nora",
          displayName: "Nora",
          roles: ["admin"],
          totpEnabled: false,
        });
      }
      if (url.includes("/participants")) {
        return json({ items: [{ id: "p1", displayName: "Nora", status: "ACTIVE", version: 1 }] });
      }
      if (url.includes("/periods")) {
        return json([{ id: "per1", periodKey: "2026-12", status: "OPEN" }]);
      }
      if (url.includes("/salaries/me")) {
        return json({
          participantId: "p1",
          profile: {
            id: "sp1",
            versions:
              storedGross !== "0"
                ? [{ id: "sv1", validFrom: "2026-12-01", grossAnnualMinor: storedGross, taxPercentBps: storedTaxBps }]
                : [],
          },
          effectiveVersion:
            storedGross !== "0"
              ? { id: "sv1", validFrom: "2026-12-01", grossAnnualMinor: storedGross, taxPercentBps: storedTaxBps }
              : null,
        });
      }
      if (url.includes("/salaries/p1/versions") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          inputAmountMinor: string;
          taxPercentBps: number;
        };
        storedGross = body.inputAmountMinor;
        storedTaxBps = body.taxPercentBps;
        return json({ version: { id: "sv1", grossAnnualMinor: storedGross, taxPercentBps: storedTaxBps } }, 201);
      }
      if (url.includes("/household/settings")) {
        return json({ currencySymbol: "kr", timeZone: "Europe/Oslo", language: "nb" });
      }
      if (url.includes("/household")) {
        return json({ id: "h1", name: "Test" });
      }
      return json([]);
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      const { RealBackendClient } = await import("./api/real-adapter");
      const client = new RealBackendClient("/api/v1");

      const before = await client.loadWorkspace("2026-12");
      expect(before.data.people[0]!.salary).toBe(0);

      await client.executeCommand(
        {
          type: "save",
          collection: "people",
          item: { ...before.data.people[0]!, salary: 72000000, tax: 31.5 },
        },
        before.data,
        before.meta,
        "2026-12",
      );

      const after = await client.loadWorkspace("2026-12");
      expect(storedGross).toBe("72000000");
      expect(storedTaxBps).toBe(3150);
      expect(after.data.people[0]!.salary).toBe(72000000);
      expect(after.data.people[0]!.tax).toBe(31.5);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
