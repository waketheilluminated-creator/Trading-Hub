import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  KEY_LEVEL_BIN_PCT,
  KEY_LEVEL_LEVERAGE_TIERS,
  KEY_LEVEL_MAINT_MARGIN,
  KEY_LEVEL_WALL_BAND,
  KEY_LEVEL_WALLS_PER_BOOK,
  KEY_LEVEL_WINDOW_MS,
  buildKeyLevelLadder,
  computeLiquidationClusters,
  nearestExpiryMaxPain,
  openedNotional,
  parseKeyLevelsSymbol,
  selectOrderWalls,
} from "../lib/key-levels.ts";
import { loadKeyLevels } from "../lib/key-levels-live.ts";
import { REPLAY_LEVERAGE_TIERS, REPLAY_MAINT_MARGIN, longLiqPrice, shortLiqPrice } from "../lib/replay/liq-replay.ts";

const AS_OF = Date.UTC(2026, 11, 6, 4, 30, 0);
const HOUR = 3_600_000;

function bar(hoursAgo, overrides = {}) {
  const close = overrides.close ?? 100;
  return {
    time: AS_OF - hoursAgo * HOUR,
    open: overrides.open ?? close,
    high: overrides.high ?? close,
    low: overrides.low ?? close,
    close,
    quoteVol: overrides.quoteVol ?? 0,
    oiUsd: overrides.oiUsd ?? null,
  };
}

test("opened notional is (volume + ΔOI) / 2, capped by volume, and never negative", () => {
  assert.equal(openedNotional(1000, 1000), 1000);
  assert.equal(openedNotional(1000, 40), 520);
  assert.equal(openedNotional(1000, -1500), 0);
  assert.equal(openedNotional(0, 50), 50);
  assert.equal(openedNotional(100, 300), 100);
  assert.equal(openedNotional(-5, 10), 10);
});

test("24h clusters use 0.5% bins, the H2 leverage mix, and ignore bars outside the window", () => {
  assert.equal(KEY_LEVEL_BIN_PCT, 0.5);
  assert.equal(KEY_LEVEL_WINDOW_MS, 24 * HOUR);
  assert.equal(KEY_LEVEL_MAINT_MARGIN, REPLAY_MAINT_MARGIN);
  assert.deepEqual(KEY_LEVEL_LEVERAGE_TIERS, REPLAY_LEVERAGE_TIERS);
  const entry = 100;
  const opened = 1000;
  const tierUsd = (weight) => opened * 0.5 * weight;
  const clusters = computeLiquidationClusters({
    mark: 100,
    asOf: AS_OF,
    series: [[
      bar(25, { quoteVol: 1e12, oiUsd: 1000, close: 100 }),
      bar(3, { oiUsd: 1000, close: 100 }),
      bar(2, { quoteVol: 1000, oiUsd: 2000, close: entry, low: 99, high: 101 }),
      bar(1, { quoteVol: 0, oiUsd: 2000, close: 100, low: 99, high: 101 }),
    ]],
  });
  assert.ok(clusters.long);
  assert.ok(clusters.short);
  assert.ok(clusters.long.price < 100);
  assert.ok(clusters.short.price > 100);
  assert.equal(clusters.long.intensityUsd, tierUsd(0.3));
  assert.equal(clusters.short.intensityUsd, tierUsd(0.3));
  assert.ok(Math.abs(clusters.long.price - longLiqPrice(entry, 25)) < 1e-6);
  assert.ok(Math.abs(clusters.short.price - shortLiqPrice(entry, 25)) < 1e-6);
  assert.ok(clusters.long.hi - clusters.long.lo <= 100 * 0.005 + 1e-9);
  const doubled = computeLiquidationClusters({
    mark: 100,
    asOf: AS_OF,
    series: [
      [bar(3, { oiUsd: 1000 }), bar(2, { quoteVol: 1000, oiUsd: 2000, close: 100, low: 99, high: 101 })],
      [bar(3, { oiUsd: 1000 }), bar(2, { quoteVol: 1000, oiUsd: 2000, close: 100, low: 99, high: 101 })],
    ],
  });
  assert.equal(doubled.long.intensityUsd, tierUsd(0.3) * 2);
});

test("a price path that already traded through a liquidation removes that level", () => {
  const clusters = computeLiquidationClusters({
    mark: 100,
    asOf: AS_OF,
    series: [[
      bar(3, { oiUsd: 1000, close: 100 }),
      bar(2, { quoteVol: 1000, oiUsd: 2000, close: 100, low: 100, high: 100 }),
      bar(1, { quoteVol: 0, oiUsd: 2000, close: 100, low: 96, high: 100 }),
    ]],
  });
  assert.ok(Math.abs(clusters.long.price - longLiqPrice(100, 10)) < 1e-6);
  assert.equal(clusters.long.intensityUsd, 150);
  assert.ok(Math.abs(clusters.short.price - shortLiqPrice(100, 25)) < 1e-6);
});

test("empty or non-positive marks produce no clusters", () => {
  assert.deepEqual(computeLiquidationClusters({ mark: 0, asOf: AS_OF, series: [] }), { long: null, short: null });
  assert.deepEqual(computeLiquidationClusters({ mark: Number.NaN, asOf: AS_OF, series: [[bar(1, { quoteVol: 10, oiUsd: 10 })]] }), { long: null, short: null });
});

test("order walls keep the two largest levels within ±10% per venue and market", () => {
  assert.equal(KEY_LEVEL_WALL_BAND, 0.1);
  assert.equal(KEY_LEVEL_WALLS_PER_BOOK, 2);
  const walls = selectOrderWalls([
    {
      venue: "binance",
      market: "spot",
      bids: [
        { price: 91, size: 10 },
        { price: 89, size: 100 },
        { price: Number.NaN, size: 10 },
        { price: 95, size: 0 },
      ],
      asks: [
        { price: 110, size: 1 },
        { price: 108, size: 20 },
        { price: 107, size: 1 },
        { price: 111, size: 50 },
      ],
    },
    {
      venue: "binance",
      market: "futures",
      contractSize: 0.01,
      bids: [{ price: 99, size: 1000 }],
      asks: [],
    },
    { venue: "okx", market: "futures", contractSize: 0, bids: [{ price: 100, size: 5 }], asks: [] },
  ], 100);
  const spot = walls.filter((wall) => wall.venue === "binance" && wall.market === "spot");
  assert.equal(spot.length, 2);
  assert.deepEqual(spot.map((wall) => wall.notionalUsd).sort((a, b) => b - a), [108 * 20, 91 * 10]);
  assert.equal(spot.find((wall) => wall.price === 108).side, "sell");
  assert.equal(spot.find((wall) => wall.price === 108).label, "Binance spot");
  assert.equal(spot.find((wall) => wall.price === 91).side, "buy");
  const futures = walls.filter((wall) => wall.market === "futures" && wall.venue === "binance");
  assert.equal(futures.length, 1);
  assert.equal(futures[0].notionalUsd, 99 * 1000 * 0.01);
  assert.equal(futures[0].label, "Binance futures");
  assert.equal(walls.some((wall) => wall.venue === "okx"), false);
  assert.equal(selectOrderWalls([], 100).length, 0);
  assert.equal(selectOrderWalls([{ venue: "coinbase", market: "spot", bids: [{ price: 100, size: 1 }], asks: [] }], 0).length, 0);
});

test("max pain is the nearest unexpired Deribit expiry, not the largest book", () => {
  const near = [
    ["100", 10, 5],
    ["105", 20, 15],
    ["110", 5, 25],
  ].flatMap(([strike, callOi, putOi]) => [
    { instrument_name: `BTC-7DEC26-${strike}-C`, open_interest: callOi },
    { instrument_name: `BTC-7DEC26-${strike}-P`, open_interest: putOi },
  ]);
  const far = [
    { instrument_name: "BTC-25DEC26-200-C", open_interest: 5000 },
    { instrument_name: "BTC-25DEC26-200-P", open_interest: 5000 },
    { instrument_name: "BTC-25DEC26-210-C", open_interest: 1 },
  ];
  const before = nearestExpiryMaxPain({
    currency: "BTC",
    rows: [...near, ...far],
    now: new Date("2026-12-06T04:30:00Z"),
  });
  assert.equal(before.expiry, "2026-12-07");
  assert.equal(before.price, 105);
  assert.equal(before.openInterest, 80);
  assert.equal(before.currency, "BTC");
  const afterSettlement = nearestExpiryMaxPain({
    currency: "BTC",
    rows: [...near, ...far],
    now: new Date("2026-12-07T08:00:00Z"),
  });
  assert.equal(afterSettlement.expiry, "2026-12-25");
  assert.notEqual(afterSettlement.price, 105);
  const stillLive = nearestExpiryMaxPain({
    currency: "BTC",
    rows: near,
    now: new Date("2026-12-07T07:59:00Z"),
  });
  assert.equal(stillLive.expiry, "2026-12-07");
  assert.equal(nearestExpiryMaxPain({ currency: "BTC", rows: [], now: new Date("2026-12-06T00:00:00Z") }), null);
  assert.equal(nearestExpiryMaxPain({ currency: "ETH", rows: [{ instrument_name: "BTC-7DEC26-100-C", open_interest: 1 }], now: new Date("2026-12-06T00:00:00Z") }), null);
});

test("the ladder is price-sorted and inserts the current price between levels", () => {
  const rows = buildKeyLevelLadder({
    markPrice: 100,
    clusters: {
      short: { side: "short", price: 110, intensityUsd: 48.6e6, lo: 109.5, hi: 110 },
      long: { side: "long", price: 90, intensityUsd: 43.5e6, lo: 89.5, hi: 90 },
    },
    maxPain: { price: 120, expiry: "2026-12-07", openInterest: 80, currency: "BTC" },
    walls: [{ side: "sell", price: 105, notionalUsd: 4.6e6, venue: "binance", market: "spot", label: "Binance spot" }],
  });
  assert.deepEqual(rows.map((row) => row.price), [120, 110, 105, 100, 90]);
  assert.equal(rows[3].kind, "mark");
  assert.equal(rows[1].icon, "liq-short");
  assert.equal(rows[4].icon, "liq-long");
  assert.equal(rows[2].icon, "wall-sell");
  assert.equal(rows[0].icon, "pain");
  assert.match(rows[1].sizeText, /\$48\.6M/);
  assert.match(rows[2].label, /Binance spot/);
  assert.match(rows[0].sizeText, /80 BTC/);
});

test("key-level symbols are compact USDT perpetuals; forged input never fetches", async () => {
  for (const bad of ["", "  ", "../etc/passwd", "BTCUSDT;rm", "btc-usdt", "ZECUSD", "admin", "BTCUSDT/../../"]) {
    assert.equal(parseKeyLevelsSymbol(bad), null, bad);
  }
  assert.equal(parseKeyLevelsSymbol("btcusdt"), "BTCUSDT");
  assert.equal(parseKeyLevelsSymbol("ETHUSDT"), "ETHUSDT");
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return new Response("no", { status: 500 });
  };
  assert.equal(await loadKeyLevels("../etc/passwd", { fetchImpl, now: () => AS_OF, cache: new Map() }), null);
  assert.equal(calls.length, 0);
});

test("live key levels fall through a 451 on fapi and cache the assembled snapshot", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const href = String(url);
    calls.push(href);
    if (init?.method === "POST") return json({ levels: [[], []] });
    if (href.startsWith("https://fapi.binance.com/")) return new Response("restricted location", { status: 451 });
    if (href.startsWith("https://api.binance.com/")) return new Response("restricted location", { status: 451 });
    if (href.includes("https://www.binance.com/fapi/v1/premiumIndex")) return json({ markPrice: "44000" });
    if (href.includes("https://www.binance.com/fapi/v1/klines")) return json(hourly(30, 44000));
    if (href.includes("https://www.binance.com/futures/data/openInterestHist")) return json(oiHist(30, 5e9));
    if (href.includes("https://www.binance.com/fapi/v1/depth")) return json({ bids: [["43000", "2"]], asks: [["45000", "1"]] });
    if (href.includes("https://www.binance.com/api/v3/depth")) return json({ bids: [["40000", "10"]], asks: [["48100", "0.1"]] });
    if (href.includes("open-interest-history") || href.includes("/market/books") || href.includes("mark-price")) return json({ code: "0", data: [] });
    if (href.includes("deribit.com")) return json({ result: [] });
    if (href.includes("coinbase") || href.includes("bitfinex") || href.includes("hyperliquid") || href.includes("okx.com")) return json({});
    return new Response("missing", { status: 404 });
  };
  const cache = new Map();
  const first = await loadKeyLevels("BTCUSDT", { fetchImpl, now: () => AS_OF, cache });
  assert.ok(first);
  assert.equal(first.symbol, "BTCUSDT");
  assert.equal(first.markPrice, 44000);
  assert.equal(first.clusters.short == null || first.clusters.short.price > 44000, true);
  assert.equal(first.clusters.long == null || first.clusters.long.price < 44000, true);
  assert.ok(first.walls.some((wall) => wall.venue === "binance" && wall.market === "futures" && wall.side === "buy"));
  assert.ok(first.walls.some((wall) => wall.venue === "binance" && wall.market === "spot"));
  assert.equal(JSON.stringify(first).includes("coinglass"), false);
  assert.match(first.method, /0\.5%/);
  assert.match(first.method, /model estimate/);
  const callsAfter = calls.length;
  const again = await loadKeyLevels("BTCUSDT", { fetchImpl, now: () => AS_OF + 1000, cache });
  assert.equal(again, first);
  assert.equal(calls.length, callsAfter);
  assert.equal(calls.some((url) => url.startsWith("https://www.binance.com/fapi/v1/depth")), true);
  assert.equal(calls.some((url) => url.startsWith("https://fapi.binance.com/fapi/v1/depth")), true);
});

test("key levels route, toggle, and ladder stay off the chart scale", () => {
  const route = readFileSync(new URL("../app/api/key-levels/route.ts", import.meta.url), "utf8");
  const workspace = readFileSync(new URL("../app/trading-workspace.tsx", import.meta.url), "utf8");
  const mobile = readFileSync(new URL("../app/mobile/mobile-chart.tsx", import.meta.url), "utf8");
  const toggles = readFileSync(new URL("../components/overlay-toggles.tsx", import.meta.url), "utf8");
  assert.match(route, /export const runtime = "nodejs"/);
  assert.match(route, /status: 400/);
  assert.match(route, /loadKeyLevels/);
  assert.doesNotMatch(route, /coinglass/i);
  assert.match(toggles, /aria-label=\{keyLevelsLabel\}/);
  assert.match(toggles, /data-rail-tool="key-levels"/);
  assert.match(workspace, /<KeyLevelsLadder/);
  assert.match(mobile, /aria-label=\{showKeyLevels \? "Hide key levels" : "Show key levels"\}/);
  assert.match(mobile, /<KeyLevelsLadder/);
  const effect = workspace.slice(workspace.indexOf("if (!showKeyLevels) return;"), workspace.indexOf("}, [showKeyLevels, symbol]"));
  assert.ok(effect.length > 0);
  assert.doesNotMatch(effect, /fitContent|setVisibleLogicalRange|priceScale|addSeries|removeSeries/);
  const mobileEffect = mobile.slice(mobile.indexOf("if (!showKeyLevels) return;"), mobile.indexOf("}, [showKeyLevels, symbol]"));
  assert.ok(mobileEffect.length > 0);
  assert.doesNotMatch(mobileEffect, /fitContent|fitChartView|setVisibleLogicalRange|priceScale|addSeries|removeSeries/);
});

function json(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function hourly(count, price) {
  const rows = [];
  for (let i = count; i >= 1; i -= 1) {
    const open = AS_OF - i * HOUR;
    rows.push([open, String(price), String(price + 10), String(price - 10), String(price), "12", open + HOUR - 1, "1200000", "10", "6", "600", "0"]);
  }
  return rows;
}

function oiHist(count, usd) {
  const rows = [];
  for (let i = count; i >= 1; i -= 1) rows.push({ sumOpenInterestValue: String(usd + (count - i) * 1e6), timestamp: AS_OF - i * HOUR });
  return rows;
}
