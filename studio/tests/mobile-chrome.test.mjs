import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chartThemeOptions } from "../lib/chart-theme.ts";
import {
  MOBILE_THEME_BOOTSTRAP,
  MOBILE_THEME_DARK,
  MOBILE_THEME_LIGHT,
  formatMobileAxisTime,
  insetTimeTick,
  mobileChartTitle,
  mobileLiqToggleState,
  mobileThemeFromScheme,
} from "../lib/mobile/chrome.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("mobile title is short enough for an iPhone width", () => {
  assert.equal(mobileChartTitle("BTCUSDT"), "BTC/USDT Perp");
  assert.equal(mobileChartTitle("ETHUSDT"), "ETH/USDT Perp");
  assert.equal(mobileChartTitle("1000PEPEUSDT"), "1000PEPE/USDT Perp");
  for (const symbol of ["BTCUSDT", "ETHUSDT", "SOLUSDT", "PYTHUSDT", "ZECUSDT"]) {
    const title = mobileChartTitle(symbol);
    assert.ok(title.length <= 18, title);
    assert.equal(title.includes("PERPETUAL"), false);
    assert.equal(title.includes("…"), false);
    assert.equal(title.includes("..."), false);
  }
  const chart = read("../app/mobile/mobile-chart.tsx");
  assert.match(chart, /mobileChartTitle\(/);
  assert.doesNotMatch(chart, /PERPETUAL FUT/);
});

test("empty liquidation state draws nothing over the candles", () => {
  assert.deepEqual(mobileLiqToggleState(true, 0), { chartGlyph: null, toggle: "empty" });
  assert.deepEqual(mobileLiqToggleState(true, 3), { chartGlyph: null, toggle: "on" });
  assert.deepEqual(mobileLiqToggleState(false, 0), { chartGlyph: null, toggle: "off" });
  const chart = read("../app/mobile/mobile-chart.tsx");
  assert.doesNotMatch(chart, /∅/);
  assert.doesNotMatch(chart, /data-liq-empty/);
  assert.match(chart, /data-liq-state=\{mobileLiqToggleState/);
  assert.match(read("../app/mobile/mobile.css"), /\.m-icon\.is-empty/);
});

test("mobile theme follows prefers-color-scheme and recolors the chart", () => {
  assert.equal(mobileThemeFromScheme(true), "light");
  assert.equal(mobileThemeFromScheme(false), "dark");
  assert.equal(chartThemeOptions("light").layout.background.color, "#ffffff");
  assert.equal(chartThemeOptions("dark").layout.background.color, "#0b1017");
  assert.equal(chartThemeOptions("light").layout.textColor, "#434651");
  assert.equal(chartThemeOptions("dark").grid.vertLines.color, "#17202b");
  assert.match(MOBILE_THEME_BOOTSTRAP, /prefers-color-scheme: light/);
  assert.match(MOBILE_THEME_BOOTSTRAP, /theme-light/);
  assert.doesNotMatch(MOBILE_THEME_BOOTSTRAP, /localStorage/);
  const page = read("../app/mobile/page.tsx");
  assert.match(page, /MOBILE_THEME_BOOTSTRAP/);
  assert.match(page, /prefers-color-scheme: light/);
  assert.match(page, /prefers-color-scheme: dark/);
  assert.match(page, /MOBILE_THEME_LIGHT/);
  assert.match(page, /MOBILE_THEME_DARK/);
  assert.equal(MOBILE_THEME_LIGHT, "#f5f7fa");
  assert.equal(MOBILE_THEME_DARK, "#131722");
  const chart = read("../app/mobile/mobile-chart.tsx");
  assert.match(chart, /matchMedia\("\(prefers-color-scheme: light\)"\)/);
  assert.match(chart, /chartThemeOptions\(/);
  assert.match(chart, /applyDocumentColorScheme\(/);
  const theme = read("../lib/theme.ts");
  const start = theme.indexOf("export function applyDocumentColorScheme");
  const next = theme.indexOf("\nexport function ", start + 1);
  const body = theme.slice(start, next === -1 ? theme.length : next);
  assert.match(body, /THEME_LIGHT_CLASS|theme-light/);
  assert.doesNotMatch(body, /writeStoredTheme|setItem/);
});

test("symbol chips scroll instead of clipping the last chip", () => {
  const css = read("../app/mobile/mobile.css");
  assert.match(css, /\.m-controls\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.m-scroll\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(css, /\.m-scroll\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.m-scroll::after\s*\{[^}]*flex:\s*0 0/);
  const chart = read("../app/mobile/mobile-chart.tsx");
  assert.match(chart, /aria-label=\{`Symbol \$\{item\}`\}/);
  assert.match(chart, /aria-label=\{`Timeframe \$\{item\.label\}`\}/);
});

test("leftmost time label stays a full HH:mm instead of a clipped 00", () => {
  const midnight = Date.UTC(2026, 11, 6, 0, 0, 0) / 1000;
  const morning = Date.UTC(2026, 11, 6, 9, 30, 0) / 1000;
  assert.equal(formatMobileAxisTime(midnight), "00:00");
  assert.equal(formatMobileAxisTime(morning), "09:30");
  assert.match(formatMobileAxisTime(morning), /^\d{2}:\d{2}$/);
  const inset = insetTimeTick(4, 36, 390);
  assert.equal(inset.align, "left");
  assert.equal(inset.x, 0);
  assert.ok(inset.x + 36 <= 390);
  const mid = insetTimeTick(120, 36, 390);
  assert.equal(mid.align, "center");
  assert.equal(mid.x, 120);
  const chart = read("../app/mobile/mobile-chart.tsx");
  assert.match(chart, /data-time-edge/);
  assert.match(chart, /formatMobileAxisTime\(/);
});

test("icon-only mobile controls expose an accessible name", () => {
  const sources = [read("../app/mobile/mobile-chart.tsx"), read("../app/mobile/alerts-panel.tsx")];
  for (const src of sources) {
    const buttons = src.match(/<button\b[^>]*>/g) ?? [];
    for (const button of buttons) {
      if (!button.includes("m-icon") && !button.includes("m-tool")) continue;
      assert.match(button, /aria-label=/, button);
    }
  }
  const chart = read("../app/mobile/mobile-chart.tsx");
  assert.match(chart, /aria-label="Chart"/);
  assert.match(chart, /aria-label="Alerts"/);
});
