/**
 * Desktop News Flow. Market and news APIs are fixture-backed so /news and chart
 * navigation stay deterministic without live RSS or exchange access.
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const FIX = path.join(import.meta.dirname, "fixtures");
const fixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");
const NEWS = fixture("news-flow.json");
const KLINES = fixture("klines-btcusdt-30.json");
const ARTIFACTS = "/opt/cursor/artifacts";

async function stubNewsApis(page: Page) {
  await page.route("**/api/news**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: NEWS }));
  await page.route("**/api/klines**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: KLINES }));
  await page.route("**/api/markets**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("markets-binance-tradfi.json") }));
  await page.route("**/api/key-levels**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("key-levels-btcusdt.json") }));
  await page.route("**/api/liq-heatmap**", (route) => route.fulfill({ status: 204, body: "" }));
  await page.route("**/api/derivatives**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ openInterestValue: 1, openInterestAmount: 1, fundingRate: 0.0001, markPrice: 100, indexPrice: 100, nextFundingTimestamp: Date.now() + 3600_000, exchange: "bybit", updatedAt: Date.now() }) }));
  await page.route("**/api/cvd**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ perp: { available: false }, spot: { available: false }, comparison: { available: false } }) }));
  await page.route("**/api/options-oi**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ expiries: [], selected: null }) }));
}

test.describe("desktop news flow", () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubNewsApis(page);
  });

  test("workspace header links to /news and /news renders the standalone feed", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "News", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "News", exact: true }).click();
    await expect(page).toHaveURL(/\/news$/);
    await expect(page.getByRole("link", { name: "← Chart" })).toBeVisible();
    await expect(page.getByRole("list", { name: "News stream" }).locator("li")).toHaveCount(4);
    await expect(page.getByText("Bitcoin ETF inflows hit a record as BTC rallies")).toBeVisible();
    await expect(page.getByText("8-K - NVIDIA CORP (0001045810) (Filer)")).toBeVisible();
    await expect(page.getByRole("complementary", { name: "News alerts" })).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS, "news-flow-desktop.png"), fullPage: true });
  });

  test("filters, keyword alerts, and crypto ticker navigation work", async ({ page }) => {
    await page.goto("/news");
    await expect(page.getByText("Bitcoin ETF inflows hit a record as BTC rallies")).toBeVisible();

    await page.getByRole("button", { name: "US Equities", exact: true }).click();
    await expect(page.getByText("8-K - NVIDIA CORP (0001045810) (Filer)")).toBeVisible();
    await expect(page.getByText("Bitcoin ETF inflows hit a record as BTC rallies")).toHaveCount(0);

    await page.getByRole("button", { name: "All", exact: true }).click();
    await page.getByRole("button", { name: "CoinDesk", exact: true }).click();
    await expect(page.getByRole("list", { name: "News stream" }).locator("li")).toHaveCount(1);

    await page.getByRole("button", { name: "CoinDesk", exact: true }).click();
    await page.getByLabel("Search headlines").fill("Tesla");
    await expect(page.getByText("Tesla shares rise after delivery report")).toBeVisible();
    await expect(page.getByRole("list", { name: "News stream" }).locator("li")).toHaveCount(1);

    await page.getByLabel("Search headlines").fill("");
    await page.getByLabel("Alert value").fill("ETF");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.locator('.news-row[data-alerted="true"]')).toContainText("Bitcoin ETF inflows");
    await expect(page.getByLabel("Triggered alerts")).toContainText("ETF");
    await page.getByRole("button", { name: "Crypto", exact: true }).click();
    await expect(page.getByRole("list", { name: "News stream" }).locator("li")).toHaveCount(2);
    await expect(page.locator('.news-row[data-alerted="true"]')).toContainText("Bitcoin ETF inflows");
    await page.screenshot({ path: path.join(ARTIFACTS, "news-flow-filtered-alert.png"), fullPage: true });
    await page.getByRole("button", { name: "All", exact: true }).click();

    await page.getByRole("list", { name: "News stream" }).getByRole("link", { name: "ETH", exact: true }).click();
    await expect(page).toHaveURL(/\/\?symbol=ETHUSDT/);
    await expect(page.locator('[data-panel-id="chart"]')).toBeVisible();
    await expect(page.locator(".market-switcher").getByText("ETH / USDT")).toBeVisible();
  });
});
