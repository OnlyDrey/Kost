// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApplicationBoundary } from "./ApplicationBoundary";

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

function Broken(): never {
  throw new Error("Synthetic render failure");
}

it.each([["nb", "Last inn på nytt"], ["en", "Reload"]])(
  "offers a focusable reload in %s without clearing stored data",
  (language, reload) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("kost.ui.language", language);
    localStorage.setItem("kost.fixture", "kept");
    render(<ApplicationBoundary><Broken /></ApplicationBoundary>);
    const button = screen.getByRole("button", { name: reload });
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole("alert").textContent).not.toContain("Synthetic render failure");
    expect(localStorage.getItem("kost.fixture")).toBe("kept");
  },
);
