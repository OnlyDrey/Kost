/**
 * Shared setup for the browser tests. They run only when KOST_PLAYWRIGHT_PATH names
 * a Playwright installation, against the built web app and a disposable database.
 */
import { createRequire } from "node:module";
import { resolve } from "node:path";
import request from "supertest";
import { createTestApp, issueTestSetupHeaders, type TestContext } from "./test-app";

export const playwrightPath = process.env.KOST_PLAYWRIGHT_PATH;
export const browserName = process.env.KOST_BROWSER === "webkit" ? "webkit" : "chromium";
export const webDist = () => resolve(process.env.KOST_WEB_DIST ?? "../web/dist");
/** Another port lets two browsers be tested side by side. */
export const PORT = Number(process.env.KOST_BROWSER_PORT ?? 3009);
export const PASSWORD = "Synthetic-only-browser-password";
export const USERNAME = "browser_fixture";

// The Playwright types are not a dependency of this package.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Browsing = any;

export const browserType = (): Browsing => createRequire(resolve("package.json"))(playwrightPath!)[browserName];

/** The API serving the built web app, with one synthetic household set up. */
export async function startServedApp(staticDir = webDist()) {
  process.env.STATIC_WEB_DIR = staticDir;
  process.env.CORS_ORIGINS = `http://127.0.0.1:${PORT}`;
  const ctx: TestContext = await createTestApp({ listenPort: PORT });
  const init = await request(ctx.app.getHttpServer()).post("/api/v1/setup/initialize")
    .set(await issueTestSetupHeaders(ctx)).send({
      householdName: "Browser fixture", adminDisplayName: "Synthetic Browser Owner",
      adminUsername: USERNAME, adminPassword: PASSWORD, initialPeriodKey: "2026-12",
    }).expect(201);
  return {
    ctx,
    url: await ctx.app.getUrl(),
    token: init.body.accessToken as string,
    participantId: init.body.user.participantId as string,
    groupId: init.body.sharedGroupId as string,
    stop: async () => {
      await ctx.cleanup();
      delete process.env.STATIC_WEB_DIR;
      delete process.env.CORS_ORIGINS;
    },
  };
}

export async function signIn(page: Browsing, url: string) {
  await page.goto(url);
  await page.getByLabel(/Brukernavn eller e-post|Username or email/).fill(USERNAME);
  await page.getByLabel(/^(Passord|Password)$/).fill(PASSWORD);
  await page.getByRole("button", { name: /^(Logg inn|Sign in)$/ }).click();
  await page.getByRole("heading", { name: /^(Oversikt|Overview), Synthetic/ }).waitFor();
}
