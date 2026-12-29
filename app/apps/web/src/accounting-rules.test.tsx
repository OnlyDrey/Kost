// @vitest-environment jsdom
/** The approved billing, reopening and settlement rules as the web app shows them. Synthetic data. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
type Sent = { method: string; path: string; body: Record<string, unknown> };
type Answer = (path: string, init?: RequestInit) => unknown;

/** A small server: `answer` may replace any reply; every change is kept in `sent`. */
async function start(answer: Answer = () => undefined) {
  const sent: Sent[] = [];
  const replies: Array<[RegExp, unknown]> = [
    [/\/setup\/status/, { initialized: true, version: "3.0.0-alpha.1", state: "COMPLETE" }],
    [/\/auth\/me/, { user: { id: "u-1", participantId: "p-nora", householdId: "h-1", username: "nora", displayName: "Nora Nord" }, isAdmin: true, roleKeys: ["admin"] }],
    [/\/household\/settings/, { currencySymbol: "kr", timeZone: "Europe/Oslo", version: 1 }],
    [/\/household/, { id: "h-1", name: "Synthetic household" }],
    [/\/me\/preferences/, { language: "nb", theme: "light", accentColor: "#356953" }],
    [/\/participants/, { items: ["nora:Nora Nord", "ola:Ola Nord", "kim:Kim Nord"].map((row) => ({ id: "p-" + row.split(":")[0], displayName: row.split(":")[1], status: "ACTIVE", version: 1 })) }],
    [/\/reconciliation/, {
      unmatchedFundingMinor: "0",
      participantBalances: [{ participantId: "p-nora", closingBalanceMinor: "0", contributionsMinor: "0", periodShareMinor: "0" }],
      peerDebts: [{ fromParticipantId: "p-ola", toParticipantId: "p-nora", amountMinor: "100000" }],
      settlementCredits: [{ participantId: "p-nora", withParticipantId: "p-ola", amountMinor: "7000" }],
    }],
    [/\/groups/, [{ id: "g-1", name: "Felles", type: "SHARED", version: 1, memberships: ["p-nora", "p-ola"].map((participantId) => ({ participantId, status: "ACTIVE" })) }]],
    [/\/periods$/, [{ periodKey: "2026-10", status: "CLOSED" }, { periodKey: "2026-11", status: "CLOSED" }, { periodKey: "2026-12", status: "OPEN" }]],
    [/\/registers\//, []],
  ];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^.*\/api\/v1/, "");
    const method = init?.method ?? "GET";
    if (method !== "GET" && !path.startsWith("/record-review/preview")) sent.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} });
    const special = answer(path, init);
    if (special instanceof Response) return special;
    if (special !== undefined) return json(special);
    return json(replies.find(([pattern]) => pattern.test(path.split("?")[0]!))?.[1] ?? []);
  }));
  location.hash = "#/home";
  render(<App mode="real" baseUrl="/api/v1" />);
  await screen.findByRole("heading", { name: /Oversikt/ });
  return { sent, changes: () => sent.filter((call) => !call.path.startsWith("/auth") && !call.path.startsWith("/operations")) };
}
const go = (hash: string) => { location.hash = hash; fireEvent(window, new HashChangeEvent("hashchange")); };
const type = (scope: HTMLElement, name: RegExp, value: string) => fireEvent.change(within(scope).getByRole("textbox", { name }), { target: { value } });
const pick = (scope: HTMLElement, name: RegExp | string, option: RegExp | string) => {
  fireEvent.click(within(scope).getByRole("combobox", { name }));
  fireEvent.click(screen.getByRole("option", { name: option }));
};
const plain = (element: HTMLElement) => element.textContent!.replace(/\s/g, " ");

describe("the accounting rules in the web app", { timeout: 20_000 }, () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    window.scrollTo = vi.fn();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("offers whoever paid neither to confirm the settlement nor to correct it", async () => {
    const settlement = (id: string, from: string, to: string, status: string) => ({
      id, groupId: "g-1", periodKey: "2026-12", fromParticipantId: from, toParticipantId: to, amountMinor: "5000", settlementDate: "2026-12-10", status, version: 1 });
    await start((path) => /^\/settlements(\?|$)/.test(path) ? { items: [
      settlement("s-1", "p-nora", "p-ola", "PENDING"), settlement("s-2", "p-nora", "p-kim", "CONFIRMED"), settlement("s-3", "p-ola", "p-nora", "PENDING"), settlement("s-4", "p-ola", "p-kim", "CONFIRMED"),
    ] } : undefined);
    go("#/settlements/settlement");
    const row = async (title: string) => (await screen.findAllByText((_, node) => node?.tagName === "STRONG" && plain(node as HTMLElement).trim() === title))
      .map((name) => name.closest<HTMLElement>(".list-row")).find((found) => found?.querySelector(".date-value"))!;
    const buttons = async (title: string) => within(await row(title)).queryAllByRole("button").map((button) => button.getAttribute("aria-label") ?? plain(button).trim());
    expect(await buttons("Nora Nord → Ola Nord")).toEqual([]);
    expect(await buttons("Nora Nord → Kim Nord")).toEqual([]);
    expect(await buttons("Ola Nord → Nora Nord")).toEqual(["Bekreft"]);
    expect(await buttons("Ola Nord → Kim Nord")).toEqual(["Korriger oppgjør"]);
  });

  it("shows debt and credit apart, and asks before a settlement leaves a credit", async () => {
    const server = await start();
    go("#/settlements/settlement");
    const card = (await screen.findByRole("heading", { name: "Oppgjørssaldo" })).closest(".card") as HTMLElement;
    expect(plain(card)).toMatch(/Ola.* → Nora.*1 000,00 kr/);
    expect(plain(card)).toMatch(/Nora.* har til gode hos Ola.*70,00 kr/);

    fireEvent.click(screen.getByRole("button", { name: "Registrer oppgjør" }));
    const dialog = screen.getByRole("dialog", { name: "Registrer oppgjør" });
    fireEvent.click(within(dialog).getByRole("combobox", { name: /Fra/ }));
    expect(screen.queryByRole("option", { name: /Kim/ })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /Ola/ }));
    type(dialog, /Beløp/, "1200");
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.submit(dialog.querySelector("form")!);
    // 1,000 is owed and Nora's own credit of 70 is used first.
    expect(ask.mock.calls[0]![0]!.replace(/\s/g, " ")).toContain("får 130,00 kr til gode hos");
    expect(server.changes()).toEqual([]);
    type(dialog, /Beløp/, "1070");
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(server.changes()).toMatchObject([{ path: "/settlements", body: { amountMinor: "107000" } }]));
    expect(ask).toHaveBeenCalledTimes(1);
  });

  describe("with two shared groups", () => {
    const members = ["p-nora", "p-ola"].map((participantId) => ({ participantId, status: "ACTIVE" }));
    const groups = [
      { id: "g-1", name: "Hytta", type: "SHARED", version: 1, memberships: members },
      { id: "g-2", name: "Hjemme", type: "SHARED", version: 1, memberships: members },
      { id: "g-3", name: "Noras private", type: "PRIVATE", ownerParticipantId: "p-nora", version: 1, memberships: members.slice(0, 1) },
    ];
    const standing = (balance: string, funded: string, debt: [string, string, string], credits: unknown[] = []) => ({
      unmatchedFundingMinor: "0", settlementCredits: credits,
      participantBalances: [{ participantId: "p-nora", closingBalanceMinor: balance, contributionsMinor: funded, periodShareMinor: "0" }],
      peerDebts: [{ fromParticipantId: debt[0], toParticipantId: debt[1], amountMinor: debt[2] }],
    });
    // Nora is 500 ahead in the first group and lacks 300 in the second, where she has paid in 12,000.
    const answer = (secondFails = false): Answer => (path) => {
      if (/^\/groups(\?|$)/.test(path)) return groups;
      if (path.startsWith("/groups/g-1/reconciliation")) return standing("50000", "10000", ["p-ola", "p-nora", "40000"]);
      if (path.startsWith("/groups/g-2/reconciliation")) return secondFails
        ? new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } })
        : standing("-30000", "1200000", ["p-nora", "p-ola", "150000"], [{ participantId: "p-ola", withParticipantId: "p-nora", amountMinor: "2000" }]);
      return undefined;
    };
    const figure = (label: string) => plain(screen.getByRole("button", { name: new RegExp("^" + label) }));
    const choose = async (name: string) => {
      fireEvent.click(screen.getAllByRole("combobox")[0]!);
      fireEvent.click(await screen.findByRole("option", { name }));
    };

    it("adds up what was paid in, owed and missing in all of them", async () => {
      await start(answer());
      expect(figure("Innbetalt")).toContain("12 100 kr");
      expect(figure("Oppgjørssaldo")).toMatch(/[−-]1 100 kr/);
      // The 500 she is ahead in one group does not pay what she lacks in the other.
      expect(figure("Gjenstående innbetaling")).toMatch(/\D300 kr/);
      const settlements = screen.getByRole("heading", { name: "Oppgjør" }).closest(".card") as HTMLElement;
      expect(plain(settlements)).toMatch(/Ola.* → Nora.*Hytta.*400,00 kr.*Nora.* → Ola.*Hjemme.*1 500,00 kr/);

      await choose("Hjemme");
      await waitFor(() => expect(figure("Innbetalt")).toContain("12 000 kr"));
      expect(figure("Oppgjørssaldo")).toMatch(/[−-]1 500 kr/);
      expect(figure("Gjenstående innbetaling")).toMatch(/\D300 kr/);
      await choose("Hytta");
      await waitFor(() => expect(figure("Innbetalt")).toMatch(/\D100 kr/));
      expect(figure("Oppgjørssaldo")).toContain("+400 kr");
      expect(figure("Gjenstående innbetaling")).toMatch(/\D0 kr/);
    });

    it("gives no total when one of them has no answer", async () => {
      await start(answer(true));
      for (const label of ["Innbetalt", "Oppgjørssaldo", "Gjenstående innbetaling"]) expect(figure(label)).toContain("–");
      expect(screen.getByText("Serverberegningen er ikke tilgjengelig")).toBeTruthy();
    });

    it("shows each balance under its own group and settles in that one", async () => {
      const server = await start(answer());
      go("#/settlements/settlement");
      const home = (await screen.findByRole("heading", { name: "Oppgjørssaldo · Hjemme" })).closest(".card") as HTMLElement;
      expect(plain(home)).toMatch(/Nora.* → Ola.*1 500,00 kr/);
      expect(plain(home)).not.toContain("400,00 kr");
      expect(plain(screen.getByRole("heading", { name: "Oppgjørssaldo · Hytta" }).closest(".card") as HTMLElement)).toMatch(/Ola.* → Nora.*400,00 kr/);
      fireEvent.click(within(home).getByRole("button", { name: /Gjør opp/ }));
      const dialog = screen.getByRole("dialog", { name: "Registrer oppgjør · Hjemme" });
      fireEvent.submit(dialog.querySelector("form")!);
      await waitFor(() => expect(server.changes()).toMatchObject([{ path: "/settlements", body: { groupId: "g-2", amountMinor: "150000" } }]));
    });
  });

  it("words a contribution made with a payment in the user's language, and leaves people's own text alone", async () => {
    const contribution = (id: string, description: string, sourceExpensePaymentId: string | null) => ({
      id, groupId: "g-1", participantId: "p-nora", periodKey: "2026-12", amountMinor: "5000", contributionDate: "2026-12-10", description, sourceExpensePaymentId });
    await start((path) => /^\/contributions\?/.test(path) ? { items: [
      contribution("c-1", "Linked contribution from payment for Dagligvarer", "pay-1"),
      contribution("c-2", "Linked contribution from payment for noe annet", null),
    ] } : undefined);
    go("#/settlements/contributions");
    expect(await screen.findByText("Felles · Betaling av Dagligvarer")).toBeTruthy();
    expect(screen.getByText("Felles · Linked contribution from payment for noe annet")).toBeTruthy();
    expect(screen.queryByText(/payment for Dagligvarer/)).toBeNull();
  });

  it("bills a new template and loan from the open month unless a later one is chosen", async () => {
    const server = await start();
    go("#/expenses/templates");
    fireEvent.click(await screen.findByRole("button", { name: /Ny mal/ }));
    let dialog = await screen.findByRole("dialog", { name: "Utgiftsmal" });
    expect(within(dialog).getByRole("combobox", { name: /Første måned/ }).textContent).toMatch(/desember 2026/i);
    type(dialog, /Navn/, "Synthetic rent"); type(dialog, /Beløp/, "900");
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(server.changes()).toMatchObject([{ path: "/recurring-templates", body: { startDate: "2026-12-01" } }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    go("#/loans/loans");
    fireEvent.click((await screen.findAllByRole("button", { name: /Nytt lån/ }))[0]!);
    dialog = await screen.findByRole("dialog", { name: "Lån" });
    fireEvent.click(within(dialog).getByRole("combobox", { name: /Første termin/ }));
    expect(screen.queryByRole("option", { name: /november 2026/i })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /februar 2027/i }));
    type(dialog, /Navn/, "Synthetic loan"); type(dialog, /Opprinnelig gjeld/, "1000"); type(dialog, /Restgjeld/, "1000");
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(server.changes()[1]).toMatchObject({ path: "/loans", body: { startDate: "2027-02-01" } }));
  });

  it("sends only what was changed on a template", async () => {
    const server = await start((path) => path === "/recurring-templates" ? [{ id: "t-1", name: "Synthetic rent", groupId: "g-1", amountMinor: "90000", anchorDay: 5, recurrenceInterval: 1, status: "ACTIVE", version: 3 }] : undefined);
    go("#/expenses/templates");
    fireEvent.click((await screen.findAllByRole("button", { name: /Rediger/ }))[0]!);
    const dialog = await screen.findByRole("dialog", { name: "Utgiftsmal" });
    expect(within(dialog).queryByRole("combobox", { name: /Gruppe|Første måned/ })).toBeNull();
    type(dialog, /Beløp/, "950");
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(server.changes()).toEqual([{ method: "PATCH", path: "/recurring-templates/t-1", body: { amountMinor: "95000", version: 3 } }]));
  });

  it("changes a loan bill by its parts", async () => {
    const server = await start((path) => path.startsWith("/expenses?") ? { items: [{
      id: "e-1", name: "Synthetic term", groupId: "g-1", periodKey: "2026-12", dueDate: "2026-12-15", finalAmountMinor: "110000", expectedAmountMinor: "110000",
      version: 2, allocations: [], payments: [], loanInstallmentId: "i-1", loanInstallment: { principalMinor: "100000", interestMinor: "9000", feeMinor: "1000" },
    }] } : undefined);
    go("#/month/expenses");
    fireEvent.click((await screen.findAllByText("Synthetic term"))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Rediger" }));
    const dialog = await screen.findByRole("dialog", { name: "Rediger utgift" });
    expect(within(dialog).queryByRole("textbox", { name: /Endelig beløp/ })).toBeNull();
    type(dialog, /Renter/, "85");
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(server.changes()[0]).toMatchObject({ method: "PATCH", body: {
      finalAmountMinor: "109500", loanPrincipalMinor: "100000", loanInterestMinor: "8500", loanFeeMinor: "1000",
    } }));
  });

  it("takes a contribution or a cover back instead of recording it twice", async () => {
    const server = await start((path, init) => {
      if (init?.method === "POST") return undefined;
      if (path.startsWith("/contributions/coverage?")) return { items: [{ id: "c-1", coveredByParticipantId: "p-nora", coveredForParticipantId: "p-ola", amountMinor: "5000", reason: "Synthetic", reversesId: null, isReversed: false }] };
      if (path.startsWith("/contributions")) return { items: [{ id: "k-1", participantId: "p-nora", groupId: "g-1", periodKey: "2026-12", amountMinor: "4000", contributionDate: "2026-12-02" }] };
      return undefined;
    });
    go("#/settlements");
    for (const [region, title, path] of [
      ["Innbetalinger", "Ta tilbake innbetaling", "/contributions/k-1/reverse"], ["Dekninger", "Ta tilbake dekning", "/contributions/coverage/c-1/reverse"],
    ] as const) {
      const heading = await screen.findByRole("heading", { name: region });
      fireEvent.click(within(heading.closest(region === "Dekninger" ? "section" : ".card") as HTMLElement).getByRole("button", { name: "Ta tilbake" }));
      const dialog = await screen.findByRole("dialog", { name: title });
      if (region === "Dekninger") expect(plain(dialog)).toMatch(/Begge dekningen gjelder, må bekrefte.*Ingen saldoer endres før begge har bekreftet/);
      type(dialog, /Begrunnelse/, "Recorded twice");
      fireEvent.submit(dialog.querySelector("form")!);
      await waitFor(() => expect(server.changes().at(-1)).toMatchObject({ path, body: { reason: "Recorded twice" } }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
  });

  it("shows a proposed cover apart from the balances, and lets each answer for themselves", async () => {
    const proposal = (id: string, extra: object) => ({
      id, version: 3, periodKey: "2026-12", originalPeriodKey: "2026-12", periodClosed: false, coveredByParticipantId: "p-nora", coveredForParticipantId: "p-ola", amountMinor: "5000",
      reason: "Synthetic", createdByParticipantId: "p-kim", confirmedBy: [], canConfirm: false, canReject: false, canCancel: false, canChange: false, ...extra,
    });
    let changed = true; let reads = 0;
    const server = await start((path, init) => {
      if (path.startsWith("/contributions/coverage/proposals?")) {
        reads += 1;
        return { items: [
          proposal("mine", { canConfirm: true, canReject: true, confirmedBy: ["p-ola"] }),
          proposal("old", { periodKey: "2026-11", periodClosed: true, canCancel: true, canChange: true, coveredByParticipantId: "p-ola", coveredForParticipantId: "p-nora" }),
        ] };
      }
      if (path.endsWith("/mine/confirm") && init?.method === "POST" && changed) { changed = false; return json({ code: "COVER_CHANGED", message: "Changed." }, 409); }
      return undefined;
    });
    go("#/settlements/settlement");
    const waiting = await screen.findByRole("region", { name: "Dekninger som venter" });
    expect(plain(waiting)).toContain("Disse er ikke med i saldoene ennå.");
    const mine = within(waiting).getByRole("article", { name: "Nora Nord for Ola Nord" });
    expect(plain(mine)).toMatch(/Foreslått av Kim Nord.*Venter på Nora Nord.*50,00 kr/);
    expect(within(mine).getAllByRole("button").map((b) => b.textContent)).toEqual(["Bekreft", "Avvis"]);
    const confirm = async () => {
      fireEvent.click(within(await screen.findByRole("article", { name: "Nora Nord for Ola Nord" })).getByRole("button", { name: "Bekreft" }));
      const dialog = await screen.findByRole("dialog", { name: "Bekreft dekning" });
      expect(plain(dialog)).toMatch(/Nora Nord for Ola Nord, 50,00 kr/);
      fireEvent.submit(dialog.querySelector("form")!);
      return dialog;
    };
    const before = reads;
    expect((await within(await confirm()).findByRole("alert")).textContent).toMatch(/Regningen er endret/);
    // The list behind the form is read again, so the next answer is about what stands now.
    await waitFor(() => expect(reads).toBeGreaterThan(before));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Lukk/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.changes().at(-1)).toMatchObject({ method: "POST", path: "/contributions/coverage/proposals/mine/confirm", body: { version: 3 } });

    // A month that closed meanwhile offers only a move to the open one, or withdrawal.
    const old = await screen.findByRole("article", { name: "Ola Nord for Nora Nord" });
    expect(plain(old)).toMatch(/Måneden er avsluttet/);
    expect(within(old).getAllByRole("button").map((b) => b.textContent)).toEqual(["Flytt til åpen måned", "Trekk"]);
    fireEvent.click(within(old).getByRole("button", { name: "Flytt til åpen måned" }));
    const move = await screen.findByRole("dialog", { name: "Flytt til åpen måned" });
    expect(plain(move)).toMatch(/føres i 2026-12, ikke i 2026-11.*Begge må bekrefte på nytt/);
    fireEvent.submit(move.querySelector("form")!);
    await waitFor(() => expect(server.changes().at(-1)).toMatchObject({ method: "PATCH", path: "/contributions/coverage/proposals/old", body: { version: 3, periodKey: "2026-12" } }));
  });

  it("shows where the taking back of a cover stands, and what a confirmation leads to", async () => {
    const reversal = (id: string, by: string, covered: string, extra: object) => ({
      id, status: "PENDING", version: 2, periodKey: "2026-12", originalPeriodKey: "2026-11", periodClosed: false, coveredByParticipantId: covered, coveredForParticipantId: by, amountMinor: "5000",
      reason: "Recorded twice", createdByParticipantId: "p-kim", confirmedBy: [], canConfirm: false, canReject: false, canCancel: false, canChange: false, problem: null, effect: null, closedAt: null, closedReason: null,
      reverses: { coverId: `cover-${id}`, periodKey: "2026-11", coveredByParticipantId: by, coveredForParticipantId: covered, amountMinor: "5000", reason: "Synthetic" }, ...extra,
    });
    const server = await start((path, init) => {
      if (init?.method === "POST") return undefined;
      if (path.startsWith("/contributions/coverage/proposals?")) return {
        items: [
          reversal("mine", "p-nora", "p-ola", { canConfirm: true, canReject: true, confirmedBy: ["p-ola"],
            effect: { debtBeforeMinor: "3000", debtAfterMinor: "0", creditBeforeMinor: "0", creditAfterMinor: "2000", movesBalances: true } }),
          reversal("asked", "p-nora", "p-kim", { canChange: true, canCancel: true, problem: "COVER_SETTLEMENT_PENDING" }),
          reversal("dead", "p-kim", "p-nora", { canCancel: true, confirmedBy: ["p-kim"], problem: "COVER_PARTY_CANNOT_CONFIRM" }),
        ],
        closedReversals: [
          reversal("done", "p-ola", "p-nora", { status: "CONFIRMED", confirmedBy: ["p-ola", "p-nora"], closedAt: "2026-12-05T10:00:00.000Z" }),
          reversal("no", "p-ola", "p-kim", { status: "REJECTED", closedAt: "2026-12-04T10:00:00.000Z", closedReason: "It was right" }),
          reversal("off", "p-kim", "p-ola", { status: "CANCELLED", closedAt: "2026-12-03T10:00:00.000Z" }),
          reversal("gone", "p-kim", "p-ola", { status: "INVALID", closedAt: "2026-12-02T10:00:00.000Z", closedReason: "COVER_ALREADY_REVERSED" }),
        ],
      };
      if (path.startsWith("/contributions/coverage?")) return { items: [{ id: "cover-mine", coveredByParticipantId: "p-nora", coveredForParticipantId: "p-ola", amountMinor: "5000", reason: "", reversesId: null, isReversed: false }] };
      return undefined;
    });
    go("#/settlements/settlement");
    const region = await screen.findByRole("region", { name: "Tilbakeføring av dekninger" });
    const rows = within(region).getAllByRole("article");
    const buttons = (row: HTMLElement) => within(row).queryAllByRole("button").map((b) => b.textContent);
    expect(rows.map((row) => row.querySelector(".chip")!.textContent)).toEqual([
      "Venter på bekreftelse", "Tilbakeføring foreslått", "Ikke lenger gyldig", "Godkjent og registrert", "Avvist", "Trukket", "Ikke lenger gyldig",
    ]);
    expect(rows.map(buttons)).toEqual([["Bekreft", "Avvis"], ["Trekk"], ["Trekk"], [], [], [], []]);
    // The cover gave Ola a debt of 50 kr, of which 20 kr is repaid. That becomes a credit.
    const effect = /Nå: Ola Nord skylder Nora Nord 30,00 kr\. Etter tilbakeføringen: Ola Nord har til gode hos Nora Nord 20,00 kr\. Saldoen til Nora Nord går opp med 50,00 kr, og saldoen til Ola Nord går ned like mye/;
    expect(plain(rows[0]!)).toMatch(effect);
    expect(plain(rows[0]!)).toMatch(/Nora Nord for Ola Nord.*registrert i 2026-11.*Foreslått av Kim Nord: Recorded twice.*Føres i 2026-12.*Venter på Nora Nord/);
    expect(plain(rows[1]!)).toMatch(/Venter på Kim Nord og Nora Nord.*Et oppgjør mellom de to venter/);
    expect(plain(rows[2]!)).toMatch(/Begge må kunne logge inn/);
    expect(plain(rows[2]!)).not.toMatch(/Venter på/);
    expect(plain(rows[4]!)).toMatch(/It was right.*Avgjort 04\.12\.2026/);
    expect(plain(rows[6]!)).toMatch(/allerede tatt tilbake/);
    // The cover stands, but is not asked about twice.
    const covers = screen.getByRole("region", { name: "Dekninger" });
    expect(plain(covers)).toMatch(/Foreslått tatt tilbake/);
    expect(within(covers).queryByRole("button", { name: "Ta tilbake" })).toBeNull();

    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Bekreft" }));
    const dialog = await screen.findByRole("dialog", { name: "Bekreft tilbakeføring" });
    expect(plain(dialog)).toMatch(effect);
    fireEvent.submit(dialog.querySelector("form")!);
    await waitFor(() => expect(server.changes().at(-1)).toMatchObject({ method: "POST", path: "/contributions/coverage/proposals/mine/confirm", body: { version: 2 } }));
  });

  it.each([
    ["only the latest closed month", "2026-10", "OPEN", /Bare den siste avsluttede måneden/, false],
    ["the latest closed month", "2026-11", "OPEN", null, true],
    ["one month at a time", "2026-10", "FROZEN", /Avslutt den gjenåpnede måneden/, false],
  ] as const)("offers reopening for %s", async (_, month, december, explanation, offered) => {
    await start((path) => path === "/periods" ? [
      { periodKey: "2026-10", status: "CLOSED" }, { periodKey: "2026-11", status: december === "FROZEN" ? "OPEN" : "CLOSED" }, { periodKey: "2026-12", status: december },
    ] : undefined);
    go("#/month/overview");
    const label = { "2026-10": /oktober 2026/i, "2026-11": /november 2026/i }[month];
    fireEvent.click((await screen.findAllByRole("combobox", { name: /Periode/ }))[0]!);
    fireEvent.click(await screen.findByRole("option", { name: label }));
    await screen.findByText("Lukket periode");
    if (explanation) await screen.findByText(explanation);
    expect(Boolean(screen.queryByRole("button", { name: "Gjenåpne periode" }))).toBe(offered);
    expect(screen.queryByRole("button", { name: /Neste måned/ })).toBeNull();
  });

  it("corrects an earlier record only after its result was shown and approved with a reason", async () => {
    let items: unknown[] = [{ id: "bill:x", kind: "MISSING_BILL", groupId: "g-1", name: "Synthetic loan", periodKey: "2026-11", expectedMinor: "100000",
      certainty: "CONFIRMED", doubts: ["IN_LATER_SCHEDULE"], issues: [], count: null, formerLastPeriodKey: null, coveredByParticipantId: null, coveredForParticipantId: null, actions: ["RECORD", "DISMISS"] }];
    const figures = { status: "ACTIVE", balanceMinor: "500000", installmentsAhead: 5, lastPeriodKey: "2027-05", nextInstallmentMinor: "100000", plannedTotalMinor: "500000" };
    let refuse = true;
    const server = await start((path) => {
      if (path === "/record-review") return { items };
      if (path === "/record-review/preview") return { itemId: "bill:x", action: "RECORD", fingerprint: "f".repeat(64), outcome: { bookedInPeriodKey: "2026-12",
        bill: { name: "Synthetic loan – term 2", dueDate: "2026-12-15", amountMinor: "100000", isEstimate: false, originalPeriodKey: "2026-11", allocationBasis: "HISTORICAL", allocationRuleName: "Likt", shares: [{ participantId: "p-ola", shareMinor: "50000" }] },
        loan: { before: figures, after: { ...figures, nextInstallmentMinor: "80000", plannedTotalMinor: "400000" } } } };
      if (path === "/record-review/decisions") {
        if (refuse) { refuse = false; return json({ code: "REVIEW_ITEM_CHANGED", message: "Changed." }, 409); }
        items = [];
        return {};
      }
      return undefined;
    });
    expect(plain((await screen.findByText(/Tidligere registreringer som bør kontrolleres/)))).toContain("Ingenting er endret.");
    fireEvent.click(screen.getByRole("button", { name: "Se gjennom" }));
    const dialog = screen.getByRole("dialog", { name: "Tidligere registreringer" });
    pick(dialog, "Registrering", /Manglende regning: Synthetic loan · november 2026/i);
    expect(plain(within(dialog).getByRole("region", { name: "Funn" }))).toMatch(/Sikker feil.*1 000,00 kr.*0,00 kr/);
    pick(dialog, "Hva skal gjøres?", /Registrer regningen/);
    for (const round of [1, 2]) {
      expect(within(dialog).queryByRole("button", { name: "Godkjenn" })).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: "Kontroller" }));
      const review = plain(await within(dialog).findByRole("region", { name: "Kontroll før lagring" }));
      expect(review).toMatch(/desember 2026.*Synthetic loan – term 2.*1 000,00 kr.*Gjeldernovember 2026.*Regelen som gjaldt da: Likt.*Ola Nord500,00 kr/i);
      expect(review).toMatch(/Neste termin1 000,00 kr → 800,00 kr/);
      type(dialog, /Begrunnelse/, "");
      fireEvent.click(within(dialog).getByRole("button", { name: "Godkjenn" }));
      expect(within(dialog).getByRole("alert").textContent).toContain("begrunnelse");
      type(dialog, /Begrunnelse/, "Checked with the lender");
      fireEvent.click(within(dialog).getByRole("button", { name: "Godkjenn" }));
      if (round === 1) await within(dialog).findByText(/Registreringene er endret siden kontrollen/);
    }
    await within(dialog).findByText("Alt er gjennomgått.");
    expect(server.changes().map((call) => call.body)).toEqual([1, 2].map(() => ({ itemId: "bill:x", action: "RECORD", fingerprint: "f".repeat(64), reason: "Checked with the lender" })));
  });

  it("asks how to share a missed bill when its month cannot tell, and says whose shares they are", async () => {
    const bill = { name: "Synthetic rent (2026-10)", dueDate: "2026-12-20", amountMinor: "100000", isEstimate: false, originalPeriodKey: "2026-10", allocationRuleName: null };
    let items: unknown[] = [{ id: "bill:y", kind: "MISSING_BILL", groupId: "g-1", name: "Synthetic rent", periodKey: "2026-10", expectedMinor: "100000", certainty: "CONFIRMED", doubts: [], issues: [],
      count: null, formerLastPeriodKey: null, coveredByParticipantId: null, coveredForParticipantId: null, actions: ["RECORD", "DISMISS"] }];
    const asked: unknown[] = [];
    const server = await start((path, init) => {
      if (path === "/record-review") return { items };
      if (path === "/record-review/preview") {
        const body = JSON.parse(String(init!.body)) as { shares?: unknown }; asked.push(body.shares);
        if (!body.shares) return json({ code: "SHARES_DECISION_REQUIRED", message: "State the shares.", details: { reason: "MEMBERS_UNKNOWN", originalPeriodKey: "2026-10",
          participants: [{ participantId: "p-nora", displayName: "Nora Nord", isMember: true }, { participantId: "p-old", displayName: "Eli Nord", isMember: false }] } }, 409);
        return { itemId: "bill:y", action: "RECORD", fingerprint: "e".repeat(64), outcome: { bookedInPeriodKey: "2026-12",
          bill: { ...bill, allocationBasis: "MANUAL", shares: [{ participantId: "p-nora", name: "Nora Nord", shareMinor: "75000" }, { participantId: "p-old", name: "Eli Nord", shareMinor: "25000" }] } } };
      }
      if (path === "/record-review/decisions") { items = []; return {}; }
      return undefined;
    });
    fireEvent.click(await screen.findByRole("button", { name: "Se gjennom" }));
    const dialog = screen.getByRole("dialog", { name: "Tidligere registreringer" });
    pick(dialog, "Registrering", /Synthetic rent/);
    pick(dialog, "Hva skal gjøres?", /Registrer regningen/);
    const check = () => fireEvent.click(within(dialog).getByRole("button", { name: "Kontroller" }));
    check();
    const shares = await within(dialog).findByRole("group", { name: "Hvordan skal regningen deles?" });
    expect(plain(shares)).toContain("Hvem som var medlemmer da, går ikke fram av historikken.");
    check();
    expect(within(dialog).getByRole("alert").textContent).toMatch(/Oppgi andelene/);
    type(shares, /Nora Nord/, "3");
    type(shares, /Eli Nord \(tidligere medlem\)/, "1");
    check();
    const review = plain(await within(dialog).findByRole("region", { name: "Kontroll før lagring" }));
    expect(review).toMatch(/Føres i.*desember 2026.*Gjelder.*oktober 2026.*FordelingValgt manuelt.*Nora Nord750,00 kr.*Eli Nord250,00 kr/i);
    type(dialog, /Begrunnelse/, "Agreed between us");
    fireEvent.click(within(dialog).getByRole("button", { name: "Godkjenn" }));
    await within(dialog).findByText("Alt er gjennomgått.");
    const given = [{ participantId: "p-nora", parts: 3 }, { participantId: "p-old", parts: 1 }];
    expect(asked).toEqual([undefined, given]);
    expect(server.changes().map((change) => change.body)).toEqual([{ itemId: "bill:y", action: "RECORD", fingerprint: "e".repeat(64), reason: "Agreed between us", shares: given }]);
  });

  it("warns of a recovery nobody asked for, makes personal codes, and turns two-factor sign-in off", async () => {
    let me = { id: "u-1", participantId: "p-nora", householdId: "h-1", username: "nora", displayName: "Nora Nord", totpEnabled: true, unusedRecoveryCodes: 0,
      pendingRecovery: { requestedAt: "2026-12-24T06:00:00.000Z" } as object | null };
    const server = await start((path) => {
      if (path === "/auth/me") return { user: me, isAdmin: true, roleKeys: ["admin"] };
      if (path === "/auth/recovery/cancel") { me = { ...me, pendingRecovery: null }; return { cancelled: true }; }
      if (path === "/auth/recovery-codes/regenerate") return { recoveryCodes: ["fixture-code-1", "fixture-code-2"] };
    });
    expect(screen.getByRole("alert").textContent).toContain("Noen har bedt om å gjenopprette kontoen din");
    fireEvent.click(screen.getByRole("button", { name: "Stopp gjenoppretting" }));
    await waitFor(() => expect(screen.queryByText(/Noen har bedt om/)).toBeNull());

    // Somebody without codes is asked to make them, and told what they are for first.
    fireEvent.click(screen.getByRole("button", { name: "Lag gjenopprettingskoder" }));
    expect(screen.getByRole("dialog").textContent).toContain("heller ikke administratoren");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Lukk" }));

    go("#/profile");
    fireEvent.click(await screen.findByRole("button", { name: /Tofaktorautentisering/ }));
    const dialog = screen.getByRole("dialog", { name: "Deaktiver 2FA" });
    fireEvent.change(within(dialog).getByLabelText(/^Passord/), { target: { value: "synthetic-password" } });
    fireEvent.change(within(dialog).getByLabelText(/Tofaktorkode/), { target: { value: "123456" } });
    fireEvent.submit(dialog.querySelector("form")!);
    // The server refuses fields it does not know, so the code goes only where it is checked.
    await waitFor(() => expect(server.sent.find((call) => call.path === "/auth/totp/disable")?.body).toEqual({}));
    expect(server.sent.find((call) => call.path === "/auth/reauthenticate")?.body).toEqual({ password: "synthetic-password", totpCode: "123456" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /Gjenopprettingskoder/ }));
    fireEvent.click(screen.getByRole("button", { name: "Lag nye koder" }));
    expect(await screen.findByText("fixture-code-1")).toBeTruthy();
  });

  it("offers a rule change only where the server allows it, and lets the group's manager give the permission", async () => {
    const rule = (id: string, groupId: string | null, canWrite: boolean) => ({ id, name: `Rule ${id}`, groupId, canWrite, versions: [{ method: "EQUAL", members: [] }] });
    let granted: Array<Record<string, unknown>> = [];
    const server = await start((path, init) => {
      if (path === "/allocation-rules") return { items: [rule("r-1", "g-1", true), rule("r-2", null, false)], canCreateForHousehold: false, writableGroupIds: ["g-1"] };
      if (path.startsWith("/access/grants?")) return { items: granted };
      if (path === "/access/grants" && init?.method === "POST") { granted = [{ id: "a-1", userId: "u-2", module: "allocation_rules", action: "write", effect: "ALLOW" }]; return granted[0]; }
      if (path.startsWith("/users?")) return { items: [{ id: "u-2", participantId: "p-ola", username: "ola", isActive: true, roles: ["member"] }] };
      return undefined;
    });
    go("#/expenses/rules");
    const card = (await screen.findByRole("heading", { name: "Fordelingsregler" })).closest(".card") as HTMLElement;
    expect(within(card).getAllByRole("button", { name: /Rediger/ })).toHaveLength(1);
    expect(plain(card)).toContain("Du kan endre reglene i grupper der du har tillatelse");
    fireEvent.click(within(card).getByRole("button", { name: /Ny regel/ }));
    const form = await screen.findByRole("dialog", { name: "Fordelingsregel" });
    fireEvent.click(within(form).getByRole("combobox", { name: /Gjelder for/ }));
    expect(screen.queryByRole("option", { name: "Hele husholdningen" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Felles" }));
    type(form, /Navn/, "Synthetic rule");
    fireEvent.submit(form.querySelector("form")!);
    await waitFor(() => expect(server.changes()).toMatchObject([{ path: "/allocation-rules", body: { groupId: "g-1", scopeType: "GROUP" } }]));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    go("#/settings/household");
    fireEvent.click(await screen.findByRole("button", { name: "Hvem kan endre fordelingen i Felles" }));
    fireEvent.click(await screen.findByRole("button", { name: /Gi tillatelse: Ola/ }));
    await screen.findByRole("button", { name: /Trekk tilbake: Ola/ });
    expect(server.changes()[1]).toMatchObject({ path: "/access/grants", body: { userId: "u-2", groupId: "g-1", module: "allocation_rules", action: "write" } });
  });
});
