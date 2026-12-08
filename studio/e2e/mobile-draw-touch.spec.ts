/**
 * Mobile drawing tools, real touch input on an iPhone 15 Pro emulation.
 * Every gesture goes through CDP Input.dispatchTouchEvent (touchStart / touchMove / touchEnd).
 * No mouse events, no page.click, no logic-only shortcuts. Tools are enumerated from lib/mobile/tools.ts.
 * Network is fixture-backed (e2e/fixtures), so the same spec runs against production or a local server.
 */
import { test, expect, type CDPSession, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { MOBILE_TOOLS } from "../lib/mobile/tools.ts";

const FIX = path.join(import.meta.dirname, "fixtures");
const fixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");
const KLINES = fixture("klines-btcusdt-30.json");
const LAST_BAR: number = JSON.parse(KLINES).candles.at(-1).time;
const INTERVAL_SEC = 1800;
const URL = "/mobile?e2e=1";

type Cross = { x: number; y: number };
type Range = { from: number; to: number };
type Drawing = { type: string; time?: number; price?: number; a?: { time: number; price: number }; b?: { time: number; price: number } };
type Snap = { cross: Cross | null; draws: Drawing[]; vr: Range | null; pr: Range | null; on: string | null; overlay: boolean; keyLines: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Touch {
  constructor(readonly page: Page, private readonly cdp: CDPSession) {}
  private send(type: "touchStart" | "touchMove" | "touchEnd", p?: Cross) {
    return this.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 0, radiusX: 1, radiusY: 1, force: 1 }] : [] });
  }
  async drag(from: Cross, to: Cross, steps = 12) {
    await this.send("touchStart", from);
    for (let i = 1; i <= steps; i++) {
      await this.send("touchMove", { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
      await sleep(16);
    }
    await this.send("touchEnd");
    await sleep(250);
  }
  async tap(p: Cross, holdMs = 60, settleMs = 350) {
    await this.send("touchStart", p);
    await sleep(holdMs);
    await this.send("touchEnd");
    await sleep(settleMs);
  }
  async tapEl(selector: string) {
    const box = await this.page.locator(selector).first().boundingBox();
    if (!box) throw new Error(`no element ${selector}`);
    await this.tap({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }
  async state(): Promise<Snap> {
    return this.page.evaluate(() => ({
      cross: window.__thTest!.crosshair(),
      draws: window.__thTest!.drawings() as unknown as Drawing[],
      vr: window.__thTest!.visibleRange() as unknown as Range | null,
      pr: window.__thTest!.priceRange(),
      on: document.querySelector<HTMLElement>(".m-tool.is-on")?.dataset.tool ?? null,
      overlay: !!document.querySelector('[data-testid="m-crosshair"]'),
      keyLines: Number(document.querySelector<HTMLElement>(".m-stage")?.dataset.keyLines ?? -1),
    }));
  }
  async overlay() {
    const box = await this.page.getByTestId("m-crosshair").boundingBox();
    if (!box) throw new Error("crosshair overlay is not mounted");
    return box;
  }
  async at(c: Cross) {
    return this.page.evaluate((p) => ({ time: window.__thTest!.timeAtX(p.x), price: window.__thTest!.priceAtY(p.y) }), c);
  }
  /** Composite every chart canvas into one bitmap, kept in the page, to diff before/after a placement. */
  snapshot() {
    return this.page.evaluate(() => {
      const host = document.querySelector(".m-chart") as HTMLElement;
      const rect = host.getBoundingClientRect();
      const c = document.createElement("canvas");
      c.width = Math.round(rect.width); c.height = Math.round(rect.height);
      const ctx = c.getContext("2d")!;
      for (const cv of host.querySelectorAll("canvas")) {
        const r = cv.getBoundingClientRect();
        ctx.drawImage(cv, r.left - rect.left, r.top - rect.top, r.width, r.height);
      }
      (window as unknown as { __snap: ImageData }).__snap = ctx.getImageData(0, 0, c.width, c.height);
    });
  }
  /** Bounding box (CSS px, chart-host coords) of pixels that changed since snapshot(), inside the pane. */
  diffBox(paneRight: number) {
    return this.page.evaluate((limitX) => {
      const host = document.querySelector(".m-chart") as HTMLElement;
      const rect = host.getBoundingClientRect();
      const before = (window as unknown as { __snap: ImageData }).__snap;
      const c = document.createElement("canvas");
      c.width = before.width; c.height = before.height;
      const ctx = c.getContext("2d")!;
      for (const cv of host.querySelectorAll("canvas")) {
        const r = cv.getBoundingClientRect();
        ctx.drawImage(cv, r.left - rect.left, r.top - rect.top, r.width, r.height);
      }
      const after = ctx.getImageData(0, 0, c.width, c.height);
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      for (let y = 0; y < after.height; y++) for (let x = 0; x < Math.min(after.width, limitX); x++) {
        const i = (y * after.width + x) * 4;
        const d = Math.abs(after.data[i] - before.data[i]) + Math.abs(after.data[i + 1] - before.data[i + 1]) + Math.abs(after.data[i + 2] - before.data[i + 2]);
        if (d > 60) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      return x1 < 0 ? null : { x0, y0, x1, y1 };
    }, paneRight);
  }
}

async function open(page: Page, opts: { storage?: Record<string, string>; keyLevels500?: boolean } = {}) {
  await page.route("**/api/klines**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: KLINES }));
  await page.route("**/api/liq-heatmap**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: fixture("liq-heatmap-btcusdt.json") }));
  await page.route("**/api/key-levels**", (r) => opts.keyLevels500
    ? r.fulfill({ status: 500, body: "boom" })
    : r.fulfill({ status: 200, contentType: "application/json", body: fixture("key-levels-btcusdt.json") }));
  if (opts.storage) await page.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, opts.storage);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".tv-lightweight-charts");
  await page.waitForFunction(() => !!window.__thTest && !!window.__thTest.visibleRange() && !!window.__thTest.priceRange());
  await sleep(2500);
  const cdp = await page.context().newCDPSession(page);
  return { t: new Touch(page, cdp), errors };
}

async function openToolbar(t: Touch) {
  if (!(await t.page.locator('[data-tool="select"]').count())) await t.tapEl('[aria-label="Expand drawing tools"]');
  await t.page.waitForSelector('[data-tool="select"]');
  await sleep(300);
}

const sameRange = (a: Range | null, b: Range | null) => !!a && !!b && a.from === b.from && a.to === b.to;
const closePrice = (a: Range | null, b: Range | null) => !!a && !!b && Math.abs(a.from - b.from) / b.from < 0.002 && Math.abs(a.to - b.to) / b.to < 0.002;
function expectStable(now: Snap, base: Snap, label: string) {
  expect(sameRange(now.vr, base.vr), `${label}: visible time range moved`).toBe(true);
  expect(closePrice(now.pr, base.pr), `${label}: price range rescaled`).toBe(true);
}
const pointsOf = (d: Drawing) => (d.a && d.b ? [d.a, d.b] : [{ time: d.time!, price: d.price! }]);

test.describe("mobile drawing tools: real touch", () => {
  for (const spec of MOBILE_TOOLS.filter((x) => x.id !== "select" && x.id !== "crosshair")) {
    const tool = spec.id;
    const two = spec.pointsNeeded === 2;

    test(`${tool}: arm, drag crosshair, tap places at the crosshair, chart stays put`, async ({ page }) => {
      const { t, errors } = await open(page);
      await openToolbar(t);
      const base = await t.state();
      await t.snapshot();

      await t.tapEl(`[data-tool="${tool}"]`);
      let st = await t.state();
      await expect(page.locator(`[data-tool="${tool}"]`)).toHaveAttribute("aria-pressed", "true");
      expect(st.overlay, "crosshair overlay mounted").toBe(true);
      expect(st.cross).not.toBeNull();
      expectStable(st, base, "arming");

      // relative drag: crosshair moves by the finger delta, nothing is drawn, the chart does not pan
      const ob = await t.overlay();
      const c0 = st.cross!;
      const f0 = { x: ob.x + 90, y: ob.y + 80 };
      const f1 = { x: f0.x - 40, y: f0.y + 50 };
      await t.drag(f0, f1);
      st = await t.state();
      expect(Math.abs(st.cross!.x - c0.x - (f1.x - f0.x))).toBeLessThanOrEqual(3);
      expect(Math.abs(st.cross!.y - c0.y - (f1.y - f0.y))).toBeLessThanOrEqual(3);
      expect(st.draws).toHaveLength(0);
      expectStable(st, base, "drag");

      // tap far away from the crosshair: the point goes to the crosshair, not the finger
      const exp1 = await t.at(st.cross!);
      const cross1 = st.cross!;
      await t.tap({ x: ob.x + 200, y: ob.y + ob.height - 70 });
      st = await t.state();
      let cross2 = cross1;
      let exp2 = exp1;
      if (two) {
        expect(st.draws, "first tap only anchors").toHaveLength(0);
        expect(st.on, "tool stays armed after the first tap").toBe(tool);
        await t.drag({ x: ob.x + 100, y: ob.y + 330 }, { x: ob.x + 140, y: ob.y + 280 });
        cross2 = (await t.state()).cross!;
        exp2 = await t.at(cross2);
        await t.tap({ x: ob.x + 260, y: ob.y + 120 });
        st = await t.state();
      }
      expect(st.draws).toHaveLength(1);
      expect(st.on, "tool returns to select").toBe("select");
      expect(st.overlay).toBe(false);
      expectStable(st, base, "placement");

      const pts = pointsOf(st.draws[0]);
      const exps = two ? [exp1, exp2] : [exp1];
      pts.slice(0, exps.length).forEach((p, i) => {
        expect(p.time).toBe(exps[i].time);
        expect(p.price).toBeCloseTo(exps[i].price!, 6);
      });

      // independent pixel check: what was painted sits where the crosshair was
      await sleep(300);
      const box = await t.diffBox(ob.width - 4);
      expect(box, "something was painted").not.toBeNull();
      const want = (two && tool !== "horizontal-ray" ? [cross1, cross2] : [cross1]);
      for (const c of want) {
        expect(c.x).toBeGreaterThanOrEqual(box!.x0 - 10);
        expect(c.x).toBeLessThanOrEqual(box!.x1 + 10);
        expect(c.y).toBeGreaterThanOrEqual(box!.y0 - 10);
        expect(c.y).toBeLessThanOrEqual(box!.y1 + 10);
      }
      if (tool === "horizontal-line") expect(Math.abs((box!.y0 + box!.y1) / 2 - cross1.y)).toBeLessThanOrEqual(6);
      expect(errors).toEqual([]);
    });

    test(`${tool}: placement in the empty area right of the candles`, async ({ page }) => {
      const { t } = await open(page);
      await openToolbar(t);
      const base = await t.state();
      await t.tapEl(`[data-tool="${tool}"]`);
      const ob = await t.overlay();
      await t.drag({ x: ob.x + 60, y: ob.y + 300 }, { x: ob.x + 420, y: ob.y + 280 }, 20);
      let st = await t.state();
      const e1 = await t.at(st.cross!);
      expect(e1.time!, "crosshair is past the last bar").toBeGreaterThan(LAST_BAR);
      await t.tap({ x: ob.x + 100, y: ob.y + ob.height - 60 });
      let e2 = e1;
      if (two) {
        await t.drag({ x: ob.x + 200, y: ob.y + 200 }, { x: ob.x + 192, y: ob.y + 240 });
        e2 = await t.at((await t.state()).cross!);
        await t.tap({ x: ob.x + 120, y: ob.y + 120 });
      }
      st = await t.state();
      expect(st.draws).toHaveLength(1);
      const pts = pointsOf(st.draws[0]);
      expect(pts[0].time).toBeGreaterThan(LAST_BAR);
      expect(Math.abs(pts[0].time - e1.time!)).toBeLessThanOrEqual(INTERVAL_SEC);
      if (two && tool !== "horizontal-ray") {
        expect(pts[1].time).toBeGreaterThan(LAST_BAR);
        expect(Math.abs(pts[1].time - e2.time!)).toBeLessThanOrEqual(INTERVAL_SEC);
      }
      expectStable(st, base, "empty-area placement");
    });
  }

  test("crosshair tool: measuring cursor, readout follows the drag, taps place nothing, exits to select", async ({ page }) => {
    const { t } = await open(page);
    await openToolbar(t);
    const base = await t.state();
    await t.tapEl('[data-tool="crosshair"]');
    let st = await t.state();
    expect(st.overlay).toBe(true);
    const ob = await t.overlay();
    await t.drag({ x: ob.x + 90, y: ob.y + 80 }, { x: ob.x + 50, y: ob.y + 130 });
    st = await t.state();
    const chip = await page.locator(".m-crosshair-chip.is-price").innerText();
    const exp = await t.page.evaluate((y) => window.__thTest!.priceAtY(y), st.cross!.y);
    expect(Math.abs(Number(chip.replace(/,/g, "")) - exp!) / exp!).toBeLessThan(0.0005);
    await t.tap({ x: ob.x + 150, y: ob.y + 150 });
    expect((await t.state()).draws).toHaveLength(0);
    await t.drag({ x: ob.x + 60, y: ob.y + 250 }, { x: ob.x + 440, y: ob.y + 250 }, 20);
    st = await t.state();
    expect((await t.at(st.cross!)).time!).toBeGreaterThan(LAST_BAR);
    expectStable(st, base, "crosshair tool");
    await t.tapEl('[data-tool="crosshair"]');
    st = await t.state();
    expect(st.on).toBe("select");
    expect(st.overlay).toBe(false);
  });

  test("select tool: a finger drag pans the chart and creates nothing", async ({ page }) => {
    const { t } = await open(page);
    await openToolbar(t);
    const base = await t.state();
    const box = (await page.locator(".m-chart").boundingBox())!;
    expect((await t.state()).overlay).toBe(false);
    await t.drag({ x: 250, y: box.y + 200 }, { x: 120, y: box.y + 200 });
    const st = await t.state();
    expect(sameRange(st.vr, base.vr)).toBe(false);
    expect(st.draws).toHaveLength(0);
  });

  test("gestures: rapid taps count, a long press does not place, re-tapping the icon clears a half-placed draft", async ({ page }) => {
    const { t } = await open(page);
    await openToolbar(t);
    await t.tapEl('[data-tool="trend-line"]');
    const ob = await t.overlay();
    const p = { x: ob.x + 200, y: ob.y + ob.height - 60 };
    await t.tap(p, 40, 80);
    await t.tap(p, 40, 400);
    expect((await t.state()).draws.map((d) => d.type)).toEqual(["trend-line"]);

    await t.tapEl('[data-tool="horizontal-line"]');
    await t.tap(p, 650);
    let st = await t.state();
    expect(st.draws).toHaveLength(1);
    expect(st.on).toBe("horizontal-line");

    await t.tapEl('[data-tool="rectangle"]');
    await t.tap(p);
    await t.tapEl('[data-tool="rectangle"]');
    await t.tap(p);
    st = await t.state();
    expect(st.draws, "second tap after cancel is a first tap again").toHaveLength(1);
    expect(st.on).toBe("rectangle");
  });

  test("select: a placed horizontal line can be picked and its handle dragged", async ({ page }) => {
    const { t } = await open(page);
    await openToolbar(t);
    await t.tapEl('[data-tool="horizontal-line"]');
    const ob = await t.overlay();
    await t.drag({ x: ob.x + 90, y: ob.y + 80 }, { x: ob.x + 60, y: ob.y + 60 });
    const at = (await t.state()).cross!;
    await t.tap({ x: ob.x + 200, y: ob.y + ob.height - 60 });
    const placed = (await t.state()).draws[0];
    // the drawing is selected after placement; drag its anchor handle down 40px
    const handle = { x: ob.x + at.x, y: ob.y + at.y };
    await t.drag(handle, { x: handle.x, y: handle.y + 40 });
    const moved = (await t.state()).draws[0];
    expect(moved.price!).toBeLessThan(placed.price!);
  });
});

test.describe("liquidation lines and overlay toggles", () => {
  test("BTC liquidation lines show with clean storage; toggles never move or rescale the chart", async ({ page }) => {
    const { t } = await open(page);
    const base = await t.state();
    expect(base.keyLines, "cluster lines drawn by default").toBeGreaterThan(0);
    await expect(page.locator('[data-action="key-clusters"]')).toHaveAttribute("aria-pressed", "true");
    for (const action of ["key-walls", "key-clusters", "key-pain", "liq", "key-clusters", "key-walls", "key-pain", "liq"]) {
      await t.tapEl(`[data-action="${action}"]`);
      await sleep(400);
      expectStable(await t.state(), base, `toggle ${action}`);
    }
    expect((await t.state()).keyLines).toBe(base.keyLines);
    await openToolbar(t);
    await t.tapEl('[data-tool="rectangle"]');
    const armed = await t.state();
    await t.tapEl('[data-action="key-clusters"]');
    await sleep(400);
    const after = await t.state();
    expectStable(after, armed, "toggle while armed");
    expect(after.on).toBe("rectangle");
  });

  test("a saved clusters:false toggle hides the cluster lines (the way Wake's lines went missing)", async ({ page }) => {
    const { t } = await open(page, { storage: { "th-mobile-key-levels": JSON.stringify({ walls: false, clusters: false, maxPain: false }) } });
    expect((await t.state()).keyLines).toBe(0);
    await t.tapEl('[data-action="key-clusters"]');
    await sleep(400);
    expect((await t.state()).keyLines).toBeGreaterThan(0);
  });

  test("/api/key-levels 500 does not throw and the chart still renders", async ({ page }) => {
    const { t, errors } = await open(page, { keyLevels500: true });
    expect((await t.state()).keyLines).toBe(0);
    await expect(page.locator(".tv-lightweight-charts")).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});
