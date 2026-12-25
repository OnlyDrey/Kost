import type {
  Data,
  Command,
  KostApi,
  Expense,
  RegistryItem,
  Template,
} from "@kost/contracts";
import { anchoredDate, periodSummary, expenseShares } from "@kost/domain";
// randomUUID is restricted to secure contexts. getRandomValues also works
// on insecure LAN HTTP; these IDs are for fictional local records only.
export function uid(): string {
  const crypto = globalThis.crypto;
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
const registry = (
  id: string,
  name: string,
  value: string,
  color: string,
  description = "",
): RegistryItem => ({
  id,
  name,
  description,
  artwork: { kind: "icon", value, color },
});
const expense = (
  id: string,
  name: string,
  amount: number,
  day: number,
  category: string,
  vendor: string,
  paid = false,
  rule = "income",
): Expense => ({
  id,
  name,
  amount,
  expected: amount,
  due: anchoredDate("2026-12", day),
  period: "2026-12",
  group: "house",
  category,
  vendor,
  rule,
  method: "invoice",
  description: "",
  auto: false,
  payments: paid
    ? [
        {
          id: "p-" + id,
          amount,
          date: anchoredDate("2026-12", day),
          payer: "emma",
        },
      ]
    : [],
  lines: [],
});
export function fixtures(): Data {
  const expenses = [
    expense(
      "e1",
      "Mobilabonnement",
      59800,
      5,
      "services",
      "mobile",
      true,
      "equal",
    ),
    expense("e2", "Forsikring", 267000, 8, "insurance", "safe", true),
    expense("e3", "Barnehage", 185000, 10, "family", "kindergarten", true),
    expense("e4", "Billån", 385000, 12, "transport", "bank", true),
    expense("e5", "Boliglån", 1890000, 15, "home", "bank", true),
    expense("e6", "Strøm og nettleie", 228000, 22, "home", "energy"),
    expense("e7", "Mat og husholdning", 1050000, 24, "food", "market"),
    expense("e8", "Internett", 74900, 27, "services", "fiber"),
    expense("e9", "Stream+", 17900, 28, "services", "stream", false, "equal"),
  ];
  expenses[5]!.amount = null;
  const templates: Template[] = expenses.map((e) => ({
    id: "t-" + e.id,
    name: e.name,
    group: e.group,
    category: e.category,
    vendor: e.vendor,
    method: e.method,
    rule: e.rule,
    amount: e.expected,
    day: Number(e.due.slice(-2)),
    interval: 1,
    active: true,
    description: "",
    subscription: ["e1", "e8", "e9"].includes(e.id),
    renewal: e.due,
  }));
  return {
    people: [
      {
        id: "emma",
        name: "Emma Solberg",
        firstName: "Emma",
        middleName: "",
        lastName: "Solberg",
        hasAccount: true,
        accountStatus: "active",
        username: "emma",
        email: "emma@example.test",
        role: "Administrator",
        salary: 72000000,
        tax: 31,
        components: [],
        active: true,
      },
      {
        id: "jon",
        name: "Jon Solberg",
        firstName: "Jon",
        middleName: "",
        lastName: "Solberg",
        hasAccount: true,
        accountStatus: "active",
        username: "jon",
        role: "Member",
        salary: 58000000,
        tax: 28,
        components: [],
        active: true,
      },
      {
        id: "nora",
        name: "Nora Solberg",
        firstName: "Nora",
        middleName: "",
        lastName: "Solberg",
        hasAccount: false,
        accountStatus: "participant_only",
        username: "",
        role: "Participant",
        salary: 0,
        tax: 0,
        components: [],
        active: true,
      },
      {
        id: "leo",
        name: "Leo Solberg",
        firstName: "Leo",
        middleName: "",
        lastName: "Solberg",
        hasAccount: false,
        accountStatus: "participant_only",
        username: "",
        role: "Participant",
        salary: 0,
        tax: 0,
        components: [],
        active: true,
      },
    ],
    groups: [
      {
        id: "house",
        name: "Husholdning",
        members: ["emma", "jon"],
        private: false,
      },
      {
        id: "emma-private",
        name: "Emma – privat",
        members: ["emma"],
        private: true,
      },
      {
        id: "jon-private",
        name: "Jon – privat",
        members: ["jon"],
        private: true,
      },
    ],
    rules: [
      { id: "income", name: "Inntektsbasert", mode: "income", shares: {} },
      { id: "equal", name: "Lik fordeling", mode: "equal", shares: {} },
      {
        id: "manual",
        name: "60 / 40",
        mode: "percent",
        shares: { emma: 60, jon: 40 },
      },
    ],
    expenses,
    templates,
    contributions: [
      {
        id: "c1",
        person: "emma",
        group: "house",
        period: "2026-12",
        amount: 2350000,
        date: "2026-12-01",
        description: "Månedlig bidrag",
      },
      {
        id: "c2",
        person: "jon",
        group: "house",
        period: "2026-12",
        amount: 1200000,
        date: "2026-12-01",
        description: "Månedlig bidrag",
      },
    ],
    settlements: [],
    loans: [
      {
        id: "l1",
        name: "Boliglån",
        lender: "bank",
        group: "house",
        principal: 320000000,
        balance: 284000000,
        rate: 5.1,
        fee: 5000,
        term: 1890000,
        months: 245,
        day: 15,
        rule: "income",
        debtRule: "equal",
        type: "annuity",
        active: true,
      },
      {
        id: "l2",
        name: "Billån",
        lender: "bank",
        group: "house",
        principal: 23000000,
        balance: 15850000,
        rate: 6.4,
        fee: 4000,
        term: 385000,
        months: 49,
        day: 12,
        rule: "income",
        debtRule: "equal",
        type: "annuity",
        active: true,
      },
    ],
    privateLoans: [
      {
        id: "pl1",
        name: "Utlegg for flytting",
        counterparty: "Alex Berg",
        direction: "lent",
        balance: 800000,
        original: 1000000,
        date: "2026-09-10",
        due: "2027-03-01",
      },
      {
        id: "pl2",
        name: "Møbler",
        counterparty: "Kim Dahl",
        direction: "borrowed",
        balance: 450000,
        original: 600000,
        date: "2026-10-01",
        due: "2027-05-01",
      },
    ],
    cards: [
      {
        id: "cc1",
        name: "Nordkort",
        vendor: "bank",
        person: "emma",
        limit: 5000000,
        balance: 0,
        rate: 19.8,
        day: 24,
      },
    ],
    periods: [{ id: "2026-12", status: "open" }],
    categories: [
      registry("home", "Bolig", "house", "#467b65"),
      registry("transport", "Transport", "car", "#42698f"),
      registry("family", "Familie", "users", "#8b638d"),
      registry("insurance", "Forsikring", "shield", "#567a85"),
      registry("food", "Mat", "shopping-basket", "#b07c48"),
      registry("services", "Tjenester", "repeat", "#6c6299"),
    ],
    vendors: [
      registry("bank", "Nordhavn Bank", "landmark", "#254766"),
      registry("mobile", "Nord Mobil", "smartphone", "#587f9e"),
      registry("safe", "Trygg Forsikring", "shield-check", "#467b65"),
      registry("kindergarten", "Solgløtt Barnehage", "sun", "#b78a47"),
      registry("energy", "Fjord Energi", "zap", "#a58036"),
      registry("market", "Matmarked", "shopping-cart", "#568560"),
      registry("fiber", "Hjem Fiber", "wifi", "#626eaa"),
      {
        id: "stream",
        name: "Stream+",
        description: "",
        artwork: { kind: "text", value: "S+", color: "#985a65" },
      },
    ],
    methods: [
      registry("invoice", "eFaktura", "receipt", "#487b69"),
      registry("auto", "AvtaleGiro", "repeat", "#4b7196"),
      registry("card", "Bankkort", "credit-card", "#6c6299"),
      registry("manual", "Bankbetaling", "landmark", "#596c78"),
    ],
    history: [
      {
        id: "h1",
        date: "2026-12-01T09:00:00Z",
        subject: "2026-12",
        action: "Period opened",
        actor: "Emma Solberg",
        actorId: "emma",
        collection: "periods",
      },
    ],
    systemSettings: { currency: "kr", timeZone: "Europe/Oslo" },
    preferences: {
      theme: "system",
      language: "nb",
      accent: "#356953",
      widgets: [
        "income",
        "expenses",
        "share",
        "contributions",
        "settlement",
        "debt",
        "upcoming",
        "categories",
      ],
    },
  };
}
// Preserve existing fictional data and imports while retiring the old display
// preference and translating the old "none" option into automatic artwork.
function normalizeSystemSettings(
  value: Partial<Data["systemSettings"]> | undefined,
): Data["systemSettings"] {
  let timeZone = "Europe/Oslo";
  if (typeof value?.timeZone === "string") {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value.timeZone });
      timeZone = value.timeZone;
    } catch {
      // Older or invalid demo exports fall back to the household default.
    }
  }
  return {
    currency: ["kr", "€", "$", "£"].includes(value?.currency ?? "")
      ? value!.currency!
      : "kr",
    timeZone,
  };
}
function normalizeDemoData(data: Data): Data {
  const legacy = data.preferences as Data["preferences"] & {
    currency?: string;
  };
  data.systemSettings = normalizeSystemSettings(
    data.systemSettings ?? { currency: legacy.currency },
  );
  delete legacy.currency;
  delete (data.preferences as Data["preferences"] & { display?: unknown })
    .display;
  for (const registry of [data.categories, data.vendors, data.methods]) {
    if (!Array.isArray(registry)) continue;
    for (const item of registry) {
      if (String(item.artwork?.kind) === "none") {
        item.artwork = { ...item.artwork, kind: "auto", value: "" };
      }
    }
  }
  // Missing or blank legacy category references represent an uncategorized record.
  for (const records of [data.expenses, data.templates]) {
    for (const item of records ?? []) item.category = item.category || null;
  }
  return data;
}
const KEY = "kost-v3-demo-1";
export function createMockApi(
  storage?: Pick<Storage, "getItem" | "setItem">,
): KostApi {
  let data = fixtures();
  try {
    const raw = storage?.getItem(KEY);
    if (raw) data = normalizeDemoData(JSON.parse(raw) as Data);
  } catch {
    /* demo reset */
  }
  const read = () => structuredClone(data);
  return {
    read,
    execute(command: Command) {
      const next = read();
      if (command.type === "reset") data = fixtures();
      else if (command.type === "restore") {
        if (
          !Array.isArray(command.data.expenses) ||
          !Array.isArray(command.data.people) ||
          !command.data.preferences
        )
          throw Error("Invalid demo file");
        data = normalizeDemoData(structuredClone(command.data));
      } else if (command.type === "preferences") {
        next.preferences = command.value;
        data = next;
      } else if (command.type === "systemSettings") {
        next.systemSettings = normalizeSystemSettings(command.value);
        data = next;
      } else {
        let subject = "",
          before = "",
          after = "";
        if (command.type === "save") {
          const { collection, item } = command;
          const list = next[collection] as { id: string }[];
          const index = list.findIndex((x) => x.id === item.id);
          const existing = list[index];
          if (
            collection === "expenses" ||
            collection === "contributions" ||
            collection === "settlements"
          ) {
            const target = item as { period: string };
            if (
              next.periods.find((p) => p.id === target.period)?.status !==
                "open" ||
              (existing &&
                next.periods.find(
                  (p) => p.id === (existing as { period?: string }).period,
                )?.status !== "open")
            )
              throw Error("Period is not open");
          }
          before = existing ? JSON.stringify(existing) : "";
          after = JSON.stringify(item);
          if (index >= 0) list[index] = item;
          else list.push(item);
          subject = "name" in item ? String(item.name) : collection;
        }
        if (command.type === "close") {
          const p = next.periods.find((p) => p.id === command.period);
          if (!p || p.status !== "open") throw Error("No open period");
          const s = periodSummary(next, p.id);
          if (s.errors.length) throw Error("Invalid allocation");
          for (const e of next.expenses.filter(
            (e) => e.period === p.id && !e.cancelled,
          ))
            e.frozenShares = expenseShares(e, next);
          p.status = "closed";
          p.snapshot = {
            total: s.total,
            funded: Object.values(s.funded).reduce((a, b) => a + b, 0),
            shares: s.shares,
            balances: s.balances,
          };
          subject = p.id;
        }
        if (command.type === "open") {
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(command.period))
            throw Error("Invalid period");
          if (next.periods.some((p) => p.status === "open"))
            throw Error("Close existing period first");
          if (next.periods.some((p) => p.id === command.period))
            throw Error("Period already exists");
          next.periods.push({ id: command.period, status: "open" });
          for (const t of next.templates.filter(
            (t) =>
              t.active &&
              t.interval > 0 &&
              ((Number(command.period.slice(0, 4)) -
                Number(t.renewal.slice(0, 4))) *
                12 +
                Number(command.period.slice(5, 7)) -
                Number(t.renewal.slice(5, 7))) %
                t.interval ===
                0,
          )) {
            next.expenses.push({
              id: uid(),
              name: t.name,
              group: t.group,
              category: t.category,
              vendor: t.vendor,
              method: t.method,
              rule: t.rule,
              amount: t.amount,
              expected: t.amount,
              due: anchoredDate(command.period, t.day),
              period: command.period,
              description: t.description,
              auto: false,
              payments: [],
              lines: [],
              template: t.id,
            });
          }
          subject = command.period;
        }
        next.history.unshift({
          id: uid(),
          date: new Date().toISOString(),
          subject,
          action: command.type,
          actor: next.people.find((p) => p.id === "emma")?.name ?? "Demo",
          actorId: "emma",
          collection: command.type === "save" ? command.collection : "periods",
          before,
          after,
        });
        data = next;
      }
      try {
        storage?.setItem(KEY, JSON.stringify(data));
      } catch {
        /* storage quota does not prevent demo use */
      }
      return read();
    },
  };
}
