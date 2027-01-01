// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
  waitFor,
} from "@testing-library/react";
import { useLayoutEffect } from "react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import {
  App,
  ExpenseArtwork,
  groupLoanSchedule,
  displayTimestamp,
} from "./App";
import { schedule } from "@kost/domain";
import { fixtures, createMockApi } from "@kost/mock-api";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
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
    expect(screen.getByText("Jon → Emma")).toBeTruthy();
  });
  it("shows the page asked for between the first drawing and the start of the router", () => {
    // Layout effects run when the page is in the document but before the app listens for addresses.
    const AddressChange = () => {
      useLayoutEffect(() => {
        history.replaceState(null, "", "#/profile");
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      }, []);
      return null;
    };
    render(<><App api={createMockApi()} /><AddressChange /></>);
    expect(screen.getByRole("group", { name: "Aksentfarge" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Oversikt, Emma" })).toBeNull();
  });
  it("drills into the exact category and clears the filter in the month register", () => {
    render(<App api={createMockApi()} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Se utgifter i Bolig/ }),
    );
    expect(location.hash).toBe("#/month/expenses/category/home");
    expect(screen.getByText("Kategori: Bolig")).toBeTruthy();
    const register = within(
      document.querySelector(".expense-register-card")! as HTMLElement,
    );
    expect(register.getByRole("button", { name: /Boliglån/ })).toBeTruthy();
    expect(
      register.getByRole("button", { name: /Strøm og nettleie/ }),
    ).toBeTruthy();
    expect(register.queryByRole("button", { name: /Billån/ })).toBeNull();
    fireEvent.click(register.getByRole("button", { name: "Nullstill filtre" }));
    expect(location.hash).toBe("#/month/expenses");
    expect(register.getByRole("button", { name: /Billån/ })).toBeTruthy();
    expect(screen.queryByText("Kategori: Bolig")).toBeNull();
  });
  it("restores a category from a deep link and excludes cancelled expenses", () => {
    const api = createMockApi();
    const data = api.read();
    api.execute({
      type: "restore",
      data: {
        ...data,
        expenses: data.expenses.map((e) =>
          e.id === "e5" ? { ...e, cancelled: true } : e,
        ),
      },
    });
    location.hash = "#/month/expenses/category/home";
    render(<App api={api} />);
    const register = within(
      document.querySelector(".expense-register-card")! as HTMLElement,
    );
    expect(register.queryByRole("button", { name: /Boliglån/ })).toBeNull();
    expect(
      register.getByRole("button", { name: /Strøm og nettleie/ }),
    ).toBeTruthy();
  });
  it("separates settlement and upcoming tiles and opens a centered payment detail", () => {
    render(<App api={createMockApi()} />);
    const settlement = screen
      .getByRole("heading", { name: "Oppgjør" })
      .closest(".card")!;
    const upcoming = screen
      .getByRole("heading", { name: "Kommende betalinger" })
      .closest(".card")!;
    expect(settlement).not.toBe(upcoming);
    expect(
      within(settlement as HTMLElement)
        .getByRole("button", { name: "Se detaljer" })
        .classList.contains("btn-secondary"),
    ).toBe(true);
    fireEvent.click(
      within(upcoming as HTMLElement).getByRole("button", {
        name: /Internett/,
      }),
    );
    const dialog = screen.getByRole("dialog", { name: "Internett" });
    expect(dialog.classList.contains("dialog-center")).toBe(true);
    expect(dialog.parentElement?.classList.contains("overlay-center")).toBe(
      true,
    );
    expect(within(dialog).getByRole("button", { name: "Betal" })).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(location.hash).toBe("#/home");
  });
  it("keeps upcoming payment artwork fixed while the description grows", () => {
    const style = document.createElement("style");
    style.textContent = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "styles.css"),
      "utf8",
    );
    document.head.append(style);
    try {
      render(<App />);
      const row = screen.getByRole("button", { name: /Internett.*27.12.2026/ });
      const wrapper = row.querySelector<HTMLElement>(".artwork-item")!;
      const artwork = wrapper.querySelector<HTMLElement>(".artwork")!;
      const description = row.querySelector<HTMLElement>(".grow")!;
      expect(getComputedStyle(wrapper).flexGrow).toBe("0");
      expect(getComputedStyle(artwork).flexGrow).toBe("0");
      expect(getComputedStyle(artwork).width).toBe("36px");
      expect(getComputedStyle(artwork).height).toBe("36px");
      expect(getComputedStyle(description).flexGrow).toBe("1");
    } finally {
      style.remove();
    }
  });
  it("opens a dedicated personal profile from More and the desktop sidebar", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Mer" }));
    const more = screen.getByRole("dialog", { name: "Mer" });
    fireEvent.click(
      within(more).getByRole("button", { name: /Åpne min profil/ }),
    );
    expect(screen.getByRole("heading", { name: "Min profil" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Rediger profil" }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Min lønn" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Sikkerhet" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Utseende" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Preferanser" })).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Endre passord",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Tofaktorautentisering (2FA)",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Kost – Hjem" })[0]!);
    expect(
      screen.getByRole("heading", { name: "Oversikt, Emma" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Åpne min profil/ }));
    expect(screen.getByRole("heading", { name: "Min profil" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Kost – Hjem" })[1]!);
    expect(location.hash).toBe("#/home");
  });
  it("lists five registry objects and searches all objects", () => {
    location.hash = "#/settings/registers";
    render(<App />);
    const categories = fixtures().categories;
    expect(document.querySelectorAll(".list-row")).toHaveLength(5);
    expect(screen.getByText(/1–5/)).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Søk i register…" }), {
      target: { value: categories[5]!.name },
    });
    expect(screen.getByText(categories[5]!.name)).toBeTruthy();
    expect(document.querySelectorAll(".list-row")).toHaveLength(1);
  });
  it("shows all three independent registries on wide desktop", () => {
    vi.mocked(window.matchMedia).mockImplementation(
      (query) =>
        ({
          matches: query === "(min-width: 1280px)",
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    location.hash = "#/settings/registers";
    render(<App />);
    const card = (name: string) =>
      screen.getByRole("heading", { name }).closest(".card") as HTMLElement;
    for (const name of ["Kategorier", "Leverandører", "Betalingsmåter"]) {
      expect(
        within(card(name)).getByRole("textbox", { name: "Søk i register…" }),
      ).toBeTruthy();
    }
    expect(
      screen.queryByRole("combobox", { name: "Velg register" }),
    ).toBeNull();
    fireEvent.change(within(card("Kategorier")).getByRole("textbox"), {
      target: { value: "Bolig" },
    });
    expect(card("Kategorier").querySelectorAll(".list-row")).toHaveLength(1);
    expect(card("Leverandører").querySelectorAll(".list-row")).toHaveLength(5);
    fireEvent.click(
      within(card("Leverandører")).getByRole("button", { name: "Legg til" }),
    );
    expect(screen.getByRole("dialog", { name: "Ny leverandør" })).toBeTruthy();
  });
  it("uses the themed registry selector on compact screens", () => {
    location.hash = "#/settings/registers";
    render(<App />);
    const control = screen.getByRole("combobox", { name: "Velg register" });
    fireEvent.click(control);
    fireEvent.click(screen.getByRole("option", { name: "Leverandører" }));
    expect(screen.getByRole("heading", { name: "Leverandører" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Kategorier" })).toBeNull();
  });
  it("opens and closes themed dropdowns through keyboard and pointer", () => {
    render(<App />);
    const control = screen.getByRole("combobox", { name: "Økonomisk omfang" });
    fireEvent.keyDown(control, { key: "ArrowDown" });
    expect(
      screen
        .getByRole("option", { name: "Min økonomi" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.keyDown(control, { key: "ArrowDown" });
    fireEvent.keyDown(control, { key: "Enter" });
    expect(control.getAttribute("data-value")).toBe("all");
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(control);
    fireEvent.keyDown(control, { key: "Escape" });
    expect(control.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(control);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
  });
  it.each(["income", "settlements", "reports"])(
    "uses the shared compact card for %s history",
    (page) => {
      location.hash = `#/${page}/history`;
      render(<App />);
      const card = screen
        .getByRole("heading", { name: "Endringshistorikk" })
        .closest(".page-content > .compact-card");
      expect(card).not.toBeNull();
    },
  );
  it("expands a history entry even without stored before/after values", () => {
    location.hash = "#/reports/history";
    render(<App />);
    const details = screen.getByText("Periode åpnet").closest("details")!;
    expect(details.open).toBe(false);
    fireEvent.click(details.querySelector("summary")!);
    expect(details.open).toBe(true);
    expect(within(details).getByText("Tidspunkt (Europe/Oslo)")).toBeTruthy();
    expect(within(details).getByText("01.12.2026 10:00")).toBeTruthy();
    expect(
      within(details).getByText(/Ingen før- eller etterverdier/),
    ).toBeTruthy();
  });
  it("combines settlements with contributions and preserves the legacy route", () => {
    location.hash = "#/settlements/settlement";
    render(<App />);
    for (const name of [
      "Innbetalinger",
      "Oppgjørssaldo",
      "Registrerte oppgjør",
    ]) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
  });
  it("opens desktop submenus only explicitly, one at a time, and resets on navigation", () => {
    location.hash = "#/month/contributions";
    render(<App />);
    const sidebar = within(document.querySelector(".sidebar") as HTMLElement);
    expect(document.querySelector(".sidebar .subnav")).toBeNull();
    expect(
      sidebar.queryByRole("button", { name: /undermeny for Oppgjør/ }),
    ).toBeNull();
    expect(
      sidebar.queryByRole("button", { name: /undermeny for Lønn$/ }),
    ).toBeNull();
    fireEvent.click(
      sidebar.getByRole("button", { name: "Åpne undermeny for Måned" }),
    );
    const month = within(document.getElementById("sidebar-subnav-month")!);
    expect(
      month
        .getByRole("button", { name: "Innbetalinger" })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(location.hash).toBe("#/month/contributions");
    fireEvent.click(
      sidebar.getByRole("button", { name: "Åpne undermeny for Utgifter" }),
    );
    expect(document.getElementById("sidebar-subnav-month")).toBeNull();
    fireEvent.click(
      within(document.getElementById("sidebar-subnav-expenses")!).getByRole(
        "button",
        { name: "Faste utgifter" },
      ),
    );
    expect(location.hash).toBe("#/expenses/templates");
    expect(document.querySelector(".sidebar .subnav")).toBeNull();
    fireEvent.click(
      sidebar.getByRole("button", { name: "Åpne undermeny for Måned" }),
    );
    fireEvent.pointerDown(document.querySelector("main")!);
    expect(document.querySelector(".sidebar .subnav")).toBeNull();
    fireEvent.click(sidebar.getByRole("button", { name: "Måned" }));
    expect(location.hash).toBe("#/month");
    expect(document.querySelector(".sidebar .subnav")).toBeNull();
    fireEvent.click(sidebar.getByRole("button", { name: "Oppgjør" }));
    expect(document.querySelector("main .tabs")).toBeNull();
  });
  it("places the desktop quick action outside the sidebar", () => {
    render(<App />);
    const trigger = screen.getByRole("button", { name: "Ny registrering" });
    expect(trigger.closest(".sidebar")).toBeNull();
    expect(trigger.classList.contains("desktop-new-fab")).toBe(true);
    fireEvent.click(trigger);
    expect(
      screen
        .getByRole("dialog", { name: "Ny registrering" })
        .classList.contains("dialog-quick"),
    ).toBe(true);
  });
  it("groups every illustrative loan installment into calendar years without changing amounts", () => {
    const loan = { ...fixtures().loans[0]!, day: 25, months: 14 };
    const groups = groupLoanSchedule(loan, "2026-12-20");
    expect(groups.map(({ year, rows }) => [year, rows.length])).toEqual([
      ["2026", 1],
      ["2027", 12],
      ["2028", 1],
    ]);
    expect(groups[0]!.rows[0]!.month).toBe("12");
    expect(groups[1]!.rows.map((row) => row.month)).toEqual([
      "01",
      "02",
      "03",
      "04",
      "05",
      "06",
      "07",
      "08",
      "09",
      "10",
      "11",
      "12",
    ]);
    expect(
      groups.flatMap(({ rows }) =>
        rows.map(({ month, ...row }) => {
          expect(month).toMatch(/^\d{2}$/);
          return row;
        }),
      ),
    ).toEqual(schedule(loan));
    expect(groupLoanSchedule({ ...loan, day: 15 }, "2026-12-20")[0]!.year).toBe(
      "2027",
    );
    expect(
      groupLoanSchedule({ ...loan, day: 31 }, "2027-02-28")[0]!.rows[0]!.month,
    ).toBe("02");
    expect(groupLoanSchedule({ ...loan, balance: 0 }, "2026-12-20")).toEqual(
      [],
    );
  });
  it("shows a wide loan detail panel with expandable annual schedules", () => {
    location.hash = "#/loans/loans";
    render(<App />);
    const loan = screen
      .getByRole("heading", { name: "Boliglån" })
      .closest(".card")! as HTMLElement;
    fireEvent.click(within(loan).getByRole("button", { name: "Se detaljer" }));
    const dialog = screen.getByRole("dialog", { name: "Boliglån" });
    expect(dialog.classList.contains("dialog-wide")).toBe(true);
    const years = dialog.querySelectorAll<HTMLDetailsElement>(
      ".loan-schedule-year",
    );
    expect(years[0]!.open).toBe(true);
    expect(years[1]!.open).toBe(false);
    const first = within(years[0]!);
    expect(first.getByText("12 måneder · 01–12")).toBeTruthy();
    expect(first.getByRole("table", { name: "Terminplan 2027" })).toBeTruthy();
    expect(first.getAllByRole("row")).toHaveLength(14);
    expect(first.getByText("Termin 1")).toBeTruthy();
    expect(first.getByText("Årssum")).toBeTruthy();
    fireEvent.click(years[1]!.querySelector("summary")!);
    expect(years[1]!.open).toBe(true);
    expect(within(years[1]!).getByText("Termin 13")).toBeTruthy();
    expect(dialog.querySelector(".table-scroll")).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Rediger" }),
    ).toBeTruthy();
  });
  it("displays full human dates in subscription and private loan rows", () => {
    location.hash = "#/expenses/subscriptions";
    render(<App />);
    expect(screen.getByText("05.12.2026").getAttribute("datetime")).toBe(
      "2026-12-05",
    );
    cleanup();
    location.hash = "#/loans/private";
    render(<App />);
    expect(screen.getByText("01.03.2027").getAttribute("datetime")).toBe(
      "2027-03-01",
    );
  });
  it("validates human-readable dates and keeps the calendar in ISO format", () => {
    location.hash = "#/expenses/list";
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Ny utgift" }));
    const dialog = screen.getByRole("dialog");
    const field = within(dialog).getByRole("textbox", {
      name: "Forfall",
    }) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "31.02.2026" } });
    expect(field.checkValidity()).toBe(false);
    fireEvent.change(field, { target: { value: "25.12.2026" } });
    expect(field.checkValidity()).toBe(true);
    expect(
      (within(dialog).getByLabelText("Kalender – Forfall") as HTMLInputElement)
        .value,
    ).toBe("2026-12-25");
    fireEvent.click(within(dialog).getByRole("button", { name: "Avbryt" }));
  });
  it("supports theme and navigation to settings", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Bytt tema" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: "Innstillinger" }));
    expect(
      screen.getByRole("heading", { name: "Brukere og deltakere" }),
    ).toBeTruthy();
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
    expect(local.classList.contains("dialog-quick-flow")).toBe(false);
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
    expect(global.classList.contains("dialog-quick-flow")).toBe(true);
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
    expect(dialog.classList.contains("dialog-quick-flow")).toBe(true);
    expect(dialog.parentElement?.classList.contains("overlay-quick-flow")).toBe(
      true,
    );
    const row = within(dialog).getByRole("button", { name: /Internett/ });
    expect(row.classList.contains("expense-preview")).toBe(true);
    expect(row.querySelectorAll(".artwork")).toHaveLength(1);
    expect(row.querySelector(".artwork .lucide-wifi")).toBeTruthy();
    expect(row.querySelector(".expense-vendor")?.textContent).toBe(
      "Hjem Fiber",
    );
    expect(within(row).getByText("Hjem Fiber")).toBeTruthy();
    expect(within(row).getByText("27.12.2026")).toBeTruthy();
    expect(within(row).getByText("749,00 kr")).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", {
        name: /Mobilabonnement|Strøm og nettleie/,
      }),
    ).toBeNull();
    fireEvent.click(row);
    const form = screen.getByRole("dialog", { name: "Registrer betaling" });
    expect(form.classList.contains("dialog-quick-flow")).toBe(true);
    expect(
      (
        within(form).getByRole("textbox", {
          name: "Beløp",
        }) as HTMLInputElement
      ).value,
    ).toBe("749,00");
    fireEvent.click(within(form).getByRole("button", { name: "Avbryt" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Varsler" }));
    const notifications = screen.getByRole("dialog", { name: "Varsler" });
    expect(notifications.classList.contains("dialog-quick-flow")).toBe(false);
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
    expect(within(row).getByText("22.12.2026")).toBeTruthy();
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
    const dialog = screen.getByRole("dialog", { name: "Ny kategori" });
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
  it("supports full HEX, automatic contrast, transparent and auto artwork colors", () => {
    location.hash = "#/settings/registers";
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Legg til" }));
    const dialog = screen.getByRole("dialog", { name: "Ny kategori" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Navn" }), {
      target: { value: "Fargetest" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ikon" }));
    const art = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(".artwork-previews .artwork"),
      );
    expect(art()).toHaveLength(2);
    expect(
      art().every((el) => el.style.background === "var(--surface-muted)"),
    ).toBe(true);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Egendefinert bakgrunn" }),
    );
    const hex = within(dialog).getByRole("textbox", { name: "HEX-farge" });
    fireEvent.change(hex, { target: { value: "#FF" } });
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Lagre",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(within(dialog).getByRole("alert")).toBeTruthy();
    fireEvent.change(hex, { target: { value: "#FFF123" } });
    expect(
      art().every(
        (el) =>
          el.style.background === "rgb(255, 241, 35)" &&
          el.style.color === "rgb(0, 0, 0)",
      ),
    ).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Fargevelger"), {
      target: { value: "#123456" },
    });
    expect((hex as HTMLInputElement).value).toBe("#123456");
    expect(
      art().every(
        (el) =>
          el.style.background === "rgb(18, 52, 86)" &&
          el.style.color === "rgb(255, 255, 255)",
      ),
    ).toBe(true);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Transparent bakgrunn" }),
    );
    expect(art().every((el) => el.style.background === "transparent")).toBe(
      true,
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Automatisk bakgrunn" }),
    );
    expect(
      art().every((el) => el.style.background === "var(--surface-muted)"),
    ).toBe(true);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Egendefinert bakgrunn" }),
    );
    expect(
      (
        within(dialog).getByRole("textbox", {
          name: "HEX-farge",
        }) as HTMLInputElement
      ).value,
    ).toBe("#123456");
    fireEvent.click(within(dialog).getByRole("button", { name: "#FFFFFF" }));
    expect(art().every((el) => el.style.color === "rgb(0, 0, 0)")).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Søk i register…" }), {
      target: { value: "Fargetest" },
    });
    const row = screen.getByText("Fargetest").closest(".list-row")!;
    expect(row.querySelector<HTMLElement>(".artwork")?.style.background).toBe(
      "rgb(255, 255, 255)",
    );
  });
  it("offers custom image and initials backgrounds with dual theme previews", async () => {
    location.hash = "#/settings/registers";
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Legg til" }));
    const dialog = screen.getByRole("dialog", { name: "Ny kategori" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Navn" }), {
      target: { value: "Testlogo" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Initialer" }));
    fireEvent.change(
      dialog.querySelector<HTMLInputElement>('input[maxlength="2"]')!,
      { target: { value: "TL" } },
    );
    expect(
      dialog.querySelectorAll(".artwork-previews .artwork b"),
    ).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Bilde" }));
    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII=",
      ),
      (c) => c.charCodeAt(0),
    );
    fireEvent.change(input, {
      target: { files: [new File([png], "logo.png", { type: "image/png" })] },
    });
    await waitFor(() =>
      expect(dialog.querySelectorAll(".artwork-previews img")).toHaveLength(2),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Egendefinert bakgrunn" }),
    );
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "HEX-farge" }),
      { target: { value: "#ABCDEF" } },
    );
    expect(
      Array.from(
        dialog.querySelectorAll<HTMLElement>(".artwork-previews .artwork"),
      ).every((el) => el.style.background === "rgb(171, 205, 239)"),
    ).toBe(true);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Transparent bakgrunn" }),
    );
    expect(dialog.querySelectorAll(".artwork-previews img")).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Avbryt" }));
  });
});

describe("expense register columns and centralized preferences", () => {
  const names = () =>
    Array.from(
      document.querySelectorAll(".expense-register-card .expense-name strong"),
      (el) => el.textContent,
    );
  const selectOption = (label: string, value: string) => {
    fireEvent.click(screen.getByRole("combobox", { name: label }));
    const option = within(screen.getByRole("listbox", { name: label }))
      .getAllByRole("option")
      .find((el) => el.getAttribute("data-value") === value);
    expect(option).toBeTruthy();
    fireEvent.click(option!);
  };
  it.each(["month/expenses", "expenses/list"])(
    "sorts and filters register on %s",
    (route) => {
      location.hash = "#/" + route;
      render(<App api={createMockApi()} />);
      expect(names()).toHaveLength(9);
      fireEvent.click(
        screen.getByRole("button", { name: "Sorter etter Beløp" }),
      );
      expect(names().slice(0, 3)).toEqual([
        "Stream+",
        "Mobilabonnement",
        "Internett",
      ]);
      fireEvent.click(
        screen.getByRole("button", { name: "Sorter etter Beløp" }),
      );
      expect(names()[0]).toBe("Boliglån");
      fireEvent.click(
        screen.getByRole("button", { name: "Filtrer etter Beløp" }),
      );
      fireEvent.keyDown(screen.getByRole("textbox", { name: "Minste beløp" }), {
        key: "Escape",
      });
      expect(
        screen.queryByRole("textbox", { name: "Minste beløp" }),
      ).toBeNull();
      fireEvent.click(
        screen.getByRole("button", { name: "Filtrer etter Beløp" }),
      );
      fireEvent.change(screen.getByRole("textbox", { name: "Minste beløp" }), {
        target: { value: "600" },
      });
      fireEvent.change(screen.getByRole("textbox", { name: "Største beløp" }), {
        target: { value: "2000" },
      });
      expect(names()).toEqual(["Barnehage", "Internett"]);
      fireEvent.click(screen.getByRole("button", { name: "Nullstill filtre" }));
      fireEvent.click(
        screen.getByRole("button", { name: "Filtrer etter Forfall" }),
      );
      fireEvent.change(screen.getByRole("textbox", { name: "Fra dato" }), {
        target: { value: "24.12.2026" },
      });
      expect(names()).toHaveLength(3);
      fireEvent.click(screen.getByRole("button", { name: "Nullstill filtre" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Søk utgifter" }), {
        target: { value: "Nordhavn Bank" },
      });
      expect(names()).toEqual(["Boliglån", "Billån"]);
      fireEvent.click(screen.getByRole("button", { name: "Nullstill filtre" }));
      fireEvent.click(
        screen.getByRole("button", { name: "Filtrer etter Status" }),
      );
      const popover = screen.getByRole("group", {
        name: "Filtrer etter Status",
      });
      expect(popover.closest(".expense-column-status")).toBeTruthy();
      expect(document.querySelector(".expense-filter-panel")).toBeNull();
      fireEvent.click(within(popover).getByRole("button", { name: "Betalt" }));
      expect(
        screen.queryByRole("group", { name: "Filtrer etter Status" }),
      ).toBeNull();
      expect(names()).toHaveLength(5);
      fireEvent.click(
        screen.getByRole("button", { name: "Sorter etter Forfall" }),
      );
      expect(names()[0]).toBe("Mobilabonnement");
      expect(screen.queryByRole("combobox", { name: "Sortering" })).toBeNull();
      const header = document.querySelector<HTMLElement>(
        ".expense-table-header",
      )!;
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>(
          ".expense-register-card .expense-row",
        ),
      );
      expect(header.style.display).toBe("grid");
      expect(
        rows.every(
          (row) =>
            row.style.gridTemplateColumns ===
              header.style.gridTemplateColumns &&
            row.style.gap === header.style.gap,
        ),
      ).toBe(true);
      expect(
        rows.every((row) => !row.querySelector(".expense-date > span")),
      ).toBe(true);
    },
  );
  it("switches register modes using content width and preserves the active sort", () => {
    location.hash = "#/month/expenses";
    let width = 640;
    const original = HTMLElement.prototype.getBoundingClientRect;
    const measure = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("expense-register-layout")
          ? new DOMRect(0, 0, width, 500)
          : original.call(this);
      });
    try {
      render(<App api={createMockApi()} />);
      expect(
        screen.getByRole("group", { name: "Kolonneoverskrifter" }),
      ).toBeTruthy();
      expect(screen.queryByRole("combobox", { name: "Sortering" })).toBeNull();
      fireEvent.click(
        screen.getByRole("button", { name: "Sorter etter Beløp" }),
      );
      expect(names()[0]).toBe("Stream+");
      width = 375;
      fireEvent(window, new Event("resize"));
      expect(
        screen.queryByRole("group", { name: "Kolonneoverskrifter" }),
      ).toBeNull();
      expect(screen.getByRole("combobox", { name: "Sortering" })).toBeTruthy();
      expect(document.querySelector(".expense-date > span")?.textContent).toBe(
        "Forfall",
      );
      expect(names()[0]).toBe("Stream+");
      selectOption("Sortering", "due:asc");
      expect(names()[0]).toBe("Mobilabonnement");
      width = 640;
      fireEvent(window, new Event("resize"));
      expect(screen.queryByRole("combobox", { name: "Sortering" })).toBeNull();
      expect(
        screen
          .getByRole("button", { name: "Sorter etter Forfall" })
          .getAttribute("aria-pressed"),
      ).toBe("true");
      expect(names()[0]).toBe("Mobilabonnement");
    } finally {
      measure.mockRestore();
    }
  });
  it("pins navigation and independent chevron buttons to the same grid row", () => {
    location.hash = "#/month/expenses";
    render(<App api={createMockApi()} />);
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>(".sidebar .nav-row.has-submenu"),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const nav = row.querySelector<HTMLElement>(".nav-item")!;
      const toggle = row.querySelector<HTMLElement>(".nav-chevron")!;
      expect(row.style.display).toBe("grid");
      expect(row.style.gridTemplateColumns).toBe("minmax(0, 1fr) 40px");
      expect(nav.style.gridRow).toBe("1");
      expect(toggle.style.gridRow).toBe("1");
      expect(toggle.style.gridColumn).toBe("2");
    }
  });
  it("shows consistent time zone conversion without changing the stored instant", () => {
    expect(displayTimestamp("2026-07-01T23:30:00Z", "Europe/Oslo")).toBe(
      "02.07.2026 01:30",
    );
    expect(displayTimestamp("2026-12-01T23:30:00Z", "Europe/Oslo")).toBe(
      "02.12.2026 00:30",
    );
    expect(displayTimestamp("2026-07-01T23:30:00Z", "America/New_York")).toBe(
      "01.07.2026 19:30",
    );
    const api = createMockApi();
    location.hash = "#/settings/system";
    render(<App api={api} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Tidssone" }));
    const search = screen.getByRole("textbox", { name: "Søk tidssone…" });
    fireEvent.change(search, { target: { value: "not-a-time-zone" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("Ingen tidssoner funnet")).toBeTruthy();
    fireEvent.change(search, { target: { value: "UTC" } });
    expect(
      within(screen.getByRole("listbox", { name: "Tidssone" })).getAllByRole(
        "option",
      ),
    ).toHaveLength(1);
    fireEvent.keyDown(search, { key: "Enter" });
    selectOption("Valutasymbol", "€");
    expect(api.read().systemSettings).toEqual({
      timeZone: "UTC",
      currency: "€",
    });
    const sidebar = within(document.querySelector(".sidebar") as HTMLElement);
    fireEvent.click(sidebar.getByRole("button", { name: "Historikk" }));
    fireEvent.click(screen.getByText("Periode åpnet"));
    expect(screen.getByText("01.12.2026 09:00")).toBeTruthy();
    expect(api.read().history[0]!.date).toBe("2026-12-01T09:00:00Z");
    fireEvent.click(sidebar.getByRole("button", { name: /Åpne min profil/ }));
    expect(screen.getByRole("combobox", { name: "Språk" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Valutasymbol" })).toBeNull();
  });
  it("filters the centralized history by type, actor, and search", () => {
    const api = createMockApi();
    const d = api.read();
    api.execute({
      type: "restore",
      data: {
        ...d,
        history: [
          ...d.history,
          {
            id: "h2",
            date: "2026-12-02T12:00:00Z",
            subject: "Demo expense",
            actor: "Jon Solberg",
            action: "save",
          },
        ],
      },
    });
    location.hash = "#/history";
    render(<App api={api} />);
    expect(document.querySelectorAll(".history-row")).toHaveLength(2);
    selectOption("Bruker", "legacy:Jon Solberg");
    expect(document.querySelectorAll(".history-row")).toHaveLength(1);
    selectOption("Hendelsestype", "open");
    expect(document.querySelectorAll(".history-row")).toHaveLength(0);
    selectOption("Hendelsestype", "");
    fireEvent.change(screen.getByRole("textbox", { name: "Søk historikk" }), {
      target: { value: "Demo expense" },
    });
    expect(document.querySelectorAll(".history-row")).toHaveLength(1);
  });
  it.each(["Member", "Group Manager"])(
    "restricts system settings for %s in demo",
    (role) => {
      const api = createMockApi();
      const d = api.read();
      api.execute({
        type: "restore",
        data: {
          ...d,
          people: d.people.map((p) => (p.id === "emma" ? { ...p, role } : p)),
        },
      });
      location.hash = "#/settings/system";
      render(<App api={api} />);
      const sidebar = within(document.querySelector(".sidebar") as HTMLElement);
      expect(!!sidebar.queryByRole("button", { name: "Innstillinger" })).toBe(
        role === "Group Manager",
      );
      expect(screen.queryByRole("combobox", { name: "Tidssone" })).toBeNull();
      expect(screen.getByText("Krever administratortilgang.")).toBeTruthy();
      if (role === "Group Manager") {
        fireEvent.click(sidebar.getByRole("button", { name: "Innstillinger" }));
        expect(
          screen.getByRole("heading", { name: "Brukere og deltakere" }),
        ).toBeTruthy();
        fireEvent.click(
          within(
            document.querySelector(".page-content")!
              .parentElement as HTMLElement,
          ).getByRole("button", { name: "Registre" }),
        );
        expect(
          screen.getByRole("heading", { name: "Kategorier" }),
        ).toBeTruthy();
        expect(
          screen.queryByRole("button", { name: "System og data" }),
        ).toBeNull();
      }
    },
  );
  it("opens overflow actions without replacing the expense detail dialog", () => {
    location.hash = "#/expenses/list";
    render(<App api={createMockApi()} />);
    fireEvent.click(screen.getByRole("button", { name: /Mobilabonnement/ }));
    const details = screen.getByRole("dialog", { name: "Mobilabonnement" });
    const trigger = within(details).getByRole("button", {
      name: "Flere handlinger",
    });
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Mobilabonnement" })).toBe(
      details,
    );
    expect(
      within(details).getByRole("button", { name: "Dupliser" }),
    ).toBeTruthy();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(
      within(details).queryByRole("button", { name: "Dupliser" }),
    ).toBeNull();
    expect(details).toBeTruthy();
  });
});
