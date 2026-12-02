import { defineConfig, devices } from "@playwright/test";
import { join } from "node:path";
import { E2E_DIR, WEB } from "./env";

/**
 * Optional system Chrome/Chromium. Only applied to the `chromium` project: the
 * path is a Chromium binary, so passing it to Firefox/WebKit would break them.
 */
const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?.trim();

export default defineConfig({
  testDir: join(E2E_DIR, "tests"),
  // All API/storefront processes are shared and the flows mutate seeded stock,
  // so run files serially. Each test still starts from a fresh browser context.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { outputFolder: join(E2E_DIR, "playwright-report"), open: "never" }],
  ],
  outputDir: join(E2E_DIR, "test-results"),
  globalSetup: join(E2E_DIR, "global-setup.ts"),
  globalTeardown: join(E2E_DIR, "global-teardown.ts"),
  use: {
    // Base URLs are engine-independent and unchanged from the single-browser
    // setup; tests navigate to the absolute BD/US storefront URLs themselves.
    baseURL: WEB.bd,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(chromiumExecutable
          ? { launchOptions: { executablePath: chromiumExecutable } }
          : {}),
      },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
