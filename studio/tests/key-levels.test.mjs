import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadFixture, parseReferenceCsv, scoreSnapshot } from "../../scripts/validate_liq_reference.mjs";
import {
  KEY_LEVEL_BIN_PCT,
  KEY_LEVEL_LEVERAGE_TIERS,
  KEY_LEVEL_MAINT_MARGIN,
  KEY_LEVEL_MAX_DISTANCE,
  KEY_LEVEL_RESERVE_DISTANCE,
  KEY_LEVEL_WALL_BAND,
  KEY_LEVEL_WALL_BUCKET_PCT,
  KEY_LEVEL_WALLS_PER_SIDE,
  KEY_LEVEL_WINDOW_MS,
  KEY_LEVELS_CACHE_MS,
  LIQ_DISPLAY_LEVEL_CAP,
  buildKeyLevelLadder,
  KEY_LEVEL_PROXIMITY,
  KEY_LEVEL_PROXIMITY_FLOOR,
  computeLiquidationClusters,
  longShareOfBar,
  pickKeyLevel,
  maxPainFromLots,
  selectDisplayedLiqLevels,
  nearestExpiryMaxPain,
  openedNotional,
  parseKeyLevelsSymbol,
  selectOrderWalls,
} from "../lib/key-levels.ts";
import {
  BITFINEX_BOOK_LEN,
  BITFINEX_BOOK_PRECISION,
  HYPERLIQUID_NSIG_FIGS,
  OKX_BOOK_FULL_LIMIT,
  binanceFuturesDepthPath,
  binanceSpotDepthPath,
  bitfinexBookUrl,
  hyperliquidBookBodies,
  loadKeyLevels,
  mergeDepthBooks,
  okxFullBookUrl,
  attachTakerRatio,
  parseBinanceClusterKlines,
  parseBinanceDepthBook,
  parseOkxTakerVolume,
  parseBitfinexDepthBook,
  parseCoinbaseDepthBook,
  parseHyperliquidDepthBook,
  parseOkxDepthBook,
} from "../lib/key-levels-live.ts";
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
    takerBuyRatio: overrides.takerBuyRatio ?? null,
  };
}

test("opened notional is the OI increase capped by traded volume, so churn does not count", () => {
  assert.equal(openedNotional(1000, 1000), 1000);
  assert.equal(openedNotional(1e12, 40), 40);
  assert.equal(openedNotional(1000, -1500), 0);
  assert.equal(openedNotional(0, 50), 0);
  assert.equal(openedNotional(100, 300), 100);
  assert.equal(openedNotional(-5, 10), 0);
});

test("the key level is the strong cluster inside 6% of the mark, weighted toward the nearer one", () => {
  assert.equal(KEY_LEVEL_PROXIMITY, 0.06);
  assert.equal(KEY_LEVEL_PROXIMITY_FLOOR, 0.5);
  const cluster = (price, intensityUsd) => ({ side: "short", price, intensityUsd, lo: price - 0.2, hi: price + 0.2 });
  const rows = [
    cluster(106, 100),
    cluster(102.5, 70),
    cluster(101.2, 60),
    cluster(101, 5),
  ];
  assert.equal(pickKeyLevel(rows, "short", 100).price, 101.2);
  assert.equal(pickKeyLevel(rows, "short", 100, { distanceWeight: false }).price, 106);
  assert.equal(pickKeyLevel(rows, "short", 100, { band: 0.03, distanceWeight: false }).price, 102.5);
  assert.equal(pickKeyLevel([rows[0], rows[3]], "short", 100).price, 106);
  assert.equal(pickKeyLevel(rows, "long", 100), null);
  assert.equal(pickKeyLevel([], "short", 100), null);
});

test("taker-buy share splits an OI increase and is clamped to 20-80 percent", () => {
  assert.equal(longShareOfBar({ quoteVol: 1000 }), 0.5);
  assert.equal(longShareOfBar({ quoteVol: 1000, takerBuyRatio: null }), 0.5);
  assert.equal(longShareOfBar({ quoteVol: 1000, takerBuyRatio: 0.7 }), 0.7);
  assert.equal(longShareOfBar({ quoteVol: 1000, takerBuyRatio: 1 }), 0.8);
  assert.equal(longShareOfBar({ quoteVol: 1000, takerBuyRatio: 0 }), 0.2);
  assert.equal(longShareOfBar({ quoteVol: 0, takerBuyRatio: 0.9 }), 0.5);
  const opened = 1000;
  const clusters = computeLiquidationClusters({
    mark: 100,
    asOf: AS_OF,
    series: [[
      bar(3, { oiUsd: 1000, close: 100 }),
      bar(2, { quoteVol: opened, oiUsd: 2000, close: 100, low: 99, high: 101, takerBuyRatio: 0.8 }),
      bar(1, { quoteVol: 0, oiUsd: 2000, close: 100, low: 99, high: 101 }),
    ]],
  });
  assert.ok(Math.abs(clusters.longTop[0].intensityUsd - opened * 0.8 * 0.3) < 1e-9);
  assert.ok(Math.abs(clusters.shortTop[0].intensityUsd - opened * 0.2 * 0.3) < 1e-9);
  assert.ok(Math.abs(clusters.long.intensityUsd - opened * 0.8 * 0.25) < 1e-9);
  assert.ok(Math.abs(clusters.short.intensityUsd - opened * 0.2 * 0.25) < 1e-9);
});

test("an open-interest decrease scales that venue's open levels by the fraction that remains", () => {
  const opened = 2000;
  const clusters = computeLiquidationClusters({
    mark: 100,
    asOf: AS_OF,
    series: [[
      bar(4, { oiUsd: 1000, close: 100 }),
      bar(3, { quoteVol: opened, oiUsd: 3000, close: 100, low: 99, high: 101 }),
      bar(2, { quoteVol: 0, oiUsd: 2000, close: 100, low: 99, high: 101 }),
      bar(1, { quoteVol: 0, oiUsd: 2000, close: 100, low: 99, high: 101 }),
    ]],
  });
  assert.ok(Math.abs(clusters.longTop[0].intensityUsd - opened * 0.5 * 0.3 * (2000 / 3000)) < 1e-9);
  assert.ok(Math.abs(clusters.shortTop[0].intensityUsd - opened * 0.5 * 0.3 * (2000 / 3000)) < 1e-9);
  assert.ok(Math.abs(clusters.long.intensityUsd - opened * 0.5 * 0.25 * (2000 / 3000)) < 1e-9);
  const otherVenue = computeLiquidationClusters({
    mark: 100,
    asOf: AS_OF,
    series: [
      [
        bar(4, { oiUsd: 1000, close: 100 }),
        bar(3, { quoteVol: 1000, oiUsd: 2000, close: 100, low: 99, high: 101 }),
        bar(1, { quoteVol: 0, oiUsd: 2000, close: 100, low: 99, high: 101 }),
      ],
      [
        bar(4, { oiUsd: 5000, close: 100 }),
        bar(3, { quoteVol: 1000, oiUsd: 6000, close: 100, low: 99, high: 101 }),
        bar(2, { quoteVol: 0, oiUsd: 3000, close: 100, low: 99, high: 101 }),
        bar(1, { quoteVol: 0, oiUsd: 3000, close: 100, low: 99, high: 101 }),
      ],
    ],
  });
  assert.ok(Math.abs(otherVenue.longTop[0].intensityUsd - (1000 * 0.5 * 0.3 + 1000 * 0.5 * 0.3 * (3000 / 6000))) < 1e-9);
});

test("the legacy model stays 50/50 and does not scale levels down when open interest falls", () => {
  const series = [[
    bar(4, { oiUsd: 1000, close: 100 }),
    bar(3, { quoteVol: 1000, oiUsd: 2000, close: 100, low: 99, high: 101, takerBuyRatio: 0.8 }),
    bar(2, { quoteVol: 0, oiUsd: 1000, close: 100, low: 99, high: 101 }),
    bar(1, { quoteVol: 0, oiUsd: 1000, close: 100, low: 99, high: 101 }),
  ]];
  const legacy = computeLiquidationClusters({ mark: 100, asOf: AS_OF, series, model: "legacy" });
  assert.equal(legacy.longTop[0].intensityUsd, 1000 * 0.5 * 0.3);
  assert.equal(legacy.shortTop[0].intensityUsd, 1000 * 0.5 * 0.3);
  assert.equal(legacy.long.intensityUsd, 1000 * 0.5 * 0.25);
});

test("Binance klines and OKX taker volume become a buy ratio on the bar", () => {
  const bars = parseBinanceClusterKlines([[1_700_000_000_000, "100", "101", "99", "100.5", "10", 1_700_003_599_999, "1000", 20, "6", "800", "0"]]);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].quoteVol, 1000);
  assert.equal(bars[0].takerBuyRatio, 0.8);
  const ratios = parseOkxTakerVolume({ code: "0", data: [["1700000000000", "30", "70"], ["nope"], ["1700003600000", "0", "0"]] });
  assert.deepEqual(ratios, [{ time: 1700000000000, ratio: 0.7 }]);
  assert.equal(parseOkxTakerVolume({ code: "51000", data: [] }).length, 0);
  const attached = attachTakerRatio([{ time: 1700000000000, open: 1, high: 1, low: 1, close: 1, quoteVol: 10, oiUsd: 5 }], ratios);
  assert.equal(attached[0].takerBuyRatio, 0.7);
});

test("24h clusters use 0.5% bins, the H2 leverage mix, and ignore bars outside the window", () => {
  assert.equal(KEY_LEVEL_BIN_PCT, 0.5);
  assert.equal(KEY_LEVEL_MAX_DISTANCE, 0.08);
  assert.equal(KEY_LEVEL_RESERVE_DISTANCE, 0.12);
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
  assert.equal(clusters.longTop[0].intensityUsd, tierUsd(0.3));
  assert.equal(clusters.shortTop[0].intensityUsd, tierUsd(0.3));
  assert.equal(clusters.long.intensityUsd, tierUsd(0.25));
  assert.equal(clusters.short.intensityUsd, tierUsd(0.25));
  assert.ok(Math.abs(clusters.longTop[0].price - longLiqPrice(entry, 25)) < 1e-6);
  assert.ok(Math.abs(clusters.shortTop[0].price - shortLiqPrice(entry, 25)) < 1e-6);
  assert.ok(Math.abs(clusters.long.price - longLiqPrice(entry, 50)) < 1e-6);
  assert.ok(Math.abs(clusters.short.price - shortLiqPrice(entry, 50)) < 1e-6);
  assert.equal(clusters.shortTop.length, 2);
  assert.equal(clusters.longTop.length, 2);
  assert.notEqual(clusters.shortTop[0].price, clusters.short.price);
  assert.ok(clusters.shortTop[0].intensityUsd >= clusters.shortTop[1].intensityUsd);
  assert.ok(Math.abs(clusters.shortTop[1].price - shortLiqPrice(entry, 50)) < 1e-6);
  assert.ok(Math.abs((clusters.long.price - 100) / 100) <= KEY_LEVEL_MAX_DISTANCE);
  assert.ok(clusters.longTop.every((row) => Math.abs(row.price - longLiqPrice(entry, 10)) > 1));
  assert.ok(clusters.long.hi - clusters.long.lo <= 100 * 0.005 + 1e-9);
  const doubled = computeLiquidationClusters({
    mark: 100,
    asOf: AS_OF,
    series: [
      [bar(3, { oiUsd: 1000 }), bar(2, { quoteVol: 1000, oiUsd: 2000, close: 100, low: 99, high: 101 })],
      [bar(3, { oiUsd: 1000 }), bar(2, { quoteVol: 1000, oiUsd: 2000, close: 100, low: 99, high: 101 })],
    ],
  });
  assert.equal(doubled.longTop[0].intensityUsd, tierUsd(0.3) * 2);
  assert.equal(doubled.long.intensityUsd, tierUsd(0.25) * 2);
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
  // 25x/50x/100x longs at 96.5/98.5/99.5 already traded through (path low 96).
  // The 10x long at 90.5 (9.5%) is the only remaining long; keep it in the 12% reserve.
  assert.ok(clusters.long);
  assert.ok(Math.abs(clusters.long.price - longLiqPrice(100, 10)) < 1e-6);
  assert.equal(clusters.longTop.length, 1);
  assert.ok(clusters.longTop.every((row) => Math.abs(row.price - longLiqPrice(100, 25)) > 1));
  assert.ok(Math.abs(clusters.shortTop[0].price - shortLiqPrice(100, 25)) < 1e-6);
  assert.ok(Math.abs(clusters.short.price - shortLiqPrice(100, 50)) < 1e-6);
});

test("the chart keeps every surviving liquidation bin, not only the three largest", () => {
  const clusters = computeLiquidationClusters({
    mark: 100,
    asOf: AS_OF,
    series: [[
      bar(5, { oiUsd: 1000, close: 100 }),
      bar(4, { quoteVol: 1000, oiUsd: 2000, close: 100, low: 100, high: 100 }),
      bar(3, { quoteVol: 1000, oiUsd: 3000, close: 103, low: 100, high: 103 }),
      bar(1, { quoteVol: 0, oiUsd: 3000, close: 100, low: 100, high: 100 }),
    ]],
  });
  assert.ok(clusters.longTop.length >= 4, `expected every surviving bin, got ${clusters.longTop.length}`);
  assert.ok(clusters.longTop.some((row) => Math.abs(row.price - longLiqPrice(103, 10)) < 0.2));
  assert.equal(clusters.long?.price, clusters.longTop[0].price);
  assert.ok(clusters.longTop[0].intensityUsd >= clusters.longTop.at(-1).intensityUsd);
});

test("displayed liquidation levels share one cap, one distance, and one dedupe", () => {
  assert.equal(LIQ_DISPLAY_LEVEL_CAP, 60);
  const mark = 100;
  const near = (side, price, intensityUsd) => ({ side, price, intensityUsd, lo: price - 0.1, hi: price + 0.1 });
  const filtered = selectDisplayedLiqLevels([
    near("long", 96, 5),
    near("long", 96.1, 9),
    near("long", 105, 50),
    near("short", 95, 50),
    near("long", 90, 0),
    near("short", 104, 4),
  ], mark);
  assert.deepEqual(filtered.map((row) => [row.side, row.price, row.intensityUsd]), [
    ["long", 96.1, 9],
    ["short", 104, 4],
  ]);
  const packed = [];
  for (let i = 1; i <= 40; i += 1) {
    packed.push(near("long", mark * (1 - 0.0025 * i), 1 + i));
    packed.push(near("short", mark * (1 + 0.0025 * i), 1 + i));
  }
  const selected = selectDisplayedLiqLevels(packed, mark);
  assert.equal(selected.length, LIQ_DISPLAY_LEVEL_CAP);
  const farthest = mark * (1 - 0.0025 * 32);
  assert.equal(selected.some((row) => Math.abs(row.price - farthest) < 0.01), false);
  assert.ok(selected.some((row) => Math.abs(row.price - mark * 0.9975) < 0.01));
  assert.equal(selectDisplayedLiqLevels(packed, 0).length, 0);
});

test("the strongest short just past 8% is kept when that side would otherwise be empty", () => {
  const mark = 115.33;
  const near = (side, price, intensityUsd) => ({ side, price, intensityUsd, lo: price - 0.1, hi: price + 0.1 });
  const longs = [
    near("long", 111.0616, 490308.08731221687),
    near("long", 112.93495, 366529.00243726437),
    near("long", 113.65895, 347265.3813901678),
    near("long", 111.63175, 55616.15586589396),
  ];
  const shorts = [
    near("short", 124.5608, 481141.05795654655),
    near("short", 125.20025, 36565.39114744075),
  ];
  assert.ok((124.5608 - mark) / mark > 0.08);
  assert.ok((124.5608 - mark) / mark < 0.12);
  assert.ok((125.20025 - mark) / mark < 0.12);
  const selected = selectDisplayedLiqLevels([...longs, ...shorts], mark);
  const keptShorts = selected.filter((row) => row.side === "short");
  assert.equal(keptShorts.length, 1);
  assert.equal(keptShorts[0].price, 124.5608);
  assert.equal(keptShorts[0].intensityUsd, 481141.05795654655);
  assert.equal(selected.filter((row) => row.side === "long").length, 4);
});

test("a farther reserve level is not added when the side already has an in-window cluster", () => {
  const mark = 100;
  const near = (side, price, intensityUsd) => ({ side, price, intensityUsd, lo: price - 0.1, hi: price + 0.1 });
  const selected = selectDisplayedLiqLevels([
    near("long", 96, 10),
    near("long", 89, 1000),
    near("short", 104, 10),
    near("short", 111, 1000),
    near("short", 113.5, 50),
  ], mark);
  assert.deepEqual(selected.map((row) => [row.side, row.price, row.intensityUsd]), [
    ["long", 96, 10],
    ["short", 104, 10],
  ]);
});

test("a stronger cluster outside 8% does not steal the key level when an in-window cluster exists", () => {
  const cluster = (price, intensityUsd) => ({ side: "short", price, intensityUsd, lo: price - 0.2, hi: price + 0.2 });
  const rows = [
    cluster(111, 1000),
    cluster(106, 100),
    cluster(102.5, 70),
    cluster(101.2, 60),
  ];
  assert.equal(pickKeyLevel(rows, "short", 100).price, 101.2);
  assert.equal(pickKeyLevel([cluster(111, 1000)], "short", 100).price, 111);
  assert.equal(pickKeyLevel([cluster(113.5, 1000)], "short", 100), null);
});

test("the model still builds a short just past 8% when closer shorts have already traded through", () => {
  const mark = 115.33;
  const shortPrice = 124.5608;
  const entry = shortPrice / (1 + 1 / 10 - KEY_LEVEL_MAINT_MARGIN);
  assert.ok(Math.abs(shortLiqPrice(entry, 10) - shortPrice) < 1e-6);
  const clusters = computeLiquidationClusters({
    mark,
    asOf: AS_OF,
    series: [[
      bar(3, { oiUsd: 1000, close: mark, low: mark, high: mark }),
      bar(2, { quoteVol: 1e6, oiUsd: 2000, close: entry, low: entry, high: entry }),
      bar(1, { quoteVol: 0, oiUsd: 2000, close: mark, low: mark, high: 124.0 }),
    ]],
  });
  assert.equal(clusters.shortTop.length, 1);
  assert.ok(Math.abs(clusters.shortTop[0].price - shortPrice) < 0.05);
  assert.ok(clusters.short);
  assert.ok(Math.abs(clusters.short.price - shortPrice) < 0.05);
});

test("the studio ladder lists every displayed liquidation bin", () => {
  const rows = buildKeyLevelLadder({
    markPrice: 100,
    clusters: {
      short: { side: "short", price: 104, intensityUsd: 50, lo: 103.5, hi: 104.5 },
      long: { side: "long", price: 96, intensityUsd: 40, lo: 95.5, hi: 96.5 },
      shortTop: [
        { side: "short", price: 104, intensityUsd: 50, lo: 103.5, hi: 104.5 },
        { side: "short", price: 106, intensityUsd: 5, lo: 105.5, hi: 106.5 },
      ],
      longTop: [
        { side: "long", price: 96, intensityUsd: 40, lo: 95.5, hi: 96.5 },
        { side: "long", price: 94, intensityUsd: 8, lo: 93.5, hi: 94.5 },
      ],
    },
    maxPain: null,
    walls: [],
  });
  assert.deepEqual(rows.map((row) => row.price), [106, 104, 100, 96, 94]);
  assert.equal(rows.filter((row) => row.kind === "level" && row.icon === "liq-long").length, 2);
  assert.equal(rows.filter((row) => row.kind === "level" && row.icon === "liq-short").length, 2);
});

test("empty or non-positive marks produce no clusters", () => {
  for (const mark of [0, Number.NaN]) {
    const empty = computeLiquidationClusters({ mark, asOf: AS_OF, series: mark ? [[bar(1, { quoteVol: 10, oiUsd: 10 })]] : [] });
    assert.equal(empty.long, null);
    assert.equal(empty.short, null);
    assert.deepEqual(empty.longTop, []);
    assert.deepEqual(empty.shortTop, []);
  }
});

test("order walls bucket adjacent ticks at 0.1% and keep the top 2 per side", () => {
  assert.equal(KEY_LEVEL_WALL_BAND, 0.1);
  assert.equal(KEY_LEVEL_WALL_BUCKET_PCT, 0.1);
  assert.equal(KEY_LEVEL_WALLS_PER_SIDE, 2);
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
  const sells = spot.filter((wall) => wall.side === "sell");
  const buys = spot.filter((wall) => wall.side === "buy");
  assert.equal(sells.length, 2);
  assert.equal(buys.length, 1);
  assert.deepEqual(sells.map((wall) => wall.notionalUsd), [108 * 20, 110]);
  assert.equal(buys[0].notionalUsd, 91 * 10);
  assert.equal(spot.some((wall) => wall.price === 107 || wall.price === 111 || wall.price === 89), false);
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
  const merged = selectOrderWalls([{
    venue: "okx",
    market: "spot",
    bids: [
      { price: 10000, size: 1 },
      { price: 10002, size: 1 },
      { price: 9800, size: 10 },
      { price: 9700, size: 1 },
      { price: 8000, size: 100 },
    ],
    asks: [
      { price: 10100, size: 3 },
      { price: 10200, size: 1 },
      { price: 10300, size: 1 },
      { price: 12000, size: 50 },
    ],
  }], 10000);
  const mergedBuys = merged.filter((wall) => wall.side === "buy");
  const mergedSells = merged.filter((wall) => wall.side === "sell");
  assert.equal(mergedBuys.length, 2);
  assert.equal(mergedSells.length, 2);
  assert.equal(mergedBuys[0].notionalUsd, 98000);
  assert.ok(Math.abs(mergedBuys[1].notionalUsd - (10000 + 10002)) < 1e-6);
  assert.ok(mergedBuys[1].price > 10000 && mergedBuys[1].price < 10002);
  assert.equal(mergedSells[0].notionalUsd, 30300);
  assert.equal(mergedSells[1].notionalUsd, 10300);
  assert.equal(merged.some((wall) => wall.price === 8000 || wall.price === 12000 || wall.price === 9700 || wall.price === 10200), false);
});

test("max pain sums venue open interest in dollars and keeps the nearest expiry", () => {
  const now = new Date("2026-12-06T04:30:00Z");
  const alone = [
    { expiry: "2026-12-07", strike: 100, type: "C", oi: 1 },
    { expiry: "2026-12-07", strike: 110, type: "P", oi: 100 },
  ];
  const other = [
    { expiry: "2026-12-07", strike: 100, type: "C", oi: 100 },
    { expiry: "2026-12-07", strike: 110, type: "P", oi: 1 },
    { expiry: "2026-12-25", strike: 200, type: "C", oi: 5000 },
    { expiry: "2026-12-25", strike: 200, type: "P", oi: 5000 },
  ];
  assert.equal(maxPainFromLots(alone, now, "ETH").price, 110);
  const summed = maxPainFromLots([...alone, ...other], now, "ETH");
  assert.equal(summed.expiry, "2026-12-07");
  assert.equal(summed.price, 100);
  assert.equal(summed.openInterest, 202);
  assert.equal(summed.currency, "ETH");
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

test("each venue book parser reads its public payload and ignores junk rows", () => {
  assert.deepEqual(parseBinanceDepthBook({ bids: [["40000", "2"]], asks: [["41000", "1"], ["bad", "x"]] }), {
    bids: [{ price: 40000, size: 2 }],
    asks: [{ price: 41000, size: 1 }],
  });
  assert.equal(parseBinanceDepthBook({ code: -1121 }), null);
  const okx = parseOkxDepthBook({ code: "0", data: [{ bids: [["100", "3", "2"]], asks: [["101", "4", "0", "9"]] }] });
  assert.deepEqual(okx, { bids: [{ price: 100, size: 3 }], asks: [{ price: 101, size: 4 }] });
  assert.equal(parseOkxDepthBook({ code: "51001", data: [] }), null);
  const finex = parseBitfinexDepthBook([[44000, 2, 1.5], [45000, 1, -0.25], [1, 0, 0]]);
  assert.deepEqual(finex, { bids: [{ price: 44000, size: 1.5 }], asks: [{ price: 45000, size: 0.25 }] });
  assert.equal(parseBitfinexDepthBook({ error: "len" }), null);
  const hl = parseHyperliquidDepthBook({ levels: [[{ px: "43000", sz: "2", n: 1 }], [{ px: "45000", sz: "0.5", n: 1 }, { px: "0", sz: "1" }]] });
  assert.deepEqual(hl, { bids: [{ price: 43000, size: 2 }], asks: [{ price: 45000, size: 0.5 }] });
  assert.equal(parseHyperliquidDepthBook({ coin: "BTC" }), null);
  assert.deepEqual(parseCoinbaseDepthBook({ bids: [["40000", "1.2", 3]], asks: [["40100", "0.4", 1]] }), {
    bids: [{ price: 40000, size: 1.2 }],
    asks: [{ price: 40100, size: 0.4 }],
  });
});

test("depth requests use the deepest public book that can reach away from the touch", () => {
  assert.equal(binanceFuturesDepthPath("BTCUSDT"), "/fapi/v1/depth?symbol=BTCUSDT&limit=1000");
  assert.equal(binanceSpotDepthPath("ETHUSDT"), "/api/v3/depth?symbol=ETHUSDT&limit=5000");
  assert.equal(okxFullBookUrl("SOL-USDT-SWAP"), `https://www.okx.com/api/v5/market/books-full?instId=SOL-USDT-SWAP&sz=${OKX_BOOK_FULL_LIMIT}`);
  assert.equal(OKX_BOOK_FULL_LIMIT, 5000);
  assert.equal(bitfinexBookUrl("BTC"), `https://api-pub.bitfinex.com/v2/book/tBTCUSD/${BITFINEX_BOOK_PRECISION}?len=${BITFINEX_BOOK_LEN}`);
  assert.equal(BITFINEX_BOOK_PRECISION, "P2");
  assert.equal(BITFINEX_BOOK_LEN, 250);
  const bodies = hyperliquidBookBodies("ETH").map((raw) => JSON.parse(raw));
  assert.deepEqual(bodies.map((body) => body.nSigFigs), [4, 3, 2]);
  assert.deepEqual(HYPERLIQUID_NSIG_FIGS, [4, 3, 2]);
  assert.ok(bodies.every((body) => body.type === "l2Book" && body.coin === "ETH"));
  assert.doesNotMatch(bitfinexBookUrl("BTC"), /P0/);
  const merged = mergeDepthBooks([
    { bids: [{ price: 43900, size: 1 }, { price: 43800, size: 1 }], asks: [{ price: 44100, size: 1 }] },
    { bids: [{ price: 43900, size: 50 }, { price: 42000, size: 3 }], asks: [{ price: 44100, size: 50 }, { price: 45900, size: 2 }] },
    { bids: [{ price: 43000, size: 9 }, { price: 40000, size: 4 }], asks: [{ price: 45000, size: 8 }, { price: 46000, size: 1 }] },
  ]);
  assert.deepEqual(merged.bids.map((level) => level.price), [43900, 43800, 42000, 40000]);
  assert.deepEqual(merged.asks.map((level) => level.price), [44100, 45900, 46000]);
  assert.equal(merged.bids.find((level) => level.price === 43900).size, 1);
  assert.equal(mergeDepthBooks([null, null]), null);
});

test("ETH keeps max pain and SOL skips Deribit without dropping clusters or walls", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const href = String(url);
    calls.push(init?.method === "POST" ? `${href} ${init.body}` : href);
    if (href.startsWith("https://fapi.binance.com/") || href.startsWith("https://api.binance.com/")) return new Response("restricted location", { status: 451 });
    const symbol = href.includes("ETHUSDT") || href.includes("ETH-USDT") || href.includes("tETHUSD") || href.includes("ETH-USD") || href.includes("currency=ETH") ? "ETHUSDT" : "SOLUSDT";
    const price = symbol === "ETHUSDT" ? 2500 : 150;
    if (href.includes("/premiumIndex")) return json({ markPrice: String(price) });
    if (href.includes("/klines") || href.includes("/market/candles")) return json(hourly(30, price));
    if (href.includes("openInterestHist")) return json(oiHist(30, 1e9));
    if (href.includes("open-interest-history")) return json({ code: "0", data: [] });
    if (href.includes("/depth") || href.includes("books-full") || href.includes("/market/books?")) {
      return json(href.includes("books") ? { code: "0", data: [{ bids: [[String(price * 0.95), "10", "2"]], asks: [[String(price * 1.05), "4", "1"]] }] } : { bids: [[String(price * 0.95), "3"]], asks: [[String(price * 1.04), "2"]] });
    }
    if (href.includes("instruments")) return json({ code: "0", data: [{ ctVal: "0.1" }] });
    if (href.includes("bitfinex")) return json([[price * 0.96, 1, 8], [price * 1.06, 1, -3]]);
    if (href.includes("coinbase")) return json({ bids: [[String(price * 0.9), "5", 1]], asks: [[String(price * 1.08), "1", 1]] });
    if (init?.method === "POST") return json({ levels: [[{ px: String(price * 0.92), sz: "6" }], [{ px: String(price * 1.07), sz: "2" }]] });
    if (href.includes("deribit.com") && href.includes("currency=ETH")) {
      return json({ result: [
        { instrument_name: "ETH-7DEC26-2500-C", open_interest: 4 },
        { instrument_name: "ETH-7DEC26-2500-P", open_interest: 6 },
      ] });
    }
    if (href.includes("deribit.com")) return json({ result: [] });
    return new Response("missing", { status: 404 });
  };
  const eth = await loadKeyLevels("ETHUSDT", { fetchImpl, now: () => AS_OF, cache: new Map() });
  const sol = await loadKeyLevels("SOLUSDT", { fetchImpl, now: () => AS_OF, cache: new Map() });
  assert.ok(eth?.clusters.long && eth.clusters.long.price < eth.markPrice);
  assert.ok(eth?.clusters.short && eth.clusters.short.price > eth.markPrice);
  assert.ok(eth.clusters.longTop.length >= 1 && eth.clusters.longTop.length <= LIQ_DISPLAY_LEVEL_CAP);
  assert.equal(eth.maxPain?.currency, "ETH");
  assert.equal(eth.maxPain?.expiry, "2026-12-07");
  assert.ok(eth.walls.some((wall) => wall.venue === "binance" && wall.market === "futures"));
  assert.ok(eth.walls.some((wall) => wall.venue === "okx"));
  assert.ok(sol?.clusters.long && sol.clusters.short);
  assert.equal(sol.maxPain, null);
  assert.ok(sol.walls.length > 0);
  assert.equal(calls.some((url) => url.includes("deribit.com") && url.includes("currency=ETH")), true);
  assert.equal(calls.some((url) => url.includes("deribit.com") && url.includes("SOL")), false);
  assert.equal(calls.some((url) => url.includes("currency=SOL")), false);
  assert.equal(calls.some((url) => url.includes("books-full") && url.includes("ETH-USDT-SWAP") && url.includes("sz=5000")), true);
  assert.equal(calls.some((url) => url.includes("books-full") && url.includes("SOL-USDT-SWAP")), true);
  assert.equal(calls.some((url) => url.includes("/book/tETHUSD/P2?len=250")), true);
  assert.equal(calls.some((url) => url.includes("l2Book") && url.includes("\"nSigFigs\":4") && url.includes("ETH")), true);
  assert.equal(calls.some((url) => url.includes("l2Book") && url.includes("\"nSigFigs\":3") && url.includes("ETH")), true);
  assert.equal(calls.some((url) => url.includes("l2Book") && url.includes("\"nSigFigs\":2") && url.includes("ETH")), true);
  assert.equal(calls.some((url) => url.includes("limit=1000") && url.includes("ETHUSDT")), true);
  assert.equal(calls.some((url) => url.includes("limit=5000") && url.includes("ETHUSDT")), true);
  assert.equal(calls.some((url) => url.includes("https://api.kraken.com/0/public/Depth?pair=ETHUSD&count=500")), true);
  assert.equal(calls.some((url) => url.includes("https://api.kraken.com/0/public/Depth?pair=SOLUSD&count=500")), true);
  assert.equal(calls.some((url) => url.includes("/futures/usdt/contracts/ETH_USDT")), true);
  assert.equal(calls.some((url) => url.includes("/futures/usdt/contracts/SOL_USDT")), true);
  assert.equal(calls.some((url) => url.includes("order_book?contract=ETH_USDT&limit=300&interval=0")), true);
  assert.equal(calls.some((url) => url.includes("order_book?contract=SOL_USDT&limit=300&interval=0")), true);
  assert.equal(calls.some((url) => url.includes("https://api.bybit.com/v5/market/orderbook?category=linear&symbol=ETHUSDT&limit=1000")), true);
  assert.equal(calls.some((url) => url.includes("https://api.bytick.com/v5/market/orderbook?category=linear&symbol=ETHUSDT&limit=1000")), true);
  assert.equal(calls.some((url) => url.includes("https://api.bybit.com/v5/market/orderbook?category=linear&symbol=SOLUSDT&limit=1000")), true);
  assert.equal(calls.some((url) => url.includes("https://api.bytick.com/v5/market/orderbook?category=linear&symbol=SOLUSDT&limit=1000")), true);
  assert.equal(calls.some((url) => url.includes("pair=XBT/USD") || url.includes("manepa")), false);
});

test("the minute job cannot store a key-levels mark cached from the previous minute", async () => {
  assert.ok(KEY_LEVELS_CACHE_MS <= 15_000);
  const route = readFileSync(new URL("../app/api/key-levels/route.ts", import.meta.url), "utf8");
  assert.match(route, /no-store/);
  assert.doesNotMatch(route, /s-maxage/);
  const stale = {
    symbol: "BTCUSDT",
    markPrice: 116.6,
    asOf: "2026-12-07T14:42:00.000Z",
    clusters: { long: null, short: null, longTop: [], shortTop: [] },
    maxPain: null,
    walls: [],
    venuesFailed: [],
    method: "stale",
  };
  const cache = new Map([["BTCUSDT", { at: 0, snapshot: stale }]]);
  const fetchImpl = async () => new Response("no", { status: 500 });
  const kept = await loadKeyLevels("BTCUSDT", { fetchImpl, now: () => 10_000, cache });
  assert.equal(kept?.markPrice, 116.6);
  const refreshed = await loadKeyLevels("BTCUSDT", { fetchImpl, now: () => 16_000, cache });
  assert.notEqual(refreshed?.markPrice, 116.6);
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
  assert.match(mobile, /Show liquidation clusters|Hide liquidation clusters/);
  assert.doesNotMatch(mobile, /<KeyLevelsLadder/);
  const effect = workspace.slice(workspace.indexOf("if (usCash || (!showKeyLevels && !keyLevelsPanelOpen)) return;"), workspace.indexOf("}, [keyLevelsPanelOpen, showKeyLevels, symbol, usCash]"));
  assert.ok(effect.length > 0);
  assert.doesNotMatch(effect, /fitContent|setVisibleLogicalRange|priceScale|addSeries|removeSeries/);
  const mobileEffect = mobile.slice(mobile.indexOf("if (!showWalls && !showClusters && !showMaxPain) return;"), mobile.indexOf("}, [showWalls, showClusters, showMaxPain, symbol]"));
  assert.ok(mobileEffect.length > 0);
  assert.doesNotMatch(mobileEffect, /fitContent|fitChartView|setVisibleLogicalRange|priceScale|addSeries|removeSeries/);
});

test("kraken, gate, and bybit join the same 0.1% bins and the ±10% band", () => {
  const gate = selectOrderWalls([{
    venue: "gate",
    market: "futures",
    contractSize: 0.0001,
    bids: [{ price: 44950, size: 103873 }],
    asks: [{ price: 45000, size: 41701 }],
  }], 44979.3);
  assert.equal(gate.length, 2);
  assert.equal(gate.find((wall) => wall.side === "buy").label, "Gate futures");
  near(gate.find((wall) => wall.side === "buy").notionalUsd, 44950 * 103873 * 0.0001);
  near(gate.find((wall) => wall.side === "sell").notionalUsd, 45000 * 41701 * 0.0001);
  const bybit = selectOrderWalls([{
    venue: "bybit",
    market: "futures",
    bids: [{ price: 44982.9, size: 1.269 }],
    asks: [{ price: 44983, size: 1.548 }],
  }], 44979.3);
  assert.equal(bybit.find((wall) => wall.side === "buy").label, "Bybit futures");
  near(bybit.find((wall) => wall.side === "buy").notionalUsd, 44982.9 * 1.269);
  const kraken = selectOrderWalls([{
    venue: "kraken",
    market: "spot",
    bids: [{ price: 43000, size: 2 }],
    asks: [{ price: 50000, size: 1 }],
  }], 44979.3);
  assert.equal(kraken.length, 1);
  assert.equal(kraken[0].label, "Kraken spot");
  assert.equal(kraken[0].side, "buy");
  assert.equal(kraken[0].notionalUsd, 86000);
});

test("recorded kraken, gate, and bybit books parse, and urls stay on the public hosts", async () => {
  const live = await import("../lib/key-levels-live.ts");
  assert.equal(typeof live.parseKrakenDepthBook, "function");
  assert.equal(typeof live.parseGateDepthBook, "function");
  assert.equal(typeof live.parseGateQuantoMultiplier, "function");
  assert.equal(typeof live.parseBybitDepthBook, "function");
  assert.equal(typeof live.krakenDepthUrl, "function");
  assert.equal(typeof live.gateOrderBookUrl, "function");
  assert.equal(typeof live.bybitLinearBookUrls, "function");
  assert.equal(typeof live.gateAggregationInterval, "function");
  const kraken = live.parseKrakenDepthBook(fixture("kraken-xbt-depth.json"));
  assert.equal(kraken.bids[0].price, 44933.6);
  assert.equal(kraken.bids[0].size, 1.069);
  assert.equal(kraken.asks[0].price, 44933.7);
  assert.equal(kraken.asks[0].size, 0.365);
  assert.equal(kraken.bids.length, 3);
  assert.equal(live.parseKrakenDepthBook({ error: ["EQuery:Unknown asset pair"], result: {} }), null);
  assert.equal(live.parseKrakenDepthBook({ error: [], result: { XXBTZUSD: { bids: [["0", "1"]], asks: [] } } }), null);
  const gate = live.parseGateDepthBook(fixture("gate-btc-order-book.json"));
  assert.equal(gate.asks[0].price, 45000);
  assert.equal(gate.asks[0].size, 41701);
  assert.equal(gate.bids[1].price, 44900);
  assert.equal(gate.bids[1].size, 288626);
  assert.deepEqual(live.parseGateDepthBook({ asks: [{ p: "10", s: "2" }, { p: "bad", s: "1" }], bids: [{ p: "9", s: 0 }] }), {
    asks: [{ price: 10, size: 2 }],
    bids: [],
  });
  assert.equal(live.parseGateDepthBook({ label: "INVALID_PARAM_VALUE" }), null);
  assert.equal(live.parseGateQuantoMultiplier(fixture("gate-btc-contract.json")), 0.0001);
  assert.equal(live.parseGateQuantoMultiplier({ quanto_multiplier: "0" }), null);
  assert.equal(live.parseGateQuantoMultiplier({ name: "BTC_USDT" }), null);
  const bybit = live.parseBybitDepthBook(fixture("bybit-btc-orderbook.json"));
  assert.equal(bybit.bids[0].price, 44982.9);
  assert.equal(bybit.bids[0].size, 1.269);
  assert.equal(bybit.asks[0].price, 44983);
  assert.equal(bybit.asks[0].size, 1.548);
  assert.equal(live.parseBybitDepthBook({ retCode: 10001, retMsg: "params error", result: { b: [["1", "1"]], a: [] } }), null);
  assert.equal(live.parseBybitDepthBook({ retCode: 0, result: { b: [["nope", "1"]], a: [] } }), null);
  assert.equal(live.krakenSpotPair("BTCUSDT"), "XBTUSD");
  assert.equal(live.krakenSpotPair("ETHUSDT"), "ETHUSD");
  assert.equal(live.krakenSpotPair("SOLUSDT"), "SOLUSD");
  assert.equal(live.krakenSpotPair("DOGEUSDT"), null);
  assert.equal(live.krakenDepthUrl("BTCUSDT"), "https://api.kraken.com/0/public/Depth?pair=XBTUSD&count=500");
  assert.equal(live.krakenDepthUrl("DOGEUSDT"), null);
  assert.equal(live.KRAKEN_BOOK_COUNT, 500);
  assert.equal(live.gateUsdtContract("BTCUSDT"), "BTC_USDT");
  assert.equal(live.gateUsdtContract("ETHUSDT"), "ETH_USDT");
  assert.equal(live.gateUsdtContract("SOLUSDT"), "SOL_USDT");
  assert.equal(live.gateUsdtContract("DOGEUSDT"), null);
  assert.equal(live.gateOrderBookUrl("BTCUSDT", "50"), "https://api.gateio.ws/api/v4/futures/usdt/order_book?contract=BTC_USDT&limit=300&interval=50");
  assert.equal(live.gateOrderBookUrl("BTCUSDT", "0"), "https://api.gateio.ws/api/v4/futures/usdt/order_book?contract=BTC_USDT&limit=300&interval=0");
  assert.equal(live.gateContractUrl("ETHUSDT"), "https://api.gateio.ws/api/v4/futures/usdt/contracts/ETH_USDT");
  assert.equal(live.gateContractUrl("DOGEUSDT"), null);
  assert.equal(live.GATE_BOOK_LIMIT, 300);
  assert.equal(live.gateAggregationInterval(45000), "50");
  assert.equal(live.gateAggregationInterval(1400), "0.5");
  assert.equal(live.gateAggregationInterval(60), "0.05");
  assert.equal(live.gateAggregationInterval(0), null);
  assert.deepEqual(live.bybitLinearBookUrls("BTCUSDT"), [
    "https://api.bybit.com/v5/market/orderbook?category=linear&symbol=BTCUSDT&limit=1000",
    "https://api.bytick.com/v5/market/orderbook?category=linear&symbol=BTCUSDT&limit=1000",
  ]);
  assert.equal(live.bybitLinearBookUrls("ETHUSDT")[0].includes("symbol=ETHUSDT"), true);
  assert.equal(live.bybitLinearBookUrls("SOLUSDT")[1].includes("api.bytick.com"), true);
  assert.deepEqual(live.bybitLinearBookUrls("DOGEUSDT"), []);
  assert.equal(live.BYBIT_BOOK_LIMIT, 1000);
  assert.deepEqual(live.BYBIT_BOOK_HOSTS, ["https://api.bybit.com", "https://api.bytick.com"]);
});

test("kraken and gate walls stay when both bybit hosts are forbidden", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const href = String(url);
    calls.push(href);
    if (href.includes("api.kraken.com")) {
      assert.ok(init?.signal instanceof AbortSignal);
      return json(fixture("kraken-xbt-depth.json"));
    }
    if (href.includes("/futures/usdt/contracts/")) return json(fixture("gate-btc-contract.json"));
    if (href.includes("order_book")) return json(fixture("gate-btc-order-book.json"));
    if (href.includes("/v5/market/orderbook")) return new Response("CloudFront block access from your country", { status: 403 });
    return binanceMarkBook(href, init);
  };
  const snapshot = await loadKeyLevels("BTCUSDT", { fetchImpl, now: () => AS_OF, cache: new Map() });
  assert.ok(snapshot);
  assert.ok(snapshot.venuesFailed.includes("bybit-futures"));
  assert.equal(JSON.stringify(snapshot).includes("CloudFront"), false);
  assert.ok(snapshot.walls.some((wall) => wall.venue === "kraken" && wall.market === "spot" && wall.side === "buy"));
  const gateBuy = snapshot.walls.find((wall) => wall.venue === "gate" && wall.side === "buy");
  assert.ok(gateBuy);
  near(gateBuy.notionalUsd, 44900 * 288626 * 0.0001);
  assert.equal(gateBuy.label, "Gate futures");
  assert.equal(calls.some((url) => url === "https://api.kraken.com/0/public/Depth?pair=XBTUSD&count=500"), true);
  assert.equal(calls.some((url) => url.includes("contract=BTC_USDT&limit=300&interval=0")), true);
  assert.equal(calls.some((url) => url.includes("contract=BTC_USDT&limit=300&interval=50")), true);
  assert.equal(calls.some((url) => url === "https://api.bybit.com/v5/market/orderbook?category=linear&symbol=BTCUSDT&limit=1000"), true);
  assert.equal(calls.some((url) => url === "https://api.bytick.com/v5/market/orderbook?category=linear&symbol=BTCUSDT&limit=1000"), true);
  assert.equal(calls.some((url) => url.includes("orderbook") && url.includes("limit=500")), false);
  assert.equal(calls.some((url) => url.includes("manepa") || url.includes("XBT/USD")), false);
});

test("gate keeps the coarse book only outside the raw book, in coin", async () => {
  const fetchImpl = async (url, init) => {
    const href = String(url);
    if (href.includes("/futures/usdt/contracts/")) return json({ ...fixture("gate-btc-contract.json"), mark_price: "44979.3" });
    if (href.includes("interval=0")) return json({ bids: [{ p: "44900", s: 10 }], asks: [{ p: "45100", s: 4 }] });
    if (href.includes("interval=50")) {
      return json({
        bids: [{ p: "44900", s: 999 }, { p: "41000", s: 1000 }],
        asks: [{ p: "45100", s: 999 }, { p: "47000", s: 800 }],
      });
    }
    if (href.includes("api.kraken.com")) throw new Error("timeout");
    if (href.includes("/v5/market/orderbook")) return new Response("no", { status: 403 });
    assert.ok(init?.signal == null || init.signal instanceof AbortSignal);
    return binanceMarkBook(href, init);
  };
  const snapshot = await loadKeyLevels("BTCUSDT", { fetchImpl, now: () => AS_OF, cache: new Map() });
  assert.ok(snapshot);
  assert.ok(snapshot.venuesFailed.includes("kraken"));
  const gate = snapshot.walls.filter((wall) => wall.venue === "gate");
  near(gate.find((wall) => wall.side === "buy" && Math.abs(wall.price - 44900) < 1).notionalUsd, 44900 * 10 * 0.0001);
  near(gate.find((wall) => wall.side === "buy" && Math.abs(wall.price - 41000) < 1).notionalUsd, 41000 * 1000 * 0.0001);
  assert.equal(gate.some((wall) => wall.side === "buy" && Math.abs(wall.notionalUsd - 44900 * 1009 * 0.0001) < 1), false);
  assert.ok(snapshot.walls.some((wall) => wall.venue === "binance"));
  assert.equal(JSON.stringify(snapshot).includes("timeout"), false);
});

test("bybit uses limit 500 when 1000 is rejected and does not need the second host", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const href = String(url);
    calls.push(href);
    assert.ok(init?.signal instanceof AbortSignal || !href.includes("orderbook"));
    if (href.includes("api.bybit.com") && href.includes("limit=1000") && href.includes("orderbook")) {
      return json({ retCode: 10001, retMsg: "params error: limit invalid", result: {} });
    }
    if (href.includes("api.bybit.com") && href.includes("limit=500") && href.includes("orderbook")) return json(fixture("bybit-btc-orderbook.json"));
    if (href.includes("api.kraken.com") || href.includes("gateio")) return new Response("down", { status: 503 });
    return binanceMarkBook(href, init);
  };
  const snapshot = await loadKeyLevels("BTCUSDT", { fetchImpl, now: () => AS_OF, cache: new Map() });
  assert.ok(snapshot);
  assert.ok(snapshot.venuesFailed.includes("kraken"));
  assert.ok(snapshot.venuesFailed.includes("gate-futures"));
  assert.equal(snapshot.venuesFailed.includes("bybit-futures"), false);
  const buy = snapshot.walls.find((wall) => wall.venue === "bybit" && wall.side === "buy");
  assert.equal(buy.label, "Bybit futures");
  near(buy.notionalUsd, 44982.9 * 1.269 + 44982.8 * 0.002 + 44982.4 * 0.002);
  assert.equal(calls.some((url) => url.includes("api.bytick.com") && url.includes("orderbook")), false);
  assert.equal(calls.some((url) => url.includes("limit=500")), true);
});

test("the 13:16 public fixture reproduces the stored clusters and the cohort trims intensity", () => {
  assert.throws(() => parseReferenceCsv("time,symbol\n"), /CSV header/);
  const rows = parseReferenceCsv(readFileSync(new URL("../../tools/liq-estimator/fixtures/cg_key_levels.csv", import.meta.url), "utf8"));
  const btc = rows.find((row) => row.symbol === "BTCUSDT" && row.time === "2026-12-07T13:16:00Z");
  assert.equal(btc.cgShort, 47477.2);
  assert.equal(btc.cgLong, null);
  const pengu = rows.find((row) => row.symbol === "PENGUUSDT" && row.time === "2026-12-07T13:16:00Z");
  assert.equal(pengu.cgLongUsd, 35300);
  const fixture = loadFixture(readFileSync(new URL("../../tools/liq-estimator/fixtures/key_levels_public.json", import.meta.url), "utf8"));
  const snap = fixture.get("2026-12-07T13:16:00Z|BTCUSDT");
  const scored = scoreSnapshot({ mark: snap.mark, asOf: Date.parse(snap.time), series: snap.series, cgShort: btc.cgShort, cgShortUsd: btc.cgShortUsd, cgLong: null, cgLongUsd: null });
  assert.ok(Math.abs(scored.legacy.short.price - 48805.9) < 0.2);
  assert.ok(Math.abs(scored.legacy.short.usd - 47.8e6) / 47.8e6 < 0.02);
  assert.ok(Math.abs(scored.legacy.short.priceGap - 0.028) < 0.001);
  assert.ok(scored.cohort.short.sizeRatio < scored.legacy.short.sizeRatio);
  assert.equal(scored.legacy.long.priceGap, null);
  const ant = fixture.get("2026-12-07T13:16:00Z|ANTUSDT");
  const antRow = rows.find((row) => row.symbol === "ANTUSDT" && row.time === "2026-12-07T13:16:00Z");
  const antScore = scoreSnapshot({ mark: ant.mark, asOf: Date.parse(ant.time), series: ant.series, cgShort: antRow.cgShort, cgShortUsd: antRow.cgShortUsd, cgLong: antRow.cgLong, cgLongUsd: antRow.cgLongUsd });
  assert.ok(Math.abs(antScore.legacy.short.price - 127.87) < 0.05);
  assert.ok(Math.abs(antScore.legacy.long.price - 115.21) < 0.05);
  assert.ok(antScore.cohort.short.sizeRatio < antScore.legacy.short.sizeRatio);
  assert.equal(fixture.get("2026-12-07T11:00:00Z|BTCUSDT").symbol, "BTCUSDT");
  const later = rows.find((row) => row.symbol === "BTCUSDT" && row.time === "2026-12-07T13:40:00Z");
  assert.equal(later.cgLong, 46053.5);
  const laterSnap = fixture.get("2026-12-07T13:40:00Z|BTCUSDT");
  const laterScore = scoreSnapshot({
    mark: laterSnap.mark,
    asOf: Date.parse(laterSnap.time),
    series: laterSnap.series,
    cgShort: later.cgShort,
    cgShortUsd: later.cgShortUsd,
    cgLong: later.cgLong,
    cgLongUsd: later.cgLongUsd,
  });
  assert.ok(Math.abs(laterScore.legacy.globalShort.price - 48810.7) < 1);
  assert.ok(Math.abs(laterScore.legacy.short.price - laterScore.legacy.globalShort.price) < 1);
  assert.ok(Math.abs(laterScore.legacy.globalLong.price - 43462) < 2);
  assert.ok(Math.abs(laterScore.legacy.long.price - 46143.3) < 1);
  assert.ok(Math.abs(laterScore.legacy.long.priceGap) < Math.abs(laterScore.legacy.globalLong.priceGap));
  const third = rows.find((row) => row.symbol === "BTCUSDT" && row.time === "2026-12-07T14:10:00Z");
  assert.equal(third.cgShort, 47121.2);
  const thirdSnap = fixture.get("2026-12-07T14:10:00Z|BTCUSDT");
  const thirdScore = scoreSnapshot({
    mark: thirdSnap.mark,
    asOf: Date.parse(thirdSnap.time),
    series: thirdSnap.series,
    cgShort: third.cgShort,
    cgShortUsd: third.cgShortUsd,
    cgLong: third.cgLong,
    cgLongUsd: third.cgLongUsd,
  });
  assert.ok(Math.abs(thirdScore.legacy.globalShort.price - 48817.4) < 1);
  assert.ok(Math.abs(thirdScore.legacy.short.price - thirdScore.legacy.globalShort.price) < 1);
  assert.ok(Math.abs(thirdScore.legacy.long.price - 46143.3) < 1);
  const penguRow = rows.find((row) => row.symbol === "PENGUUSDT" && row.time === "2026-12-07T14:10:00Z");
  const penguSnap = fixture.get("2026-12-07T14:10:00Z|PENGUUSDT");
  const penguScore = scoreSnapshot({
    mark: penguSnap.mark,
    asOf: Date.parse(penguSnap.time),
    series: penguSnap.series,
    cgShort: penguRow.cgShort,
    cgShortUsd: penguRow.cgShortUsd,
    cgLong: penguRow.cgLong,
    cgLongUsd: penguRow.cgLongUsd,
  });
  assert.ok(Math.abs(penguScore.legacy.short.priceGap) < Math.abs(penguScore.legacy.globalShort.priceGap));
  assert.ok(Math.abs(penguScore.legacy.long.priceGap) < Math.abs(penguScore.legacy.globalLong.priceGap));
  const fourth = rows.find((row) => row.symbol === "BTCUSDT" && row.time === "2026-12-07T14:44:00Z");
  const fourthSnap = fixture.get("2026-12-07T14:44:00Z|BTCUSDT");
  const fourthScore = scoreSnapshot({
    mark: fourthSnap.mark,
    asOf: Date.parse(fourthSnap.time),
    series: fourthSnap.series,
    cgShort: fourth.cgShort,
    cgShortUsd: fourth.cgShortUsd,
    cgLong: fourth.cgLong,
    cgLongUsd: fourth.cgLongUsd,
  });
  assert.ok(Math.abs(fourthScore.legacy.globalShort.price - 48831) < 2);
  assert.ok(Math.abs(fourthScore.legacy.long.priceGap) < Math.abs(fourthScore.legacy.globalLong.priceGap));
  const antThird = rows.find((row) => row.symbol === "ANTUSDT" && row.time === "2026-12-07T14:10:00Z");
  const antThirdScore = scoreSnapshot({
    mark: fixture.get("2026-12-07T14:10:00Z|ANTUSDT").mark,
    asOf: Date.parse("2026-12-07T14:10:00Z"),
    series: fixture.get("2026-12-07T14:10:00Z|ANTUSDT").series,
    cgShort: antThird.cgShort,
    cgShortUsd: antThird.cgShortUsd,
    cgLong: antThird.cgLong,
    cgLongUsd: antThird.cgLongUsd,
  });
  assert.ok(Math.abs(antThirdScore.legacy.short.price - 127.84) < 0.05);
  const fifth = rows.find((row) => row.symbol === "PENGUUSDT" && row.time === "2026-12-07T15:16:00Z");
  assert.equal(fifth.cgLong, 0.003379);
  const fifthScore = scoreSnapshot({
    mark: fixture.get("2026-12-07T15:16:00Z|PENGUUSDT").mark,
    asOf: Date.parse("2026-12-07T15:16:00Z"),
    series: fixture.get("2026-12-07T15:16:00Z|PENGUUSDT").series,
    cgShort: fifth.cgShort,
    cgShortUsd: fifth.cgShortUsd,
    cgLong: fifth.cgLong,
    cgLongUsd: fifth.cgLongUsd,
  });
  assert.ok(Math.abs(fifthScore.legacy.globalLong.price - 0.00319822) < 1e-8);
  assert.ok(Math.abs(fifthScore.legacy.long.price - fifthScore.legacy.globalLong.price) < 1e-8);
  const fifthAnt = rows.find((row) => row.symbol === "ANTUSDT" && row.time === "2026-12-07T15:16:00Z");
  const fifthAntScore = scoreSnapshot({
    mark: fixture.get("2026-12-07T15:16:00Z|ANTUSDT").mark,
    asOf: Date.parse("2026-12-07T15:16:00Z"),
    series: fixture.get("2026-12-07T15:16:00Z|ANTUSDT").series,
    cgShort: fifthAnt.cgShort,
    cgShortUsd: fifthAnt.cgShortUsd,
    cgLong: fifthAnt.cgLong,
    cgLongUsd: fifthAnt.cgLongUsd,
  });
  assert.ok(Math.abs(fifthAntScore.legacy.short.price - 126.58) < 0.02);
  assert.ok(Math.abs(fifthAntScore.legacy.globalShort.price - 126.58) < 0.02);
  const sixth = rows.find((row) => row.symbol === "BTCUSDT" && row.time === "2026-12-07T15:34:00Z");
  assert.equal(sixth.cgShort, 47610.6);
  const sixthBtc = scoreSnapshot({
    mark: fixture.get("2026-12-07T15:34:00Z|BTCUSDT").mark,
    asOf: Date.parse("2026-12-07T15:34:00Z"),
    series: fixture.get("2026-12-07T15:34:00Z|BTCUSDT").series,
    cgShort: sixth.cgShort,
    cgShortUsd: sixth.cgShortUsd,
    cgLong: sixth.cgLong,
    cgLongUsd: sixth.cgLongUsd,
  });
  assert.ok(Math.abs(sixthBtc.legacy.globalShort.price - 48817.4) < 2);
  assert.ok(Math.abs(sixthBtc.legacy.short.price - sixthBtc.legacy.globalShort.price) < 1);
  const sixthPengu = rows.find((row) => row.symbol === "PENGUUSDT" && row.time === "2026-12-07T15:34:00Z");
  const sixthPenguScore = scoreSnapshot({
    mark: fixture.get("2026-12-07T15:34:00Z|PENGUUSDT").mark,
    asOf: Date.parse("2026-12-07T15:34:00Z"),
    series: fixture.get("2026-12-07T15:34:00Z|PENGUUSDT").series,
    cgShort: sixthPengu.cgShort,
    cgShortUsd: sixthPengu.cgShortUsd,
    cgLong: sixthPengu.cgLong,
    cgLongUsd: sixthPengu.cgLongUsd,
  });
  assert.ok(Math.abs(sixthPenguScore.legacy.globalShort.price - 0.00364301) < 1e-8);
  assert.ok(Math.abs(sixthPenguScore.legacy.long.priceGap) < 0.005);
  const sixthAnt = rows.find((row) => row.symbol === "ANTUSDT" && row.time === "2026-12-07T15:34:00Z");
  const sixthAntScore = scoreSnapshot({
    mark: fixture.get("2026-12-07T15:34:00Z|ANTUSDT").mark,
    asOf: Date.parse("2026-12-07T15:34:00Z"),
    series: fixture.get("2026-12-07T15:34:00Z|ANTUSDT").series,
    cgShort: sixthAnt.cgShort,
    cgShortUsd: sixthAnt.cgShortUsd,
    cgLong: sixthAnt.cgLong,
    cgLongUsd: sixthAnt.cgLongUsd,
  });
  assert.ok(Math.abs(sixthAntScore.legacy.globalShort.price - 127.03) < 0.02);
  assert.ok(Math.abs(sixthAntScore.legacy.short.priceGap) < 0.005);
  const seventh = rows.find((row) => row.symbol === "BTCUSDT" && row.time === "2026-12-07T16:12:00Z");
  assert.equal(seventh.cgShort, 49034.3);
  const seventhBtc = scoreSnapshot({
    mark: fixture.get("2026-12-07T16:12:00Z|BTCUSDT").mark,
    asOf: Date.parse("2026-12-07T16:12:00Z"),
    series: fixture.get("2026-12-07T16:12:00Z|BTCUSDT").series,
    cgShort: seventh.cgShort,
    cgShortUsd: seventh.cgShortUsd,
    cgLong: seventh.cgLong,
    cgLongUsd: seventh.cgLongUsd,
  });
  assert.ok(Math.abs(seventhBtc.legacy.globalLong.price - 45543.4) < 1);
  assert.ok(Math.abs(seventhBtc.legacy.short.price - 48719) < 2);
  assert.ok(Math.abs(seventhBtc.legacy.short.priceGap) > 0.005);
  const seventhPengu = rows.find((row) => row.symbol === "PENGUUSDT" && row.time === "2026-12-07T16:12:00Z");
  const seventhPenguScore = scoreSnapshot({
    mark: fixture.get("2026-12-07T16:12:00Z|PENGUUSDT").mark,
    asOf: Date.parse("2026-12-07T16:12:00Z"),
    series: fixture.get("2026-12-07T16:12:00Z|PENGUUSDT").series,
    cgShort: seventhPengu.cgShort,
    cgShortUsd: seventhPengu.cgShortUsd,
    cgLong: seventhPengu.cgLong,
    cgLongUsd: seventhPengu.cgLongUsd,
  });
  assert.ok(Math.abs(seventhPenguScore.legacy.globalShort.price - 0.00365055) < 1e-8);
  assert.ok(Math.abs(seventhPenguScore.legacy.short.priceGap) < 0.005);
  const seventhAnt = rows.find((row) => row.symbol === "ANTUSDT" && row.time === "2026-12-07T16:12:00Z");
  const seventhAntScore = scoreSnapshot({
    mark: fixture.get("2026-12-07T16:12:00Z|ANTUSDT").mark,
    asOf: Date.parse("2026-12-07T16:12:00Z"),
    series: fixture.get("2026-12-07T16:12:00Z|ANTUSDT").series,
    cgShort: seventhAnt.cgShort,
    cgShortUsd: seventhAnt.cgShortUsd,
    cgLong: seventhAnt.cgLong,
    cgLongUsd: seventhAnt.cgLongUsd,
  });
  assert.ok(Math.abs(seventhAntScore.legacy.globalShort.price - 124.56) < 0.02);
  assert.ok(Math.abs(seventhAntScore.legacy.short.priceGap) < 0.005);
});

test("symbols other than BTC, ETH, and SOL do not call kraken, gate, or bybit books", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return new Response("no", { status: 404 });
  };
  assert.equal(await loadKeyLevels("DOGEUSDT", { fetchImpl, now: () => AS_OF, cache: new Map() }), null);
  assert.ok(calls.length > 0);
  assert.equal(calls.some((url) => /kraken|gateio|orderbook/.test(url)), false);
});

function fixture(name) {
  return JSON.parse(readFileSync(new URL(`./fixtures/key-levels/${name}`, import.meta.url), "utf8"));
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} vs ${expected}`);
}

function binanceMarkBook(href, init) {
  if (href.startsWith("https://fapi.binance.com/") || href.startsWith("https://api.binance.com/")) return new Response("restricted location", { status: 451 });
  if (init?.method === "POST") return json({ levels: [[], []] });
  if (href.includes("/premiumIndex")) return json({ markPrice: "44979.3" });
  if (href.includes("/klines") || href.includes("/market/candles")) return json(hourly(30, 44979.3));
  if (href.includes("openInterestHist")) return json(oiHist(30, 5e9));
  if (href.includes("/fapi/v1/depth")) return json({ bids: [["44000", "1"]], asks: [["46000", "1"]] });
  if (href.includes("/api/v3/depth")) return json({ bids: [["43000", "2"]], asks: [["47000", "1"]] });
  return json({});
}

function json(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function hourly(count, price) {
  const rows = [];
  for (let i = count; i >= 1; i -= 1) {
    const open = AS_OF - i * HOUR;
    rows.push([open, String(price), String(price + 10), String(price - 10), String(price), "12", open + HOUR - 1, "1200000", "10", "6", "600000", "0"]);
  }
  return rows;
}

function oiHist(count, usd) {
  const rows = [];
  for (let i = count; i >= 1; i -= 1) rows.push({ sumOpenInterestValue: String(usd + (count - i) * 1e6), timestamp: AS_OF - i * HOUR });
  return rows;
}
