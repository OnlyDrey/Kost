// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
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
  const control = dialog().getByLabelText(label, { exact: true });
  if (control.getAttribute("role") === "combobox") {
    fireEvent.click(control);
    const option = within(screen.getByRole("listbox", { name: label }))
      .getAllByRole("option")
      .find((item) => item.getAttribute("data-value") === value);
    expect(option).toBeTruthy();
    fireEvent.click(option!);
  } else {
    fireEvent.change(control, { target: { value } });
  }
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
    fill("Endelig beløp", "1250,50");
    save();
    const read = () => api.read().expenses.find((e) => e.name === "Demo test")!;
    expect(read().amount).toBe(125050);
    expect(read().category).toBeNull();
    const detail = () =>
      fireEvent.click(screen.getByRole("button", { name: /Demo test/ }));
    detail();
    click("Betal", dialog());
    fill("Beløp", "100,25");
    save();
    expect(read().payments[0]?.amount).toBe(10025);
    detail();
    click("Rediger", dialog());
    fill("Endelig beløp", "1500");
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
    expect(
      api.read().templates.find((t) => t.name === "Demo test")?.category,
    ).toBeNull();
    detail();
    click("Flere handlinger", dialog());
    click("Dupliser", dialog());
    save();
    expect(
      api.read().expenses.find((e) => e.name === "Demo test – kopi")?.payments,
    ).toEqual([]);
    expect(api.read().history.length).toBeGreaterThan(6);
  });

  it("allows clearing an existing category and includes it in the category chart", () => {
    const api = start("expenses/list");
    fireEvent.click(screen.getByRole("button", { name: /Mobilabonnement/ }));
    click("Rediger", dialog());
    expect(dialog().getByLabelText("Kategori").getAttribute("data-value")).toBe(
      "services",
    );
    fill("Kategori", "");
    save();
    expect(
      api.read().expenses.find((e) => e.name === "Mobilabonnement")?.category,
    ).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Kost – Hjem" })[0]!);
    expect(screen.getByText("Uten kategori")).toBeTruthy();
  });

  it("uses explicit field pairs for expense and loan forms, with typed dates separate from the calendar", () => {
    start("expenses/list");
    click("Ny utgift");
    const date = dialog().getByRole("textbox", { name: "Forfall" });
    expect(date.closest(".form-wide")).toBeTruthy();
    expect(date.closest("label")).toBeNull();
    expect(
      dialog().getByLabelText("Kalender – Forfall").closest("label"),
    ).toBeNull();
    expect(
      dialog().getByLabelText("Kategori").closest(".form-select-pair"),
    ).toBeTruthy();
    expect(
      dialog().getByLabelText("Endelig beløp").closest(".form-half"),
    ).toBeTruthy();
    expect(
      dialog().getByLabelText("Forventet beløp").closest(".form-half"),
    ).toBeTruthy();
    click("Avbryt", dialog());
    cleanup();
    start("loans/loans");
    click("Nytt lån");
    for (const label of [
      "Opprinnelig gjeld",
      "Restgjeld",
      "Terminbeløp",
      "Gebyr",
      "Nominell rente (%)",
      "Måneder",
    ]) {
      expect(dialog().getByLabelText(label).closest(".form-half")).toBeTruthy();
    }
    expect(
      dialog().getByLabelText("Forfallsdag").closest(".form-wide"),
    ).toBeTruthy();
  });

  it("uses the full row for a single contribution amount", () => {
    start("settlements/contributions");
    click("Registrer");
    expect(dialog().getByLabelText("Beløp").closest(".form-wide")).toBeTruthy();
    expect(dialog().getByLabelText("Dato").closest(".form-wide")).toBeTruthy();
  });

  it("registers a payment from the quick menu", () => {
    const api = start("home");
    click("Ny registrering");
    click("Betaling", dialog());
    fireEvent.click(dialog().getByRole("button", { name: /Internett/ }));
    expect(dialog().getByLabelText("Beløp").closest(".form-wide")).toBeTruthy();
    expect(
      dialog().getByText("Hjem Fiber").closest(".payment-context"),
    ).toBeTruthy();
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

  it("updates the profile portrait and opens the personal preferences", async () => {
    const api = start("profile");
    const card = screen
      .getByRole("heading", { name: "Personopplysninger" })
      .closest(".card") as HTMLElement;
    expect(within(card).getByText("@emma")).toBeTruthy();
    const input = card.querySelector('input[type="file"]') as HTMLInputElement;
    const picker = vi.spyOn(input, "click");
    click("Velg bilde", within(card));
    expect(picker).toHaveBeenCalledOnce();
    const image = new File(["fictional test picture"], "demo.png", {
      type: "image/png",
    });
    fireEvent.change(input, { target: { files: [image] } });
    await waitFor(() =>
      expect(api.read().preferences.profileAvatar).toMatch(
        /^data:image\/png;base64,/,
      ),
    );
    expect(
      within(card).getByRole("button", { name: "Endre bilde" }),
    ).toBeTruthy();
    click("Fjern bilde", within(card));
    expect(api.read().preferences.profileAvatar).toBe("");
    expect(
      within(card).getByRole("button", { name: "Velg bilde" }),
    ).toBeTruthy();
    expect(screen.getByText("Forventet netto per måned")).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Aktive økter",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(screen.getByRole("combobox", { name: "Språk" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mørk" })).toBeTruthy();
    expect(location.hash).toBe("#/profile");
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
    fill("Endelig beløp", "12,345");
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
    if (collection === "templates")
      expect(
        api.read().templates.find((t) => t.name === name)?.category,
      ).toBeNull();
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
