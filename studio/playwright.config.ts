import { defineConfig, devices } from "@playwright/test";

/**
 * Mobile touch e2e. Real touch input only (CDP Input.dispatchTouchEvent) on an iPhone 15 Pro emulation.
 * Target: E2E_BASE_URL (for example production). Without it, the production build is served locally (`vinext start`, run `npm run build` first).
 * E2E_CHROME_PATH points at a system Chrome when the bundled Chromium is not installed.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100";
const chromePath = process.env.E2E_CHROME_PATH;

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: "./e2e/.results",
  use: {
    ...devices["iPhone 15 Pro"],
    // CDP touch events need Chromium; the emulated device is still an iPhone 15 Pro.
    browserName: "chromium",
    defaultBrowserType: "chromium",
    baseURL,
    locale: "en-US",
    hasTouch: true,
    isMobile: true,
    launchOptions: { ...(chromePath ? { executablePath: chromePath } : {}), args: ["--no-sandbox"] },
  },
  projects: [
    { name: "iphone-15-pro-touch", testMatch: /mobile-.*\.spec\.ts/ },
    {
      name: "desktop-chrome",
      testMatch: /desktop-.*\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        browserName: "chromium",
        defaultBrowserType: "chromium",
        viewport: { width: 1440, height: 900 },
        hasTouch: false,
        isMobile: false,
      },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: "npx vinext start --port 3100", url: "http://127.0.0.1:3100/mobile", reuseExistingServer: true, timeout: 180_000 },
});
