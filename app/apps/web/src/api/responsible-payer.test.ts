import { createMockApi } from "@kost/mock-api";
import { afterEach, expect, it, vi } from "vitest";
import { RealBackendClient, type RealWorkspaceMeta } from "./real-adapter";

afterEach(() => vi.unstubAllGlobals());

it("sends the selected payer, not the signed-in editor, on an expense update", async () => {
  const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>()
    .mockImplementation(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetch);
  const data = createMockApi().read();
  const expense = data.expenses[0]!;
  const meta = {
    me: { participantId: "fixture-editor" },
    versions: { ["expense:" + expense.id]: 7 },
  } as unknown as RealWorkspaceMeta;
  const client = new RealBackendClient("/api/v1");
  await client.executeCommand({
    type: "save", collection: "expenses", item: {
      ...expense, name: "Renamed fixture", auto: true, responsiblePayerId: "fixture-payer",
    },
  }, data, meta, expense.period);
  const [url, options] = fetch.mock.calls[0]!;
  expect(url).toBe("/api/v1/expenses/" + expense.id);
  expect(options.method).toBe("PATCH");
  expect(JSON.parse(String(options.body))).toMatchObject({ responsiblePayerId: "fixture-payer", version: 7 });
});
