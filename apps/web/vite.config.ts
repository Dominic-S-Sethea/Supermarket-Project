import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiProxyTarget = process.env.VITE_API_PROXY_TARGET || "http://127.0.0.1:4000";

export default defineConfig(({ command }) => ({
  plugins: [react()],
  ...(command === "serve"
    ? {
        resolve: {
          alias: [
            {
              find: /^@supermarket\/shared$/,
              replacement: path.resolve(__dirname, "../../packages/shared/src/index.ts"),
            },
            {
              find: /^@supermarket\/shared\/(.*)$/,
              replacement: path.resolve(__dirname, "../../packages/shared/src/$1.ts"),
            },
          ],
        },
      }
    : {}),
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: true,
      },
    },
  },
}));
