import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { browserType, explainFailure, PASSWORD, playwrightPath, signIn, startServedApp, type Browsing } from "./browser-harness";
import { activateAccount } from "./test-app";

/** Every screen, as routed by the app. */
const ROUTES = [
  "home", "month/overview", "month/expenses", "month/contributions", "month/settlement",
  "expenses/list", "expenses/templates", "expenses/subscriptions", "expenses/rules", "income/salary",
  "loans/loans", "loans/cards", "loans/private", "loans/refinance", "loans/forecast",
  "settlements/contributions", "settlements/settlement", "reports/report", "reports/forecast", "history",
  "settings/household", "settings/registers", "settings/system", "profile",
];
const WIDTHS = { phone: 320, desktop: 1280 };
/** The accents offered on the profile page; the first is the default. */
const ACCENTS = ["#356953", "#42698f", "#7662a6", "#a65d46", "#a58036", "#596c78", "#a54e68", "#367b83"];
/** Where the accent shows most: filled buttons, selected tabs, links and tinted rows. */
const ACCENT_ROUTES = ["home", "expenses/list", "reports/forecast", "settings/household", "profile"];

describe.skipIf(!playwrightPath)("automated accessibility checks in a real browser", () => {
  let app: Awaited<ReturnType<typeof startServedApp>>;
  let browser: Browsing;
  const axeSource = () => readFileSync(createRequire(resolve("package.json")).resolve("axe-core/axe.min.js"), "utf8");

  /** Rule violations of WCAG 2.0 to 2.2 A and AA on what is shown now. */
  async function violations(page: Browsing, where: string): Promise<string[]> {
    if (!(await page.evaluate(() => "axe" in window))) await page.evaluate(axeSource());
    const found = await page.evaluate(async () => {
      type Violation = { id: string; impact: string; nodes: Array<{ target: string[]; any: Array<{ message: string }> }> };
      const axe = (window as unknown as { axe: { run: (root: Document, options: object) => Promise<{ violations: Violation[] }> } }).axe;
      const labelRule = "label-content-name-mismatch";
      const all = await axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        rules: { [labelRule]: { enabled: false } },
      });
      // "Label in name" is about a control's text label. Initials and icons drawn as artwork are
      // decoration hidden from assistive technology, but axe counts them as visible text, so
      // that one rule is run with the decoration out of sight.
      const hide = document.head.appendChild(document.createElement("style"));
      hide.textContent = ".artwork, .user-avatar-initials { visibility: hidden !important; }";
      const labels = await axe.run(document, { runOnly: { type: "rule", values: [labelRule] } });
      hide.remove();
      return [...all.violations, ...labels.violations].map((v) => `${v.impact} ${v.id} ${v.nodes.slice(0, 3).map((n) => n.target.join(" ") + (v.id === "color-contrast" ? ` [${n.any[0]?.message.match(/contrast of .*?(?=\. Expected)/)?.[0]}]` : "")).join(" | ")}`);
    }) as string[];
    return found.map((line) => `${where}: ${line}`);
  }

  beforeAll(async () => {
    app = await startServedApp();
    // Rows to show, so tables, amounts and status labels are scanned too.
    const post = (path: string, body: object) => request(app.ctx.app.getHttpServer())
      .post(`/api/v1/${path}`).set("Authorization", `Bearer ${app.token}`).send(body)
      .expect((res) => { if (res.status >= 300) throw new Error(`${path}: ${res.status} ${JSON.stringify(res.body)}`); });
    const made = await post("users", { displayName: "Second Person", username: "second_fixture", roleKeyOrId: "member" });
    await activateAccount(app.ctx, made, PASSWORD);
    const other = made.body.participantId as string;
    await request(app.ctx.app.getHttpServer()).patch(`/api/v1/groups/${app.groupId}`)
      .set("Authorization", `Bearer ${app.token}`).send({ version: 1, memberParticipantIds: [app.participantId, other] }).expect(200);
    await post("expenses", { name: "Electricity", groupId: app.groupId, dueDate: "2026-12-05", finalAmountMinor: "123400" });
    await post("loans", {
      name: "Home loan", loanType: "OTHER", repaymentModel: "ANNUITY", groupId: app.groupId, originalPrincipalMinor: "10000000",
      currentActualBalanceMinor: "10000000", nominalRateBps: 500, startDate: "2026-12-01", remainingMonths: 60, dueDay: 15,
    });
    await post("credit-cards", { name: "Card", groupId: app.groupId, creditLimitMinor: "500000", carriedDebtMinor: "50000", nominalRateBps: 1500, dueDay: 10 });
    await post("private-loans", { name: "Lent", direction: "LENT", counterpartyName: "Friend", initialPrincipalMinor: "5000", loanDate: "2026-12-03" });
    await post("contributions", { groupId: app.groupId, participantId: app.participantId, periodKey: "2026-12", amountMinor: "10000", contributionDate: "2026-12-07" });
    await post("subscriptions", { name: "Streaming", groupId: app.groupId, amountMinor: "12900", startDate: "2026-12-01" });
    // Covers whose reversal waits, was turned down and is no longer valid, so each kind of status is scanned.
    const reversal = async (amountMinor: string, decided?: object) => {
      const cover = await post("contributions/coverage", { groupId: app.groupId, periodKey: "2026-12", coveredByParticipantId: app.participantId, coveredForParticipantId: other, amountMinor, reason: "Groceries" });
      const asked = await post(`contributions/coverage/${cover.body.id}/reverse`, { reason: "Recorded twice" });
      if (decided) await app.ctx.prisma.coverProposal.update({ where: { id: asked.body.id }, data: { closedAt: new Date(), ...decided } });
    };
    await reversal("20000");
    await reversal("30000", { status: "REJECTED", closedReason: "It was right" });
    await reversal("40000", { status: "INVALID", closedReason: "COVER_ALREADY_REVERSED" });
    // A failed job, so the warning on the overview and the job rows are scanned as well.
    await app.ctx.prisma.backgroundJobRun.create({
      data: {
        householdId: (await app.ctx.prisma.household.findFirstOrThrow()).id, jobName: "backup",
        runKey: "fixture:backup", status: "FAILED", finishedAt: new Date(), errorMessage: "Error",
      },
    });
    browser = await browserType().launch();
  }, 120_000);
  afterAll(async () => { await browser?.close(); await app?.stop(); });

  it.each(["light", "dark"] as const)("finds no WCAG A or AA violation on any screen, %s theme", async (theme) => {
    const context = await browser.newContext({ viewport: { width: WIDTHS.desktop, height: 900 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage();
    explainFailure(page, `screens-${theme}`);
    const failures: string[] = [];
    const overflow: string[] = [];
    page.on("pageerror", (error: Error) => failures.push(`page error ${error.name}`));
    await page.goto(app.url);
    await page.getByRole("button", { name: /^(Logg inn|Sign in)$/ }).waitFor();
    failures.push(...await violations(page, "sign-in"));
    await signIn(page, app.url);
    // The failed job, next to the notice about recovery codes.
    await page.locator(".job-alert", { hasText: /Bakgrunnsjobber|Background jobs/ }).waitFor();
    await page.locator(".job-alert", { hasText: /gjenopprettingskoder|recovery codes/ }).waitFor();
    for (const [size, width] of Object.entries(WIDTHS)) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of ROUTES) {
        await page.goto(`${app.url}/#/${route}`);
        await page.locator(".page-content").waitFor();
        await page.waitForLoadState("networkidle");
        if (route === "settlements/settlement") {
          const reversals = page.getByRole("region", { name: /^(Tilbakeføring av dekninger|Reversals of covers)$/ }).getByRole("article");
          await reversals.nth(2).waitFor();
        }
        failures.push(...await violations(page, `${route} (${size})`));
        const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (extra > 0) overflow.push(`${route} (${size}): ${extra}px`);
      }
      await page.goto(`${app.url}/#/expenses/list`);
      await page.getByRole("button", { name: /^(Ny utgift|New expense)$/ }).click();
      await page.getByRole("dialog").waitFor();
      failures.push(...await violations(page, `new expense dialog (${size})`));
      await page.keyboard.press("Escape");
    }
    await context.close();
    expect(failures, `\n${failures.join("\n")}\n`).toEqual([]);
    expect(overflow, `\n${overflow.join("\n")}\n`).toEqual([]);
  }, 240_000);

  it.each(["light", "dark"] as const)("keeps every offered accent colour readable, %s theme", async (theme) => {
    const context = await browser.newContext({ viewport: { width: WIDTHS.desktop, height: 900 }, colorScheme: theme, reducedMotion: "reduce" });
    const page = await context.newPage();
    explainFailure(page, `accents-${theme}`);
    const failures: string[] = [];
    await signIn(page, app.url);
    for (const accent of ACCENTS) {
      await page.goto(`${app.url}/#/profile`);
      const swatch = page.locator(".profile-accent-swatches button").nth(ACCENTS.indexOf(accent));
      await swatch.waitFor();
      if ((await swatch.getAttribute("aria-pressed")) !== "true") {
        const [response] = await Promise.all([
          page.waitForResponse((res: Browsing) => res.url().includes("/me/preferences") && res.request().method() === "PATCH"),
          swatch.click(),
        ]);
        expect(response.status()).toBeLessThan(300);
      }
      for (const route of ACCENT_ROUTES) {
        await page.goto(`${app.url}/#/${route}`);
        await page.locator(".page-content").waitFor();
        await page.waitForLoadState("networkidle");
        failures.push(...await violations(page, `${accent} ${route}`));
      }
      await page.goto(`${app.url}/#/expenses/list`);
      await page.getByRole("button", { name: /^(Ny utgift|New expense)$/ }).click();
      await page.getByRole("dialog").waitFor();
      failures.push(...await violations(page, `${accent} new expense dialog`));
      await page.keyboard.press("Escape");
    }
    await context.close();
    expect(failures, `\n${failures.join("\n")}\n`).toEqual([]);
  }, 240_000);

  it("lets a sign-in and a new expense be done with the keyboard alone, with focus visible and returned", async () => {
    const context = await browser.newContext({ viewport: { width: WIDTHS.desktop, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    explainFailure(page, "keyboard");
    /** Tabs forward until the element has focus; fails if it cannot be reached. */
    const tabTo = async (target: Browsing) => {
      for (let step = 0; step < 80; step++) {
        if (await target.evaluate((el: Element) => el === document.activeElement)) return;
        // Safari moves between buttons and links with Option held.
        await page.keyboard.press(process.env.KOST_BROWSER === "webkit" ? "Alt+Tab" : "Tab");
      }
      throw new Error(`Not reachable by keyboard: ${target}`);
    };
    const focusIsVisible = () => page.evaluate(() => {
      const shown = (el: Element | null) => {
        if (!el) return false;
        const style = getComputedStyle(el);
        return (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== "none";
      };
      const active = document.activeElement;
      // A wrapper may carry the ring for the control inside it.
      return shown(active) || shown(active?.parentElement ?? null);
    });

    await page.goto(app.url);
    const identifier = page.getByLabel(/Brukernavn eller e-post|Username or email/);
    await identifier.waitFor();
    await tabTo(identifier);
    await page.keyboard.type("browser_fixture");
    await tabTo(page.getByLabel(/^(Passord|Password)$/));
    expect(await focusIsVisible()).toBe(true);
    await page.keyboard.type("Synthetic-only-browser-password");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: /^(Oversikt|Overview), Synthetic/ }).waitFor();

    await page.goto(`${app.url}/#/expenses/list`);
    const opener = page.getByRole("button", { name: /^(Ny utgift|New expense)$/ });
    await opener.waitFor();
    await tabTo(opener);
    expect(await focusIsVisible()).toBe(true);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    // Focus moves into the dialog and Escape gives it back to the button.
    expect(await dialog.evaluate((el: Element) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    expect(await opener.evaluate((el: Element) => el === document.activeElement)).toBe(true);

    await page.keyboard.press("Enter");
    await tabTo(dialog.getByLabel(/^(Navn|Name)$/));
    await page.keyboard.type("Keyboard only");
    await tabTo(dialog.getByLabel(/^(Endelig beløp|Final amount)$/));
    await page.keyboard.type("45");
    await tabTo(dialog.getByRole("button", { name: /^(Lagre|Save)$/ }));
    await page.keyboard.press("Enter");
    await expect.poll(() => app.ctx.prisma.expense.count({ where: { name: "Keyboard only" } }), { timeout: 10_000 }).toBe(1);
    await context.close();
  }, 120_000);
});
