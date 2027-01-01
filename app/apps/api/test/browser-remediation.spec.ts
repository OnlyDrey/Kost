import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders } from "./test-app";
import { browserType, playwrightPath, PORT, signIn, startServedApp, webDist } from "./browser-harness";

it.skipIf(!playwrightPath)("opens the built real-backend dashboard at all requested viewport widths", async () => {
  process.env.STATIC_WEB_DIR = webDist();
  process.env.CORS_ORIGINS = `http://127.0.0.1:${PORT}`;
  const ctx = await createTestApp({ listenPort: PORT });
  try {
    await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Chromium fixture", adminDisplayName: "Synthetic Browser Owner",
        adminUsername: "browser_fixture", adminPassword: "Synthetic-only-browser-password",
        initialPeriodKey: "2026-12",
      }).expect(201);
    const browser = await browserType().launch();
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

it.skipIf(!playwrightPath)("keeps a draft through an expired session, and signs out across tabs, in a real browser", async () => {
  process.env.STATIC_WEB_DIR = webDist();
  process.env.CORS_ORIGINS = `http://127.0.0.1:${PORT}`;
  const ctx = await createTestApp({ listenPort: PORT });
  try {
    const password = "Synthetic-only-browser-password";
    await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Chromium fixture", adminDisplayName: "Synthetic Browser Owner",
        adminUsername: "browser_fixture", adminPassword: password, initialPeriodKey: "2026-12",
      }).expect(201);
    const browser = await browserType().launch();
    try {
      const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
      const page = await context.newPage();
      const failures: string[] = [];
      page.on("pageerror", (error: Error) => failures.push(error.name));
      const url = await ctx.app.getUrl();
      const signIn = async () => {
        await page.getByLabel(/^(Passord|Password)$/).fill(password);
        await page.getByRole("button", { name: /^(Logg inn|Sign in)$/ }).click();
      };
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      await page.goto(url);
      await page.getByLabel(/Brukernavn eller e-post|Username or email/).fill("browser_fixture");
      await signIn();
      await page.getByRole("heading", { name: /^(Oversikt|Overview), Synthetic/ }).waitFor();

      await page.goto(url + "/#/expenses/list");
      await page.getByRole("button", { name: /^(Ny utgift|New expense)$/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(/^(Navn|Name)$/).fill("Draft across sign-in");
      await dialog.getByLabel(/^(Endelig beløp|Final amount)$/).fill("123");
      await ctx.prisma.session.updateMany({ data: { revokedAt: new Date() } });
      await dialog.getByRole("button", { name: /^(Lagre|Save)$/ }).click();
      await page.getByText(/Økten er utløpt|Your session has expired/).waitFor();
      expect(await page.getByRole("dialog").count()).toBe(0);
      expect(await fits()).toBe(true);
      const storage = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
      expect(await storage()).not.toContain("Draft across sign-in");
      await signIn();
      await dialog.getByLabel(/^(Navn|Name)$/).waitFor();
      expect(await dialog.getByLabel(/^(Navn|Name)$/).inputValue()).toBe("Draft across sign-in");
      expect(await ctx.prisma.expense.count({ where: { name: "Draft across sign-in" } })).toBe(0);
      await dialog.getByRole("button", { name: /^(Lagre|Save)$/ }).click();
      await expect.poll(() => ctx.prisma.expense.count({ where: { name: "Draft across sign-in" } }), { timeout: 5000 }).toBe(1);

      await page.goto(url + "/#/settings/system");
      await page.getByRole("button", { name: /^(Slå av kryptering|Turn off encryption)$/ }).click();
      expect(await fits()).toBe(true);
      await page.getByRole("checkbox", { name: /ukrypterte|unencrypted/ }).check();
      await page.getByRole("button", { name: /^(Bekreft: slå av|Confirm: turn off)$/ }).click();
      await page.getByRole("button", { name: /^(Slå på kryptering|Turn on encryption)$/ }).click();
      await page.getByRole("button", { name: /^(Slå av kryptering|Turn off encryption)$/ }).waitFor();
      expect(await fits()).toBe(true);

      // A second tab signs out; the first one drops what it was holding.
      await page.goto(url + "/#/expenses/list");
      await page.getByRole("button", { name: /^(Ny utgift|New expense)$/ }).click();
      await dialog.getByLabel(/^(Navn|Name)$/).fill("Draft to be dropped");
      const other = await context.newPage();
      await other.goto(url);
      await other.getByRole("heading", { name: /^(Oversikt|Overview), Synthetic/ }).waitFor();
      await other.evaluate(() => localStorage.setItem("kost.session-change", `signed-out:${Date.now()}`));
      await page.getByRole("heading", { name: /^(Logg inn|Sign in)$/ }).waitFor();
      expect(await page.getByRole("dialog").count()).toBe(0);
      expect(failures).toEqual([]);
    } finally {
      await browser.close();
    }
  } finally {
    await ctx.cleanup();
    delete process.env.STATIC_WEB_DIR;
    delete process.env.CORS_ORIGINS;
  }
}, 90000);

it.skipIf(!playwrightPath)("offers a new build to two tabs without taking a draft, and keeps the sign-in", async () => {
  // A private copy of the built app, so a "deployment" can change it.
  const served = mkdtempSync(join(tmpdir(), "kost-web-build-"));
  cpSync(webDist(), served, { recursive: true });
  process.env.STATIC_WEB_DIR = served;
  process.env.CORS_ORIGINS = `http://127.0.0.1:${PORT}`;
  const ctx = await createTestApp({ listenPort: PORT });
  try {
    const password = "Synthetic-only-browser-password";
    const owner = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
      .set(await issueTestSetupHeaders(ctx)).send({
        householdName: "Chromium fixture", adminDisplayName: "Synthetic Browser Owner",
        adminUsername: "browser_fixture", adminPassword: password, initialPeriodKey: "2026-12",
      }).expect(201);
    // A preference that differs from the default, to see that updates leave it alone.
    await request(ctx.app.getHttpServer()).patch("/api/v1/me/preferences")
      .set("Authorization", `Bearer ${owner.body.accessToken}`).send({ theme: "dark" }).expect(200);
    const browser = await browserType().launch();
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const dirty = await context.newPage();
      const url = await ctx.app.getUrl();
      const overview = (page: typeof dirty) => page.getByRole("heading", { name: /^(Oversikt|Overview), Synthetic/ }).waitFor();
      const notice = (page: typeof dirty) => page.getByText(/En ny versjon av brukerflaten|A new frontend build/);
      const build = (page: typeof dirty) => page.locator('meta[name="kost-build-id"]').getAttribute("content");
      await dirty.goto(url);
      await dirty.getByLabel(/Brukernavn eller e-post|Username or email/).fill("browser_fixture");
      await dirty.getByLabel(/^(Passord|Password)$/).fill(password);
      await dirty.getByRole("button", { name: /^(Logg inn|Sign in)$/ }).click();
      await overview(dirty);
      const installed = await build(dirty);
      const clean = await context.newPage();
      await clean.goto(url);
      await overview(clean);
      await dirty.goto(url + "/#/expenses/list");
      await dirty.getByRole("button", { name: /^(Ny utgift|New expense)$/ }).click();
      await dirty.getByRole("dialog").getByLabel(/^(Navn|Name)$/).fill("Draft during deployment");

      // Offline, a deployment goes unnoticed; reconnecting finds it.
      await context.setOffline(true);
      for (const file of ["build.json", "index.html"]) {
        writeFileSync(join(served, file), readFileSync(join(served, file), "utf8").split(installed!).join("synthetic-next-build"));
      }
      await dirty.evaluate(() => window.dispatchEvent(new Event("focus")));
      expect(await notice(dirty).count()).toBe(0);
      await context.setOffline(false);
      await clean.evaluate(() => window.dispatchEvent(new Event("focus")));
      await notice(clean).waitFor();
      await notice(dirty).waitFor();

      await dirty.getByRole("button", { name: /^(Oppdater nå|Update now)$/ }).click();
      await dirty.getByText(/Lukk åpne skjemaer|Close open forms/).waitFor();
      expect(await dirty.getByRole("dialog").getByLabel(/^(Navn|Name)$/).inputValue()).toBe("Draft during deployment");
      expect(await build(dirty)).toBe(installed);

      // The reload itself fails: the next attempt loads the new build, still signed in.
      let failed = 0;
      await clean.route((target: URL) => target.pathname === "/", (route: { abort: () => Promise<void>; continue: () => Promise<void> }) =>
        failed++ === 0 ? route.abort() : route.continue());
      await clean.getByRole("button", { name: /^(Oppdater nå|Update now)$/ }).click();
      await expect.poll(() => failed, { timeout: 10000 }).toBe(1);
      await clean.waitForLoadState("load").catch(() => undefined);
      await clean.goto(url);
      await expect.poll(() => build(clean), { timeout: 10000 }).toBe("synthetic-next-build");
      // Still signed in, and nothing further to offer.
      await overview(clean);
      expect(await notice(clean).count()).toBe(0);
      expect(await dirty.getByRole("dialog").getByLabel(/^(Navn|Name)$/).inputValue()).toBe("Draft during deployment");

      // Rolled back to the earlier build: offered like any other, and the sign-in stays.
      for (const file of ["build.json", "index.html"]) {
        writeFileSync(join(served, file), readFileSync(join(served, file), "utf8").split("synthetic-next-build").join(installed!));
      }
      await clean.evaluate(() => window.dispatchEvent(new Event("focus")));
      await notice(clean).waitFor();
      await clean.getByRole("button", { name: /^(Oppdater nå|Update now)$/ }).click();
      await expect.poll(() => build(clean), { timeout: 10000 }).toBe(installed);
      await overview(clean);
      await expect.poll(() => clean.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    } finally {
      await browser.close();
    }
  } finally {
    await ctx.cleanup();
    rmSync(served, { recursive: true, force: true });
    delete process.env.STATIC_WEB_DIR;
    delete process.env.CORS_ORIGINS;
  }
}, 90000);

it.skipIf(!playwrightPath)("says so and offers a reload when the entry script of a build is gone", async () => {
  const app = await startServedApp();
  const browser = await browserType().launch();
  try {
    const page = await (await browser.newContext()).newPage();
    let gone = true;
    await page.route(/\/assets\/index-[^/]+\.js$/, (route: { fulfill: (r: object) => Promise<void>; continue: () => Promise<void> }) =>
      gone ? route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" }) : route.continue());
    await page.goto(app.url);
    await page.getByRole("alert").filter({ hasText: /Kost kunne ikke laste|Kost could not load/ }).waitFor();
    gone = false;
    await page.getByRole("button", { name: /^(Last inn på nytt|Reload)$/ }).click();
    await page.getByRole("button", { name: /^(Logg inn|Sign in)$/ }).waitFor();
  } finally {
    await browser.close();
    await app.stop();
  }
}, 90_000);

it.skipIf(!playwrightPath)("shows the page asked for while the first screen is being drawn", async () => {
  const app = await startServedApp();
  const browser = await browserType().launch();
  try {
    const page = await (await browser.newContext()).newPage();
    await signIn(page, app.url);
    // The address changes the moment the overview is in the document, which is before the app
    // listens for addresses. A person or a fast test can do the same, but not every time.
    await page.addInitScript(() => {
      const drawn = new MutationObserver(() => {
        if (!document.querySelector(".page-content")) return;
        drawn.disconnect();
        location.hash = "#/profile";
      });
      drawn.observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await page.locator(".profile-accent-swatches button").first().waitFor({ timeout: 10_000 });
    expect(new URL(page.url()).hash).toBe("#/profile");
  } finally {
    await browser.close();
    await app.stop();
  }
}, 90_000);
