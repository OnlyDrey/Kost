import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

const apiTarget =
  process.env.KOST_API_PROXY_TARGET ||
  `http://127.0.0.1:${process.env.KOST_API_PORT || "3001"}`;

const externalDomain = process.env.KOST_EXTERNAL_DOMAIN?.trim();

export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    port: 5173,
    allowedHosts: externalDomain ? [externalDomain] : undefined,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: false,
        xfwd: true,
      },
    },
  },
  preview: {
    port: 5173,
    allowedHosts: externalDomain ? [externalDomain] : undefined,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: false,
        xfwd: true,
      },
    },
  },
});
