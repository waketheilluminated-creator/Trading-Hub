/**
 * Multi-viewport geometry, single-entry-point, and US equity + GEX add-on checks
 * on the shared `/` workspace.
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const FIX = path.join(import.meta.dirname, "fixtures");
const fixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");
const ARTIFACTS = "/opt/cursor/artifacts";
const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1512, height: 982 },
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
] as const;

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

async function visibleControlBoxes(page: Page, root: string) {
  return page.locator(`${root} a, ${root} button, ${root} select`).evaluateAll((nodes) => nodes.flatMap((node) => {
    const el = node as HTMLElement;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return [];
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return [];
    return [{ label: el.getAttribute("aria-label") || el.textContent?.trim() || el.tagName, x: rect.x, y: rect.y, r: rect.right, b: rect.bottom, w: rect.width, h: rect.height }];
  }));
}

function assertNoOverlap(boxes: { label: string; x: number; y: number; r: number; b: number }[]) {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapW = Math.min(a.r, b.r) - Math.max(a.x, b.x);
      const overlapH = Math.min(a.b, b.b) - Math.max(a.y, b.y);
      expect(overlapW <= 0 || overlapH <= 0, `${a.label} overlaps ${b.label}`).toBeTruthy();
    }
  }
}

test.describe("unified workspace geometry and GEX add-on", () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await stubApis(page);
  });

  for (const viewport of VIEWPORTS) {
    test(`topbar and chart toolbar stay single-row at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto("/");
      await expect(page.locator(".topbar")).toBeVisible();
      await expect(page.locator(".chart-toolbar")).toBeVisible();
      await expect(page.locator(".topbar .market-switcher")).toHaveCount(0);
      await expect(page.locator(".topbar .layout-menu-button")).toHaveCount(0);
      await expect(page.locator(".topbar a[href='/gex']")).toHaveCount(0);
      await expect(page.locator("[data-settings-button='true']")).toHaveCount(1);

      const header = await page.locator(".topbar").boundingBox();
      expect(header).toBeTruthy();
      for (const root of [".topbar", ".chart-toolbar"]) {
        const boxes = await visibleControlBoxes(page, root);
        for (const box of boxes) {
          expect(box.h, `${box.label} wrapped`).toBeLessThanOrEqual(38);
          if (root === ".topbar") {
            expect(box.y).toBeGreaterThanOrEqual((header?.y ?? 0) - 1);
            expect(box.b).toBeLessThanOrEqual((header?.y ?? 0) + (header?.height ?? 0) + 1);
          }
        }
        assertNoOverlap(boxes);
      }
    });
  }

  test("settings is the single layout entry and duplicate feature buttons are gone", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.locator("[data-settings-button='true']").click();
    const modal = page.locator("[data-settings-modal='true']");
    await expect(modal).toBeVisible();
    await expect(modal.getByText("GEX (Gamma Exposure)")).toBeVisible();
    await expect(modal.getByText("Default Desk")).toBeVisible();
    await expect(modal.getByText("Pure Chart")).toBeVisible();
    await expect(modal.getByText("AI Analyst")).toHaveCount(0);
    await page.getByRole("button", { name: "Close settings", exact: true }).click();

    await page.locator('[data-panel-id="alerts"]').waitFor();
    await expect(page.locator("[data-alert-manager] .add-alert")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "＋ Create alert" })).toHaveCount(0);

    await page.getByRole("button", { name: "Indicators", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Add indicators" }).getByText("Pine script")).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Add indicators" }).getByRole("button", { name: /Open interest/ })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Add indicators" }).getByRole("button", { name: /^CVD/ })).toBeVisible();
  });

  test("US equity search loads Yahoo candles and the GEX add-on for SPX", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.locator("[data-settings-button='true']").click();
    await page.getByLabel("GEX (Gamma Exposure)").check();
    await page.getByRole("button", { name: "Close settings", exact: true }).click();
    await expect(page.locator("[data-gex-empty='true']")).toHaveText("No GEX data for BTC/USDT");

    await page.locator(".toolbar-symbol-button").click();
    await page.getByRole("radio", { name: "Indices" }).click();
    await expect(page.getByRole("option", { name: /SPX/ })).toBeVisible();
    await page.getByRole("radio", { name: "Funds" }).click();
    await expect(page.getByRole("option", { name: /QQQ/ })).toBeVisible();
    await page.getByRole("radio", { name: "Stocks" }).click();
    await expect(page.getByRole("option", { name: /NVDA/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /TSLA/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /ANT/ })).toBeVisible();
    await page.getByRole("radio", { name: "Indices" }).click();
    await page.getByRole("option", { name: /SPX/ }).click();

    await expect(page.locator(".toolbar-symbol-button")).toContainText("SPX");
    await expect(page.locator(".live-copy")).toContainText("Yahoo · US Equity");
    await expect(page.locator("[aria-label='Chart market venue']")).toHaveCount(0);
    const panel = page.locator("[data-main-gex-panel='true']");
    await expect(panel.locator("[data-gex-empty='true']")).toHaveCount(0);
    await expect(panel.locator("[data-gex-snapshots='true']")).toHaveCount(0);
    await expect(panel.getByRole("tab", { name: "Snapshots" })).toHaveCount(0);
    await expect(panel.locator("[data-gex-net-pill='true']")).toContainText("+$1.99B");
    await expect(panel.locator("[data-gex-net-pill='true']")).not.toContainText("γ");
    await expect(panel.locator("[data-gex-chart='net']")).toBeVisible();

    const labels = await panel.locator("[data-gex-chart='net']").getAttribute("data-gex-level-labels");
    expect(labels).toBeTruthy();
    const legend = panel.locator("[data-gex-level-legend='true']");
    await expect(legend).toBeVisible();
    await expect(legend).toContainText("Spot");
    await expect(legend).toContainText("CW");
    await expect(legend).toContainText("PW");
    await expect(legend).toContainText("Pin");
    await expect(legend).toContainText("Flip");
    const legendBox = await legend.boundingBox();
    const gexChartBox = await panel.locator("[data-gex-chart='net']").boundingBox();
    expect(legendBox && gexChartBox).toBeTruthy();
    expect(legendBox!.y).toBeLessThan(gexChartBox!.y + 28);
    expect(legendBox!.x + legendBox!.width).toBeGreaterThan(gexChartBox!.x + gexChartBox!.width - 16);
    expect(legendBox!.x).toBeGreaterThan(gexChartBox!.x + gexChartBox!.width * 0.45);
    const chartBox = await panel.locator("[data-gex-chart='net']").boundingBox();
    const panelBox = await panel.boundingBox();
    expect(chartBox && panelBox).toBeTruthy();
    expect((chartBox?.x ?? 0) + (chartBox?.width ?? 0)).toBeLessThanOrEqual((panelBox?.x ?? 0) + (panelBox?.width ?? 0) + 1);

    await page.screenshot({ path: path.join(ARTIFACTS, "workspace-spx-gex-1440x900.png"), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({ path: path.join(ARTIFACTS, "workspace-spx-gex-1280x800.png"), fullPage: true });
  });
});
