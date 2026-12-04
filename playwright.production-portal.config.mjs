import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/production-portal",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  outputDir: "./.vite/production-portal-results",
  use: {
    baseURL: "http://127.0.0.1:5191",
    browserName: "chromium",
    channel: process.env.ENTERFLOW_PRODUCTION_TEST_CHANNEL,
    screenshot: "only-on-failure"
  },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 5191",
    url: "http://127.0.0.1:5191",
    reuseExistingServer: false
  }
});
