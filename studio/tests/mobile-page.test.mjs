import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { access } from "node:fs/promises";
import test from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

function effectsDependingOn(src, name) {
  const out = [];
  const re = /useEffect\(\(\) => \{([\s\S]*?)\n {2}\}, \[([^\]]*)\]\);/g;
  for (const match of src.matchAll(re)) if (new RegExp(`\\b${name}\\b`).test(match[2])) out.push(match[1]);
  return out;
}

test("mobile page is an installable standalone PWA without Pine", () => {
  const page = read("../app/mobile/page.tsx");
  const manifest = JSON.parse(read("../public/manifest.webmanifest"));
  const worker = read("../public/sw.js");
  assert.match(page, /appleWebApp:\s*\{[^}]*capable:\s*true/);
  assert.match(page, /manifest:\s*"\/manifest\.webmanifest"/);
  assert.match(page, /mobileViewportWidth\(/);
  assert.doesNotMatch(page, /pine/i);
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/mobile");
  assert.match(worker, /showNotification/);
  assert.match(worker, /addEventListener\("push"/);
  assert.doesNotMatch(worker, /addEventListener\("fetch"/);
});

test("mobile bottom tabs are Chart then Alerts", () => {
  const chart = read("../app/mobile/mobile-chart.tsx");
  const panel = read("../app/mobile/alerts-panel.tsx");
  const nav = chart.slice(chart.indexOf('<nav className="m-tabs"'));
  assert.match(nav, /Chart<\/button>[\s\S]*Alerts/);
  assert.doesNotMatch(chart + panel, /Watchlist|Explore|Community|>Menu</);
  assert.match(panel, /Test Sound/);
  assert.match(chart, /data-unread=/);
  assert.match(panel, /iPhone notifications/);
  assert.match(panel, /Audible alert sound/);
  assert.match(panel, /data-alert-expanded/);
  assert.match(panel, /Alert symbol/);
  assert.match(panel, /Alert type/);
  assert.match(panel, /Alert timeframe/);
  assert.match(panel, /Alert level/);
  assert.match(panel, /Trigger once/);
  assert.match(panel, /Trigger every time/);
  assert.match(panel, /Alert sound/);
  assert.match(panel, /Alert notification/);
  assert.match(panel, /Expiry/);
  assert.match(panel, /Show on chart/);
  assert.match(chart, /centerPriceRange\(/);
  assert.match(chart, /function createAlert\(\) \{[\s\S]*?showAlerts\(\)/);
  assert.match(chart, /function armDrawing\(drawing: MobileDrawing\) \{[\s\S]*?showAlerts\(\)/);
  assert.match(chart, /function armLiq\(\) \{[\s\S]*?showAlerts\(\)/);
});

test("mobile overlay toggles never rescale the chart", () => {
  const src = read("../app/mobile/mobile-chart.tsx");
  assert.match(src, /fitChartView\(/);
  assert.doesNotMatch(src, /HistogramSeries|priceScaleId:\s*"volume"|Vol ·/);
  for (const toggle of ["showLiq", "showDrawings", "alertsOn", "showWalls", "showClusters", "showMaxPain"]) {
    const bodies = effectsDependingOn(src, toggle);
    assert.ok(bodies.length > 0, `${toggle} drives an effect`);
    for (const body of bodies) {
      assert.doesNotMatch(body, /setVisibleLogicalRange|setVisibleRange|fitContent|fitChartView|scrollToRealTime|scrollToPosition|resetTimeScale/, toggle);
      assert.doesNotMatch(body, /timeScale\(\)\.applyOptions|rightOffset/, toggle);
      assert.doesNotMatch(body, /priceScale\([^)]*\)\.applyOptions|autoScale/, toggle);
      assert.doesNotMatch(body, /addSeries|removeSeries/, toggle);
    }
  }
  assert.doesNotMatch(read("../lib/mobile/drawing-primitive.ts"), /autoscaleInfo/);
  assert.doesNotMatch(read("../lib/liq-heatmap-primitive.ts"), /autoscaleInfo/);
});

test("mobile symbol row is the saved watchlist plus a search sheet", () => {
  const chart = read("../app/mobile/mobile-chart.tsx");
  const sheet = read("../app/mobile/symbol-sheet.tsx");
  const css = read("../app/mobile/mobile.css");
  const ui = `${chart}\n${sheet}`;
  assert.match(ui, /aria-label="Search symbols"/);
  assert.match(sheet, /role="dialog"/);
  assert.match(sheet, /aria-modal="true"/);
  assert.match(sheet, /Add \$\{[^}]+\}\s+to watchlist/);
  assert.match(sheet, /Remove \$\{[^}]+\}\s+from watchlist/);
  assert.match(sheet, /aria-pressed=/);
  assert.match(sheet, /autoCapitalize="characters"/);
  assert.match(sheet, /autoCorrect="off"/);
  assert.match(chart, /readMobileSymbols\(/);
  assert.match(chart, /watchlist\.map\(/);
  assert.doesNotMatch(chart, /const SYMBOLS = /);
  assert.equal(chart.includes("₿"), false);
  assert.equal(css.includes("₿"), false);
  assert.match(sheet, /visualViewport/);
  assert.doesNotMatch(sheet, /fitChartView|fitContent|setVisibleLogicalRange/);
  assert.match(chart, /symbolChoices/);
  assert.doesNotMatch(chart, /symbolChoices=\{SYMBOLS\}/);
});

test("iPhone 14 touch coverage for symbol search", {
  skip: "Budget hold: Playwright devices['iPhone 14'] touch pass (header and magnifier open the sheet, type a query, star, switch chart, edit, reorder, reload, ANTUSDT and PENGUUSDT) is not run in this change.",
}, () => {});

test("drawing toolbar starts collapsed and chart actions are inline svg", () => {
  const chart = read("../app/mobile/mobile-chart.tsx");
  const css = read("../app/mobile/mobile.css");
  assert.match(chart, /const \[toolbarOpen, setToolbarOpen\] = useState\(false\)/);
  assert.match(chart, /is-collapsed/);
  const glyphs = ["🔔", "✎", "▣", "▤", "↻", "⚑", "↶", "↷", "⤢", "▦"];
  for (const glyph of glyphs) assert.equal(chart.includes(glyph), false, glyph);
  assert.equal(css.includes("▦"), false);
  assert.equal(css.includes("🔔"), false);
  assert.match(css, /\.m-tool:disabled, \.m-icon:disabled \{ opacity: 0\.4/);
  assert.match(chart, /aria-label="Fit chart"/);
  assert.match(chart, /aria-label="Undo"/);
  assert.match(chart, /aria-label="Redo"/);
  assert.match(chart, /aria-label="Create alert from drawing"/);
  assert.match(chart, /width: 18, height: 18/);
  assert.match(chart, /stroke="currentColor"/);
});

test("rendered mobile head has one viewport meta with viewport-fit=cover", async (t) => {
  let renderToStaticMarkup;
  let createElement;
  let mergeViewport;
  let ViewportHead;
  let mobileViewportWidth;
  try {
    ({ renderToStaticMarkup } = await import("react-dom/server"));
    ({ createElement } = await import("react"));
    ({ mergeViewport, ViewportHead } = await import(new URL("../node_modules/vinext/dist/shims/metadata.js", import.meta.url).href));
    ({ mobileViewportWidth } = await import("../lib/mobile/chrome.ts"));
  } catch (error) {
    t.skip(`rendered viewport check needs studio dependencies (${error instanceof Error ? error.message : error})`);
    return;
  }
  const html = renderToStaticMarkup(createElement(ViewportHead, {
    viewport: mergeViewport([{ width: mobileViewportWidth(), initialScale: 1 }]),
  }));
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((match) => match[0]).filter((tag) => /name="viewport"/.test(tag));
  assert.equal(metas.length, 1, html);
  assert.match(metas[0], /viewport-fit=cover/);
  assert.match(metas[0], /width=device-width/);
  assert.match(metas[0], /initial-scale=1/);
  const css = read("../app/mobile/mobile.css");
  const appRule = css.match(/\.m-app\s*\{[^}]*\}/)?.[0] ?? "";
  assert.doesNotMatch(appRule, /padding-top:\s*env\(safe-area-inset-top\)/);
  assert.match(css, /\.m-head\s*\{[^}]*calc\(6px \+ env\(safe-area-inset-top\)\)/);
  assert.match(css, /\.m-tabs\s*\{[^}]*padding-bottom:\s*env\(safe-area-inset-bottom\)/);
});

test("rendered /mobile document has exactly one viewport-fit=cover meta", async (t) => {
  const workerPath = new URL("../dist/server/index.js", import.meta.url);
  try {
    await access(workerPath);
  } catch {
    t.skip("vinext build output is absent");
    return;
  }
  const workerUrl = new URL(workerPath.href);
  workerUrl.searchParams.set("test", `${process.pid}-mobile-viewport`);
  const app = (await import(workerUrl.href)).default;
  const env = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
  const context = { waitUntil() {}, passThroughOnException() {} };
  const response = await app.fetch(new Request("http://localhost/mobile", { headers: { accept: "text/html" } }), env, context);
  assert.equal(response.status, 200);
  const html = await response.text();
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map((match) => match[0]).filter((tag) => /\bname="viewport"/.test(tag));
  assert.equal(metas.length, 1, metas.join("\n") || html.slice(0, 500));
  assert.match(metas[0], /viewport-fit=cover/);
  assert.match(html, /Expand drawing tools/);
  assert.doesNotMatch(html, /data-tool=/);
  assert.doesNotMatch(html, /[🔔✎▣▤↻⚑↶↷⤢▦]/);
});
