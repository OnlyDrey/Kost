// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BuildUpdateNotice } from "./BuildUpdateNotice";

afterEach(() => {
  cleanup();
  document.querySelector('meta[name="kost-build-id"]')?.remove();
  vi.unstubAllGlobals();
});

it("offers an explicit update and leaves an open or saving form in place", async () => {
  const meta = document.createElement("meta");
  meta.name = "kost-build-id";
  meta.content = "installed";
  document.head.append(meta);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    JSON.stringify({ buildId: "deployed", apiPrefix: "/api/v1" }),
  )));
  const canReload = vi.fn(() => false);
  render(<BuildUpdateNotice canReload={canReload} t={(_, english) => english} />);
  fireEvent.click(await screen.findByRole("button", { name: "Update now" }));
  expect(canReload).toHaveBeenCalledOnce();
  expect(screen.getByRole("status").textContent).toContain("Close open forms");
  fireEvent.click(screen.getByRole("button", { name: "Later" }));
  expect(screen.queryByRole("status")).toBeNull();
});

it.each([
  ["cannot be reached", async () => { throw new TypeError("offline"); }],
  ["answers with an error", async () => new Response("", { status: 503 })],
  ["is not build information", async () => new Response("<!doctype html>")],
] as const)("offers nothing when the build information %s", async (_, answer) => {
  const meta = document.createElement("meta");
  meta.name = "kost-build-id";
  meta.content = "installed";
  document.head.append(meta);
  const poll = vi.fn(answer);
  vi.stubGlobal("fetch", poll);
  render(<BuildUpdateNotice canReload={() => true} t={(_, english) => english} />);
  await vi.waitFor(() => expect(poll).toHaveBeenCalled());
  await new Promise((done) => setTimeout(done, 0));
  expect(screen.queryByRole("status")).toBeNull();
});
