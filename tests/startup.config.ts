import { defineConfig } from "@playwright/test";
import base from "../playwright.config";

if (!base.webServer || Array.isArray(base.webServer))
  throw Error("Expected one test server");
export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: "startup.bench.ts",
  timeout: 180000,
  outputDir: "../test-results/startup",
  webServer: { ...base.webServer, cwd: process.cwd() },
});
