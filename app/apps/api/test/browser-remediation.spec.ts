import { resolve } from "node:path";
import { createRequire } from "node:module";
import { expect, it } from "vitest";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders } from "./test-app";

const playwrightPath = process.env.KOST_PLAYWRIGHT_PATH;

// Optional, explicit phase gate for hosts with an existing Playwright installation.
it.skipIf(!playwrightPath)("opens the built real-backend dashboard at all requested viewport widths", async () => {
  process.env.STATIC_WEB_DIR = resolve("../web/dist");
  process.env.CORS_ORIGINS = "http://127.0.0.1:3009";
  const ctx = await createTestApp({ listenPort: 3009 });
  try {
    await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Chromium fixture", adminDisplayName: "Synthetic Browser Owner",
        adminUsername: "browser_fixture", adminPassword: "Synthetic-only-browser-password",
        initialPeriodKey: "2026-12",
      }).expect(201);
    const { chromium } = createRequire(resolve("package.json"))(playwrightPath!);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const failures: string[] = [];
      page.on("pageerror", (error: Error) => failures.push(error.name));
      await page.setViewportSize({ width: 390, height: 844 });
      const url = await ctx.app.getUrl();
      await page.goto(url);
      await page.getByLabel(/Brukernavn eller e-post|Username or email/).fill("browser_fixture");
      await page.getByLabel(/^(Passord|Password)$/).fill("Synthetic-only-browser-password");
      await page.getByRole("button", { name: /^(Logg inn|Sign in)$/ }).click();
      for (const width of [320, 375, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await page.getByRole("heading", { name: /^(Oversikt|Overview), Synthetic/ }).waitFor();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
      expect(failures).toEqual([]);
      await page.goto(url + "/#/settings/household");
      await page.getByRole("heading", { name: /Brukere og deltakere|Users and participants/ }).waitFor();
      await page.getByRole("button", { name: /^(Kontostatus|Account status)$/ }).click();
      await page.getByRole("region", { name: /^(Kontostatus|Account status)$/ }).waitFor();

      await page.goto(url + "/#/expenses/list");
      await page.getByRole("button", { name: /^(Ny utgift|New expense)$/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(/^(Navn|Name)$/).fill("Chromium expense draft");
      await dialog.getByLabel(/^(Endelig beløp|Final amount)$/).fill("123");
      await dialog.getByRole("button", { name: /^(Ny leverandør|New vendor)$/ }).click();
      await dialog.getByLabel(/^(Leverandørnavn|Vendor name)$/).fill("Chromium inline vendor");
      await dialog.getByRole("button", { name: /^(Opprett leverandør|Create vendor)$/ }).click();
      await dialog.getByRole("combobox", { name: /^(Leverandør|Vendor)$/ })
        .getByText("Chromium inline vendor").waitFor();
      expect(await dialog.getByLabel(/^(Navn|Name)$/).inputValue()).toBe("Chromium expense draft");
      const posted = page.waitForResponse((response: { request: () => { method: () => string }; url: () => string }) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/v1/expenses", { timeout: 5000 });
      await dialog.getByRole("button", { name: /^(Lagre|Save)$/ }).click();
      const response = await posted;
      expect(response.status(), response.ok() ? "" : JSON.stringify(await response.json())).toBe(201);
      const vendor = await ctx.prisma.vendor.findFirstOrThrow({ where: { name: "Chromium inline vendor" } });
      await expect.poll(() => ctx.prisma.expense.findFirst({
        where: { name: "Chromium expense draft" }, select: { vendorId: true, finalAmountMinor: true },
      }), { timeout: 5000 }).toEqual({ vendorId: vendor.id, finalAmountMinor: 12300n });
    } finally {
      await browser.close();
    }
  } finally {
    await ctx.cleanup();
    delete process.env.STATIC_WEB_DIR;
    delete process.env.CORS_ORIGINS;
  }
}, 50000);
