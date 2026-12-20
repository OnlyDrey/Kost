// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockApi } from "@kost/mock-api";
import { App } from "./App";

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
  // Simulate Safari accessing the demo via plain HTTP on a local IP.
  vi.stubGlobal("crypto", {
    getRandomValues: crypto.getRandomValues.bind(crypto),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function start(route: string) {
  location.hash = "#/" + route;
  const api = createMockApi();
  render(<App api={api} />);
  return api;
}
const dialog = () => within(screen.getByRole("dialog"));
function click(name: string, area: Pick<typeof screen, "getByRole"> = screen) {
  fireEvent.click(area.getByRole("button", { name }));
}
function fill(label: string, value: string) {
  fireEvent.change(dialog().getByLabelText(label, { exact: true }), {
    target: { value },
  });
}
function save() {
  click("Lagre", dialog());
  expect(screen.queryByRole("dialog")).toBeNull();
}

describe("local demo registration workflows on insecure LAN HTTP", () => {
  it("creates, edits, pays, reverses, duplicates and creates a template", () => {
    const api = start("expenses/list");
    click("Ny utgift");
    fill("Navn", "Demo test");
    fill("Endelig beløp (tomt = ukjent)", "1250,50");
    save();
    const read = () => api.read().expenses.find((e) => e.name === "Demo test")!;
    expect(read().amount).toBe(125050);
    const detail = () =>
      fireEvent.click(screen.getByRole("button", { name: /Demo test/ }));
    detail();
    click("Betal", dialog());
    fill("Beløp", "100,25");
    save();
    expect(read().payments[0]?.amount).toBe(10025);
    detail();
    click("Rediger", dialog());
    fill("Endelig beløp (tomt = ukjent)", "1500");
    save();
    expect(read().amount).toBe(150000);
    expect(read().payments[0]?.amount).toBe(10025);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    detail();
    click("Reverser", dialog());
    expect(read().payments[0]?.reversed).toBe(true);
    detail();
    click("Flere handlinger", dialog());
    click("Lag mal", dialog());
    save();
    expect(api.read().templates.some((t) => t.name === "Demo test")).toBe(true);
    detail();
    click("Flere handlinger", dialog());
    click("Dupliser", dialog());
    save();
    expect(
      api.read().expenses.find((e) => e.name === "Demo test – kopi")?.payments,
    ).toEqual([]);
    expect(api.read().history.length).toBeGreaterThan(6);
  });

  it("registers a payment from the quick menu", () => {
    const api = start("home");
    click("Ny registrering");
    click("Betaling", dialog());
    fireEvent.click(dialog().getByRole("button", { name: /Internett/ }));
    save();
    expect(
      api
        .read()
        .expenses.find((e) => e.name === "Internett")
        ?.payments.at(-1)?.amount,
    ).toBe(74900);
  });

  it("stores salary and profile edits", () => {
    const api = start("profile");
    const card = (name: string) =>
      within(
        screen.getByRole("heading", { name }).closest(".card") as HTMLElement,
      );
    click("Rediger", card("Personopplysninger"));
    fill("Visningsnavn", "Fictional Demo");
    fill("E-post", "demo@example.invalid");
    save();
    expect(api.read().people.find((p) => p.id === "emma")?.name).toBe(
      "Fictional Demo",
    );
    click("Rediger", card("Min lønn"));
    fill("Brutto årslønn", "600000");
    fill("Skatteprosent", "30");
    save();
    expect(api.read().people.find((p) => p.id === "emma")?.salary).toBe(
      60000000,
    );
  });

  it("opens a separate refinancing loan and preserves the original loans", () => {
    const api = start("loans/refinance");
    const count = api.read().loans.length;
    fireEvent.change(screen.getByLabelText("Felles gjeld"), {
      target: { value: "100000,25" },
    });
    click("Opprett separat lån");
    save();
    expect(api.read().loans).toHaveLength(count + 1);
    expect(api.read().loans.at(-1)?.principal).toBe(20000025);
  });

  it("closes the active month and generates the next one", () => {
    const api = start("month/overview");
    click("Avslutt periode");
    click("Avslutt periode", dialog());
    expect(api.read().periods.find((p) => p.id === "2026-12")?.status).toBe(
      "closed",
    );
    click("Neste måned");
    expect(api.read().periods.find((p) => p.id === "2027-01")?.status).toBe(
      "open",
    );
  });

  it("rejects malformed money and keeps the form open", () => {
    const api = start("expenses/list");
    const count = api.read().expenses.length;
    click("Ny utgift");
    fill("Navn", "Invalid");
    fill("Endelig beløp (tomt = ukjent)", "12,345");
    click("Lagre", dialog());
    expect(dialog().getByRole("alert").textContent).toContain("Endelig beløp");
    expect(api.read().expenses).toHaveLength(count);
    click("Avbryt", dialog());
    expect(location.hash).toBe("#/expenses/list");
  });

  it.each([
    ["expenses/templates", "Ny mal", "templates"],
    ["expenses/subscriptions", "Nytt abonnement", "templates"],
    ["expenses/rules", "Ny regel", "rules"],
    ["loans/loans", "Nytt lån", "loans"],
    ["loans/cards", "Nytt kort", "cards"],
    ["settings/household", "Ny deltaker", "people"],
    ["settings/household", "Ny gruppe", "groups"],
    ["settings/registers", "Legg til", "categories"],
  ] as const)("saves %s through %s", (route, button, collection) => {
    const api = start(route);
    const name = "Test " + collection;
    click(button);
    fill("Navn", name);
    if (collection === "loans") {
      fill("Opprinnelig gjeld", "12000");
      fill("Restgjeld", "12000");
      fill("Terminbeløp", "1000");
    }
    if (collection === "groups")
      fireEvent.click(dialog().getByLabelText("Emma Solberg"));
    save();
    expect(api.read()[collection].find((e) => e.name === name)).toBeTruthy();
  });

  it("creates a borrowed private loan from its own section", () => {
    const api = start("loans/private");
    const card = screen
      .getByRole("heading", { name: "Lånt fra" })
      .closest(".card")!;
    fireEvent.click(
      within(card as HTMLElement).getByRole("button", { name: "Nytt" }),
    );
    fill("Navn", "Test private loan");
    fill("Motpart", "Fictional person");
    fill("Opprinnelig beløp", "1000");
    fill("Gjenværende", "1000");
    save();
    expect(
      api.read().privateLoans.find((e) => e.name === "Test private loan")
        ?.direction,
    ).toBe("borrowed");
  });

  it.each([
    ["settlements/contributions", "Registrer", "contributions"],
    ["settlements/settlement", "Registrer oppgjør", "settlements"],
  ] as const)("saves %s", (route, button, collection) => {
    const api = start(route);
    const count = api.read()[collection].length;
    click(button);
    fill("Beløp", "50,75");
    save();
    expect(api.read()[collection]).toHaveLength(count + 1);
    expect(api.read()[collection].at(-1)?.amount).toBe(5075);
  });
});
