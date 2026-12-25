import { defineConfig } from "@playwright/test";
export default defineConfig({
  timeout: 90000,
  testMatch: "**/*.spec.ts",
  expect: { timeout: 10000 },
  use: {
    actionTimeout: 10000,
    baseURL: "http://127.0.0.1:8787",
    channel: process.env.CHROME_CHANNEL || undefined,
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run test:serve",
    url: "http://127.0.0.1:8787/api/me",
    reuseExistingServer: false,
    timeout: 120000,
  },
});
