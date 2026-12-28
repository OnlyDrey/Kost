// @vitest-environment node
import { resolve } from "node:path";
import { isFileServingAllowed, resolveConfig } from "vite";
import { describe, expect, it } from "vitest";

const app = resolve(__dirname, "../../..").replace(/\\/g, "/");

describe("development server", async () => {
  const config = await resolveConfig({ configFile: `${app}/apps/web/vite.config.ts`, root: `${app}/apps/web`, logLevel: "silent" }, "serve");

  it("listens on this machine only", () => {
    expect(config.server.host).toBe("127.0.0.1");
    expect(config.preview.host).toBe("127.0.0.1");
  });

  it.each([
    "apps/api/data/kost.db", "apps/api/data/kost.db-wal", "apps/api/data/backups/upgrade-1/config/api.env",
    "apps/api/data/backups/upgrade-1/manifest.json", "apps/api/data/uploads/avatar.png", "apps/api/.env",
    "apps/api/src/main.ts", "apps/web/.env.local", "package.json", "../.git/config", "../.kost-runtime/state.json",
    "../private/report.md", "apps/web/copy.db", "packages/domain/data/export.json",
  ])("does not serve %s", (file) => {
    for (const suffix of ["", "?raw", "?import&raw", "?url"]) {
      expect(isFileServingAllowed(config, `/@fs/${resolve(app, file).replace(/\\/g, "/")}${suffix}`)).toBe(false);
    }
  });

  it("still serves the web app's own source and packages", () => {
    for (const file of ["apps/web/src/main.tsx", "packages/ui/src/index.tsx", "node_modules/vite/package.json"]) {
      expect(isFileServingAllowed(config, `/@fs/${app}/${file}`)).toBe(true);
    }
  });
});
