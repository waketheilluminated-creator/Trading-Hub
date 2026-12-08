/**
 * Mobile symbol picker + watchlist, real touch input on an iPhone 15 Pro emulation.
 * Every tap / press / swipe goes through CDP Input.dispatchTouchEvent (touchStart / touchMove / touchEnd).
 * No mouse clicks. Typing uses keyboard events after the search field was focused by a touch tap.
 * Each test gets a fresh browser context, so localStorage starts empty.
 * /api/markets, /api/klines, /api/key-levels and /api/liq-heatmap are fixture-backed, so ANT/TradFi
 * and chart loads do not depend on Binance futures reachability.
 */
import { test, expect, type CDPSession, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

type Point = { x: number; y: number };
type Range = { from: number; to: number } | null;
type Ranges = { vis: Range; price: Range };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const URL_MOBILE = "/mobile?e2e=1";
const SHEET = '.m-sheet[role="dialog"]';
const QUERY = 'input[aria-label="Symbol query"]';
const CHIP_ROW = '.m-scroll[aria-label="Symbols"]';

const FIX = path.join(import.meta.dirname, "fixtures");
const readFixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");
const KLINES = readFixture("klines-btcusdt-30.json");
const KEY_LEVELS = readFixture("key-levels-btcusdt.json");
const LIQ = readFixture("liq-heatmap-btcusdt.json");
const MARKETS = readFixture("markets-binance-tradfi.json");
const routed = new WeakSet<Page>();

class Touch {
  constructor(readonly page: Page, private readonly cdp: CDPSession) {}
  static async create(page: Page) {
    return new Touch(page, await page.context().newCDPSession(page));
  }
  private send(type: "touchStart" | "touchMove" | "touchEnd", p?: Point) {
    return this.cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: p ? [{ x: p.x, y: p.y, id: 0, radiusX: 1, radiusY: 1, force: 1 }] : [],
    });
  }
  async tap(p: Point, holdMs = 60) {
    await this.send("touchStart", p);
    await sleep(holdMs);
    await this.send("touchEnd");
    await sleep(300);
  }
  async longPress(p: Point, holdMs = 750) {
    await this.send("touchStart", p);
    await sleep(holdMs);
    await this.send("touchEnd");
    await sleep(500);
  }
  async swipe(from: Point, to: Point, steps = 12, holdBeforeEndMs = 0) {
    await this.send("touchStart", from);
    for (let i = 1; i <= steps; i++) {
      await this.send("touchMove", { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
      await sleep(16);
    }
    if (holdBeforeEndMs) await sleep(holdBeforeEndMs);
    await this.send("touchEnd");
    await sleep(600);
  }
  async center(selector: string): Promise<Point> {
    const box = await this.page.locator(selector).first().boundingBox();
    if (!box) throw new Error(`no visible element for ${selector}`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  async tapEl(selector: string) {
    await this.tap(await this.center(selector));
  }
}

async function installFixtures(page: Page) {
  if (routed.has(page)) return;
  routed.add(page);
  await page.route("**/api/markets**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: MARKETS }));
  await page.route("**/api/klines**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: KLINES }));
  await page.route("**/api/liq-heatmap**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: LIQ }));
  await page.route("**/api/key-levels**", (route) => {
    const symbol = new URL(route.request().url()).searchParams.get("symbol") || "BTCUSDT";
    const body = JSON.parse(KEY_LEVELS) as { symbol: string };
    body.symbol = symbol;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

async function openMobile(page: Page) {
  await installFixtures(page);
  await page.goto(URL_MOBILE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".tv-lightweight-charts", { timeout: 30_000 });
  await page.waitForFunction(() => Boolean((window as unknown as { __thTest?: unknown }).__thTest), null, { timeout: 30_000 });
  await sleep(3500);
}

async function ranges(page: Page): Promise<Ranges> {
  return page.evaluate(() => {
    const t = (window as unknown as { __thTest: { visibleRange(): Range; priceRange(): Range } }).__thTest;
    return { vis: t.visibleRange(), price: t.priceRange() };
  });
}

function expectSameRanges(before: Ranges, after: Ranges) {
  const close = (a: Range, b: Range) => {
    if (a == null || b == null) return a === b;
    return Math.abs(a.from - b.from) < 1e-6 && Math.abs(a.to - b.to) < 1e-6;
  };
  expect(close(before.vis, after.vis), `time range moved: ${JSON.stringify(before.vis)} -> ${JSON.stringify(after.vis)}`).toBe(true);
  expect(close(before.price, after.price), `price range rescaled: ${JSON.stringify(before.price)} -> ${JSON.stringify(after.price)}`).toBe(true);
}

async function chips(page: Page): Promise<string[]> {
  return page.evaluate((row) => [...document.querySelectorAll(`${row} .m-chip:not(.m-chip-search)`)].map((e) => (e.textContent ?? "").trim()), CHIP_ROW);
}

async function header(page: Page): Promise<string> {
  return (await page.locator(".m-title strong").innerText()).trim();
}

async function stored(page: Page, key: string): Promise<string | null> {
  return page.evaluate((k) => localStorage.getItem(k), key);
}

async function resultSymbols(page: Page): Promise<string[]> {
  return page.evaluate(() => [...document.querySelectorAll(".m-sheet .m-sheet-list > .m-result .m-result-main")].map((e) => {
    const symbol = e.getAttribute("aria-label") ?? "";
    return e.querySelector(".m-tradfi") ? `${symbol}[TradFi]` : symbol;
  }));
}

async function sheetGeometry(page: Page) {
  return page.evaluate(() => {
    const card = document.querySelector(".m-sheet-card")!.getBoundingClientRect();
    const input = document.querySelector('input[aria-label="Symbol query"]')!.getBoundingClientRect();
    return { cardTop: Math.round(card.top), cardBottom: Math.round(card.bottom), inputTop: Math.round(input.top) };
  });
}

async function waitForCatalog(page: Page) {
  // A loaded catalog shows result rows, or the empty state once a query matches nothing.
  // Waiting only for rows deadlocks the next search after "No symbols match".
  await page.waitForFunction(() => {
    const list = document.querySelector(".m-sheet .m-sheet-list");
    return !!list && !!list.querySelector(".m-result, .m-sheet-empty");
  }, undefined, { timeout: 45_000 });
}

async function search(page: Page, touch: Touch, text: string) {
  await waitForCatalog(page);
  await touch.tapEl(QUERY);
  await page.locator(QUERY).fill("");
  await page.keyboard.type(text, { delay: 50 });
  await sleep(600);
}

test.describe("mobile symbol picker (touch)", () => {
  test("opens from magnifier, header title and coin badge; chart range unchanged; X and backdrop close", async ({ page }, testInfo) => {
    const touch = await Touch.create(page);
    for (const opener of [".m-chip-search", ".m-title", ".m-coin"]) {
      await openMobile(page);
      const before = await ranges(page);
      await touch.tapEl(opener);
      await expect(page.locator(SHEET)).toHaveCount(1);
      expectSameRanges(before, await ranges(page));
      await touch.tapEl('[aria-label="Close symbol search"]');
      await expect(page.locator(SHEET)).toHaveCount(0);
      expectSameRanges(before, await ranges(page));
    }
    await touch.tapEl(".m-chip-search");
    await expect(page.locator(SHEET)).toHaveCount(1);
    const geom = await sheetGeometry(page);
    expect(geom.cardTop, "backdrop strip above the sheet card").toBeGreaterThan(40);
    await touch.tap({ x: 196, y: geom.cardTop / 2 });
    await expect(page.locator(SHEET)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("picker-closed.png") });
  });

  test("search: BTC, eth, ANT (TradFi), PENGU, unknown shows empty state; sheet keeps its height", async ({ page }, testInfo) => {
    const touch = await Touch.create(page);
    await openMobile(page);
    await touch.tapEl(".m-chip-search");
    await expect(page.locator(QUERY)).toBeFocused();
    const opened = await sheetGeometry(page);

    await search(page, touch, "BTC");
    expect((await resultSymbols(page))[0]).toBe("BTCUSDT");

    await search(page, touch, "eth");
    expect((await resultSymbols(page))[0]).toBe("ETHUSDT");

    await search(page, touch, "ant");
    expect((await resultSymbols(page))[0]).toBe("ANTUSDT[TradFi]");

    await search(page, touch, "pengu");
    expect((await resultSymbols(page))[0]).toBe("PENGUUSDT");

    await search(page, touch, "ZZZZZ");
    expect(await resultSymbols(page)).toEqual([]);
    await expect(page.locator(".m-sheet-empty")).toHaveText("No symbols match");
    await page.screenshot({ path: testInfo.outputPath("search-unknown.png") });

    for (const q of ["BTC", "eth", "ant", "pengu", "ZZZZZ"]) {
      await search(page, touch, q);
      const g = await sheetGeometry(page);
      expect(Math.abs(g.cardTop - opened.cardTop), `sheet moved for "${q}"`).toBeLessThanOrEqual(1);
      expect(Math.abs(g.inputTop - opened.inputTop), `search box moved for "${q}"`).toBeLessThanOrEqual(1);
    }
  });

  test("keyboard-sized viewport keeps the search box in place", async ({ page }, testInfo) => {
    const touch = await Touch.create(page);
    await openMobile(page);
    const before = await ranges(page);
    await touch.tapEl(".m-chip-search");
    // iPhone keyboard takes roughly the lower 40-45% of the screen; shrink the viewport to mimic it.
    await page.setViewportSize({ width: 393, height: 360 });
    await sleep(700);
    const noQuery = await sheetGeometry(page);
    await search(page, touch, "ZZZZZ");
    const unknown = await sheetGeometry(page);
    expect(Math.abs(unknown.inputTop - noQuery.inputTop)).toBeLessThanOrEqual(1);
    expect(unknown.cardBottom).toBeLessThanOrEqual(360);
    expect(unknown.inputTop).toBeGreaterThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath("keyboard-unknown.png") });
    await page.setViewportSize({ width: 393, height: 659 });
    await sleep(700);
    expectSameRanges(before, await ranges(page));
  });

  for (const symbol of ["ETHUSDT", "PENGUUSDT", "ANTUSDT"]) {
    test(`selecting ${symbol} from search switches the chart and loads its liquidation levels; persists`, async ({ page }, testInfo) => {
      const touch = await Touch.create(page);
      await openMobile(page);
      const calls: string[] = [];
      page.on("request", (r) => {
        const u = r.url();
        if (/\/api\/(key-levels|klines)/.test(u) && u.includes(`symbol=${symbol}`)) calls.push(`req ${new global.URL(u).pathname}`);
      });
      page.on("response", (r) => {
        const u = r.url();
        if (/\/api\/(key-levels|klines)/.test(u) && u.includes(`symbol=${symbol}`)) calls.push(`${r.status()} ${new global.URL(u).pathname}`);
      });
      await touch.tapEl(".m-chip-search");
      await search(page, touch, symbol.replace("USDT", ""));
      await touch.tapEl(`.m-sheet .m-result .m-result-main[aria-label="${symbol}"]`);
      await expect(page.locator(SHEET)).toHaveCount(0);
      await expect.poll(() => header(page), { timeout: 15_000 }).toBe(`${symbol.replace("USDT", "")}/USDT Perp`);
      await expect(page.locator(".m-chart")).toHaveAttribute("aria-label", new RegExp(`^${symbol} `));
      await expect.poll(async () => Number(await page.locator(".m-stage").getAttribute("data-key-lines")), { timeout: 20_000 }).toBeGreaterThan(0);
      expect(calls.some((c) => c.startsWith("200 /api/key-levels")), calls.join(", ")).toBe(true);
      expect(calls.some((c) => c.startsWith("200 /api/klines")), calls.join(", ")).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`selected-${symbol}.png`) });

      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(".tv-lightweight-charts");
      await sleep(3500);
      expect(await header(page)).toBe(`${symbol.replace("USDT", "")}/USDT Perp`);
    });
  }

  test("watchlist: star adds, star removes, edit-mode remove and reorder, persisted across reload", async ({ page }, testInfo) => {
    const touch = await Touch.create(page);
    await openMobile(page);
    expect(await chips(page)).toEqual(["BTCUSDT", "ETHUSDT", "SOLUSDT", "PYTHUSDT", "ZECUSDT"]);

    await touch.tapEl(".m-chip-search");
    await search(page, touch, "doge");
    await touch.tapEl('[aria-label="Add DOGEUSDT to watchlist"]');
    await expect(page.locator('[aria-label="Remove DOGEUSDT from watchlist"]').first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(SHEET)).toHaveCount(1);

    await search(page, touch, "ant");
    await touch.tapEl('[aria-label="Add ANTUSDT to watchlist"]');
    await search(page, touch, "eth");
    await touch.tapEl('.m-sheet .m-result [aria-label="Remove ETHUSDT from watchlist"]');
    await touch.tapEl('[aria-label="Edit symbols"]');
    await touch.tapEl('[aria-label="Move SOLUSDT up"]');
    await touch.tapEl('[aria-label="Close symbol search"]');

    // Started BTC, ETH, SOL, PYTH, ZEC; starred DOGE and ANT; unstarred ETH; moved SOL up past BTC.
    const expected = ["SOLUSDT", "BTCUSDT", "PYTHUSDT", "ZECUSDT", "DOGEUSDT", "ANTUSDT"];
    await expect.poll(() => chips(page)).toEqual(expected);
    expect(JSON.parse((await stored(page, "th-mobile-watchlist:v1")) ?? "null")).toEqual({ v: 1, symbols: expected });

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".tv-lightweight-charts");
    await sleep(3500);
    expect(await chips(page)).toEqual(expected);
    await page.screenshot({ path: testInfo.outputPath("watchlist-after-reload.png") });
  });

  test("removing the displayed symbol keeps it on the chart; empty watchlist stays empty", async ({ page }) => {
    const touch = await Touch.create(page);
    await openMobile(page);
    await touch.tapEl('.m-chip[aria-label="Symbol ETHUSDT"]');
    await expect.poll(() => header(page)).toBe("ETH/USDT Perp");
    await touch.tapEl(".m-chip-search");
    await touch.tapEl('[aria-label="Edit symbols"]');
    await touch.tapEl('.m-edit-row [aria-label="Remove ETHUSDT from watchlist"]');
    expect(await header(page)).toBe("ETH/USDT Perp");
    for (let i = 0; i < 10; i++) {
      const remove = page.locator('.m-edit-row [aria-label^="Remove "]').first();
      if ((await remove.count()) === 0) break;
      await touch.tapEl('.m-edit-row [aria-label^="Remove "]');
    }
    await touch.tapEl('[aria-label="Close symbol search"]');
    expect(await chips(page)).toEqual([]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".tv-lightweight-charts");
    await sleep(3500);
    expect(await chips(page)).toEqual([]);
    expect(await header(page)).toBe("ETH/USDT Perp");
  });

  test("touch-swipe scrolls the result list; a swiped row can be starred", async ({ page }, testInfo) => {
    const touch = await Touch.create(page);
    await openMobile(page);
    await touch.tapEl(".m-chip-search");
    await waitForCatalog(page);
    await sleep(500);
    const list = page.locator(".m-sheet-list");
    const box = (await list.boundingBox())!;
    const scrollTop = () => list.evaluate((el) => el.scrollTop);
    expect(await scrollTop()).toBe(0);
    const x = box.x + box.width * 0.4;
    await touch.swipe({ x, y: box.y + box.height - 40 }, { x, y: box.y + 60 }, 16, 250);
    expect(await scrollTop()).toBeGreaterThan(150);
    await expect(page.locator(SHEET)).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath("list-swiped.png") });

    const visible = await page.evaluate(() => {
      const l = document.querySelector(".m-sheet-list")!;
      const lr = l.getBoundingClientRect();
      const row = [...l.querySelectorAll<HTMLElement>(".m-result .m-icon[aria-pressed='false']")].find((e) => {
        const r = e.getBoundingClientRect();
        return r.top >= lr.top && r.bottom <= lr.bottom;
      });
      return row?.getAttribute("aria-label") ?? null;
    });
    expect(visible).toMatch(/^Add .+ to watchlist$/);
    await touch.tapEl(`.m-sheet .m-result .m-icon[aria-label="${visible}"]`);
    const symbol = visible!.replace(/^Add /, "").replace(/ to watchlist$/, "");
    await expect.poll(async () => JSON.parse((await stored(page, "th-mobile-watchlist:v1")) ?? "{}").symbols ?? []).toContain(symbol);
  });

  test("touch-swipe on the chip row scrolls it horizontally without switching symbol", async ({ page }) => {
    const touch = await Touch.create(page);
    await page.addInitScript(() => {
      localStorage.setItem("th-mobile-watchlist:v1", JSON.stringify({ v: 1, symbols: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "PYTHUSDT", "ZECUSDT", "DOGEUSDT", "ANTUSDT", "PENGUUSDT"] }));
    });
    await openMobile(page);
    const row = page.locator(CHIP_ROW);
    const from = await touch.center('.m-chip[aria-label="Symbol SOLUSDT"]');
    await touch.swipe(from, { x: from.x - 180, y: from.y }, 12, 700);
    expect(await row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(80);
    expect(await header(page)).toBe("BTC/USDT Perp");
    await expect(page.locator(SHEET)).toHaveCount(0);
  });

  test("long-press on a chip opens edit mode without switching to the symbol under the finger", async ({ page }, testInfo) => {
    const touch = await Touch.create(page);
    await openMobile(page);
    for (const chip of ["Symbol BTCUSDT", "Symbol SOLUSDT", "Symbol PYTHUSDT"]) {
      await openMobile(page);
      const before = await header(page);
      await touch.longPress(await touch.center(`.m-chip[aria-label="${chip}"]`));
      await expect(page.locator(SHEET), `sheet after long-press ${chip}`).toHaveCount(1);
      await expect(page.locator(CHIP_ROW)).toHaveAttribute("data-edit", "true");
      expect(await header(page), `chart symbol after long-press ${chip}`).toBe(before);
      await page.screenshot({ path: testInfo.outputPath(`longpress-${chip.replace(" ", "-")}.png`) });
      // a following real tap inside the sheet still works
      await touch.tapEl(".m-sheet .m-result .m-result-main[aria-label=\"ETHUSDT\"]");
      await expect.poll(() => header(page)).toBe("ETH/USDT Perp");
    }
  });

  test("short tap on a chip still switches symbol", async ({ page }) => {
    const touch = await Touch.create(page);
    await openMobile(page);
    await touch.tap(await touch.center('.m-chip[aria-label="Symbol SOLUSDT"]'), 60);
    await expect.poll(() => header(page)).toBe("SOL/USDT Perp");
    await expect(page.locator(SHEET)).toHaveCount(0);
  });
});
