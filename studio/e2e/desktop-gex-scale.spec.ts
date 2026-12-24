/**
 * GEX ladder scale, unilateral bars, and light-mode canvas theming.
 * QQQ fixture has a $5B call wall plus smaller positive and negative strikes.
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
    const symbol = (url.searchParams.get("symbol") || "SPX").toUpperCase();
    if (symbol === "QQQ") return route.fulfill({ status: 200, contentType: "application/json", body: fixture("gex-qqq.json") });
    return route.fulfill({ status: 200, contentType: "application/json", body: symbol === "SPY" ? fixture("gex-spy.json") : fixture("gex-spx.json") });
  });
}

async function canvasRgb(page: Page, selector: string) {
  return page.locator(selector).evaluate((wrap) => {
    const canvas = wrap.querySelector("canvas");
    if (!canvas) return null;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const dpr = window.devicePixelRatio || 1;
    const data = ctx.getImageData(Math.floor(6 * dpr), Math.floor(6 * dpr), 1, 1).data;
    return [data[0], data[1], data[2]] as [number, number, number];
  });
}

async function openQqqGex(page: Page) {
  await page.goto("/?gex=1");
  await expect(page.locator("[data-main-gex-panel='true']")).toBeVisible();
  await page.locator(".toolbar-symbol-button").click();
  await page.getByRole("radio", { name: "Funds" }).click();
  await page.getByRole("option", { name: /QQQ/ }).click();
  const panel = page.locator("[data-main-gex-panel='true']");
  await expect(panel.locator("[data-gex-empty='true']")).toHaveCount(0);
  await expect(panel.locator("[data-gex-chart='net']")).toBeVisible();
  return panel;
}

function parseTickBoxes(raw: string | null) {
  return (raw ?? "").split("|").filter(Boolean).map((part) => {
    const [label, left, right] = part.split(":");
    return { label, left: Number(left), right: Number(right) };
  });
}

async function assertTickBoxesClear(chart: ReturnType<Page["locator"]>, options: { minClearance?: number; expectZero?: boolean } = {}) {
  const minClearance = options.minClearance ?? 8;
  await expect(chart).toHaveAttribute("data-gex-tick-boxes", /.+/);
  const boxes = parseTickBoxes(await chart.getAttribute("data-gex-tick-boxes"));
  expect(boxes.length).toBeGreaterThan(1);
  if (options.expectZero !== false) expect(boxes[0]?.label).toBe("$0");
  for (let i = 1; i < boxes.length; i += 1) {
    expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right + minClearance - 0.2);
  }
}

async function openSpxGex(page: Page) {
  await page.goto("/?gex=1");
  await expect(page.locator("[data-main-gex-panel='true']")).toBeVisible();
  await page.locator(".toolbar-symbol-button").click();
  await page.getByRole("radio", { name: "Indices" }).click();
  await page.getByRole("option", { name: /SPX/ }).click();
  const panel = page.locator("[data-main-gex-panel='true']");
  await expect(panel.locator("[data-gex-empty='true']")).toHaveCount(0);
  await expect(panel.locator("[data-gex-chart='net']")).toBeVisible();
  return panel;
}

async function assertHeaderUnclipped(page: Page) {
  const header = page.locator("[data-gex-panel-header='true']");
  const title = header.locator("strong");
  const pill = header.locator("[data-gex-net-pill='true']");
  const headerBox = await header.boundingBox();
  const titleBox = await title.boundingBox();
  const pillBox = await pill.boundingBox();
  expect(headerBox && titleBox && pillBox).toBeTruthy();
  expect(titleBox!.y).toBeGreaterThanOrEqual(headerBox!.y - 0.5);
  expect(titleBox!.y + titleBox!.height).toBeLessThanOrEqual(headerBox!.y + headerBox!.height + 0.5);
  expect(pillBox!.y).toBeGreaterThanOrEqual(headerBox!.y - 0.5);
  expect(pillBox!.y + pillBox!.height).toBeLessThanOrEqual(headerBox!.y + headerBox!.height + 0.5);
}

test.describe("GEX unilateral bars and log scale", () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubApis(page);
  });

  test("Log is default, Lin toggles, and $0 sits on the left", async ({ page }) => {
    const panel = await openQqqGex(page);
    await expect(panel.locator("[data-gex-net-pill='true']")).toContainText("+$9.47B");
    const toggle = panel.locator("[data-gex-scale-toggle='true']");
    await expect(toggle.getByRole("button", { name: "Log" })).toHaveClass(/is-active/);
    await expect(toggle.getByRole("button", { name: "Lin" })).not.toHaveClass(/is-active/);

    const chart = panel.locator("[data-gex-chart='net']");
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAttribute("data-gex-scale", "log");
    const zeroX = Number(await chart.getAttribute("data-gex-zero-x"));
    const plotLeft = Number(await chart.getAttribute("data-gex-plot-left"));
    const plotW = Number(await chart.getAttribute("data-gex-plot-width"));
    expect(zeroX).toBe(plotLeft);
    expect(zeroX).toBeLessThan(plotW * 0.3);
    const ticks = (await chart.getAttribute("data-gex-axis-ticks") ?? "").split("|");
    expect(ticks[0]).toBe("$0");
    expect(ticks.some((tick) => tick.startsWith("-") || tick.startsWith("+"))).toBeFalsy();
    expect(ticks.at(-1)).toMatch(/B$/);
    await assertTickBoxesClear(chart);

    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-log-dark-1440x900.png") });

    await toggle.getByRole("button", { name: "Lin" }).click();
    await expect(toggle.getByRole("button", { name: "Lin" })).toHaveClass(/is-active/);
    await expect(chart).toHaveAttribute("data-gex-scale", "linear");
    const linearTicks = (await chart.getAttribute("data-gex-axis-ticks") ?? "").split("|");
    expect(linearTicks[0]).toBe("$0");
    expect(linearTicks.some((tick) => tick.startsWith("-"))).toBeFalsy();
    await assertTickBoxesClear(chart);
    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-lin-dark-1440x900.png") });

    await panel.getByRole("button", { name: "Call/Put Split" }).click();
    await expect(panel.locator("[data-gex-chart='split']")).toBeVisible();
    const split = panel.locator("[data-gex-chart='split']");
    expect(Number(await split.getAttribute("data-gex-zero-x"))).toBe(Number(await split.getAttribute("data-gex-plot-left")));
    await assertTickBoxesClear(split);
    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-split-dark-1440x900.png") });
  });

  test("Light Mode paints a light GEX canvas and keeps the header unclipped", async ({ page }) => {
    const panel = await openQqqGex(page);
    await expect(panel.locator("[data-gex-chart='net']")).toBeVisible();
    await expect.poll(async () => canvasRgb(page, "[data-gex-chart='net']")).toEqual([11, 14, 17]);
    await assertHeaderUnclipped(page);

    await page.getByRole("button", { name: "Switch to light theme" }).click();
    await expect(page.locator("html")).toHaveClass(/theme-light/);
    await expect(panel.locator("[data-gex-chart='net']")).toHaveAttribute("data-gex-canvas-bg", "#FFFFFF");
    await expect.poll(async () => canvasRgb(page, "[data-gex-chart='net']")).toEqual([255, 255, 255]);
    await assertHeaderUnclipped(page);
    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-log-light-1440x900.png") });
  });

  test("Expiry and Curve stay readable in a narrow pane at 1440 and 1280", async ({ page }) => {
    const panel = await openQqqGex(page);
    await panel.getByRole("tab", { name: "Expiry" }).click();
    const expiry = panel.locator("[data-gex-chart='expiry']");
    await expect(expiry).toBeVisible();
    await expect(expiry).toHaveAttribute("data-gex-scale", "log");
    await expect(expiry).toHaveAttribute("data-gex-axis-y-title", "Expiry / DTE");
    await expect(expiry).toHaveAttribute("data-gex-axis-x-title", "|Net GEX| (Log)");
    const labels = (await expiry.getAttribute("data-gex-expiry-labels") ?? "").split("|");
    expect(labels.length).toBeGreaterThan(20);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels[0]).toMatch(/^\d{2}\/\d{2} · \d+D$/);
    const ys = (await expiry.getAttribute("data-gex-row-ys") ?? "").split(",").map(Number);
    expect(ys.length).toBe(labels.length);
    for (let i = 1; i < ys.length; i += 1) {
      expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(22);
    }
    const ticks = (await expiry.getAttribute("data-gex-axis-ticks") ?? "").split("|");
    expect(ticks[0]).toBe("$0");
    expect(ticks.some((tick) => tick.startsWith("-"))).toBeFalsy();
    await assertTickBoxesClear(expiry);
    await expiry.locator("canvas").hover({ position: { x: 120, y: 52 } });
    await expect(panel.locator("[data-gex-expiry-tooltip='true']")).toContainText("Net GEX");
    await expect(panel.locator("[data-gex-expiry-tooltip='true']")).toContainText("% of gross gamma");
    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-expiry-dark-1440x900.png") });

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(expiry).toBeVisible();
    const ys1280 = (await expiry.getAttribute("data-gex-row-ys") ?? "").split(",").map(Number);
    for (let i = 1; i < ys1280.length; i += 1) {
      expect(ys1280[i] - ys1280[i - 1]).toBeGreaterThanOrEqual(22);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Switch to light theme" }).click();
    await expect(page.locator("html")).toHaveClass(/theme-light/);
    await expect(expiry).toHaveAttribute("data-gex-canvas-bg", "#FFFFFF");
    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-expiry-light-1440x900.png") });

    await page.getByRole("button", { name: "Switch to dark theme" }).click();
    await panel.getByRole("tab", { name: "Curve" }).click();
    const curve = panel.locator("[data-gex-chart='curve']");
    await expect(curve).toBeVisible();
    await expect(curve).toHaveAttribute("data-gex-axis-x-title", "Price");
    await expect(curve).toHaveAttribute("data-gex-axis-y-title", "Net GEX ($)");
    const xTicks = (await curve.getAttribute("data-gex-x-ticks") ?? "").split("|").filter(Boolean);
    expect(xTicks.length).toBeGreaterThan(1);
    expect(xTicks.length).toBeLessThanOrEqual(6);
    await assertTickBoxesClear(curve, { expectZero: false });
    const yYs = (await curve.getAttribute("data-gex-y-tick-ys") ?? "").split("|").map(Number).sort((a, b) => a - b);
    for (let i = 1; i < yYs.length; i += 1) {
      expect(yYs[i] - yYs[i - 1]).toBeGreaterThanOrEqual(16);
    }
    await curve.locator("canvas").hover({ position: { x: 140, y: 120 } });
    await expect(panel.locator("[data-gex-curve-tooltip='true']")).toContainText("Net GEX");
    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-curve-dark-1440x900.png") });

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(curve).toHaveAttribute("data-gex-axis-x-title", "Price");
    const xTicks1280 = (await curve.getAttribute("data-gex-x-ticks") ?? "").split("|").filter(Boolean);
    expect(xTicks1280.length).toBeGreaterThan(1);
    expect(xTicks1280.length).toBeLessThanOrEqual(6);

    await panel.getByRole("tab", { name: "Strikes" }).click();
    const table = panel.locator(".gex-table");
    await expect(table).toBeVisible();
    const clipped = await table.evaluate((node) => {
      const cells = [...node.querySelectorAll("th, td")];
      return cells.some((cell) => cell.scrollWidth > cell.clientWidth + 1);
    });
    expect(clipped).toBeFalsy();
    await assertHeaderUnclipped(page);
    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-strikes-dark-1440x900.png") });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Switch to light theme" }).click();
    await expect(page.locator("html")).toHaveClass(/theme-light/);
    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-strikes-light-1440x900.png") });
    await panel.getByRole("tab", { name: "Curve" }).click();
    await expect(panel.locator("[data-gex-chart='curve']")).toHaveAttribute("data-gex-canvas-bg", "#FFFFFF");
    await assertTickBoxesClear(panel.locator("[data-gex-chart='curve']"), { expectZero: false });
    await panel.screenshot({ path: path.join(ARTIFACTS, "gex-curve-light-1440x900.png") });
  });

  test("SPX narrow rail keeps $205M-class max tick clear of the previous decade", async ({ page }) => {
    const panel = await openSpxGex(page);
    const chart = panel.locator("[data-gex-chart='net']");
    await expect(chart).toHaveAttribute("data-gex-scale", "log");
    const ticks = (await chart.getAttribute("data-gex-axis-ticks") ?? "").split("|");
    expect(ticks[0]).toBe("$0");
    expect(ticks.at(-1)).toBe("$205.18M");
    expect(ticks.includes("$100M")).toBeFalsy();
    await assertTickBoxesClear(chart);
    await assertHeaderUnclipped(page);
    await page.screenshot({ path: path.join(ARTIFACTS, "obsidian-spx-gex-v2-1440x900.png"), fullPage: true });

    await panel.getByRole("button", { name: "Call/Put Split" }).click();
    await assertTickBoxesClear(panel.locator("[data-gex-chart='split']"));
    await panel.getByRole("tab", { name: "Expiry" }).click();
    await assertTickBoxesClear(panel.locator("[data-gex-chart='expiry']"));
    await panel.getByRole("tab", { name: "Curve" }).click();
    await assertTickBoxesClear(panel.locator("[data-gex-chart='curve']"), { expectZero: false });

    await page.getByRole("button", { name: "Switch to light theme" }).click();
    await expect(page.locator("html")).toHaveClass(/theme-light/);
    await panel.getByRole("tab", { name: "Ladder" }).click();
    await panel.getByRole("button", { name: "Net" }).click();
    await expect(panel.locator("[data-gex-chart='net']")).toHaveAttribute("data-gex-canvas-bg", "#FFFFFF");
    await assertTickBoxesClear(panel.locator("[data-gex-chart='net']"));
    await panel.getByRole("button", { name: "Call/Put Split" }).click();
    await assertTickBoxesClear(panel.locator("[data-gex-chart='split']"));
    await panel.getByRole("tab", { name: "Strikes" }).click();
    const clipped = await panel.locator(".gex-table").evaluate((node) => {
      const cells = [...node.querySelectorAll("th, td")];
      return cells.some((cell) => cell.scrollWidth > cell.clientWidth + 1);
    });
    expect(clipped).toBeFalsy();
    await panel.getByRole("tab", { name: "Expiry" }).click();
    await assertTickBoxesClear(panel.locator("[data-gex-chart='expiry']"));
    await panel.getByRole("tab", { name: "Curve" }).click();
    await assertTickBoxesClear(panel.locator("[data-gex-chart='curve']"), { expectZero: false });
    await assertHeaderUnclipped(page);

    await page.getByRole("button", { name: "Switch to dark theme" }).click();
    await panel.getByRole("tab", { name: "Ladder" }).click();
    await panel.getByRole("button", { name: "Net" }).click();
    await panel.getByRole("tab", { name: "0DTE" }).click();
    const zeroDte = panel.locator("[data-gex-chart='net']");
    await expect(zeroDte).toBeVisible();
    const zeroTicks = (await zeroDte.getAttribute("data-gex-axis-ticks") ?? "").split("|");
    expect(zeroTicks.at(-1)).toMatch(/115\.69M$/);
    await assertTickBoxesClear(zeroDte);
  });
});
