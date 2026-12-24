/**
 * Unified workspace GEX add-on. /gex redirects onto `/` with the add-on enabled.
 * GEX, candle, and snapshot APIs are fixture-backed.
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const FIX = path.join(import.meta.dirname, "fixtures");
const fixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");
const ARTIFACTS = "/opt/cursor/artifacts";

async function stubApis(page: Page) {
  await page.route("**/api/klines**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("klines-btcusdt-30.json") }));
  await page.route("**/api/markets**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("markets-binance-tradfi.json") }));
  await page.route("**/api/key-levels**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("key-levels-btcusdt.json") }));
  await page.route("**/api/liq-heatmap**", (route) => route.fulfill({ status: 204, body: "" }));
  await page.route("**/api/derivatives**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ openInterestValue: 1, openInterestAmount: 1, fundingRate: 0.0001, markPrice: 100, indexPrice: 100, nextFundingTimestamp: Date.now() + 3600_000, exchange: "bybit", updatedAt: Date.now() }) }));
  await page.route("**/api/cvd**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ perp: { available: false }, spot: { available: false }, comparison: { available: false } }) }));
  await page.route("**/api/options-oi**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ expiries: [], selected: null }) }));
  await page.route("**/api/gex/snapshots**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("id") === "101") {
      return route.fulfill({ status: 200, contentType: "application/json", body: fixture("gex-snapshot-101.json") });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: fixture("gex-snapshots.json") });
  });
  await page.route("**/api/gex/candles**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("gex-candles-spx.json") }));
  await page.route("**/api/gex**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/snapshots") || url.pathname.includes("/candles")) return route.fallback();
    const symbol = (url.searchParams.get("symbol") || "SPX").toUpperCase();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: symbol === "SPY" ? fixture("gex-spy.json") : fixture("gex-spx.json"),
    });
  });
}

test.describe("unified GEX add-on on the main chart", () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubApis(page);
  });

  test("/gex redirects to the shared chart with the GEX add-on enabled", async ({ page }) => {
    await page.goto("/gex?symbol=SPX");
    await expect(page).toHaveURL(/\/(\?.*)?$/);
    await expect(page.locator("[data-main-gex-panel='true']")).toBeVisible();
    await expect(page.locator(".topbar a[href='/gex']")).toHaveCount(0);
    await expect(page.locator("[data-gex-empty='true']")).toHaveText("No GEX data for BTC/USDT");
  });

  test("dragging the vertical resizer changes the attached GEX panel width", async ({ page }) => {
    await page.goto("/?gex=1&symbol=SPX");
    const panel = page.locator("[data-main-gex-panel='true']");
    await expect(panel).toBeVisible();
    const before = await panel.boundingBox();
    const resizer = page.locator("[data-gex-resizer='true']");
    const box = await resizer.boundingBox();
    expect(box).toBeTruthy();
    await page.mouse.move((box?.x ?? 0) + 4, (box?.y ?? 0) + 40);
    await page.mouse.down();
    await page.mouse.move((box?.x ?? 0) - 160, (box?.y ?? 0) + 40, { steps: 8 });
    await page.mouse.up();
    const after = await panel.boundingBox();
    expect((after?.width ?? 0) > (before?.width ?? 0) + 40).toBeTruthy();
    await page.getByRole("tab", { name: "Expiry" }).click();
    await expect(page.getByText("% of gross gamma expiring in front expiry")).toBeVisible();
    await page.getByRole("tab", { name: "Curve" }).click();
    await expect(page.locator("[data-gex-chart='curve']")).toBeVisible();
  });

  test("GEX panel omits Snapshots controls and keeps the snapshots API unused by the UI", async ({ page }) => {
    await page.goto("/?gex=1&symbol=SPX");
    const panel = page.locator("[data-main-gex-panel='true']");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("tab", { name: "Snapshots" })).toHaveCount(0);
    await expect(panel.locator("[data-gex-snapshots='true']")).toHaveCount(0);
    await expect(panel.getByText("Live (15m delayed)")).toHaveCount(0);
    await expect(panel.getByRole("tab", { name: "Ladder" })).toBeVisible();
    await expect(panel.getByRole("tab", { name: "Strikes" })).toBeVisible();
    await expect(panel.getByRole("tab", { name: "Expiry" })).toBeVisible();
    await expect(panel.getByRole("tab", { name: "Curve" })).toBeVisible();
  });
});
