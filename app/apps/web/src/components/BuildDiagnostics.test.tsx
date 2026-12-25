// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BuildDiagnostics } from "./BuildDiagnostics";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([
  ["nb", "Se etter oppdatering", "Kunne ikke kontrollere distribuert frontend.", "Last inn på nytt", "Lagre eller lukk åpne skjemaer først."],
  ["en", "Check for updates", "Could not check the deployed frontend.", "Refresh application", "Save or close open forms first."],
])("says it cannot check while offline and never reloads over a draft (%s)", async (language, check, offline, refresh, guarded) => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  render(<BuildDiagnostics canReload={() => false} t={(nb, en) => (language === "en" ? en : nb)} />);
  fireEvent.click(screen.getByRole("button", { name: check }));
  expect(await screen.findByText(offline)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: refresh }));
  expect(screen.getByRole("status").textContent).toBe(guarded);
});
