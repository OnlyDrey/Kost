// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { RealJobStatus } from "../api/real-adapter";
import { SystemStatusCard } from "./SystemStatusCard";

afterEach(() => { cleanup(); document.head.innerHTML = ""; });

const job = (name: string, state: RealJobStatus["state"]) =>
  ({ name, state, lastSuccessAt: state === "ok" ? "2026-12-10T01:00:00.000Z" : null, lastFailureAt: null }) as RealJobStatus;
const show = (jobs: RealJobStatus[], notify = vi.fn()) => {
  render(<SystemStatusCard status={{ version: "3.0.0-alpha.1", databaseOk: true, database: "SQLite", jobs }} real
    when={(instant) => instant.slice(0, 10)} canReload={() => true} notify={notify} t={(_, en) => en} />);
  return notify;
};
const disclosure = () => screen.getByText("Background jobs").closest("details")!;

it("opens the job list by itself only when a job needs attention", () => {
  show([job("backup", "ok"), job("alerts", "none")]);
  expect(disclosure().open).toBe(false);
  expect(screen.getByText("No errors")).toBeTruthy();
  expect(screen.getByText("Last successful 2026-12-10")).toBeTruthy();
  cleanup();
  show([job("backup", "failed"), job("alerts", "overdue"), job("retention", "ok")]);
  expect(disclosure().open).toBe(true);
  expect(screen.getByText("2 need attention")).toBeTruthy();
});

it("does not call jobs that have never run free of errors", () => {
  show([job("backup", "none")]);
  expect(screen.queryByText("No errors")).toBeNull();
});

it("shortens the build number on screen and copies all of it", async () => {
  const id = "0a1b2c3d-1111-4222-8333-444455556666";
  document.head.innerHTML = `<meta name="kost-build-id" content="${id}">`;
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const notify = show([]);
  const button = screen.getByRole("button", { name: new RegExp(id) });
  expect(button.textContent).toBe("0a1b2c3d…");
  expect(button.title).toBe(id);
  fireEvent.click(button);
  await vi.waitFor(() => expect(notify).toHaveBeenCalledWith("Build number copied"));
  expect(writeText).toHaveBeenCalledWith(id);
});
