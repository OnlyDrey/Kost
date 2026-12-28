import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MIN_API_CONTRACT, WEB_CONTRACT } from "./src/api/compatibility";

const apiTarget =
  process.env.KOST_API_PROXY_TARGET ||
  `http://127.0.0.1:${process.env.KOST_API_PORT || "3001"}`;

export default defineConfig(({ command }) => {
  const production = command === "build";
  const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
  let revision = process.env.KOST_BUILD_REVISION ?? "";
  if (production && !revision) {
    try { revision = execFileSync("git", ["rev-parse", "--short", "HEAD"], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim(); }
    catch { /* Git is absent in the container build context. */ }
  }
  const metadata = { version, buildId: production ? randomUUID() : "development",
    builtAt: new Date().toISOString(), revision: /^[a-f\d]{7,40}$/i.test(revision) ? revision.slice(0, 12) : null,
    apiPrefix: "/api/v1", webContract: WEB_CONTRACT, minimumApiContract: MIN_API_CONTRACT };
  // The development server hands out source files to anyone who can reach it. Keep it to the web
  // app and its packages, never the API folder, its settings or its data (see docs/deployment).
  const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));
  return {
  plugins: [react(), tailwind(), {
    name: "kost-build-metadata",
    transformIndexHtml() {
      return [{ tag: "meta", attrs: { name: "kost-build-id", content: metadata.buildId }, injectTo: "head" }];
    },
    configureServer(server) {
      server.middlewares.use("/build.json", (_, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(metadata));
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "build.json", source: JSON.stringify(metadata) });
    },
  }],
  server: {
    host: "127.0.0.1",
    port: 5173,
    fs: {
      strict: true,
      allow: [folder("./"), folder("../../packages"), folder("../../node_modules")],
      deny: [".env", ".env.*", "*.{crt,pem,key,db,sqlite,sqlite3,enc,log,kostbackup}", "*.db-*", "**/.git/**", "**/data/**", "**/backups/**", "**/uploads/**"],
    },
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: false,
        xfwd: true,
      },
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: false,
        xfwd: true,
      },
    },
  },
  };
});
