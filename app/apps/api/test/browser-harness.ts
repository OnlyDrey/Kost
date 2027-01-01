/**
 * Shared setup for the browser tests. They run only when KOST_PLAYWRIGHT_PATH names
 * a Playwright installation, against the built web app and a disposable database.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import request from "supertest";
import { onTestFailed } from "vitest";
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

/** Query strings can carry one-time links, so they and bearer tokens never reach a report. */
export const withoutSecrets = (text: string) =>
  text.replace(/\?[^\s"')]*/g, "?…").replace(/Bearer\s+\S+/gi, "Bearer …").slice(0, 300);

/**
 * When the running test fails, its error also says where the page was, what it showed and what
 * went wrong in it, and names a screenshot. Request and response bodies, headers and typed values
 * are never included. Call it inside the test, once per page, and leave the page open on failure.
 */
export function explainFailure(page: Browsing, name: string) {
  const events: string[] = [];
  const note = (line: string) => { events.push(withoutSecrets(line)); if (events.length > 15) events.shift(); };
  const path = (url: string) => { try { return new URL(url).pathname; } catch { return "unknown address"; } };
  page.on("response", (res: Browsing) => { if (res.status() >= 400) note(`${res.status()} ${res.request().method()} ${path(res.url())}`); });
  page.on("requestfailed", (req: Browsing) => note(`no answer: ${req.method()} ${path(req.url())} (${req.failure()?.errorText ?? "unknown"})`));
  page.on("pageerror", (error: Error) => note(`page error: ${error.name}: ${error.message}`));
  page.on("console", (message: Browsing) => { if (message.type() === "error") note(`console: ${message.text()}`); });
  onTestFailed(async ({ task }) => {
    const folder = process.env.KOST_BROWSER_FAILURES ?? join(tmpdir(), "kost-browser-failures");
    const file = join(folder, `${browserName}-${name}.png`);
    const shown = await page.locator("h1").allTextContents().catch(() => []) as string[];
    const picture = await Promise.resolve().then(() => mkdirSync(folder, { recursive: true }))
      .then(() => page.screenshot({ path: file, timeout: 10_000 })).then(() => file, () => "could not be taken");
    const report = [
      `address: ${withoutSecrets(page.url())}`,
      `heading shown: ${shown.join(" | ") || "none"}`,
      `screenshot: ${picture}`,
      "failed requests and browser errors, oldest first:",
      ...(events.length ? events : ["none"]).map((line) => `  ${line}`),
    ].join("\n");
    const error = task.result?.errors?.[0];
    if (!error) return;
    error.message += `\n\n${report}`;
  });
}
