/**
 * Desktop Settings Features checklist and the optional right-attached GEX panel
 * on the main `/` workspace. Market and GEX APIs are fixture-backed.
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
  await page.route("**/api/gex/snapshots**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("gex-snapshots.json") }));
  await page.route("**/api/gex/candles**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("gex-candles-spx.json") }));
  await page.route("**/api/gex**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/snapshots") || url.pathname.includes("/candles")) return route.fallback();
    return route.fulfill({ status: 200, contentType: "application/json", body: fixture("gex-spx.json") });
  });
}

test.describe("desktop settings GEX attach", () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubApis(page);
  });

  test("Settings Features checklist attaches and hides the main GEX panel", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator('[data-panel-id="chart"]')).toBeVisible();
    await expect(page.locator("[data-main-gex-panel='true']")).toHaveCount(0);
    await page.locator("[data-settings-button='true']").click();
    await expect(page.locator("[data-settings-modal='true']")).toBeVisible();
    await expect(page.getByText("GEX (Gamma Exposure)")).toBeVisible();
    await expect(page.locator("[data-gex-kpi-panel='true']")).toHaveCount(0);
    let gexFetches = 0;
    const gexSymbols: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/gex") {
        gexFetches += 1;
        gexSymbols.push((url.searchParams.get("symbol") || "").toUpperCase());
      }
    });
    await page.getByLabel("GEX (Gamma Exposure)").check();
    await page.getByRole("button", { name: "Close settings", exact: true }).click();
    const panel = page.locator("[data-main-gex-panel='true']");
    await expect(panel).toBeVisible();
    await expect(page.locator("[data-gex-kpi-panel='true']")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "SPX" })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "SPY" })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "QQQ" })).toHaveCount(0);
    await expect(panel.getByLabel("GEX ticker")).toHaveCount(0);
    await expect(panel.locator("[data-gex-empty='true']")).toHaveText("No GEX data for BTC/USDT");
    await expect(panel.locator("[data-gex-net-pill='true']")).toHaveCount(0);
    await expect(panel.getByText("SPX")).toHaveCount(0);
    expect(gexFetches).toBe(0);
    expect(gexSymbols).not.toContain("SPX");
    await expect(page.locator("[data-gex-chart='net']")).toHaveCount(0);
    const chart = await page.locator('[data-panel-id="chart"] .chart-stage').boundingBox();
    const attached = await panel.boundingBox();
    expect(chart && attached).toBeTruthy();
    expect(Math.abs((chart?.height ?? 0) - (attached?.height ?? 0))).toBeLessThan(24);
    await page.screenshot({ path: path.join(ARTIFACTS, "gex-main-empty-crypto.png") });

    const canvas = page.locator('[data-panel-id="chart"] .chart-canvas');
    await canvas.hover();
    await page.mouse.wheel(0, -240);
    const readRange = () => canvas.evaluate((node) => `${(node as HTMLElement).dataset.logicalFrom}|${(node as HTMLElement).dataset.logicalTo}`);
    await expect.poll(readRange).not.toBe("");
    await expect.poll(async () => {
      const first = await readRange();
      await page.waitForTimeout(80);
      const second = await readRange();
      return first === second ? first : "";
    }).not.toBe("");
    const rangeBefore = await readRange();

    const before = attached?.width ?? 0;
    const resizer = page.locator("[data-gex-resizer='true']");
    const box = await resizer.boundingBox();
    await page.mouse.move((box?.x ?? 0) + 4, (box?.y ?? 0) + 40);
    await page.mouse.down();
    await page.mouse.move((box?.x ?? 0) - 80, (box?.y ?? 0) + 40, { steps: 6 });
    await page.mouse.up();
    const after = await panel.boundingBox();
    expect((after?.width ?? 0) > before + 20).toBeTruthy();
    await expect.poll(readRange).toBe(rangeBefore);
    await page.locator("[data-settings-button='true']").click();
    await expect(page.locator("[data-settings-modal='true']")).toBeVisible();
    await page.getByLabel("GEX (Gamma Exposure)").uncheck();
    await expect(page.locator("[data-main-gex-panel='true']")).toHaveCount(0);
    await expect(page.locator("[data-gex-kpi-panel='true']")).toHaveCount(0);
    await expect(page.locator('[data-panel-id="chart"] .tv-lightweight-charts')).toBeVisible();
    await expect.poll(readRange).toBe(rangeBefore);
  });

  test("supported TradFi chart symbol loads that ticker's GEX", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator('[data-panel-id="chart"]')).toBeVisible();
    await page.locator("[data-settings-button='true']").click();
    await page.getByLabel("GEX (Gamma Exposure)").check();
    await page.getByRole("button", { name: "Close settings", exact: true }).click();
    await expect(page.locator("[data-gex-empty='true']")).toHaveText("No GEX data for BTC/USDT");
    const gexSymbols: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/gex") gexSymbols.push((url.searchParams.get("symbol") || "").toUpperCase());
    });
    await page.getByRole("button", { name: "Search symbols (Cmd/Ctrl+K)" }).first().click();
    await page.getByRole("textbox", { name: "Search symbols" }).fill("TSLAUSDT");
    await page.getByText("TSLAUSDT").first().click();
    const panel = page.locator("[data-main-gex-panel='true']");
    await expect(panel.locator("[data-gex-empty='true']")).toHaveCount(0);
    await expect(panel.locator("[data-gex-net-pill='true']")).toContainText("+$1.99B");
    await expect(panel.locator("[data-gex-net-pill='true']")).not.toContainText("γ");
    await expect(panel.getByRole("button", { name: "SPX" })).toHaveCount(0);
    await expect(panel.getByLabel("GEX ticker")).toHaveCount(0);
    expect(gexSymbols).toContain("TSLA");
    expect(gexSymbols).not.toContain("SPX");
  });
});
