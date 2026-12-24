/**
 * Obsidian Hairline desktop visual gate: tokens, single-row header, and the
 * single GEX entry inside Settings. Market APIs are fixture-backed.
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const FIX = path.join(import.meta.dirname, "fixtures");
const fixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");
const ARTIFACTS = "/opt/cursor/artifacts";
const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
] as const;
const OBSIDIAN = "rgb(11, 14, 17)";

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

async function computedBg(page: Page, selector: string) {
  return page.locator(selector).first().evaluate((node) => getComputedStyle(node).backgroundColor);
}

function parseRgb(value: string) {
  const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

async function assertBorderlessChrome(page: Page, selector: string) {
  const borders = await page.locator(selector).evaluateAll((nodes) => nodes.map((node) => {
    const style = getComputedStyle(node);
    return {
      label: (node as HTMLElement).getAttribute("aria-label") || node.textContent?.trim() || node.tagName,
      top: Number.parseFloat(style.borderTopWidth) || 0,
      color: style.borderTopColor,
    };
  }));
  for (const border of borders) {
    const rgb = parseRgb(border.color);
    const opaque = rgb ? (rgb[0] + rgb[1] + rgb[2]) / 3 : 0;
    expect(border.top === 0 || opaque < 80, `${border.label} has heavy chrome border ${border.color}`).toBeTruthy();
  }
}

test.describe("obsidian hairline desktop chrome", () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await stubApis(page);
  });

  for (const viewport of VIEWPORTS) {
    test(`header stays single-line and obsidian at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto("/");
      const header = page.locator(".topbar");
      await expect(header).toBeVisible();
      const box = await header.boundingBox();
      expect(box?.height ?? 99).toBeLessThanOrEqual(46);
      expect(await computedBg(page, ".topbar")).toBe(OBSIDIAN);
      expect(await computedBg(page, ".studio-shell")).toBe(OBSIDIAN);
      await expect(page.locator(".topbar").getByRole("button", { name: /GEX/i })).toHaveCount(0);
      await expect(page.locator(".topbar a[href='/gex']")).toHaveCount(0);
      await assertBorderlessChrome(page, ".topbar button, .chart-toolbar button, .chart-toolbar .time-button");
    });
  }

  test("GEX toggle lives only in settings and the attached panel uses hairline chrome", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.locator("[data-settings-button='true']")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /GEX/i })).toHaveCount(0);
    await page.locator("[data-settings-button='true']").click();
    await expect(page.locator("[data-settings-modal='true']")).toBeVisible();
    await expect(page.getByLabel("GEX (Gamma Exposure)")).toHaveCount(1);
    await page.screenshot({ path: path.join(ARTIFACTS, "obsidian-settings-menu-1440x900.png"), fullPage: true });
    await page.getByLabel("GEX (Gamma Exposure)").check();
    await page.getByRole("button", { name: "Close settings", exact: true }).click();

    await page.locator(".toolbar-symbol-button").click();
    await page.getByRole("radio", { name: "Indices" }).click();
    await page.getByRole("option", { name: /SPX/ }).click();
    const panel = page.locator("[data-main-gex-panel='true']");
    await expect(panel).toBeVisible();
    await expect(panel.locator("[data-gex-panel-header='true']")).toBeVisible();
    await expect(panel.locator("[data-gex-net-pill='true']")).toContainText("+$1.99B");
    expect(await computedBg(page, "[data-main-gex-panel='true']")).toBe(OBSIDIAN);
    await expect(page.locator(".market-banner")).toHaveCount(0);
    await expect(page.locator("[data-delayed-feed='true']")).toContainText("Yahoo");
    const delayed = await page.locator("[data-delayed-feed='true']").evaluate((node) => getComputedStyle(node).color);
    expect(delayed).not.toMatch(/rgb\(242,\s*198,\s*109\)|rgb\(240,\s*185,\s*11\)/);
    await page.screenshot({ path: path.join(ARTIFACTS, "obsidian-spx-gex-1440x900.png"), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({ path: path.join(ARTIFACTS, "obsidian-spx-gex-1280x800.png"), fullPage: true });
  });

  test("GEX v2 chrome drops Snapshots, pins key levels top-right, and collapses Pine Console", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.locator("[data-settings-button='true']").click();
    await page.getByLabel("GEX (Gamma Exposure)").check();
    await page.getByRole("button", { name: "Close settings", exact: true }).click();
    await page.locator(".toolbar-symbol-button").click();
    await page.getByRole("radio", { name: "Indices" }).click();
    await page.getByRole("option", { name: /SPX/ }).click();

    const panel = page.locator("[data-main-gex-panel='true']");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("tab", { name: "Snapshots" })).toHaveCount(0);
    await expect(panel.locator("[data-gex-snapshots='true']")).toHaveCount(0);
    const tabs = panel.locator(".gex-rail-tabs");
    const tabsBox = await tabs.boundingBox();
    const panelBox = await panel.boundingBox();
    expect(tabsBox && panelBox).toBeTruthy();
    expect(tabsBox!.x + tabsBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1);
    await expect(panel.locator("[data-gex-level-legend='true']")).toBeVisible();
    const gexChart = panel.locator("[data-gex-chart='net']");
    await expect(gexChart).toHaveAttribute("data-gex-axis-ticks", /\$205\.18M$/);
    const tickBoxes = (await gexChart.getAttribute("data-gex-tick-boxes") ?? "").split("|").filter(Boolean).map((part) => {
      const [, left, right] = part.split(":");
      return { left: Number(left), right: Number(right) };
    });
    for (let i = 1; i < tickBoxes.length; i += 1) {
      expect(tickBoxes[i].left).toBeGreaterThanOrEqual(tickBoxes[i - 1].right + 8 - 0.2);
    }

    const chartBefore = await page.locator('[data-panel-id="chart"]').boundingBox();
    const pineBefore = await page.locator('[data-panel-id="pine"]').boundingBox();
    expect(chartBefore && pineBefore).toBeTruthy();
    await page.locator('[data-panel-id="pine"] [data-collapse-panel="pine"]').click();
    const pineCollapsed = await page.locator('[data-panel-id="pine"]').boundingBox();
    const chartAfter = await page.locator('[data-panel-id="chart"]').boundingBox();
    expect(pineCollapsed && chartAfter).toBeTruthy();
    expect(pineCollapsed!.height).toBeLessThanOrEqual(36);
    expect(chartAfter!.height).toBeGreaterThan(chartBefore!.height + 40);
    await expect(page.locator('[data-panel-id="pine"]')).toContainText("Pine Console");

    await page.screenshot({ path: path.join(ARTIFACTS, "obsidian-spx-gex-v2-1440x900.png"), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.locator('[data-panel-id="pine"]')).toBeVisible();
    const pineAt1280 = await page.locator('[data-panel-id="pine"]').boundingBox();
    expect(pineAt1280!.height).toBeLessThanOrEqual(36);
    await page.screenshot({ path: path.join(ARTIFACTS, "obsidian-spx-gex-v2-1280x800.png"), fullPage: true });

    await page.setViewportSize({ width: 1440, height: 900 });
    const splitter = page.locator('[data-testid="tile-splitter"][data-split-id="split-main"]');
    const splitBox = await splitter.boundingBox();
    expect(splitBox).toBeTruthy();
    await page.mouse.move(splitBox!.x + splitBox!.width / 2, splitBox!.y + 2);
    await page.mouse.down();
    await page.mouse.move(splitBox!.x + splitBox!.width / 2, splitBox!.y - 180, { steps: 12 });
    await page.mouse.up();
    const pineReopened = await page.locator('[data-panel-id="pine"]').boundingBox();
    expect(pineReopened!.height).toBeGreaterThan(80);
  });

  test("BTC workspace stays clean without the GEX add-on", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.locator("[data-main-gex-panel='true']")).toHaveCount(0);
    await expect(page.locator(".chart-stage")).toBeVisible();
    expect(await computedBg(page, ".chart-stage")).toBe(OBSIDIAN);
    await page.screenshot({ path: path.join(ARTIFACTS, "obsidian-btc-clean-1440x900.png"), fullPage: true });
  });
});
