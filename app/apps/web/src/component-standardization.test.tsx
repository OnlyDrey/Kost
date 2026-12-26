// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { createMockApi } from "@kost/mock-api";
import { calculateExpectedMonthlyNetPreview, expectedNet } from "@kost/domain";
import {
  Chip,
  CurrencyInput,
  NumberInput,
  PercentageInput,
  UserAvatar,
  UserDisplayName,
  UserIdentity,
  UserPicker,
  buildDisambiguatedShortNames,
  composeFullName,
  formatUserIdentityParts,
  getUserInitials,
  isCurrencyPrefix,
  parseDecimalInput,
  parseMoneyInput,
  type UserPickerOption,
} from "@kost/ui";
import { App } from "./App";
import { RoleIndicator } from "./components/RoleIndicator";

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
  Object.defineProperty(window, "scrollTo", {
    writable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  location.hash = "";
  vi.restoreAllMocks();
});

describe("User identity & contextual name standardization", () => {
  it.each([
    ["Administrator", "Administrator", "shield-check"],
    ["Member", "Medlem", "user-round"],
    ["Viewer", "Leser", "eye"],
    ["Group Manager", "Gruppeadministrator", "users"],
    ["Participant", "Deltaker", "shield"],
    ["Custom", "Custom household coordinator", "shield"],
  ])("renders the neutral %s icon independently of the translated label", (role, label, icon) => {
    const { container } = render(
      <>
        <RoleIndicator role={role} label={label} />
        <RoleIndicator variant="badge" role={role} label={label} />
      </>,
    );
    const indicators = container.querySelectorAll(".role-indicator");
    expect(indicators).toHaveLength(2);
    expect(indicators[0]?.classList.contains("chip")).toBe(false);
    expect(indicators[1]?.classList.contains("chip-neutral")).toBe(true);
    for (const indicator of indicators) {
      expect(indicator.textContent).toBe(label);
      expect(indicator.querySelector(`svg.lucide-${icon}`)?.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it.each(["nb", "en"] as const)("uses complete names in account navigation and a neutral profile badge in %s", (lang) => {
    const api = createMockApi();
    const data = api.read();
    const en = lang === "en";
    const name = "Emma Louise Solberg";
    const label = en ? "Viewer" : "Leser";
    data.preferences.language = lang;
    Object.assign(data.people[0]!, { middleName: "Louise", role: "Viewer", username: en ? "" : "emma" });
    const { container } = render(<App api={{ ...api, read: () => data }} />);
    fireEvent.click(screen.getByRole("button", { name: en ? "More" : "Mer" }));
    const more = screen.getByRole("dialog", { name: en ? "More" : "Mer" });
    const entry = within(more).getByRole("button", { name: en ? /Open my profile/ : /Åpne min profil/ });
    for (const button of [entry, container.querySelector(".sidebar-person")!]) {
      expect(button.querySelector("strong")?.textContent).toBe(name);
      expect(button.querySelector(".role-indicator")?.textContent).toBe(label);
      expect(button.querySelector(".role-indicator .lucide-eye")).toBeTruthy();
      expect(button.querySelector(".profile-chevron")).toBeTruthy();
    }
    fireEvent.click(entry);
    const header = container.querySelector(".profile-header-card")!;
    expect(header.querySelector("h2")?.textContent).toBe(name);
    expect(header.querySelector(".chip-neutral.role-indicator")?.textContent).toBe(label);
    expect(header.querySelector(".profile-meta-sep")?.textContent ?? "").toBe(en ? "" : "·");
    expect(header.querySelector(".profile-header-username")?.textContent ?? "").toBe(en ? "" : "@emma");
    expect(header.querySelector(".profile-edit-btn")).toBeTruthy();
  });

  it("composes full names with and without middle names and handles fallbacks", () => {
    expect(
      composeFullName({
        firstName: "Aksel",
        middleName: "Bjørk",
        lastName: "Nordås",
      }),
    ).toBe("Aksel Bjørk Nordås");
    expect(
      composeFullName({
        firstName: "Emma",
        middleName: "",
        lastName: "Solberg",
      }),
    ).toBe("Emma Solberg");
    expect(composeFullName({ name: "Jon" })).toBe("Jon");
    expect(composeFullName({ username: "nora" })).toBe("nora");
  });

  it("progressively disambiguates duplicate first names deterministically", () => {
    const users = [
      { id: "u1", firstName: "Emma", lastName: "Solberg", username: "emma" },
      { id: "u2", firstName: "Aksel", lastName: "Nordås", username: "aksel1" },
      { id: "u3", firstName: "Aksel", lastName: "Hansen", username: "aksel2" },
    ];
    const map1 = buildDisambiguatedShortNames(users);
    expect(map1.get("u1")).toBe("Emma");
    expect(map1.get("u2")).toBe("Aksel N.");
    expect(map1.get("u3")).toBe("Aksel H.");

    // Same last initial -> falls back to First + Last
    const collidingInitial = [
      { id: "u1", firstName: "Aksel", lastName: "Nordås", username: "aksel_n" },
      { id: "u2", firstName: "Aksel", lastName: "Nilsen", username: "aksel_ni" },
    ];
    const map2 = buildDisambiguatedShortNames(collidingInitial);
    expect(map2.get("u1")).toBe("Aksel Nordås");
    expect(map2.get("u2")).toBe("Aksel Nilsen");

    // Identical full names -> disambiguated with username
    const identicalFull = [
      { id: "u1", firstName: "Aksel", lastName: "Nordås", username: "aksel1" },
      { id: "u2", firstName: "Aksel", lastName: "Nordås", username: "aksel2" },
    ];
    const map3 = buildDisambiguatedShortNames(identicalFull);
    expect(map3.get("u1")).toBe("Aksel Nordås (@aksel1)");
    expect(map3.get("u2")).toBe("Aksel Nordås (@aksel2)");
  });

  it("renders UserAvatar with initials fallback on missing or broken image and UserDisplayName with full-name tooltip", () => {
    expect(getUserInitials({ firstName: "Aksel", middleName: "Bjørk", lastName: "Nordås" })).toBe("AN");
    const { container } = render(
      <div>
        <UserAvatar
          user={{ firstName: "Aksel", middleName: "Bjørk", lastName: "Nordås" }}
          src="https://invalid.example.test/broken.png"
          size="md"
        />
        <UserDisplayName
          user={{ firstName: "Aksel", middleName: "Bjørk", lastName: "Nordås" }}
          format="short"
          shortName="Aksel"
        />
      </div>,
    );
    const img = container.querySelector("img")!;
    fireEvent.error(img);
    expect(container.querySelector(".user-avatar-initials")?.textContent).toBe("AN");
    const shortSpan = screen.getByText("Aksel");
    expect(shortSpan.getAttribute("title")).toBe("Aksel Bjørk Nordås");
  });

  it("UserPicker toggles selection cleanly once on both checkbox click and row click without duplicate toggle", () => {
    const users: UserPickerOption[] = [
      { id: "a", firstName: "Aksel", middleName: "Bjørk", lastName: "Nordås", username: "aksel", meta: "Administrator" },
      { id: "b", firstName: "Mina", middleName: "Kristine", lastName: "Nordås", username: "mina", meta: "Medlem" },
      { id: "c", firstName: "Sander", lastName: "Lund", username: "sander", meta: "Deltaker" },
    ];
    function Harness() {
      const [selected, setSelected] = useState<string[]>(["a"]);
      return (
        <UserPicker
          users={users}
          selectedIds={selected}
          onChange={setSelected}
          showSearch
          searchPlaceholder="Søk brukere…"
          emptyLabel="Ingen treff"
          formatCount={(sel, tot) => `${sel} av ${tot} valgt`}
        />
      );
    }

    render(<Harness />);
    expect(screen.getByText("1 av 3 valgt")).toBeTruthy();

    // Click row text (full name) -> selects Mina once
    fireEvent.click(screen.getByText("Mina Kristine Nordås"));
    expect(screen.getByText("2 av 3 valgt")).toBeTruthy();

    // Click checkbox directly -> deselects Mina once
    const minaCheckbox = screen.getByRole("checkbox", { name: /Mina Kristine Nordås/ }) as HTMLInputElement;
    expect(minaCheckbox.checked).toBe(true);
    fireEvent.click(minaCheckbox);
    expect(minaCheckbox.checked).toBe(false);
    expect(screen.getByText("1 av 3 valgt")).toBeTruthy();

    // Search filters users cleanly
    fireEvent.change(screen.getByPlaceholderText("Søk brukere…"), {
      target: { value: "Sander" },
    });
    expect(screen.getByText("Sander Lund")).toBeTruthy();
    expect(screen.queryByText("Mina Kristine Nordås")).toBeNull();
  });
});

describe("Numeric input standardization & salary preview parity", () => {
  it("formats and parses localized currency, percentage, and number inputs across NB and EN", () => {
    expect(isCurrencyPrefix("kr", "nb")).toBe(false);
    expect(isCurrencyPrefix("$", "en")).toBe(true);
    expect(isCurrencyPrefix("€", "en")).toBe(true);
    expect(isCurrencyPrefix("€", "nb")).toBe(false);

    expect(parseMoneyInput("641 138,28 kr", "nb")).toBe(64113828);
    expect(parseMoneyInput("$1,250.50", "en")).toBe(125050);
    expect(parseDecimalInput("5,29 %", "nb")).toBe(5.29);
    expect(parseDecimalInput("52.75%", "en")).toBe(52.75);

    function Harness() {
      const [usd, setUsd] = useState("1,250.50");
      const [tax, setTax] = useState("30");
      const [rate, setRate] = useState("125,5");
      const [day, setDay] = useState("15");
      return (
        <div>
          <CurrencyInput aria-label="USD" value={usd} onChange={setUsd} currency="$" locale="en" width="md" />
          <PercentageInput aria-label="Tax" value={tax} onChange={setTax} locale="nb" min={0} max={100} />
          <PercentageInput aria-label="Rate" value={rate} onChange={setRate} locale="nb" min={0} />
          <NumberInput aria-label="Day" value={day} onChange={setDay} locale="nb" min={1} max={31} integerOnly />
        </div>
      );
    }

    const { container } = render(<Harness />);
    // Prefix positioning for USD in EN
    expect(container.querySelector(".currency-input-wrap.has-prefix")).toBeTruthy();
    expect(container.querySelectorAll(".percentage-adornment")).toHaveLength(2);

    // Context-specific validation: tax capped at 100%, uncapped percentage allows 125,5%
    const taxInput = screen.getByLabelText("Tax");
    const rateInput = screen.getByLabelText("Rate");
    expect(taxInput.getAttribute("aria-invalid")).toBeNull();
    expect(rateInput.getAttribute("aria-invalid")).toBeNull();

    fireEvent.change(taxInput, { target: { value: "105" } });
    expect(taxInput.getAttribute("aria-invalid")).toBe("true");
  });

  it("matches backend authoritative Decimal ROUND_HALF_UP salary calculation including pre-tax and post-tax components", () => {
    // 641 138,28 kr gross annual at 30% tax -> monthly gross = 53 428,19 kr -> 70% = 37 399,733 -> 37 399,73 kr (3739973 minor)
    const breakdown = calculateExpectedMonthlyNetPreview({
      grossAnnualMinor: 64113828,
      taxPercent: 30,
      components: [],
    });
    expect(breakdown.grossMonthlyMinor).toBe(5342819);
    expect(breakdown.estimatedTaxMinor).toBe(1602846);
    expect(breakdown.expectedNetMonthlyMinor).toBe(3739973);

    // Pre-tax pension deduction reduces taxable income before tax is computed
    const withComponents = calculateExpectedMonthlyNetPreview({
      grossAnnualMinor: 72000000, // 60 000 kr/month
      taxPercent: 30,
      components: [
        { name: "Pension", amount: 200000, kind: "DEDUCTION", taxTreatment: "PRE_TAX" }, // -2 000 kr -> taxable 58 000 -> tax 17 400
        { name: "Bonus", amount: 100000, kind: "ADDITION", taxTreatment: "POST_TAX" }, // +1 000 kr
      ],
    });
    expect(withComponents.taxableMonthlyMinor).toBe(5800000);
    expect(withComponents.estimatedTaxMinor).toBe(1740000);
    // 60 000 - 2 000 - 17 400 + 1 000 = 41 600 kr
    expect(withComponents.expectedNetMonthlyMinor).toBe(4160000);

    // expectedNet() uses the same authoritative function
    expect(
      expectedNet({
        id: "p1",
        name: "Test",
        role: "Member",
        username: "test",
        salary: 64113828,
        tax: 30,
        components: [],
        active: true,
      }),
    ).toBe(3739973);
  });

  it("renders SalaryModal with contextual title, same-row gross & tax inputs, and live expected monthly net preview", () => {
    location.hash = "#/income/salary";
    const api = createMockApi();
    render(<App api={api} />);

    // Existing salary -> "Rediger lønn"
    fireEvent.click(screen.getByRole("button", { name: "Rediger" }));
    const dialog = screen.getByRole("dialog", { name: "Rediger lønn" });
    expect(dialog.querySelector(".salary-inputs-row")).toBeTruthy();
    expect(
      dialog.querySelector(".percentage-adornment")?.getAttribute("data-unit"),
    ).toBe("%");

    const gross = within(dialog).getByLabelText("Brutto årslønn");
    const tax = within(dialog).getByLabelText("Skatteprosent");
    fireEvent.change(gross, { target: { value: "641 138,28" } });
    fireEvent.change(tax, { target: { value: "30" } });

    const preview = within(dialog).getByTestId("salary-live-preview");
    expect(preview.textContent).toContain("37");
    expect(preview.textContent).toContain("399,73");

    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(api.read().people.find((p) => p.id === "emma")?.salary).toBe(64113828);
  });

  it("accepts Norwegian decimal interest rates in loan modal", () => {
    location.hash = "#/loans/loans";
    const api = createMockApi();
    render(<App api={api} />);

    fireEvent.click(screen.getByRole("button", { name: "Nytt lån" }));
    const dialog = screen.getByRole("dialog", { name: "Lån" });
    fireEvent.change(within(dialog).getByLabelText("Navn"), { target: { value: "Elbillån" } });
    fireEvent.change(within(dialog).getByLabelText("Opprinnelig gjeld"), { target: { value: "300 000,00" } });
    fireEvent.change(within(dialog).getByLabelText("Restgjeld"), { target: { value: "250 000,00" } });
    fireEvent.change(within(dialog).getByLabelText("Terminbeløp"), { target: { value: "5 200,00" } });
    fireEvent.change(within(dialog).getByLabelText("Gebyr"), { target: { value: "50,00" } });
    fireEvent.change(within(dialog).getByLabelText("Nominell rente"), { target: { value: "5,29" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));

    const created = api.read().loans.find((l) => l.name === "Elbillån");
    expect(created).toBeTruthy();
    expect(created?.rate).toBe(5.29);
  });
});

describe("Profile page redesign & Economy context selector", () => {
  it("displays composed full name with optional middle name in Profile header and keeps fields separate in edit modal", () => {
    const api = createMockApi();
    const emma = api.read().people.find((p) => p.id === "emma")!;
    api.execute({
      type: "save",
      collection: "people",
      item: {
        ...emma,
        firstName: "Aksel",
        middleName: "Bjørk",
        lastName: "Nordås",
        name: "Aksel",
        email: "aksel.nordas@example.com",
      },
    });
    location.hash = "#/profile";
    render(<App api={api} />);

    const header = document.querySelector(".profile-header-card") as HTMLElement;
    expect(within(header).getByRole("heading", { name: "Aksel Bjørk Nordås" })).toBeTruthy();
    expect(within(header).getByText("@emma")).toBeTruthy();
    expect(within(header).getByText("aksel.nordas@example.com")).toBeTruthy();
    // No separate read-only First/Middle/Last rows on profile page
    expect(within(header).queryByText("Mellomnavn")).toBeNull();
    expect(within(header).queryByText("Etternavn")).toBeNull();

    // Accent color swatches have localized accessible names & tooltips
    const forestSwatch = screen.getByRole("button", { name: "Skoggrønn" });
    expect(forestSwatch.getAttribute("title")).toBe("Skoggrønn");

    // Edit profile modal keeps first, middle, last separate
    fireEvent.click(within(header).getByRole("button", { name: "Rediger profil" }));
    const dialog = screen.getByRole("dialog", { name: "Rediger profil" });
    expect((within(dialog).getByLabelText("Fornavn *") as HTMLInputElement).value).toBe("Aksel");
    expect((within(dialog).getByLabelText("Mellomnavn") as HTMLInputElement).value).toBe("Bjørk");
    expect((within(dialog).getByLabelText("Etternavn") as HTMLInputElement).value).toBe("Nordås");

    // Clear middle name and save -> header renders "Aksel Nordås" without double spaces
    fireEvent.change(within(dialog).getByLabelText("Mellomnavn"), { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));
    expect(within(header).getByRole("heading", { name: "Aksel Nordås" })).toBeTruthy();
  });

  it("renders grouped Economy context selector with avatars, icons, no duplicates, and hides empty Personer section", () => {
    const api = createMockApi();
    render(<App api={api} />);

    const trigger = screen.getByRole("combobox", { name: "Økonomisk omfang" });
    fireEvent.click(trigger);

    const listbox = screen.getByRole("listbox", { name: "Økonomisk omfang" });
    expect(within(listbox).getByText("Grupper")).toBeTruthy();
    // Jon's private group is not accessible -> Personer section is hidden
    expect(within(listbox).queryByText("Personer")).toBeNull();
    expect(within(listbox).getByRole("option", { name: "Min økonomi" })).toBeTruthy();
    expect(listbox.querySelector(".role-indicator")).toBeNull();
    expect(within(listbox).getByRole("option", { name: "Husholdning" })).toBeTruthy();
    expect(within(listbox).getByRole("option", { name: "Felles økonomi" })).toBeTruthy();

    // No duplicate Husholdning option
    expect(within(listbox).getAllByRole("option", { name: "Husholdning" })).toHaveLength(1);
    // Borderless menu option variant applied
    expect(listbox.querySelectorAll(".select-option-menu").length).toBeGreaterThanOrEqual(3);
  });
});

describe("Stable modals: IllustrationPicker and GroupEditor", () => {
  it("opens IllustrationPicker with contextual titles, stable-size attributes, and NB/EN icon search", () => {
    location.hash = "#/settings/registers";
    const api = createMockApi();
    render(<App api={api} />);

    fireEvent.click(screen.getByRole("button", { name: "Legg til" }));
    const dialog = screen.getByRole("dialog", { name: "Ny kategori" });
    expect(dialog.getAttribute("data-dialog-size")).toBe("lg");
    expect(dialog.getAttribute("data-dialog-stable")).toBe("true");

    // Description explicitly marked optional
    expect(within(dialog).getByText("Beskrivelse (valgfritt)")).toBeTruthy();

    // Switch to Icon mode and search with Norwegian alias "strøm" -> finds zap
    fireEvent.click(within(dialog).getByRole("button", { name: "Ikon" }));
    const search = within(dialog).getByLabelText("Søk Lucide-ikoner…");
    fireEvent.change(search, { target: { value: "strøm" } });
    expect(within(dialog).getByRole("button", { name: "zap" })).toBeTruthy();

    // Non-matching search shows meaningful empty state
    fireEvent.change(search, { target: { value: "zzzz-no-icon" } });
    expect(within(dialog).getByRole("status").textContent).toContain("Ingen ikoner");

    // Live preview shows entity name in both light and dark preview tiles
    fireEvent.change(within(dialog).getByLabelText("Navn"), { target: { value: "Strøm og nett" } });
    expect(within(dialog).getAllByText("Strøm og nett")).toHaveLength(2);
  });

  it("renders GroupEditor with separated Privacy switch and UserPicker member selection", () => {
    location.hash = "#/settings/household";
    const api = createMockApi();
    const jon = api.read().people.find((p) => p.id === "jon")!;
    api.execute({
      type: "save",
      collection: "people",
      item: { ...jon, firstName: "Jon", lastName: "Berg", name: "Jon" },
    });
    render(<App api={api} />);

    fireEvent.click(screen.getByRole("button", { name: "Ny gruppe" }));
    const dialog = screen.getByRole("dialog", { name: "Ny økonomisk gruppe" });

    // Dedicated Private group setting with accessible switch, accurate description, and NO redundant group-type text
    expect(within(dialog).getByText("Privat gruppe")).toBeTruthy();
    const privacySwitch = within(dialog).getByRole("switch", { name: "Privat gruppe" });
    expect(privacySwitch.getAttribute("aria-checked")).toBe("false");
    expect(
      within(dialog).getByText(
        "Gruppen er tilgjengelig i henhold til husholdningens tilgangsregler.",
      ),
    ).toBeTruthy();
    expect(within(dialog).queryByText("Felles gruppe")).toBeNull();
    fireEvent.click(privacySwitch);
    expect(privacySwitch.getAttribute("aria-checked")).toBe("true");
    expect(
      within(dialog).getByText(
        "Innsyn i gruppens økonomi er begrenset i henhold til tilgangsreglene.",
      ),
    ).toBeTruthy();
    // Only one "Privat gruppe" (the heading itself), no redundant status footer
    expect(within(dialog).getAllByText("Privat gruppe")).toHaveLength(1);

    // Members section uses compact [Avatar] [UserIdentity] [Checkbox] layout showing full names, usernames when present, and live count
    expect(within(dialog).getByText("0 av 4 valgt")).toBeTruthy();
    const firstRow = dialog.querySelector(".user-picker-row") as HTMLElement;
    expect(dialog.querySelector(".account-status-trigger")).toBeNull();
    expect(dialog.querySelector(".role-indicator")).toBeNull();
    const rowChildren = Array.from(firstRow.children).filter(
      (el) => !el.classList.contains("user-picker-native-input"),
    );
    expect(rowChildren).toHaveLength(3);
    expect(rowChildren[0]?.classList.contains("user-avatar")).toBe(true);
    expect(rowChildren[1]?.classList.contains("user-picker-identity")).toBe(true);
    expect(rowChildren[2]?.classList.contains("user-picker-check")).toBe(true);
    // Both Emma (@emma) and Jon (@jon) show their actual usernames; participants without accounts show role only
    expect(within(dialog).getByText("@emma")).toBeTruthy();
    expect(within(dialog).getByText("@jon")).toBeTruthy();

    fireEvent.click(within(dialog).getByText("Jon Berg"));
    expect(within(dialog).getByText("1 av 4 valgt")).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("Navn"), { target: { value: "Feriebudsjett" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lagre" }));

    const saved = api.read().groups.find((g) => g.name === "Feriebudsjett");
    expect(saved).toBeTruthy();
    expect(saved?.private).toBe(true);
    expect(saved?.members).toEqual(["jon"]);
  });

  it.each(["nb", "en"] as const)("shows authoritative avatar states and a dismissible legend in %s (UI-009)", (lang) => {
    location.hash = "#/settings/household";
    const api = createMockApi();
    const data = api.read();
    const en = lang === "en";
    const cases = [
      ["active", "check", "#69BF91", en ? "Active account" : "Aktiv konto"],
      ["pending_activation", "clock", "#E5B34C", en ? "Pending activation" : "Venter på aktivering"],
      ["disabled", "x", "#D56A6A", en ? "Disabled account" : "Deaktivert konto"],
      ["participant_only", "minus", "#8B9690", en ? "No user account" : "Ingen brukerkonto"],
    ] as const;
    data.preferences.language = lang;
    data.preferences.profileAvatar = "data:image/png;base64,AA==";
    data.people.forEach((person, index) => {
      person.accountStatus = cases[index]![0];
      person.active = true;
      if (index > 0) {
        person.role = "Member";
        person.username = index === 2 ? "nora" : "";
      }
    });
    const { container } = render(<App api={{ ...api, read: () => data }} />);
    const card = container.querySelector<HTMLElement>(".user-admin")!;
    const rows = card.querySelectorAll<HTMLElement>(".list-row");
    expect(rows).toHaveLength(4);
    const checkMark = (element: Element, icon: string, color: string) => {
      const mark = element.querySelector<HTMLElement>(".account-status-mark")!;
      const expected = document.createElement("span");
      expected.style.backgroundColor = color;
      expect(mark.style.backgroundColor).toBe(expected.style.backgroundColor);
      expect(mark.querySelector(`svg.lucide-${icon}`)).toBeTruthy();
      expect(mark.getAttribute("aria-hidden")).toBe("true");
    };
    const member = en ? "Member" : "Medlem";
    const metadata = ["@emma · Administrator", member, `@nora · ${member}`, member];
    cases.forEach(([, icon, color, label], index) => {
      const row = rows[index]!;
      const name = composeFullName(data.people[index]!);
      const trigger = within(row).getByRole("button", { name: `${name}: ${label}` });
      checkMark(trigger, icon, color);
      expect(row.querySelector(".user-identity-secondary")?.textContent).toBe(metadata[index]);
      expect(row.querySelector(".role-indicator:not(.chip) svg")?.classList.contains(
        index === 0 ? "lucide-shield-check" : "lucide-user-round",
      )).toBe(true);
      expect(row.querySelector(".user-identity-sep") !== null).toBe(Boolean(data.people[index]!.username));
      expect(row.textContent).not.toContain(label);
      fireEvent.focus(trigger);
      expect(screen.getByText(label).getAttribute("role")).toBe("tooltip");
      fireEvent.keyDown(trigger, { key: "Escape" });
      expect(screen.queryByText(label)).toBeNull();
      fireEvent.click(trigger);
      expect(screen.getByText(label)).toBeTruthy();
      fireEvent.pointerDown(document.body);
      expect(screen.queryByText(label)).toBeNull();
    });
    const image = rows[0]!.querySelector("img")!;
    fireEvent.error(image);
    expect(rows[0]!.querySelector(".user-avatar-initials")?.textContent).toBe("ES");
    checkMark(rows[0]!, "check", "#69BF91");
    const title = en ? "Account status" : "Kontostatus";
    const info = within(card).getByRole("button", { name: title });
    fireEvent.click(info);
    const legend = screen.getByRole("region", { name: title });
    expect(info.getAttribute("aria-expanded")).toBe("true");
    expect(within(legend).getAllByRole("listitem")).toHaveLength(4);
    for (const [, icon, color, label] of cases) {
      checkMark(within(legend).getByText(label), icon, color);
    }
    fireEvent.keyDown(info, { key: "Escape" });
    expect(info.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(info);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("region", { name: title })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: en ? "New participant" : "Ny deltaker" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("formats UserIdentity secondary lines consistently across all 4 username/role combinations (UI-008)", () => {
    expect(
      formatUserIdentityParts({ username: "mina", role: "Medlem", showUsername: true, showRole: true }).parts,
    ).toEqual(["@mina", "Medlem"]);
    expect(
      formatUserIdentityParts({ username: "@aksel", role: "", showUsername: true, showRole: true }).parts,
    ).toEqual(["@aksel"]);
    expect(
      formatUserIdentityParts({ username: "", role: "Deltaker", showUsername: true, showRole: true }).parts,
    ).toEqual(["Deltaker"]);
    expect(
      formatUserIdentityParts({ username: "   ", role: "  ", showUsername: true, showRole: true }).parts,
    ).toEqual([]);

    const { container } = render(
      <div>
        <UserIdentity
          user={{ firstName: "Aksel", lastName: "Nordås", username: "aksel" }}
          showUsername
          showRole
          role="Administrator"
        />
        <UserIdentity
          user={{ firstName: "Mina", lastName: "Nordås", username: "mina" }}
          showUsername
          showRole={false}
          role="Medlem"
        />
        <UserIdentity
          user={{ firstName: "Nora", lastName: "Solberg", username: "" }}
          showUsername
          showRole
          role="Deltaker"
        />
        <UserIdentity
          user={{ firstName: "Leo", lastName: "Solberg", username: "" }}
          showUsername
          showRole={false}
        />
      </div>,
    );

    const rows = container.querySelectorAll(".user-identity");
    expect(container.querySelector(".account-status-trigger")).toBeNull();
    expect(rows[0]?.querySelector(".user-identity-secondary")?.textContent).toBe("@aksel · Administrator");
    expect(rows[1]?.querySelector(".user-identity-secondary")?.textContent).toBe("@mina");
    expect(rows[2]?.querySelector(".user-identity-secondary")?.textContent).toBe("Deltaker");
    expect(rows[3]?.querySelector(".user-identity-secondary")).toBeNull();
    // Never displays an empty "@"
    expect(container.textContent).not.toContain("@ ");
  });

  it("renders full long registered group names in Economy context dropdown and preserves intrinsic Chip sizing (UI-005, UI-006, UI-007)", () => {
    const api = createMockApi();
    const emmaPrivate = api.read().groups.find((g) => g.id === "emma-private")!;
    const longGroupName = "Aksel Bjørk Nordås – privat husholdningskonto";
    api.execute({
      type: "save",
      collection: "groups",
      item: { ...emmaPrivate, name: longGroupName },
    });

    // Simulate mobile viewport width (390px)
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 390 });
    render(<App api={api} />);

    const trigger = screen.getByRole("combobox", { name: "Økonomisk omfang" });
    fireEvent.click(trigger);

    const popover = document.querySelector(".select-popover-context") as HTMLElement;
    expect(popover).toBeTruthy();
    // Mobile menu expands across viewport with safe-area margins rather than narrow trigger width
    expect(popover.style.width).toBe("auto");
    expect(popover.style.maxWidth).toBe("366px");

    const longOption = within(popover).getByRole("option", { name: new RegExp(longGroupName) });
    expect(longOption.textContent).toContain(longGroupName);
    expect(longOption.textContent).toContain("Privat gruppe");

    // Selecting the long group updates scope cleanly and keeps Period selector accessible
    fireEvent.click(longOption);
    expect(trigger.getAttribute("data-value")).toBe("emma-private");
    expect(screen.getByRole("combobox", { name: "Periode" })).toBeTruthy();

    // Shared Chip renders cleanly without flex-grow stretching classes
    const { container } = render(
      <div>
        <Chip tone="success">Aktivert</Chip>
        <Chip className="chip-full">Full</Chip>
      </div>,
    );
    expect(container.querySelector(".chip-success")?.classList.contains("chip-full")).toBe(false);
    expect(container.querySelector(".chip-full")).toBeTruthy();
  });
});
