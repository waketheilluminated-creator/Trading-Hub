import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BINANCE_LIQ_HOSTS,
  acceptLiveMark,
  chooseLiqSource,
  computeLiveLiqSnapshot,
  createLiveLiqCache,
  liqPriceBarUrls,
  parseBinanceHourlyKlines,
  parseBinanceOiUsd,
  parseBinancePremiumIndex,
  parseBitgetMarkPrice,
  parseBitgetOiUsd,
  parseBybitMarkPrice,
  parseBybitOiUsd,
  parseOkxCandles,
  parseOkxMarkPrice,
  parseOkxOiUsd,
} from "../lib/liq-live.ts";

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);

function drifted(price, index, count) {
  return price * (1 + (index / count) * 0.006);
}

function hourlyKlines(count, price = 100) {
  const rows = [];
  for (let i = count; i >= 1; i -= 1) {
    const open = NOW - i * 3_600_000;
    const px = drifted(price, count - i, count);
    rows.push([open, String(px), String(px * 1.001), String(px * 0.999), String(px), "12", open + 3_599_999, "1200", "10", "6", "600", "0"]);
  }
  return rows;
}

function okxCandles(count, price = 100) {
  const rows = [];
  for (let i = 1; i <= count; i += 1) {
    const open = NOW - i * 3_600_000;
    const px = drifted(price, count - i, count);
    rows.push([String(open), String(px), String(px * 1.001), String(px * 0.999), String(px), "3", "12", "1200", "1"]);
  }
  return rows;
}

function routes(map) {
  const calls = [];
  const fetchImpl = async (url) => {
    const href = String(url);
    calls.push(href);
    const hit = map.find((entry) => href.includes(entry.match));
    if (!hit) return new Response("missing", { status: 404 });
    const raw = typeof hit.body === "function" ? hit.body() : hit.body;
    const body = typeof raw === "string" ? raw : JSON.stringify(raw);
    return new Response(body, { status: hit.status, headers: { "content-type": "application/json" } });
  };
  return { fetchImpl, calls };
}

test("forged symbols never reach an exchange", async () => {
  const { fetchImpl, calls } = routes([]);
  for (const bad of ["../etc/passwd", "BTCUSDT;rm", "btc-usdt", "", "ZECUSD", "admin"]) {
    assert.equal(liqPriceBarUrls(bad).length, 0, bad);
    assert.equal(await computeLiveLiqSnapshot(bad, { fetchImpl, now: () => NOW, cache: createLiveLiqCache() }), null, bad);
  }
  assert.equal(calls.length, 0);
});

test("Binance kline URLs try the official host, then the www mirror that answers from fra1", () => {
  assert.deepEqual(BINANCE_LIQ_HOSTS, ["https://fapi.binance.com", "https://www.binance.com"]);
  const urls = liqPriceBarUrls("BTCUSDT");
  assert.equal(urls[0].startsWith("https://fapi.binance.com/fapi/v1/klines?"), true);
  assert.equal(urls[1].startsWith("https://www.binance.com/fapi/v1/klines?"), true);
  assert.match(urls[0], /symbol=BTCUSDT/);
  assert.match(urls[0], /interval=1h/);
  assert.doesNotMatch(urls.join(" "), /https?:\/\/[^ ]*\/\.\./);
});

test("parsers read one-sided USD open interest and hourly bars", () => {
  const bars = parseBinanceHourlyKlines(hourlyKlines(3, 50));
  assert.equal(bars.length, 3);
  assert.equal(bars[0].open, 50);
  assert.equal(bars[0].volume, 12);
  assert.ok(bars[0].time < bars[2].time);
  assert.equal(parseBinanceOiUsd([{ sumOpenInterestValue: "5100000000", timestamp: NOW }]), 5_100_000_000);
  assert.equal(parseOkxOiUsd({ code: "0", data: [{ oiUsd: "1400000000", ts: String(NOW) }] }), 1_400_000_000);
  assert.equal(parseOkxOiUsd({ code: "51001", data: [] }), null);
  assert.equal(parseBybitOiUsd({ result: { list: [{ openInterestValue: "800" }] } }), 400);
  assert.equal(parseBybitOiUsd({ result: { list: [{ singleOpenInterestValue: "250" }] } }), 250);
  assert.equal(parseBitgetOiUsd({ code: "00000", data: { openInterestList: [{ size: "2" }] } }, 100), 200);
  const okx = parseOkxCandles({ code: "0", data: okxCandles(2, 80) });
  assert.equal(okx.length, 2);
  assert.equal(okx[0].time < okx[1].time, true);
  assert.equal(okx[0].close, 80);
  assert.equal(parseBinanceHourlyKlines({ code: 0, msg: "restricted location" }).length, 0);
});

test("451 from fapi falls through to www.binance.com and still returns zones", async () => {
  const blocked = "Service unavailable from a restricted location according to 'b. Eligibility' in https://www.binance.com/en/terms";
  const { fetchImpl, calls } = routes([
    { match: "https://fapi.binance.com/fapi/v1/klines", status: 451, body: blocked },
    { match: "https://fapi.binance.com/futures/data/openInterestHist", status: 451, body: blocked },
    { match: "https://www.binance.com/fapi/v1/klines", status: 200, body: hourlyKlines(90, 100) },
    { match: "https://www.binance.com/futures/data/openInterestHist", status: 200, body: [{ sumOpenInterestValue: "6000000000", timestamp: NOW - 60_000 }] },
    { match: "https://www.okx.com/api/v5/public/open-interest", status: 200, body: { code: "0", data: [{ oiUsd: "2000000000", ts: String(NOW - 30_000) }] } },
    { match: "https://api.bitget.com/api/v2/mix/market/open-interest", status: 200, body: { code: "00000", data: { openInterestList: [{ size: "10000" }], ts: String(NOW) } } },
    { match: "https://api.bybit.com/v5/market/tickers", status: 403, body: "CloudFront block access from your country" },
  ]);
  const cache = createLiveLiqCache();
  const snapshot = await computeLiveLiqSnapshot("BTCUSDT", { fetchImpl, now: () => NOW, cache });
  assert.ok(snapshot, "expected a snapshot");
  assert.equal(snapshot.symbol, "BTCUSDT");
  assert.equal(snapshot.kind, "liq_heatmap_bands");
  assert.ok(snapshot.bands.length > 0, "real OI should produce bands");
  assert.ok(snapshot.zones.length > 0, "adjacent bins should merge into zones");
  assert.ok(snapshot.venuesFailed?.includes("bybit"));
  assert.equal(calls.some((url) => url.startsWith("https://www.binance.com/fapi/v1/klines")), true);
  const encoded = JSON.stringify(snapshot);
  assert.equal(encoded.includes("Eligibility"), false);
  assert.equal(encoded.includes("http"), false);
  const again = await computeLiveLiqSnapshot("BTCUSDT", { fetchImpl, now: () => NOW + 1_000, cache });
  assert.equal(again, snapshot);
  const callsAfter = calls.length;
  await computeLiveLiqSnapshot("BTCUSDT", { fetchImpl, now: () => NOW + 2_000, cache });
  assert.equal(calls.length, callsAfter, "a fresh cache must not refetch");
});

test("when every Binance host is blocked, OKX candles still feed the snapshot", async () => {
  const { fetchImpl } = routes([
    { match: "https://fapi.binance.com/", status: 451, body: "restricted location" },
    { match: "https://www.binance.com/", status: 451, body: "restricted location" },
    { match: "https://www.okx.com/api/v5/market/candles", status: 200, body: { code: "0", data: okxCandles(90, 100) } },
    { match: "https://www.okx.com/api/v5/public/open-interest", status: 200, body: { code: "0", data: [{ oiUsd: "8000000000", ts: String(NOW) }] } },
    { match: "https://api.bitget.com/", status: 403, body: "blocked" },
    { match: "https://api.bybit.com/", status: 403, body: "blocked" },
  ]);
  const snapshot = await computeLiveLiqSnapshot("ETHUSDT", { fetchImpl, now: () => NOW, cache: createLiveLiqCache(), btcOiUsd: 10_000_000_000 });
  assert.ok(snapshot);
  assert.equal(snapshot.symbol, "ETHUSDT");
  assert.ok(snapshot.bands.length > 0);
});

test("no reachable venue returns null and does not throw", async () => {
  const { fetchImpl } = routes([
    { match: "https://fapi.binance.com/", status: 451, body: "restricted location" },
    { match: "https://www.binance.com/", status: 451, body: "restricted location" },
    { match: "https://www.okx.com/", status: 500, body: "down" },
    { match: "https://api.bitget.com/", status: 500, body: "down" },
    { match: "https://api.bybit.com/", status: 403, body: "blocked" },
  ]);
  assert.equal(await computeLiveLiqSnapshot("SOLUSDT", { fetchImpl, now: () => NOW, cache: createLiveLiqCache() }), null);
});

test("API source order: restored file, then on-demand compute, then bundled fixture, else none", () => {
  const restored = { symbol: "BTCUSDT" };
  const live = { symbol: "BTCUSDT", live: true };
  const bundled = { raw: { symbol: "ZECUSDT" } };
  assert.equal(chooseLiqSource({ restored, live, bundled }).kind, "snapshot");
  assert.equal(chooseLiqSource({ restored, live, bundled }).snapshot, restored);
  assert.equal(chooseLiqSource({ restored: null, live, bundled }).snapshot, live);
  assert.equal(chooseLiqSource({ restored: null, live: null, bundled }).kind, "bundled");
  assert.equal(chooseLiqSource({ restored: null, live: null, bundled: null }).kind, "none");
});

test("mark price comes from the live ticker, not the last 1h bar close, and still updates while bands are cached", async () => {
  assert.equal(parseBinancePremiumIndex({ markPrice: "44339.5", symbol: "BTCUSDT" }), 44339.5);
  assert.equal(parseBinancePremiumIndex([{ markPrice: "1" }]), 1);
  assert.equal(parseBinancePremiumIndex({ markPrice: "0" }), null);
  assert.equal(parseOkxMarkPrice({ code: "0", data: [{ markPx: "44339.2" }] }), 44339.2);
  assert.equal(parseOkxMarkPrice({ code: "51001", data: [] }), null);
  assert.equal(parseBybitMarkPrice({ result: { list: [{ markPrice: "43961" }] } }), 43961);
  assert.equal(parseBitgetMarkPrice({ code: "00000", data: [{ markPrice: "44010" }] }), 44010);
  assert.equal(acceptLiveMark(44339, 44132), 44339);
  assert.equal(acceptLiveMark(1000, 44132), 44132, "a ticker more than 15% from the bar is rejected");
  assert.equal(acceptLiveMark(null, 44132), 44132);

  const flat = hourlyKlines(90, 44132).map((row) => {
    row[1] = "44132";
    row[2] = "44140";
    row[3] = "44120";
    row[4] = "44132";
    return row;
  });
  let mark = "44339";
  const { fetchImpl, calls } = routes([
    { match: "https://fapi.binance.com/fapi/v1/premiumIndex", status: 451, body: "restricted location" },
    { match: "https://www.binance.com/fapi/v1/premiumIndex", status: 200, body: () => ({ markPrice: mark }) },
    { match: "https://fapi.binance.com/fapi/v1/klines", status: 451, body: "restricted location" },
    { match: "https://www.binance.com/fapi/v1/klines", status: 200, body: flat },
    { match: "https://fapi.binance.com/futures/data/openInterestHist", status: 451, body: "restricted location" },
    { match: "https://www.binance.com/futures/data/openInterestHist", status: 200, body: [{ sumOpenInterestValue: "6000000000", timestamp: NOW - 60_000 }] },
    { match: "https://www.okx.com/api/v5/public/open-interest", status: 200, body: { code: "0", data: [{ oiUsd: "2000000000" }] } },
    { match: "https://api.bitget.com/api/v2/mix/market/open-interest", status: 200, body: { code: "00000", data: { openInterestList: [{ size: "1" }] } } },
    { match: "https://api.bybit.com/v5/market/tickers", status: 403, body: "blocked" },
  ]);
  const cache = createLiveLiqCache();
  const first = await computeLiveLiqSnapshot("BTCUSDT", { fetchImpl, now: () => NOW, cache });
  assert.ok(first);
  assert.equal(first.markPrice, 44339);
  assert.equal(first.mid, 44339);
  assert.notEqual(first.markPrice, 44132);
  const bandKey = first.bands.map((band) => `${band.lo}:${band.hi}`).join("|");
  const klineCalls = () => calls.filter((url) => url.includes("/klines")).length;
  const klinesAfterFirst = klineCalls();
  mark = "43961";
  const cached = await computeLiveLiqSnapshot("BTCUSDT", { fetchImpl, now: () => NOW + 20_000, cache });
  assert.ok(cached);
  assert.equal(cached.markPrice, 43961);
  assert.equal(cached.mid, 43961);
  assert.equal(cached.bands.map((band) => `${band.lo}:${band.hi}`).join("|"), bandKey);
  assert.equal(klineCalls(), klinesAfterFirst, "a fresh mark must not recompute bands");
  assert.equal(calls.some((url) => url.startsWith("https://www.binance.com/fapi/v1/premiumIndex")), true);
});

test("GET /api/liq-heatmap computes on demand before the bundled fixture and keeps the deny path", () => {
  const route = readFileSync(new URL("../app/api/liq-heatmap/route.ts", import.meta.url), "utf8");
  const computeAt = route.indexOf("await computeLiveLiqSnapshot");
  const fixtureAt = route.indexOf("selectLiqSnapshotSource(parsed");
  assert.ok(computeAt > 0 && fixtureAt > computeAt, "live compute runs only after a local snapshot miss and before the bundled fixture");
  assert.match(route, /chooseLiqSource/);
  assert.match(route, /status: 400/);
  assert.match(route, /LIQ_HEATMAP_NO_SNAPSHOT/);
  assert.match(route, /export const maxDuration = 10/);
  assert.match(route, /export const runtime = "nodejs"/);
});
