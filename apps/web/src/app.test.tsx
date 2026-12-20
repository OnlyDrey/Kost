// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { App, ExpenseArtwork } from "./App";
import { fixtures } from "@kost/mock-api";
beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
  window.scrollTo = vi.fn();
  location.hash = "#/home";
});
afterEach(cleanup);
describe("frontend shell", () => {
  it("renders fictional dashboard and explicit settlement", () => {
    render(<App />);
    expect(
      screen.getByRole("heading", { name: "Oversikt, Emma" }),
    ).toBeTruthy();
    expect(screen.getByText("Jon Solberg → Emma Solberg")).toBeTruthy();
  });
  it("supports theme and navigation to settings", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Bytt tema" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: "Innstillinger" }));
    expect(screen.getByRole("heading", { name: "Utseende" })).toBeTruthy();
  });
  it("opens the expense register and detail", () => {
    location.hash = "#/expenses/list";
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Mobilabonnement/ }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "Mobilabonnement" }),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Betal" })).toBeTruthy();
  });
  it("uses the same registration form for local and global actions", () => {
    location.hash = "#/expenses/list";
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Ny utgift" }));
    const local = screen.getByRole("dialog", { name: "Ny utgift" });
    expect(local.classList.contains("dialog-full")).toBe(true);
    const labels = within(local)
      .getAllByRole("textbox")
      .map((e) => e.getAttribute("type"));
    expect(
      local.querySelector(
        ".registration-form > .registration-fields + .form-actions",
      ),
    ).toBeTruthy();
    fireEvent.click(within(local).getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByRole("button", { name: "Ny registrering" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Utgift",
      }),
    );
    const global = screen.getByRole("dialog", { name: "Ny utgift" });
    expect(global.classList.contains("dialog-full")).toBe(true);
    expect(
      within(global)
        .getAllByRole("textbox")
        .map((e) => e.getAttribute("type")),
    ).toEqual(labels);
    expect(
      within(global)
        .getByRole("button", { name: "Lagre" })
        .querySelector("svg"),
    ).toBeTruthy();
    expect(
      within(global)
        .getByRole("button", { name: "Avbryt" })
        .querySelector("svg"),
    ).toBeTruthy();
    fireEvent.click(within(global).getByRole("button", { name: "Avbryt" }));
    expect(location.hash).toBe("#/expenses/list");
  });
  it("allows moving dashboard widgets in both directions", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Tilpass" }));
    const dialog = screen.getByRole("dialog");
    const labels = () =>
      within(dialog)
        .getAllByRole("checkbox")
        .map((e) => e.closest("label")?.textContent);
    const order = labels();
    const down = within(dialog).getAllByRole("button", { name: "Flytt ned" });
    expect((down.at(-1) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(down[0]!);
    expect(labels().slice(0, 2)).toEqual([order[1], order[0]]);
    fireEvent.click(
      within(dialog).getAllByRole("button", { name: "Flytt opp" })[1]!,
    );
    expect(labels()).toEqual(order);
    fireEvent.click(within(dialog).getByRole("button", { name: "Avbryt" }));
  });
  it("shows category artwork and translated default roles", () => {
    render(<App />);
    expect(
      screen.getByText("Bolig").closest(".artwork-item")?.querySelector("svg"),
    ).toBeTruthy();
    cleanup();
    location.hash = "#/settings/household";
    render(<App />);
    expect(screen.getByText("Medlem")).toBeTruthy();
    expect(screen.getAllByText("Deltaker").length).toBeGreaterThan(0);
  });
  it("shows shared expense artwork, full dates and amounts in the payment picker", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Ny registrering" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Betaling",
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Velg utgift" });
    const row = within(dialog).getByRole("button", { name: /Internett/ });
    expect(row.classList.contains("expense-preview")).toBe(true);
    expect(row.querySelectorAll(".artwork")).toHaveLength(1);
    expect(row.querySelector(".artwork .lucide-wifi")).toBeTruthy();
    expect(row.querySelector(".expense-vendor")?.textContent).toBe(
      "Hjem Fiber",
    );
    expect(within(row).getByText("Hjem Fiber")).toBeTruthy();
    expect(within(row).getByText("2026-12-27")).toBeTruthy();
    expect(within(row).getByText("749,00 kr")).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", {
        name: /Mobilabonnement|Strøm og nettleie/,
      }),
    ).toBeNull();
    fireEvent.click(row);
    const form = screen.getByRole("dialog", { name: "Registrer betaling" });
    expect(
      (
        within(form).getByRole("spinbutton", {
          name: "Beløp",
        }) as HTMLInputElement
      ).value,
    ).toBe("749");
    fireEvent.click(within(form).getByRole("button", { name: "Avbryt" }));
  });
  it("uses the same compact expense row in notifications, including estimated amounts", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Varsler" }));
    const dialog = screen.getByRole("dialog", { name: "Varsler" });
    const row = within(dialog).getByRole("button", {
      name: /Strøm og nettleie/,
    });
    expect(row.classList.contains("expense-preview")).toBe(true);
    expect(row.querySelectorAll(".artwork")).toHaveLength(1);
    expect(row.querySelector(".artwork .lucide-zap")).toBeTruthy();
    expect(row.querySelector(".expense-vendor")?.textContent).toBe(
      "Fjord Energi",
    );
    expect(within(row).getByText("2026-12-22")).toBeTruthy();
    expect(within(row).getByText("Estimert")).toBeTruthy();
    expect(within(row).getByText(/2\s280,00 kr/)).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: /Mobilabonnement/ }),
    ).toBeNull();
    fireEvent.click(row);
    expect(
      screen.getByRole("dialog", { name: "Strøm og nettleie" }),
    ).toBeTruthy();
  });
  it("uses one vendor illustration in the expense register, including initials", () => {
    location.hash = "#/expenses/list";
    render(<App />);
    const row = screen.getByRole("button", { name: /Mobilabonnement/ });
    expect(row.querySelectorAll(".artwork")).toHaveLength(1);
    expect(row.querySelector(".artwork .lucide-smartphone")).toBeTruthy();
    expect(row.querySelector(".expense-name strong")?.textContent).toBe(
      "Mobilabonnement",
    );
    expect(row.querySelector(".expense-vendor")?.textContent).toBe(
      "Nord Mobil",
    );
    expect(row.querySelector(".expense-vendor svg")).toBeNull();
    const stream = screen.getByRole("button", { name: /Stream\+/ });
    expect(stream.querySelectorAll(".artwork")).toHaveLength(1);
    expect(stream.querySelector(".artwork b")?.textContent).toBe("S+");
  });
  it("prefers vendor logos, then usable category art, then a neutral category glyph", () => {
    const data = fixtures();
    const vendor = data.vendors.find((v) => v.id === "fiber")!;
    const category = data.categories.find((c) => c.id === "services")!;
    const logo = {
      ...vendor,
      artwork: {
        ...vendor.artwork,
        kind: "image" as const,
        value: "data:image/png;base64,test",
      },
    };
    const props = { category, name: "Internett" };
    const autoVendor = {
      ...vendor,
      artwork: { ...vendor.artwork, kind: "auto" as const, value: "" },
    };
    const autoCategory = {
      ...category,
      artwork: { ...category.artwork, kind: "auto" as const, value: "" },
    };
    const { container, rerender } = render(
      <ExpenseArtwork {...props} vendor={logo} />,
    );
    expect(container.querySelectorAll(".artwork")).toHaveLength(1);
    const image = container.querySelector("img")!;
    expect(image.getAttribute("src")).toBe(logo.artwork.value);
    fireEvent.error(image);
    expect(container.querySelectorAll(".artwork")).toHaveLength(1);
    expect(container.querySelector(".artwork .lucide-repeat2")).toBeTruthy();
    rerender(<ExpenseArtwork {...props} vendor={autoVendor} />);
    expect(container.querySelector(".artwork .lucide-repeat2")).toBeTruthy();
    rerender(
      <ExpenseArtwork {...props} vendor={autoVendor} category={autoCategory} />,
    );
    expect(container.querySelector(".artwork .lucide-repeat2")).toBeTruthy();
    expect(
      container.querySelector<HTMLElement>(".artwork")?.style.background,
    ).toBe("");
    rerender(<ExpenseArtwork name="Internett" vendor={autoVendor} />);
    expect(container.querySelector(".artwork b")?.textContent).toBe("IN");
    expect(container.querySelectorAll(".artwork")).toHaveLength(1);
    rerender(<ExpenseArtwork name="Økonomi" />);
    expect(container.querySelector(".artwork b")?.textContent).toBe("ØK");
    rerender(<ExpenseArtwork name="1 A B" />);
    expect(container.querySelector(".artwork b")?.textContent).toBe("AB");
    rerender(<ExpenseArtwork name="Internett" vendor={vendor} />);
    expect(container.querySelector(".artwork .lucide-wifi")).toBeTruthy();
  });
  it("uses only per-item artwork options in the registry", () => {
    location.hash = "#/settings/registers";
    render(<App />);
    expect(screen.queryByText("Visning i Kost")).toBeNull();
    expect(
      screen.getByRole("textbox", { name: "Søk i register…" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Legg til" }));
    const dialog = screen.getByRole("dialog", { name: "Nytt element" });
    for (const name of ["Auto", "Ikon", "Initialer", "Bilde"]) {
      expect(within(dialog).getByRole("button", { name })).toBeTruthy();
    }
    expect(
      within(dialog)
        .getByRole("button", { name: "Auto" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Avbryt" }));
  });
});
