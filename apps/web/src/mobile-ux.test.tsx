// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { App, formatPeriodLabel } from "./App";
import { createMockApi } from "@kost/mock-api";

function mockViewport(width: number, height = 844) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    writable: true,
    value: height,
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches:
        (query === "(max-width: 760px)" && width <= 760) ||
        (query === "(min-width: 1280px)" && width >= 1280),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
}

beforeEach(() => {
  mockViewport(390, 844);
  window.scrollTo = vi.fn();
  location.hash = "#/home";
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("mobile UI/UX refinement pass", () => {
  it("formats localized period labels and keeps the period dropdown unclipped within narrow viewports", () => {
    expect(formatPeriodLabel("2026-12", false, "long")).toBe("Desember 2026");
    expect(formatPeriodLabel("2026-12", false, "short")).toMatch(/^Des\.?\s2026$/);
    expect(formatPeriodLabel("2026-12", true, "long")).toBe("December 2026");
    expect(formatPeriodLabel("2026-12", true, "short")).toBe("Dec 2026");

    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains("period-select")) {
          return new DOMRect(262, 56, 116, 44);
        }
        return originalRect.call(this);
      },
    );

    render(<App api={createMockApi()} />);
    const periodButton = screen.getByRole("combobox", { name: "Periode" });
    expect(periodButton.getAttribute("data-value")).toBe("2026-12");
    expect(periodButton.textContent).toMatch(/^Des\.?\s2026$/);

    fireEvent.click(periodButton);
    const popover = document.querySelector<HTMLElement>(".select-popover-period")!;
    expect(popover).toBeTruthy();
    const left = parseFloat(popover.style.left);
    const width = parseFloat(popover.style.width);
    const maxHeight = parseFloat(popover.style.maxHeight);
    expect(width).toBeGreaterThanOrEqual(210);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + width).toBeLessThanOrEqual(390 - 8);
    expect(maxHeight).toBeGreaterThanOrEqual(120);

    const listbox = screen.getByRole("listbox", { name: "Periode" });
    expect(within(listbox).getByText("Desember 2026")).toBeTruthy();
    expect(within(listbox).getByText("2026-12")).toBeTruthy();

    fireEvent.keyDown(periodButton, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Periode" })).toBeNull();
  });

  it("collapses and restores the secondary mobile header row on scroll", () => {
    render(<App api={createMockApi()} />);
    const header = document.querySelector("header.topbar")!;
    expect(header.classList.contains("topbar-compact")).toBe(false);

    Object.defineProperty(window, "scrollY", { configurable: true, value: 120 });
    fireEvent.scroll(window);
    expect(header.classList.contains("topbar-compact")).toBe(true);

    Object.defineProperty(window, "scrollY", { configurable: true, value: 10 });
    fireEvent.scroll(window);
    expect(header.classList.contains("topbar-compact")).toBe(false);
  });

  it("uses the slide-in MobileFilterDrawer and removable chips on compact expense register", () => {
    location.hash = "#/expenses/list";
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.classList.contains("expense-register-layout")) {
          return new DOMRect(0, 0, 366, 600);
        }
        return originalRect.call(this);
      },
    );

    render(<App api={createMockApi()} />);
    // Default compact toolbar does NOT display inline filter panel
    expect(document.querySelector(".expense-filter-panel")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Søk utgifter" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Sortering" })).toBeTruthy();
    expect(screen.getByText("9 av 9 utgifter")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const drawer = screen.getByRole("dialog", { name: "Filtrer utgifter" });
    expect(drawer.classList.contains("drawer")).toBe(true);

    // Choose Status = Paid and Vendor = Nord Mobil
    fireEvent.click(within(drawer).getByRole("combobox", { name: "Status" }));
    fireEvent.click(screen.getByRole("option", { name: "Betalt" }));

    fireEvent.click(within(drawer).getByRole("combobox", { name: "Leverandør" }));
    fireEvent.click(screen.getByRole("option", { name: "Nord Mobil" }));

    fireEvent.click(within(drawer).getByRole("button", { name: "Bruk" }));
    expect(screen.queryByRole("dialog", { name: "Filtrer utgifter" })).toBeNull();

    // Filter badge shows 2 active filters, removable chips appear, result count updates
    expect(screen.getByRole("button", { name: "Filter (2)" })).toBeTruthy();
    expect(screen.getByText("1 av 9 utgifter")).toBeTruthy();
    expect(screen.getByText("Leverandør: Nord Mobil")).toBeTruthy();
    expect(
      document.querySelectorAll(".expense-register-card .expense-row"),
    ).toHaveLength(1);

    // Removing the vendor chip immediately updates results to all 5 paid expenses
    fireEvent.click(
      screen.getByRole("button", { name: "Fjern leverandørfilter" }),
    );
    expect(screen.getByRole("button", { name: "Filter (1)" })).toBeTruthy();
    expect(screen.getByText("5 av 9 utgifter")).toBeTruthy();

    // Reopening preserves existing status filter, and Reset clears all filters
    fireEvent.click(screen.getByRole("button", { name: "Filter (1)" }));
    const reopened = screen.getByRole("dialog", { name: "Filtrer utgifter" });
    expect(
      within(reopened)
        .getByRole("combobox", { name: "Status" })
        .getAttribute("data-value"),
    ).toBe("paid");
    fireEvent.click(within(reopened).getByRole("button", { name: "Nullstill" }));
    fireEvent.click(within(reopened).getByRole("button", { name: "Bruk" }));
    expect(screen.getByText("9 av 9 utgifter")).toBeTruthy();
  });

  it("uses the shared MobileFilterDrawer on History at mobile width instead of stacked dropdowns", () => {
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
            subject: "Mobilabonnement",
            actor: "Jon Solberg",
            action: "save",
            collection: "expenses",
          },
        ],
      },
    });
    location.hash = "#/history";
    render(<App api={api} />);

    // Stacked desktop dropdowns are hidden on mobile
    expect(document.querySelector(".history-filters")).toBeNull();
    expect(screen.getByText("2 av 2 hendelser")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const drawer = screen.getByRole("dialog", { name: "Filtrer historikk" });
    fireEvent.click(within(drawer).getByRole("combobox", { name: "Bruker" }));
    fireEvent.click(screen.getByRole("option", { name: "Jon Solberg" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Bruk" }));

    expect(screen.getByRole("button", { name: "Filter (1)" })).toBeTruthy();
    expect(screen.getByText("1 av 2 hendelser")).toBeTruthy();
    expect(screen.getByText("Bruker: Jon Solberg")).toBeTruthy();
  });

  it("renders balanced monthly summary with progress bar and compact dashboard KPI cards with semantic tones", () => {
    render(<App api={createMockApi()} />);
    // Dashboard uses compact-metric with positive prefix on settlement balance
    const metrics = document.querySelectorAll(".compact-metric");
    expect(metrics.length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText(/\+.*kr/).classList.contains("amount-positive")).toBe(
      true,
    );

    cleanup();
    location.hash = "#/month/overview";
    render(<App api={createMockApi()} />);
    const hero = document.querySelector(".month-summary-hero");
    expect(hero).toBeTruthy();
    expect(hero?.querySelector(".metric-progress")).toBeTruthy();
    expect(screen.getByText(/% betalt/)).toBeTruthy();
  });

  it("renders responsive scrollable tabs, compact recurring/loan/card/private rows, and localized schedule months", () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    location.hash = "#/expenses/templates";
    render(<App api={createMockApi()} />);
    expect(document.querySelector(".tabs-shell")).toBeTruthy();
    expect(scrollSpy).toHaveBeenCalled();
    expect(screen.getAllByText(/Månedlig · Forfall den/).length).toBeGreaterThan(
      0,
    );

    // Recurring templates filter drawer works cleanly
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    const tmplDrawer = screen.getByRole("dialog", {
      name: "Filtrer faste utgifter",
    });
    fireEvent.click(within(tmplDrawer).getByRole("combobox", { name: "Status" }));
    fireEvent.click(screen.getByRole("option", { name: "Pause" }));
    fireEvent.click(within(tmplDrawer).getByRole("button", { name: "Bruk" }));
    expect(screen.getByText("Ingen faste utgifter funnet")).toBeTruthy();

    // Private loans show explicit Avdrag button + semantic tile
    cleanup();
    location.hash = "#/loans/private";
    render(<App api={createMockApi()} />);
    expect(document.querySelector(".tile-lent")).toBeTruthy();
    expect(document.querySelector(".tile-borrowed")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Registrer avdrag" })[0]
        ?.textContent,
    ).toContain("Avdrag");

    // Credit cards show credit limit metadata
    cleanup();
    location.hash = "#/loans/cards";
    render(<App api={createMockApi()} />);
    expect(screen.getByText(/Grense:/)).toBeTruthy();

    // Loan repayment schedule displays localized month names (Januar..Desember)
    cleanup();
    location.hash = "#/loans/loans";
    render(<App api={createMockApi()} />);
    const loanCard = screen
      .getByRole("heading", { name: "Boliglån" })
      .closest(".card")! as HTMLElement;
    expect(loanCard.querySelector(".loan-metrics-strip")).toBeTruthy();
    fireEvent.click(
      within(loanCard).getByRole("button", { name: "Se detaljer" }),
    );
    const scheduleDialog = screen.getByRole("dialog", { name: "Boliglån" });
    const year2027 = within(scheduleDialog).getByRole("table", {
      name: "Terminplan 2027",
    });
    expect(within(year2027).getByText("Januar")).toBeTruthy();
    expect(within(year2027).getByText("Desember")).toBeTruthy();
  });
});
