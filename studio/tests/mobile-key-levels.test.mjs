import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  MOBILE_KEY_LEVEL_DEFAULTS,
  keyLevelLineSpan,
  mobileKeyLevelLines,
  readMobileKeyLevelToggles,
  writeMobileKeyLevelToggles,
} from "../lib/mobile/key-level-lines.ts";

const cluster = (side, price, intensityUsd) => ({ side, price, intensityUsd, lo: price - 1, hi: price + 1 });

const sample = {
  clusters: {
    long: cluster("long", 90, 10),
    short: cluster("short", 110, 40),
    longTop: [],
    shortTop: [cluster("short", 120, 5), cluster("short", 110, 1)],
  },
  maxPain: { price: 95 },
  walls: [
    { side: "buy", price: 80, notionalUsd: 2e6 },
    { side: "sell", price: 130, notionalUsd: 4e6 },
  ],
};

test("key-level lines follow the category toggles and keep exact prices", () => {
  const all = mobileKeyLevelLines(sample, { walls: true, clusters: true, maxPain: true });
  assert.deepEqual(all.map((line) => line.price).sort((a, b) => a - b), [80, 90, 95, 110, 120, 130]);
  const clusters = mobileKeyLevelLines(sample, { walls: false, clusters: true, maxPain: false });
  assert.deepEqual(clusters.map((line) => [line.kind, line.price]), [
    ["liq-short", 120],
    ["liq-short", 110],
    ["liq-long", 90],
  ]);
  const duplicate = clusters.find((line) => line.price === 110);
  assert.equal(duplicate.kind, "liq-short");
  const walls = mobileKeyLevelLines(sample, { walls: true, clusters: false, maxPain: false });
  assert.deepEqual(walls.map((line) => line.kind).sort(), ["wall-buy", "wall-sell"]);
  const pain = mobileKeyLevelLines(sample, { walls: false, clusters: false, maxPain: true });
  assert.deepEqual(pain.map((line) => line.kind), ["pain"]);
  assert.equal(pain[0].price, 95);
});

test("stronger key levels are wider and more opaque than weaker ones of the same kind", () => {
  const lines = mobileKeyLevelLines(sample, { walls: true, clusters: true, maxPain: true });
  const strong = lines.find((line) => line.price === 110);
  const weak = lines.find((line) => line.price === 120);
  assert.ok(strong.width > weak.width);
  assert.ok(strong.alpha > weak.alpha);
  assert.equal(strong.color, "#f23645");
  assert.equal(lines.find((line) => line.kind === "liq-long").color, "#089981");
  assert.equal(lines.find((line) => line.kind === "wall-buy").color, "#0f8f55");
  assert.equal(lines.find((line) => line.kind === "wall-sell").color, "#e05460");
  assert.equal(lines.find((line) => line.kind === "pain").color, "#7c5cbf");
});

test("a line at the last price stops short of the price tag; other lines span the pane", () => {
  assert.deepEqual(keyLevelLineSpan(300, 100, 100), { x1: 0, x2: 272 });
  assert.deepEqual(keyLevelLineSpan(300, 40, 100), { x1: 0, x2: 300 });
  assert.equal(keyLevelLineSpan(0, 40, 100), null);
  const primitive = readFileSync(new URL("../lib/mobile/key-level-primitive.ts", import.meta.url), "utf8");
  assert.match(primitive, /keyLevelLineSpan\(mediaSize\.width/);
  assert.doesNotMatch(primitive, /autoscaleInfo/);
});

test("key-level toggles default to liquidation clusters only and stored choices override", () => {
  assert.deepEqual(MOBILE_KEY_LEVEL_DEFAULTS, { walls: false, clusters: true, maxPain: false });
  assert.deepEqual(readMobileKeyLevelToggles(null), MOBILE_KEY_LEVEL_DEFAULTS);
  assert.deepEqual(readMobileKeyLevelToggles({ getItem: () => null }), MOBILE_KEY_LEVEL_DEFAULTS);
  assert.deepEqual(
    readMobileKeyLevelToggles({ getItem: () => JSON.stringify({ walls: true, clusters: false, maxPain: true }) }),
    { walls: true, clusters: false, maxPain: true },
  );
  assert.deepEqual(
    readMobileKeyLevelToggles({ getItem: () => "{\"walls\":true}" }),
    { walls: true, clusters: true, maxPain: false },
  );
  assert.deepEqual(readMobileKeyLevelToggles({ getItem: () => { throw new Error("denied"); } }), MOBILE_KEY_LEVEL_DEFAULTS);
  assert.deepEqual(readMobileKeyLevelToggles({ getItem: () => "not-json" }), MOBILE_KEY_LEVEL_DEFAULTS);
  assert.deepEqual(readMobileKeyLevelToggles({ getItem: () => "null" }), MOBILE_KEY_LEVEL_DEFAULTS);
  assert.deepEqual(readMobileKeyLevelToggles({ getItem: () => "[]" }), MOBILE_KEY_LEVEL_DEFAULTS);
  assert.equal(readMobileKeyLevelToggles({ getItem: () => "{\"clusters\":\"yes\",\"walls\":1}" }).clusters, true);
  const saved = new Map();
  const storage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  writeMobileKeyLevelToggles(storage, { walls: true, clusters: true, maxPain: false });
  assert.deepEqual(readMobileKeyLevelToggles(storage), { walls: true, clusters: true, maxPain: false });
  assert.doesNotThrow(() => writeMobileKeyLevelToggles({ setItem: () => { throw new Error("denied"); } }, MOBILE_KEY_LEVEL_DEFAULTS));
});

test("mobile key-level toggles paint lines and never rescale the chart", () => {
  const chart = readFileSync(new URL("../app/mobile/mobile-chart.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../app/mobile/mobile.css", import.meta.url), "utf8");
  assert.doesNotMatch(chart, /KeyLevelsLadder|capMobileBadges|stackBadgeYs|m-badge/);
  assert.match(chart, /Show buy and sell walls|Hide buy and sell walls/);
  assert.match(chart, /Show liquidation clusters|Hide liquidation clusters/);
  assert.match(chart, /Show options max pain|Hide options max pain/);
  assert.match(chart, /readMobileKeyLevelToggles/);
  assert.match(chart, /mobileKeyLevelLines/);
  assert.match(chart, /setLines\(/);
  assert.doesNotMatch(css, /\.m-badge\b/);
  const app = css.match(/\.m-app\s*\{[^}]*\}/)?.[0] ?? "";
  assert.doesNotMatch(app, /padding-top:\s*env\(safe-area-inset-top\)/);
  assert.match(css, /\.m-head\s*\{[^}]*calc\(6px \+ env\(safe-area-inset-top\)\)/);
  assert.match(css, /\.m-tabs\s*\{[^}]*padding-bottom:\s*env\(safe-area-inset-bottom\)/);
  for (const name of ["showWalls", "showClusters", "showMaxPain"]) {
    const bodies = [...chart.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\n {2}\}, \[([^\]]*)\]\);/g)]
      .filter((match) => new RegExp(`\\b${name}\\b`).test(match[2]))
      .map((match) => match[1]);
    assert.ok(bodies.length > 0, `${name} drives an effect`);
    for (const body of bodies) {
      assert.doesNotMatch(body, /fitContent|fitChartView|setVisibleLogicalRange|setVisibleRange|priceScale\(|addSeries|removeSeries|applyOptions/, name);
    }
  }
});
