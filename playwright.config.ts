import fs from "node:fs";
import { defineConfig } from "@playwright/test";

const systemChrome = "/usr/bin/google-chrome";
const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (fs.existsSync(systemChrome) ? systemChrome : undefined);

const e2eNodeEnv = process.env.E2E_NODE_ENV ?? "production";
const e2eAuthSecret =
  process.env.AUTH_SECRET || "e2e-test-auth-secret-minimum-thirty-two-characters-long";
const e2eApiPort = process.env.E2E_API_PORT || "4000";
const e2eWebPort = process.env.E2E_WEB_PORT || "5173";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: {
    timeout: 12_000,
  },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${e2eWebPort}`,
    trace: "on-first-retry",
    headless: true,
    launchOptions: executablePath ? { executablePath } : undefined,
  },
  webServer: [
    {
      command: "node apps/api/dist/server.js",
      url: `http://127.0.0.1:${e2eApiPort}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        ...process.env,
        NODE_ENV: e2eNodeEnv,
        DATABASE_URL:
          process.env.DATABASE_URL ||
          "postgres://supermarket:supermarket_dev_password@127.0.0.1:5433/supermarket_os",
        AUTH_SECRET: e2eAuthSecret,
        FISCAL_SIGNING_SECRET:
          process.env.FISCAL_SIGNING_SECRET || "e2e-test-fiscal-signing-secret-32chars-min",
        COOKIE_SECURE: process.env.E2E_COOKIE_SECURE ?? "false",
        GEMINI_API_KEY: "",
        PAYMENT_WEBHOOK_SECRET:
          process.env.PAYMENT_WEBHOOK_SECRET || "e2e-test-payment-webhook-secret-32chars",
        ENABLE_SANDBOX_PAYMENT_SIMULATION:
          process.env.E2E_ENABLE_SANDBOX_SIMULATION ?? "true",
        ALLOW_PROD_SANDBOX_SIMULATION: "true",
        ENABLE_OPENAPI_DOCS: "true",
        PORT: e2eApiPort,
        HOST: "127.0.0.1",
        CORS_ORIGINS: `http://localhost:${e2eWebPort},http://127.0.0.1:${e2eWebPort}`,
      },
    },
    {
      command: `pnpm --filter @supermarket/web preview --host 127.0.0.1 --port ${e2eWebPort}`,
      url: `http://127.0.0.1:${e2eWebPort}`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        ...process.env,
        VITE_API_PROXY_TARGET: `http://127.0.0.1:${e2eApiPort}`,
      },
    },
  ],
});
