import { describe, it, expect } from "vitest";
import { createMockApi, uid } from "./index";
import { periodSummary, illustrativeDebts } from "@kost/domain";
describe("mock boundary", () => {
  it("has coherent fictional debt and clear contribution separation", () => {
    const d = createMockApi().read();
    const s = periodSummary(d, "2026-12", "house");
    expect(illustrativeDebts(s.balances)).toEqual([
      expect.objectContaining({ from: "jon", to: "emma" }),
    ]);
    expect(s.paid).not.toBe(Object.values(s.funded).reduce((a, b) => a + b, 0));
  });
  it("prevents editing a closed expense and generating a second open month", () => {
    const api = createMockApi();
    expect(() => api.execute({ type: "open", period: "2027-01" })).toThrow();
    api.execute({ type: "close", period: "2026-12" });
    const e = api.read().expenses[0]!;
    expect(() =>
      api.execute({ type: "save", collection: "expenses", item: e }),
    ).toThrow();
    const d = api.execute({ type: "open", period: "2027-01" });
    expect(d.periods.filter((p) => p.status === "open")).toHaveLength(1);
    expect(d.expenses.filter((e) => e.period === "2027-01")).toHaveLength(9);
  });
  it("normalizes legacy artwork choices and display preferences without losing demo data", () => {
    const original = createMockApi().read();
    const legacy = {
      ...original,
      preferences: { ...original.preferences, display: { vendors: "text" } },
      vendors: original.vendors.map((v, i) =>
        i === 0
          ? { ...v, artwork: { ...v.artwork, kind: "none" as const } }
          : v,
      ),
    };
    const api = createMockApi({
      getItem: () => JSON.stringify(legacy),
      setItem: () => {},
    });
    const loaded = api.read();
    expect(loaded.preferences).not.toHaveProperty("display");
    expect(loaded.vendors[0]!.artwork.kind).toBe("auto");
    expect(loaded.expenses).toEqual(original.expenses);
    expect(loaded.vendors[1]).toEqual(original.vendors[1]);
    const restored = api.execute({
      type: "restore",
      data: JSON.parse(JSON.stringify(legacy)),
    });
    expect(restored.preferences).not.toHaveProperty("display");
    expect(restored.vendors[0]!.artwork.kind).toBe("auto");
    expect(restored.expenses).toEqual(original.expenses);
  });
});

it("saves and reloads fictional data without secure-context UUID support", () => {
  const memory = new Map<string, string>();
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      memory.set(key, value);
    },
  };
  const api = createMockApi(storage);
  const original = crypto;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: {
        getRandomValues: original.getRandomValues.bind(original),
      },
    });
    const e = { ...api.read().expenses[0]!, id: uid(), name: "Local expense" };
    expect(e.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    api.execute({ type: "save", collection: "expenses", item: e });
    expect(
      createMockApi(storage)
        .read()
        .expenses.find((x) => x.id === e.id),
    ).toEqual(e);
    expect(uid()).not.toBe(e.id);
  } finally {
    if (previous) Object.defineProperty(globalThis, "crypto", previous);
  }
});

it("preserves no category through storage and recurring generation", () => {
  const original = createMockApi().read();
  const legacy = {
    ...original,
    expenses: original.expenses.map((e, index) =>
      index === 0 ? { ...e, category: "" } : e,
    ),
    templates: original.templates.map((t, index) =>
      index === 0 ? { ...t, category: "" } : t,
    ),
  };
  const api = createMockApi({
    getItem: () => JSON.stringify(legacy),
    setItem: () => {},
  });
  expect(api.read().expenses[0]?.category).toBeNull();
  expect(api.read().templates[0]?.category).toBeNull();
  api.execute({ type: "close", period: "2026-12" });
  const next = api.execute({ type: "open", period: "2027-01" });
  expect(
    next.expenses.find(
      (e) => e.period === "2027-01" && e.template === original.templates[0]?.id,
    )?.category,
  ).toBeNull();
});

it("migrates old currency to household settings and preserves UTC history", () => {
  const original = createMockApi().read();
  const legacy = {
    ...original,
    systemSettings: undefined,
    preferences: { ...original.preferences, currency: "€" },
  };
  const api = createMockApi({
    getItem: () => JSON.stringify(legacy),
    setItem: () => {},
  });
  expect(api.read().systemSettings).toEqual({
    currency: "€",
    timeZone: "Europe/Oslo",
  });
  expect(api.read().preferences).not.toHaveProperty("currency");
  api.execute({
    type: "systemSettings",
    value: { currency: "£", timeZone: "America/New_York" },
  });
  expect(api.read().systemSettings).toEqual({
    currency: "£",
    timeZone: "America/New_York",
  });
  expect(api.read().history).toEqual(original.history);
  expect(api.read().expenses).toEqual(original.expenses);
  expect(
    api.execute({
      type: "systemSettings",
      value: { currency: "£", timeZone: "invalid" },
    }).systemSettings.timeZone,
  ).toBe("Europe/Oslo");
});
