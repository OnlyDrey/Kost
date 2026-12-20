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
    value: vi
      .fn()
      .mockImplementation(() => ({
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
    fireEvent.click(
      screen.getByRole("button", { name: "Innstillinger" }),
    );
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
});
