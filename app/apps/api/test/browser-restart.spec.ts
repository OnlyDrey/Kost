import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { browserType, playwrightPath, signIn, startServedApp, type Browsing } from "./browser-harness";

/** PD-21 with a real browser that is closed and started again on the same profile. */
it.skipIf(!playwrightPath)("tells a restarted browser that a save with a lost answer was recorded", async () => {
  const app = await startServedApp();
  const profile = mkdtempSync(join(tmpdir(), "kost-browser-profile-"));
  const open = async (): Promise<Browsing> => browserType().launchPersistentContext(profile, { viewport: { width: 390, height: 844 } });
  const expenses = () => app.ctx.prisma.expense.count({ where: { name: "Saved without an answer" } });
  let context: Browsing;
  try {
    context = await open();
    let page = context.pages()[0] ?? await context.newPage();
    await signIn(page, app.url);
    await page.goto(app.url + "/#/expenses/list");
    await page.getByRole("button", { name: /^(Ny utgift|New expense)$/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^(Navn|Name)$/).fill("Saved without an answer");
    await dialog.getByLabel(/^(Endelig beløp|Final amount)$/).fill("123");
    // The server records it; the answer never reaches the page.
    await page.route("**/api/v1/expenses", async (route: Browsing) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fetch();
      await route.abort("connectionreset");
    });
    await dialog.getByRole("button", { name: /^(Lagre|Save)$/ }).click();
    await expect.poll(expenses, { timeout: 10000 }).toBe(1);
    await dialog.getByRole("alert").waitFor();
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    expect(stored).toContain("kost.unconfirmed-operations");
    for (const value of ["Saved without an answer", "12300", "123"]) expect(stored).not.toContain(`"${value}`);

    await context.close();
    context = await open();
    page = context.pages()[0] ?? await context.newPage();
    // The session cookie may or may not have survived the restart.
    await page.goto(app.url);
    const overview = page.getByRole("heading", { name: /^(Oversikt|Overview), Synthetic/ });
    const login = page.getByRole("heading", { name: /^(Logg inn|Sign in)$/ });
    await overview.or(login).waitFor();
    if (await login.isVisible()) await signIn(page, app.url);

    await page.getByText(/Ny utgift – er registrert|New expense – was recorded/).waitFor();
    expect(await expenses()).toBe(1);
    await page.getByRole("button", { name: /^(Lukk|Dismiss)$/ }).click();
    expect(await page.evaluate(() => localStorage.getItem("kost.unconfirmed-operations"))).toBeNull();
    await context.close();
  } finally {
    await context?.close().catch(() => undefined);
    await app.stop();
    rmSync(profile, { recursive: true, force: true });
  }
}, 90000);
