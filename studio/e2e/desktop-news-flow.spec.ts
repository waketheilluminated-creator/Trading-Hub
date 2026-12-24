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

async function openNews(page: Page) {
  await page.goto("/news");
  await expect(page.getByRole("list", { name: "News stream" }).locator("[data-news-row]")).toHaveCount(4);
}

test.describe("desktop news flow", () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubNewsApis(page);
  });

  test("workspace header links to /news and the 60/40 split selects the first story", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "News", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "News", exact: true }).click();
    await expect(page).toHaveURL(/\/news$/);
    await expect(page.getByRole("link", { name: "← Chart" })).toBeVisible();
    await expect(page.getByRole("list", { name: "News stream" }).locator("[data-news-row]")).toHaveCount(4);
    await expect(page.locator("[data-news-row][data-selected='true']")).toContainText("Bitcoin ETF inflows hit a record as BTC rallies");
    const detail = page.getByRole("complementary", { name: "Story detail" });
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("heading", { name: "Bitcoin ETF inflows hit a record as BTC rallies" })).toBeVisible();
    await expect(detail.getByRole("link", { name: "Read on CoinDesk" })).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS, "news-flow-tv-split.png") });
  });

  test("row click updates detail, close switches to table view, and a table row reopens detail", async ({ page }) => {
    await openNews(page);
    await page.getByRole("list", { name: "News stream" }).getByText("Ethereum staking queue jumps after upgrade").click();
    await expect(page).toHaveURL(/\/news$/);
    await expect(page.locator("[data-news-row][data-selected='true']")).toContainText("Ethereum staking queue jumps after upgrade");
    await expect(page.getByRole("complementary", { name: "Story detail" }).getByRole("heading", { name: "Ethereum staking queue jumps after upgrade" })).toBeVisible();

    await page.getByRole("button", { name: "Close story detail" }).click();
    await expect(page.getByRole("complementary", { name: "Story detail" })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "Time" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Instrument" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Headline" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Provider" })).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS, "news-flow-tv-table.png") });

    await page.getByRole("list", { name: "News stream" }).getByText("8-K - NVIDIA CORP (0001045810) (Filer)").click();
    await expect(page.getByRole("complementary", { name: "Story detail" }).getByRole("heading", { name: "8-K - NVIDIA CORP (0001045810) (Filer)" })).toBeVisible();
  });

  test("filter popovers, alerts, and crypto symbol chips keep the feed interactive", async ({ page }) => {
    await openNews(page);

    await page.getByRole("button", { name: "Instrument" }).click();
    await expect(page.getByRole("dialog", { name: "Instrument" })).toBeVisible();
    await page.getByRole("dialog", { name: "Instrument" }).getByRole("button", { name: "ETH", exact: true }).click();
    await expect(page.getByRole("button", { name: "ETH ×" })).toBeVisible();
    await expect(page.getByRole("list", { name: "News stream" }).locator("[data-news-row]")).toHaveCount(1);
    await page.getByRole("button", { name: "ETH ×" }).click();

    await page.getByRole("button", { name: "Add filter" }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
    await page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: "Market" }).click();
    await page.getByRole("dialog", { name: "Market" }).getByRole("checkbox", { name: "Crypto" }).check();
    await expect(page.getByRole("button", { name: "Crypto ×" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Crypto", exact: true })).toBeVisible();
    await expect(page.getByRole("list", { name: "News stream" }).locator("[data-news-row]")).toHaveCount(2);
    await expect(page.getByText("8-K - NVIDIA CORP (0001045810) (Filer)")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Add filter" }).click();
    await page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: "Provider" }).click();
    await page.getByRole("dialog", { name: "Provider" }).getByRole("checkbox", { name: "CoinDesk" }).check();
    await expect(page.getByRole("list", { name: "News stream" }).locator("[data-news-row]")).toHaveCount(1);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Crypto ×" }).click();
    await page.getByRole("button", { name: "CoinDesk ×" }).click();
    await page.getByLabel("Search headlines").fill("Tesla");
    await expect(page.getByRole("list", { name: "News stream" }).locator("[data-news-row]")).toHaveCount(1);
    await expect(page.getByRole("list", { name: "News stream" }).getByText("Tesla shares rise after delivery report")).toBeVisible();
    await page.getByLabel("Search headlines").fill("");

    await page.getByRole("button", { name: "Alerts" }).click();
    await expect(page.getByRole("dialog", { name: "Alerts" })).toBeVisible();
    await page.getByLabel("Alert value").fill("ETF");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.locator("[data-news-row][data-alerted='true']")).toContainText("Bitcoin ETF inflows");
    await expect(page.getByLabel("Triggered alerts")).toContainText("ETF");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Add filter" }).click();
    await page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: "Market" }).click();
    await page.getByRole("dialog", { name: "Market" }).getByRole("checkbox", { name: "Crypto" }).check();
    await expect(page.getByRole("button", { name: "Crypto ×" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Alerts" }).click();
    await page.screenshot({ path: path.join(ARTIFACTS, "news-flow-tv-filter-alerts.png") });
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Crypto ×" }).click();
    await page.getByRole("list", { name: "News stream" }).getByText("Bitcoin ETF inflows hit a record as BTC rallies").click();
    await page.getByRole("complementary", { name: "Story detail" }).getByRole("link", { name: "BTC", exact: true }).click();
    await expect(page).toHaveURL(/\/\?symbol=BTCUSDT/);
    await expect(page.locator('[data-panel-id="chart"]')).toBeVisible();
    await expect(page.locator(".toolbar-symbol-button").getByText("BTC / USDT")).toBeVisible();
  });
});
