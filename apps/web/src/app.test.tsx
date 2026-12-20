// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
} from "@testing-library/react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { App } from "./App";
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
});
