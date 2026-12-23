import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./pwa",
  timeout: 90000,
  expect: { timeout: 20000 },
  use: {
    ...devices["iPhone 13"],
    reducedMotion: "reduce",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  reporter: "list",
});
