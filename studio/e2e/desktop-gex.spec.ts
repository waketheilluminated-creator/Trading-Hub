/**
 * Desktop GEX page. /api/gex, /api/gex/candles, and /api/gex/snapshots are
 * fixture-backed so the K-line + attached ladder stay deterministic.
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const FIX = path.join(import.meta.dirname, "fixtures");
const fixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");
const GEX_SPX = fixture("gex-spx.json");
const GEX_SPY = fixture("gex-spy.json");
const CANDLES = fixture("gex-candles-spx.json");
const SNAPS = fixture("gex-snapshots.json");
const SNAP_101 = fixture("gex-snapshot-101.json");
const ARTIFACTS = "/opt/cursor/artifacts";

async function stubGexApis(page: Page) {
  await page.route("**/api/gex/snapshots**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("id") === "101") {
      return route.fulfill({ status: 200, contentType: "application/json", body: SNAP_101 });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: SNAPS });
  });
  await page.route("**/api/gex/candles**", (route) => {
    return route.fulfill({ status: 200, contentType: "application/json", body: CANDLES });
  });
  await page.route("**/api/gex**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/snapshots") || url.pathname.includes("/candles")) return route.fallback();
    const symbol = (url.searchParams.get("symbol") || "SPX").toUpperCase();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: symbol === "SPY" ? GEX_SPY : GEX_SPX,
    });
  });
}

test.describe("desktop GEX classic attached layout", () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(ARTIFACTS, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await stubGexApis(page);
  });

  test("renders K-line chart beside an equal-height attached GEX ladder", async ({ page }) => {
    await page.goto("/gex?symbol=SPX&exp=all");
    await expect(page.locator("[data-gex-kpi-panel='true']")).toBeVisible();
    await expect(page.getByLabel("GEX key levels")).toBeVisible();
    await expect(page.locator("[data-gex-kline='true']")).toBeVisible();
    await expect(page.locator(".tv-lightweight-charts")).toBeVisible();
    await expect(page.locator("[data-gex-panel='true']")).toBeVisible();
    await expect(page.locator("[data-gex-chart='net']")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Ladder" })).toBeVisible();
    const kline = await page.locator("[data-gex-kline='true']").boundingBox();
    const panel = await page.locator("[data-gex-panel='true']").boundingBox();
    expect(kline && panel).toBeTruthy();
    expect(Math.abs((kline?.height ?? 0) - (panel?.height ?? 0))).toBeLessThan(8);
    expect((panel?.x ?? 0) > (kline?.x ?? 0)).toBeTruthy();
    await page.screenshot({ path: path.join(ARTIFACTS, "gex-classic-attached.png") });
  });

  test("dragging the vertical resizer changes the attached GEX panel width", async ({ page }) => {
    await page.goto("/gex?symbol=SPX&exp=all");
    const panel = page.locator("[data-gex-panel='true']");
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
    await page.screenshot({ path: path.join(ARTIFACTS, "gex-resized-expiry.png") });
  });

  test("snapshots tab replays a historical open snapshot", async ({ page }) => {
    await page.goto("/gex?symbol=SPX&exp=all");
    await page.getByRole("tab", { name: "Snapshots" }).click();
    await expect(page.getByRole("button", { name: "Replay" })).toBeVisible();
    await page.getByRole("button", { name: "Replay" }).click();
    await expect(page.locator("[data-gex-replay='true']")).toContainText("Viewing snapshot");
    await expect(page.getByRole("button", { name: "Back to Live" })).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS, "gex-snapshot-replay.png") });
    await page.getByRole("button", { name: "Back to Live" }).click();
    await expect(page.locator("[data-gex-replay='true']")).toHaveCount(0);
  });

  test("vertical KPI resize switches compact and expanded layouts", async ({ page }) => {
    await page.goto("/gex?symbol=SPX&exp=all");
    const kpi = page.locator("[data-gex-kpi-panel='true']");
    await expect(kpi).toBeVisible();
    await expect(kpi).toHaveAttribute("data-gex-kpi-compact", "false");
    const handle = page.locator("[data-gex-kpi-resizer='true']");
    const handleBox = await handle.boundingBox();
    await page.mouse.move((handleBox?.x ?? 0) + 80, (handleBox?.y ?? 0) + 4);
    await page.mouse.down();
    await page.mouse.move((handleBox?.x ?? 0) + 80, (handleBox?.y ?? 0) - 40, { steps: 6 });
    await page.mouse.up();
    await expect(kpi).toHaveAttribute("data-gex-kpi-compact", "true");
    const compact = await kpi.boundingBox();
    expect((compact?.height ?? 0) < 62).toBeTruthy();
    const kline = await page.locator("[data-gex-kline='true']").boundingBox();
    const panel = await page.locator("[data-gex-panel='true']").boundingBox();
    expect(Math.abs((kline?.height ?? 0) - (panel?.height ?? 0))).toBeLessThan(8);
    await page.screenshot({ path: path.join(ARTIFACTS, "gex-page-top-resized.png") });
    await handle.dblclick();
    await expect(kpi).toHaveAttribute("data-gex-kpi-compact", "false");
  });
});
