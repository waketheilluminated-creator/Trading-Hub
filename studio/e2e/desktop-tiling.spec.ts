/**
 * Desktop tiling workspace. Mouse-driven layout checks on a 1440×900 viewport.
 * Market APIs are fixture-backed so the chart can mount without live exchange access.
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const FIX = path.join(import.meta.dirname, "fixtures");
const fixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");
const KLINES = fixture("klines-btcusdt-30.json");
const ARTIFACTS = "/opt/cursor/artifacts";

async function stubMarketApis(page: Page) {
  await page.route("**/api/klines**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: KLINES }));
  await page.route("**/api/markets**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("markets-binance-tradfi.json") }));
  await page.route("**/api/key-levels**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: fixture("key-levels-btcusdt.json") }));
  await page.route("**/api/liq-heatmap**", (route) => route.fulfill({ status: 204, body: "" }));
  await page.route("**/api/derivatives**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ openInterestValue: 1, openInterestAmount: 1, fundingRate: 0.0001, markPrice: 100, indexPrice: 100, nextFundingTimestamp: Date.now() + 3600_000, exchange: "bybit", updatedAt: Date.now() }) }));
  await page.route("**/api/cvd**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ perp: { available: false }, spot: { available: false }, comparison: { available: false } }) }));
  await page.route("**/api/options-oi**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ expiries: [], selected: null }) }));
}

async function panelBoxes(page: Page) {
  return page.locator('[data-testid="tile-panel"]').evaluateAll((nodes) => nodes.map((node) => {
    const rect = (node as HTMLElement).getBoundingClientRect();
    return { id: (node as HTMLElement).dataset.panelId ?? "", x: rect.x, y: rect.y, w: rect.width, h: rect.height, r: rect.right, b: rect.bottom };
  }));
}

function assertFlush(boxes: { id: string; x: number; y: number; w: number; h: number; r: number; b: number }[], host: { x: number; y: number; width: number; height: number }) {
  expect(boxes.length).toBeGreaterThan(0);
  for (const box of boxes) {
    expect(box.w).toBeGreaterThan(40);
    expect(box.h).toBeGreaterThan(40);
    expect(box.x).toBeGreaterThanOrEqual(host.x - 1);
    expect(box.y).toBeGreaterThanOrEqual(host.y - 1);
    expect(box.r).toBeLessThanOrEqual(host.x + host.width + 1);
    expect(box.b).toBeLessThanOrEqual(host.y + host.height + 1);
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapW = Math.min(a.r, b.r) - Math.max(a.x, b.x);
      const overlapH = Math.min(a.b, b.b) - Math.max(a.y, b.y);
      expect(overlapW <= 1 || overlapH <= 1, `${a.id} overlaps ${b.id}`).toBeTruthy();
    }
  }
  const area = boxes.reduce((sum, box) => sum + box.w * box.h, 0);
  expect(Math.abs(area - host.width * host.height) / (host.width * host.height)).toBeLessThan(0.04);
}

async function openWorkspace(page: Page) {
  await stubMarketApis(page);
  await page.goto("/");
  await expect(page.getByTestId("tile-workspace")).toBeVisible();
  await expect(page.locator('[data-panel-id="chart"]')).toBeVisible();
}

test.describe("desktop tiling workspace", () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("default desk tiles without overlap and pure chart fills the workspace", async ({ page }) => {
    await openWorkspace(page);
    const host = await page.getByTestId("tile-workspace").boundingBox();
    expect(host).toBeTruthy();
    assertFlush(await panelBoxes(page), host!);
    await expect(page.locator('[data-panel-id="advanced"]')).toBeVisible();
    await expect(page.locator('[data-panel-id="alerts"]')).toBeVisible();
    await expect(page.locator('[data-testid="tile-panel"]')).toHaveCount(4);
    await expect(page.locator(".left-rail")).toBeVisible();
    await expect(page.locator(".topbar")).toBeVisible();
    await expect(page.locator(".chart-toolbar")).toBeVisible();
    for (const selector of [".topbar", ".left-rail", ".chart-toolbar", '[data-panel-id="chart"]', '[data-panel-id="pine"]', '[data-panel-id="advanced"]', '[data-panel-id="alerts"]']) {
      const border = await page.locator(selector).first().evaluate((node) => getComputedStyle(node).borderTopWidth);
      expect(Number.parseFloat(border)).toBeGreaterThanOrEqual(1);
      expect(Number.parseFloat(border)).toBeLessThanOrEqual(1.5);
    }
    await page.screenshot({ path: path.join(ARTIFACTS, "tiling-default-desk-v2.png"), fullPage: true });

    await page.locator("[data-settings-button='true']").click();
    await page.locator('[data-layout-preset="pure-chart"]').click();
    await expect(page.locator('[data-testid="tile-panel"]')).toHaveCount(1);
    const chart = await page.locator('[data-panel-id="chart"]').boundingBox();
    const workspace = await page.getByTestId("tile-workspace").boundingBox();
    expect(chart && workspace).toBeTruthy();
    expect(Math.abs(chart!.width - workspace!.width)).toBeLessThan(2);
    expect(Math.abs(chart!.height - workspace!.height)).toBeLessThan(2);
    await page.screenshot({ path: path.join(ARTIFACTS, "tiling-pure-chart-v2.png"), fullPage: true });
  });

  test("adding a panel from the layout menu tiles it cleanly", async ({ page }) => {
    await openWorkspace(page);
    await page.locator("[data-settings-button='true']").click();
    await page.locator('[data-layout-preset="pure-chart"]').click();
    await page.locator("[data-settings-button='true']").click();
    await page.locator('[data-panel-toggle="alerts"]').click();
    await page.getByRole("button", { name: "Close settings", exact: true }).click();
    await expect(page.locator('[data-panel-id="alerts"]')).toBeVisible();
    const host = await page.getByTestId("tile-workspace").boundingBox();
    assertFlush(await panelBoxes(page), host!);
    const overflow = await page.evaluate(() => ({
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    }));
    expect(overflow.x).toBeLessThanOrEqual(1);
    expect(overflow.y).toBeLessThanOrEqual(1);
  });

  test("dragging a right-side panel header docks it to the bottom of the chart", async ({ page }) => {
    await openWorkspace(page);
    const header = page.locator('[data-panel-id="advanced"] [data-testid="tile-panel-header"]');
    const chart = page.locator('[data-panel-id="chart"]');
    const headerBox = await header.boundingBox();
    const chartBox = await chart.boundingBox();
    expect(headerBox && chartBox).toBeTruthy();
    await page.mouse.move(headerBox!.x + 24, headerBox!.y + 10);
    await page.mouse.down();
    await page.mouse.move(chartBox!.x + chartBox!.width / 2, chartBox!.y + chartBox!.height - 12, { steps: 16 });
    await expect(page.getByTestId("drop-preview")).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS, "tiling-drag-dock-preview-v2.png"), fullPage: true });
    await page.mouse.up();
    await expect(page.getByTestId("drop-preview")).toHaveCount(0);
    const afterChart = await chart.boundingBox();
    const afterAdvanced = await page.locator('[data-panel-id="advanced"]').boundingBox();
    expect(afterChart && afterAdvanced).toBeTruthy();
    expect(afterAdvanced!.y).toBeGreaterThan(afterChart!.y + afterChart!.height - 8);
    const host = await page.getByTestId("tile-workspace").boundingBox();
    assertFlush(await panelBoxes(page), host!);
  });

  test("edge and corner drags resize neighboring panels while edges stay flush", async ({ page }) => {
    await openWorkspace(page);
    const chartBefore = await page.locator('[data-panel-id="chart"]').boundingBox();
    const splitter = page.locator('[data-testid="tile-splitter"][data-split-dir="row"]').first();
    const splitBox = await splitter.boundingBox();
    expect(chartBefore && splitBox).toBeTruthy();
    await page.mouse.move(splitBox!.x + splitBox!.width / 2, splitBox!.y + 40);
    await page.mouse.down();
    await page.mouse.move(splitBox!.x - 80, splitBox!.y + 40, { steps: 10 });
    await page.mouse.up();
    const chartAfterEdge = await page.locator('[data-panel-id="chart"]').boundingBox();
    expect(chartAfterEdge!.width).toBeLessThan(chartBefore!.width - 20);

    const corner = page.locator('[data-testid="tile-corner"]').first();
    const cornerBox = await corner.boundingBox();
    const chartMid = await page.locator('[data-panel-id="chart"]').boundingBox();
    expect(cornerBox && chartMid).toBeTruthy();
    await page.mouse.move(cornerBox!.x + 4, cornerBox!.y + 4);
    await page.mouse.down();
    await page.mouse.move(cornerBox!.x - 40, cornerBox!.y - 30, { steps: 10 });
    await page.mouse.up();
    const chartAfterCorner = await page.locator('[data-panel-id="chart"]').boundingBox();
    expect(chartAfterCorner!.width).not.toBe(chartMid!.width);
    expect(chartAfterCorner!.height).not.toBe(chartMid!.height);
    const host = await page.getByTestId("tile-workspace").boundingBox();
    assertFlush(await panelBoxes(page), host!);
  });

  test("closing a panel expands neighbors and reload restores the custom layout", async ({ page }) => {
    await openWorkspace(page);
    await page.locator('[data-close-panel="pine"]').click();
    await expect(page.locator('[data-panel-id="pine"]')).toHaveCount(0);
    const host = await page.getByTestId("tile-workspace").boundingBox();
    assertFlush(await panelBoxes(page), host!);
    const chart = await page.locator('[data-panel-id="chart"]').boundingBox();
    expect(chart!.height).toBeGreaterThan((host!.height ?? 0) * 0.85);

    await page.locator(".ai-button").click();
    await expect(page.locator('[data-panel-id="ai"]')).toBeVisible();
    const beforeReload = (await panelBoxes(page)).map((box) => box.id).sort();
    await page.reload();
    await expect(page.getByTestId("tile-workspace")).toBeVisible();
    const afterReload = (await panelBoxes(page)).map((box) => box.id).sort();
    expect(afterReload).toEqual(beforeReload);
    expect(afterReload).not.toContain("pine");
    expect(afterReload).toContain("ai");
  });
});
