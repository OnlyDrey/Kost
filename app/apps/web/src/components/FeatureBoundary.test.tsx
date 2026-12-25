// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FeatureBoundary, PageContent } from "./FeatureBoundary";

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

it.each([
  ["nb", "Prøv igjen"],
  ["en", "Try again"],
])("contains a failing page in %s and recovers by keyboard without clearing anything", (language, retry) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  localStorage.setItem("kost.fixture", "kept");
  let broken = true;
  const list = () => {
    if (broken) throw new Error("Synthetic secret detail");
    return <ul><li>Recovered list</li></ul>;
  };
  const t = (nb: string, en: string) => (language === "en" ? en : nb);
  render(
    <>
      <nav><button>Navigation</button></nav>
      <FeatureBoundary t={t}><PageContent render={list} /></FeatureBoundary>
    </>,
  );
  const alert = screen.getByRole("alert");
  expect(alert.textContent).not.toContain("Synthetic secret detail");
  expect(alert.textContent).toMatch(/[A-Z0-9]{6}/);
  expect(screen.getByRole("button", { name: "Navigation" })).toBeTruthy();

  broken = false;
  const button = screen.getByRole("button", { name: retry });
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(screen.getByText("Recovered list")).toBeTruthy();
  expect(localStorage.getItem("kost.fixture")).toBe("kept");
});
