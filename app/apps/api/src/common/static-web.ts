import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import type express from "express";
import type { AppEnv } from "../config/env";

type StorageEnv = Pick<AppEnv, "DATA_DIR" | "BACKUP_DIR" | "UPLOAD_DIR" | "DATABASE_URL">;

// What a web build may contain. A file of any other kind means the folder is not a build.
const WEB_FILE = /\.(css|html|ico|jpe?g|js|json|map|png|svg|txt|webmanifest|webp|woff2?)$/i;

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === "" || (!path.startsWith(".." + sep) && path !== ".." && !isAbsolute(path));
}

/**
 * Lists every file of the web build by its URL path. Only these are ever served, so a request
 * can never reach another file, however the path is spelled. Throws when the folder is not a
 * plain web build: it must not hold data, links, hidden files or other kinds of file.
 */
export function listWebFiles(webDir: string, storage: StorageEnv): Map<string, string> {
  const root = resolve(webDir);
  if (!existsSync(resolve(root, "index.html"))) {
    throw new Error("STATIC_WEB_DIR has no index.html. Build the web app before starting Kost.");
  }
  const stored = [storage.DATA_DIR, storage.BACKUP_DIR, storage.UPLOAD_DIR].map((path) => resolve(path));
  // Prisma resolves a relative database path from the folder that holds the schema.
  if (storage.DATABASE_URL.startsWith("file:")) stored.push(resolve("prisma", storage.DATABASE_URL.slice(5).split("?")[0]!));
  if (stored.some((path) => contains(root, path) || contains(path, root))) {
    throw new Error("STATIC_WEB_DIR must be separate from the data, backup and upload folders.");
  }
  const files = new Map<string, string>();
  const walk = (dir: string, url: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = resolve(dir, entry.name);
      if (entry.isDirectory() && !entry.name.startsWith(".") && realpathSync(path) === resolve(realpathSync(dir), entry.name)) {
        walk(path, `${url}${entry.name}/`);
      } else if (entry.isFile() && !entry.name.startsWith(".") && WEB_FILE.test(entry.name)) {
        files.set(url + entry.name, path);
      } else {
        throw new Error(`STATIC_WEB_DIR holds something that is not part of a web build: ${url}${entry.name}`);
      }
    }
  };
  walk(root, "/");
  return files;
}

/** Serves the built web app: its own files, and its shell for the app's page addresses. */
export function serveWebApp(expressApp: express.Express, webDir: string, storage: StorageEnv): void {
  const root = resolve(webDir);
  const files = listWebFiles(root, storage);
  const indexHtml = resolve(root, "index.html");
  const html = readFileSync(indexHtml, "utf8").replace(/\r\n?/g, "\n");
  const scriptHashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs ?? ""))
    .map(([, , script]) => "'sha256-" + createHash("sha256").update(script ?? "").digest("base64") + "'");
  const pagePolicy = [
    "default-src 'self'", "script-src 'self' " + scriptHashes.join(" "),
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
    "font-src 'self' data:", "connect-src 'self'", "object-src 'none'",
    "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'",
  ].join("; ");

  expressApp.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    if ((req.method !== "GET" && req.method !== "HEAD") || req.path === "/api" || req.path.startsWith("/api/")) {
      next();
      return;
    }
    let path: string | null = null;
    try { path = decodeURIComponent(req.path); } catch { /* a malformed address names nothing */ }
    const file = path === null ? undefined : files.get(path);
    if (file && file !== indexHtml) {
      const name = basename(file);
      res.setHeader("Cache-Control", name === "build.json" ? "no-store"
        : path!.startsWith("/assets/") && /-[A-Za-z0-9_-]{8}\.[^.]+$/.test(name) ? "public, max-age=31536000, immutable"
        : "no-cache");
      res.sendFile(name, { root: resolve(file, ".."), cacheControl: false, dotfiles: "allow" }, (error) => { if (error) next(error); });
      return;
    }
    // Page addresses are plain words. Anything else is a missing file: never cache it, and
    // never answer it with the app shell.
    const page = file === indexHtml ||
      (path !== null && /^\/[\w/-]*$/.test(path) && !/\/\/|^\/assets(\/|$)/.test(path) && Boolean(req.accepts("html")));
    if (!page) {
      res.setHeader("Cache-Control", "no-store");
      res.status(404).type("text").send("Not found");
      return;
    }
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Content-Security-Policy", pagePolicy);
    res.sendFile("index.html", { root, cacheControl: false, dotfiles: "allow" }, (error) => { if (error) next(error); });
  });
}
