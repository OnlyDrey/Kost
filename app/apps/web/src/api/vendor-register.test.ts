import { createMockApi } from "@kost/mock-api";
import { afterEach, expect, it, vi } from "vitest";
import { RealBackendClient, type RealWorkspaceMeta } from "./real-adapter";

afterEach(() => vi.unstubAllGlobals());

it("uses the API artwork contract when creating and editing vendors", async () => {
  const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>()
    .mockImplementation(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetch);
  const workspace = createMockApi().read();
  const item = {
    id: "vendor-fixture", name: "Synthetic supplier", description: "",
    artwork: { kind: "text" as const, value: "SS", color: "#336699" },
  };
  // Registry saves only read this version map from the workspace metadata.
  const meta = { versions: { "vendors:vendor-fixture": 2 } } as unknown as RealWorkspaceMeta;
  const client = new RealBackendClient("/api/v1");
  await client.executeCommand({ type: "save", collection: "vendors", item }, workspace, meta, "2026-12");
  await client.executeCommand({ type: "save", collection: "vendors", item },
    { ...workspace, vendors: [...workspace.vendors, item] }, meta, "2026-12");
  const body = { name: item.name, artworkKind: "text", artworkValue: "SS", artworkColor: "#336699" };
  expect(fetch.mock.calls.map(([url, options]) => [url, options.method, JSON.parse(String(options.body))])).toEqual([
    ["/api/v1/registers/vendors", "POST", body],
    ["/api/v1/registers/vendors/vendor-fixture", "PATCH", { ...body, version: 2 }],
  ]);
});
