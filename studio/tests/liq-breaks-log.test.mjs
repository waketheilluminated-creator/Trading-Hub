import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { mergeSeenLiqLevels, evaluateLiqClusterAlerts } from "../lib/mobile/liq-cluster-alerts.ts";
import { DEFAULT_BREAK_SYMBOLS, clustersFromKeyLevels, parseBreakSymbols, parseLookbackMinutes, parsePushMinUsd, planSymbolMinute } from "../lib/liq-breaks.ts";
import { handleLiqPush } from "../lib/push/watch.ts";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" });
const SECRET = "service-role-test-key-value";
const TOKEN = "ab".repeat(32);
const MIN = 60;
const BASE = 1_700_000_000;

const iso = (sec) => new Date(sec * 1000).toISOString();

function env(overrides = {}) {
  return {
    SUPABASE_URL: "https://project-ref.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: SECRET,
    APNS_KEY_P8: PEM,
    APNS_KEY_ID: "ABC123DEFG",
    APNS_TEAM_ID: "228YD3D6YC",
    APNS_TOPIC: "com.wake.tradinghub",
    APNS_ENV: "development",
    LIQ_PUSH_SYMBOLS: "BTCUSDT",
    LIQ_PUSH_KEY_LEVELS_URL: "https://trading-hub-iota.vercel.app/api/key-levels",
    LIQ_PUSH_KLINES_URL: "https://trading-hub-iota.vercel.app/api/klines",
    ...overrides,
  };
}

function memoryBreaks(seed = {}) {
  const snapshots = [...(seed.snapshots ?? [])];
  const breaks = [...(seed.breaks ?? [])];
  let nextId = snapshots.reduce((max, row) => Math.max(max, row.id), 0) + 1;
  const calls = { list: 0, snap: 0, rows: 0, prune: 0 };
  return {
    calls,
    snapshots,
    breaks,
    async listSnapshots(symbol, sinceIso) {
      calls.list += 1;
      const since = Date.parse(sinceIso);
      return snapshots.filter((row) => row.symbol === symbol && Date.parse(row.klineTs) >= since);
    },
    async insertSnapshot(row) {
      calls.snap += 1;
      const existing = snapshots.find((item) => item.symbol === row.symbol && item.klineTs === row.klineTs);
      if (existing) return { id: existing.id, inserted: false };
      const saved = { ...row, id: nextId, createdAt: row.asOf };
      nextId += 1;
      snapshots.push(saved);
      return { id: saved.id, inserted: true };
    },
    async insertBreaks(rows) {
      calls.rows += 1;
      let inserted = 0;
      for (const row of rows) {
        const same = breaks.some((item) => item.symbol === row.symbol && item.side === row.side && item.klineTs === row.klineTs && item.levelPrice === row.levelPrice);
        if (same) continue;
        breaks.push({ ...row });
        inserted += 1;
      }
      return inserted;
    },
    async pruneSnapshots(olderThanIso) {
      calls.prune += 1;
      const cutoff = Date.parse(olderThanIso);
      const removed = new Set(snapshots.filter((row) => Date.parse(row.klineTs) < cutoff).map((row) => row.id));
      for (let index = snapshots.length - 1; index >= 0; index -= 1) {
        if (removed.has(snapshots[index].id)) snapshots.splice(index, 1);
      }
      for (const row of breaks) {
        if (row.snapshotId != null && removed.has(row.snapshotId)) row.snapshotId = null;
      }
      return removed.size;
    },
  };
}

function watchStore(fired = []) {
  const state = { fired: [...fired], record: [], listed: 0, disabled: [] };
  return {
    state,
    listEnabledTokens: async () => {
      state.listed += 1;
      return [{ installId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", token: TOKEN, env: "development" }];
    },
    firedPrices: async () => state.fired,
    recordFire: async (row) => { state.record.push(row); state.fired.push(row.price); },
    disableToken: async (token) => { state.disabled.push(token); },
  };
}

function bar(time, close, high = close, low = close) {
  return { time, open: close, high, low, close, volume: 1 };
}

function market(options) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const href = String(url);
    calls.push({ url: href, init });
    if (href.includes("push.apple.com")) {
      if (options.apnsThrow) throw new Error("apns down");
      return Response.json(options.apnsBody ?? {}, { status: options.apnsStatus ?? 200 });
    }
    if (href.includes("/api/key-levels")) {
      const symbol = new URL(href).searchParams.get("symbol");
      return Response.json({
        symbol,
        markPrice: options.markPrice ?? 100,
        clusters: options.clusters?.(symbol) ?? { long: null, short: null, longTop: [], shortTop: [] },
      });
    }
    if (href.includes("/api/klines")) {
      const symbol = new URL(href).searchParams.get("symbol");
      const limit = Number(new URL(href).searchParams.get("limit"));
      assert.equal(new URL(href).searchParams.get("exchange"), "bybit");
      assert.equal(new URL(href).searchParams.get("interval"), "1");
      return Response.json({ candles: (options.candles?.(symbol, limit) ?? []).slice(-limit) });
    }
    throw new Error(`unexpected url ${href}`);
  };
  return { calls, fetchImpl };
}

function post() {
  return new Request("https://project-ref.supabase.co/functions/v1/liq-push", {
    method: "POST",
    headers: { authorization: `Bearer ${SECRET}` },
    body: "{}",
  });
}

const level = (price, side, intensityUsd = 1000) => ({ price, side, intensityUsd });

test("the snapshot keeps every chart liquidation level, capped and deduped", () => {
  const longTop = [];
  for (let i = 1; i <= 40; i += 1) longTop.push({ side: "long", price: 100 * (1 - 0.0025 * i), intensityUsd: 1_000 + i });
  longTop.push({ side: "long", price: 99.75, intensityUsd: 10 });
  longTop.push({ side: "long", price: 50, intensityUsd: 9e9 });
  const shortTop = [];
  for (let i = 1; i <= 40; i += 1) shortTop.push({ side: "short", price: 100 * (1 + 0.0025 * i), intensityUsd: 2_000 + i });
  const selected = clustersFromKeyLevels({
    markPrice: 100,
    clusters: {
      long: { side: "long", price: 97, intensityUsd: 5_000 },
      short: { side: "short", price: 103, intensityUsd: 6_000 },
      longTop,
      shortTop,
    },
  });
  assert.equal(selected.length, 60);
  assert.equal(selected.some((row) => row.price === 50), false);
  assert.equal(selected.some((row) => row.side === "long" && row.price === 99.75 && row.intensityUsd === 10), false);
  assert.ok(selected.some((row) => row.side === "long" && Math.abs(row.price - 99.75) < 0.02 && row.intensityUsd === 1001));
  assert.equal(clustersFromKeyLevels({ markPrice: 100, clusters: { long: null, short: null } }).length, 0);
});

test("a level under the push floor is logged once and is not pushed", () => {
  assert.equal(parsePushMinUsd(undefined), null);
  assert.equal(parsePushMinUsd("nope"), null);
  assert.equal(parsePushMinUsd("0"), 0);
  assert.equal(parsePushMinUsd("1000000"), 1_000_000);
  const now = (BASE + 60) * 1000;
  const current = [
    level(100, "long", 1),
    level(102, "long", 2),
    level(104, "long", 3),
    level(106, "long", 100),
  ];
  const candles = [
    { time: BASE, open: 90, high: 90, low: 90, close: 90 },
    { time: BASE + 60, open: 90, high: 110, low: 90, close: 110 },
  ];
  const input = {
    symbol: "BTCUSDT",
    candles,
    current,
    prior: [],
    nowMs: now,
    lookbackMinutes: 15,
    firedPrices: [],
    markPrice: 108,
    log: true,
    push: true,
  };
  const dynamic = planSymbolMinute(input);
  assert.deepEqual(dynamic.breaks.map((row) => row.levelPrice).sort((a, b) => a - b), [100, 102, 104, 106]);
  assert.deepEqual(dynamic.pushes.map((row) => row.price).sort((a, b) => a - b), [102, 104, 106]);
  assert.equal(dynamic.snapshot.clusters.length, 4);
  const again = planSymbolMinute({ ...input, firedPrices: dynamic.pushes.map((row) => row.price) });
  assert.equal(again.breaks.length, 4);
  assert.equal(again.pushes.length, 0);
  const absolute = planSymbolMinute({ ...input, pushMinUsd: 50 });
  assert.equal(absolute.breaks.length, 4);
  assert.deepEqual(absolute.pushes.map((row) => row.price), [106]);
  const all = planSymbolMinute({ ...input, pushMinUsd: 0 });
  assert.equal(all.pushes.length, 4);
});

test("break symbols default to BTC, PENGU, and ANT and the lookback defaults to 15", () => {
  assert.deepEqual(DEFAULT_BREAK_SYMBOLS, ["BTCUSDT", "PENGUUSDT", "ANTUSDT"]);
  assert.deepEqual(parseBreakSymbols(undefined), ["BTCUSDT", "PENGUUSDT", "ANTUSDT"]);
  assert.deepEqual(parseBreakSymbols("  solusdt, SOLUSDT, nope, BTCUSDT "), ["SOLUSDT", "BTCUSDT"]);
  assert.equal(parseLookbackMinutes(undefined), 15);
  assert.equal(parseLookbackMinutes("20"), 20);
  assert.equal(parseLookbackMinutes("0"), 15);
  assert.equal(parseLookbackMinutes("nope"), 15);
});

test("the minute job snapshots the union and logs the three default break symbols", async () => {
  const now = BASE + 60;
  const breaks = memoryBreaks();
  const store = watchStore();
  const net = market({
    markPrice: 105,
    clusters: () => ({ long: null, short: { side: "short", price: 110, intensityUsd: 5 }, longTop: [], shortTop: [] }),
    candles: () => [bar(BASE, 100), bar(now, 112, 112, 100)],
  });
  const response = await handleLiqPush(post(), {
    source: env({ APNS_KEY_P8: "x" }),
    store,
    breaks,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => now,
  });
  assert.equal(response.status, 200);
  const symbols = [...new Set(net.calls.filter((call) => call.url.includes("/api/key-levels")).map((call) => new URL(call.url).searchParams.get("symbol")))].sort();
  assert.deepEqual(symbols, ["ANTUSDT", "BTCUSDT", "PENGUUSDT"]);
  assert.equal(net.calls.filter((call) => call.url.includes("push.apple.com")).length, 0);
  assert.equal(store.state.record.length, 0);
  assert.deepEqual(breaks.snapshots.map((row) => row.symbol).sort(), ["ANTUSDT", "BTCUSDT", "PENGUUSDT"]);
  assert.equal(breaks.breaks.length, 3);
  assert.equal(breaks.breaks.every((row) => row.direction === "up" && row.levelPrice === 110), true);
});

test("LIQ_BREAK_SYMBOLS selects the break list without changing the push default parser", async () => {
  const now = BASE + 60;
  const breaks = memoryBreaks();
  const net = market({
    markPrice: 95,
    clusters: (symbol) => ({
      long: symbol === "SOLUSDT" ? { side: "long", price: 90, intensityUsd: 4 } : null,
      short: null,
      longTop: [],
      shortTop: [],
    }),
    candles: () => [bar(BASE, 100), bar(now, 80, 100, 80)],
  });
  await handleLiqPush(post(), {
    source: env({ APNS_KEY_P8: "off", LIQ_PUSH_SYMBOLS: "BTCUSDT", LIQ_BREAK_SYMBOLS: "SOLUSDT" }),
    store: watchStore(),
    breaks,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => now,
  });
  const fetched = net.calls.filter((call) => call.url.includes("/api/key-levels")).map((call) => new URL(call.url).searchParams.get("symbol")).sort();
  assert.deepEqual(fetched, ["BTCUSDT", "SOLUSDT"]);
  assert.equal(net.calls.filter((call) => call.url.includes("/api/klines") && call.url.includes("BTCUSDT")).length, 1);
  assert.deepEqual(breaks.breaks.map((row) => row.symbol), ["SOLUSDT"]);
  assert.equal(breaks.snapshots.length, 2);
});

test("a close cross logs one row, the same candle does not log or push again, and a later re-cross logs without a second push", async () => {
  const first = BASE + 60;
  const breaks = memoryBreaks();
  const store = watchStore();
  const candles = () => [bar(BASE, 90), bar(first, 110, 110, 90)];
  const clusters = () => ({ long: { side: "long", price: 100, intensityUsd: 7 }, short: null, longTop: [], shortTop: [] });
  const net = () => market({ markPrice: 108, clusters, candles });
  const firstNet = net();
  const response = await handleLiqPush(post(), {
    source: env({ LIQ_BREAK_SYMBOLS: "BTCUSDT" }),
    store,
    breaks,
    fetchImpl: firstNet.fetchImpl,
    nowSeconds: () => first,
  });
  assert.equal((await response.json()).fired, 1);
  assert.equal(breaks.breaks.length, 1);
  assert.equal(breaks.breaks[0].direction, "up");
  assert.equal(breaks.breaks[0].levelPrice, 100);
  assert.equal(breaks.breaks[0].nearestShortPrice, null);
  assert.equal(breaks.breaks[0].nearestLongPrice, null);
  assert.equal(store.state.record.length, 1);
  assert.equal(firstNet.calls.filter((call) => call.url.includes("push.apple.com")).length, 1);

  const againNet = net();
  await handleLiqPush(post(), {
    source: env({ LIQ_BREAK_SYMBOLS: "BTCUSDT" }),
    store,
    breaks,
    fetchImpl: againNet.fetchImpl,
    nowSeconds: () => first,
  });
  assert.equal(breaks.breaks.length, 1);
  assert.equal(store.state.record.length, 1);
  assert.equal(againNet.calls.filter((call) => call.url.includes("push.apple.com")).length, 0);

  const later = first + 120;
  const recross = market({
    clusters,
    candles: () => [bar(first, 110), bar(first + 60, 120, 120, 110), bar(later, 90, 120, 90)],
  });
  await handleLiqPush(post(), {
    source: env({ LIQ_BREAK_SYMBOLS: "BTCUSDT" }),
    store,
    breaks,
    fetchImpl: recross.fetchImpl,
    nowSeconds: () => later,
  });
  const logged = breaks.breaks.filter((row) => row.levelPrice === 100);
  assert.equal(logged.length, 2);
  assert.equal(store.state.record.length, 1);
});

test("a swept cluster that has vanished from the current snapshot still pushes and logs", async () => {
  const now = BASE + 60;
  const breaks = memoryBreaks({
    snapshots: [{
      id: 4,
      symbol: "BTCUSDT",
      asOf: iso(BASE),
      markPrice: 48273,
      prevClose: 48000,
      triggerPrice: 48273,
      klineTs: iso(BASE),
      clusters: [level(48455, "short", 2_500_000), level(47000, "long", 800_000)],
      createdAt: iso(BASE),
    }],
  });
  const store = watchStore();
  const net = market({
    clusters: () => ({ long: { side: "long", price: 47000, intensityUsd: 800_000 }, short: null, longTop: [], shortTop: [] }),
    candles: () => [bar(BASE, 48273, 48300, 48100), bar(now, 48545, 48545, 48273)],
  });
  const response = await handleLiqPush(post(), {
    source: env({ LIQ_BREAK_SYMBOLS: "BTCUSDT" }),
    store,
    breaks,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => now,
  });
  assert.equal(response.status, 200);
  assert.equal(store.state.record.length, 1);
  assert.equal(store.state.record[0].price, 48455);
  assert.equal(store.state.record[0].side, "short");
  const row = breaks.breaks.find((item) => item.levelPrice === 48455);
  assert.ok(row);
  assert.equal(row.direction, "up");
  assert.equal(row.nearestShortPrice, null);
  assert.equal(row.nearestLongPrice, 47000);
  assert.equal(row.nearestLongIntensityUsd, 800_000);
  assert.equal(row.snapshotId, 4);
  assert.equal(net.calls.filter((call) => call.url.includes("push.apple.com")).length, 1);
});

test("a wick-only sweep fires the push and logs direction sweep", async () => {
  const now = BASE + 60;
  const breaks = memoryBreaks({
    snapshots: [{
      id: 5,
      symbol: "BTCUSDT",
      asOf: iso(BASE),
      markPrice: 48273,
      prevClose: 48100,
      triggerPrice: 48273,
      klineTs: iso(BASE),
      clusters: [level(48455, "short", 2_500_000)],
      createdAt: iso(BASE),
    }],
  });
  const store = watchStore();
  const net = market({
    clusters: () => ({ long: null, short: null, longTop: [], shortTop: [] }),
    candles: () => [bar(BASE, 48273, 48320, 48200), bar(now, 48300, 48545, 48273)],
  });
  await handleLiqPush(post(), {
    source: env({ LIQ_BREAK_SYMBOLS: "BTCUSDT" }),
    store,
    breaks,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => now,
  });
  assert.equal(breaks.breaks.length, 1);
  assert.equal(breaks.breaks[0].direction, "sweep");
  assert.equal(breaks.breaks[0].levelPrice, 48455);
  assert.equal(breaks.breaks[0].triggerPrice, 48300);
  assert.equal(store.state.record.length, 1);
});

test("a missed minute catches the candle that actually swept the level", async () => {
  const sweptAt = BASE + 2 * MIN;
  const now = BASE + 3 * MIN;
  const breaks = memoryBreaks({
    snapshots: [{
      id: 6,
      symbol: "BTCUSDT",
      asOf: iso(BASE),
      markPrice: 48200,
      prevClose: 48100,
      triggerPrice: 48200,
      klineTs: iso(BASE),
      clusters: [level(48455, "short", 11)],
      createdAt: iso(BASE),
    }],
  });
  const store = watchStore();
  const net = market({
    clusters: () => ({ long: null, short: null, longTop: [], shortTop: [] }),
    candles: () => [
      bar(BASE, 48200, 48240, 48100),
      bar(BASE + MIN, 48220, 48280, 48180),
      bar(sweptAt, 48310, 48545, 48210),
      bar(now, 48340, 48380, 48290),
    ],
  });
  await handleLiqPush(post(), {
    source: env({ LIQ_BREAK_SYMBOLS: "BTCUSDT" }),
    store,
    breaks,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => now,
  });
  assert.equal(breaks.breaks.length, 1);
  assert.equal(breaks.breaks[0].klineTs, iso(sweptAt));
  assert.equal(breaks.breaks[0].direction, "sweep");
  assert.equal(store.state.record.length, 1);
  const klines = net.calls.find((call) => call.url.includes("/api/klines"));
  assert.equal(new URL(klines.url).searchParams.get("limit"), "17");
});

test("0.2% cluster identity collapses a jittered level and keeps a distinct one", () => {
  const now = (BASE + 60) * 1000;
  const same = planSymbolMinute({
    symbol: "BTCUSDT",
    candles: [bar(BASE, 90), bar(BASE + 60, 110, 110, 90)],
    current: [level(100.15, "long", 3)],
    prior: [{ id: 1, klineTsMs: BASE * 1000, clusters: [level(100, "long", 2)] }],
    nowMs: now,
    lookbackMinutes: 15,
    firedPrices: [],
    log: true,
    push: true,
  });
  assert.equal(same.breaks.length, 1);
  assert.equal(same.breaks[0].levelPrice, 100.15);
  assert.equal(same.pushes.length, 1);
  const distinct = planSymbolMinute({
    symbol: "BTCUSDT",
    candles: [bar(BASE, 90), bar(BASE + 60, 110, 110, 90)],
    current: [level(100.25, "long", 4)],
    prior: [{ id: 1, klineTsMs: BASE * 1000, clusters: [level(100, "long", 2)] }],
    nowMs: now,
    lookbackMinutes: 15,
    firedPrices: [],
    log: true,
    push: true,
  });
  assert.equal(distinct.breaks.length, 2);
});

test("nearest levels come from the last snapshot before the candle, and a missing side is null", () => {
  const now = (BASE + 60) * 1000;
  const planned = planSymbolMinute({
    symbol: "BTCUSDT",
    candles: [bar(BASE, 45000), bar(BASE + 60, 46000, 46100, 45000)],
    current: [],
    prior: [{
      id: 9,
      klineTsMs: BASE * 1000,
      clusters: [level(45500, "short", 50), level(47000, "short", 80), level(44000, "long", 30), level(42000, "long", 10)],
    }],
    nowMs: now,
    lookbackMinutes: 15,
    firedPrices: [],
    log: true,
    push: false,
  });
  const row = planned.breaks.find((item) => item.levelPrice === 45500);
  assert.equal(row.direction, "up");
  assert.equal(row.nearestShortPrice, 47000);
  assert.equal(row.nearestShortIntensityUsd, 80);
  assert.equal(row.nearestLongPrice, 44000);
  assert.equal(row.nearestLongIntensityUsd, 30);
  assert.equal(row.snapshotId, 9);
  const shortsOnly = planSymbolMinute({
    symbol: "BTCUSDT",
    candles: [bar(BASE, 45000), bar(BASE + 60, 46000, 46100, 45000)],
    current: [],
    prior: [{ id: 3, klineTsMs: BASE * 1000, clusters: [level(45500, "short", 50), level(47000, "short", 80)] }],
    nowMs: now,
    lookbackMinutes: 15,
    firedPrices: [],
    log: true,
    push: false,
  });
  assert.equal(shortsOnly.breaks.length, 1);
  assert.equal(shortsOnly.breaks[0].nearestShortPrice, 47000);
  assert.equal(shortsOnly.breaks[0].nearestLongPrice, null);
  assert.equal(shortsOnly.breaks[0].nearestLongIntensityUsd, null);
});

test("a level last seen 12 minutes ago still fires, and one last seen more than 15 minutes ago does not", () => {
  const nowSec = BASE + 20 * MIN;
  const nowMs = nowSec * 1000;
  const recent = planSymbolMinute({
    symbol: "BTCUSDT",
    candles: [bar(nowSec - MIN, 48200, 48240, 48100), bar(nowSec, 48545, 48545, 48200)],
    current: [],
    prior: [{ id: 12, klineTsMs: (nowSec - 12 * MIN) * 1000, clusters: [level(48455, "short", 6)] }],
    nowMs,
    lookbackMinutes: 15,
    firedPrices: [],
    log: true,
    push: true,
  });
  assert.equal(recent.breaks.length, 1);
  assert.equal(recent.pushes.length, 1);
  assert.equal(recent.breaks[0].snapshotId, 12);
  const stale = planSymbolMinute({
    symbol: "BTCUSDT",
    candles: [bar(nowSec - MIN, 48200, 48240, 48100), bar(nowSec, 48545, 48545, 48200)],
    current: [],
    prior: [{ id: 16, klineTsMs: (nowSec - 16 * MIN) * 1000, clusters: [level(48455, "short", 6)] }],
    nowMs,
    lookbackMinutes: 15,
    firedPrices: [],
    log: true,
    push: true,
  });
  assert.deepEqual(stale.breaks, []);
  assert.deepEqual(stale.pushes, []);
});

test("logging still happens when APNs is off, and a failed push does not drop the break row", async () => {
  const now = BASE + 60;
  const breaks = memoryBreaks({
    snapshots: [{
      id: 2,
      symbol: "BTCUSDT",
      asOf: iso(BASE),
      markPrice: 90,
      prevClose: 80,
      triggerPrice: 90,
      klineTs: iso(BASE),
      clusters: [level(100, "long", 1)],
      createdAt: iso(BASE),
    }],
  });
  const quiet = market({
    clusters: () => ({ long: null, short: null, longTop: [], shortTop: [] }),
    candles: () => [bar(BASE, 90), bar(now, 110, 110, 90)],
  });
  const logged = await handleLiqPush(post(), {
    source: env({ APNS_KEY_P8: "", APNS_KEY_ID: "", APNS_TEAM_ID: "", APNS_TOPIC: "", LIQ_BREAK_SYMBOLS: "BTCUSDT" }),
    store: watchStore(),
    breaks,
    fetchImpl: quiet.fetchImpl,
    nowSeconds: () => now,
  });
  assert.equal(logged.status, 200);
  assert.equal(breaks.breaks.length, 1);
  assert.equal(quiet.calls.some((call) => call.url.includes("push.apple.com")), false);

  const thrown = market({
    apnsThrow: true,
    clusters: () => ({ long: null, short: null, longTop: [], shortTop: [] }),
    candles: () => [bar(now, 110), bar(now + 60, 90, 110, 90)],
  });
  const pushed = await handleLiqPush(post(), {
    source: env({ LIQ_BREAK_SYMBOLS: "BTCUSDT" }),
    store: watchStore(),
    breaks,
    fetchImpl: thrown.fetchImpl,
    nowSeconds: () => now + 60,
  });
  assert.equal(pushed.status, 200);
  assert.equal(breaks.breaks.length, 2);
  const body = await pushed.json();
  assert.equal(body.sent, 0);
  assert.equal(JSON.stringify(body).includes(SECRET), false);
});

test("snapshots older than the lookback are pruned and break rows keep nearest-level data", async () => {
  const now = BASE + 20 * MIN;
  const oldSec = now - 16 * MIN;
  const youngSec = now - 12 * MIN;
  const breaks = memoryBreaks({
    snapshots: [
      {
        id: 16,
        symbol: "BTCUSDT",
        asOf: iso(oldSec),
        markPrice: 1,
        prevClose: 1,
        triggerPrice: 1,
        klineTs: iso(oldSec),
        clusters: [level(10, "short", 1)],
        createdAt: iso(oldSec),
      },
      {
        id: 12,
        symbol: "BTCUSDT",
        asOf: iso(youngSec),
        markPrice: 2,
        prevClose: 2,
        triggerPrice: 2,
        klineTs: iso(youngSec),
        clusters: [level(20, "long", 2)],
        createdAt: iso(youngSec),
      },
    ],
    breaks: [{
      symbol: "BTCUSDT",
      levelPrice: 10,
      side: "short",
      direction: "sweep",
      triggerPrice: 11,
      klineTs: iso(oldSec + MIN),
      nearestShortPrice: 12,
      nearestShortIntensityUsd: 34,
      nearestLongPrice: 8,
      nearestLongIntensityUsd: 56,
      snapshotId: 16,
    }],
  });
  const net = market({
    clusters: () => ({ long: null, short: null, longTop: [], shortTop: [] }),
    candles: () => [bar(now - MIN, 3), bar(now, 3)],
  });
  await handleLiqPush(post(), {
    source: env({ LIQ_BREAK_SYMBOLS: "BTCUSDT", LIQ_PUSH_SYMBOLS: "BTCUSDT" }),
    store: watchStore(),
    breaks,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => now,
  });
  assert.equal(breaks.snapshots.some((row) => row.id === 16), false);
  assert.equal(breaks.snapshots.some((row) => row.id === 12), true);
  const kept = breaks.breaks.find((row) => row.levelPrice === 10);
  assert.equal(kept.snapshotId, null);
  assert.equal(kept.nearestShortPrice, 12);
  assert.equal(kept.nearestShortIntensityUsd, 34);
  assert.equal(kept.nearestLongPrice, 8);
  assert.equal(kept.nearestLongIntensityUsd, 56);
  assert.equal(breaks.calls.prune > 0, true);
});

test("a longer lookback keeps a 16 minute snapshot and a vanished local level still alerts inside 15 minutes", async () => {
  const now = BASE + 20 * MIN;
  const oldSec = now - 16 * MIN;
  const breaks = memoryBreaks({
    snapshots: [{
      id: 16,
      symbol: "BTCUSDT",
      asOf: iso(oldSec),
      markPrice: 48200,
      prevClose: 48100,
      triggerPrice: 48200,
      klineTs: iso(oldSec),
      clusters: [level(48455, "short", 6)],
      createdAt: iso(oldSec),
    }],
  });
  const net = market({
    clusters: () => ({ long: null, short: null, longTop: [], shortTop: [] }),
    candles: () => [bar(now - MIN, 48200, 48240, 48100), bar(now, 48545, 48545, 48200)],
  });
  await handleLiqPush(post(), {
    source: env({ LIQ_LOOKBACK_MINUTES: "20", LIQ_BREAK_SYMBOLS: "BTCUSDT", APNS_KEY_P8: "" }),
    store: watchStore(),
    breaks,
    fetchImpl: net.fetchImpl,
    nowSeconds: () => now,
  });
  assert.equal(breaks.snapshots.some((row) => row.id === 16), true);
  assert.equal(breaks.breaks.some((row) => row.levelPrice === 48455), true);

  const seenAt = 1_700_000_000_000;
  const remembered = mergeSeenLiqLevels({
    symbol: "BTCUSDT",
    current: [{ price: 48455, side: "short" }],
    seen: {},
    now: seenAt,
  });
  const vanished = mergeSeenLiqLevels({
    symbol: "BTCUSDT",
    current: [],
    seen: remembered.seen,
    now: seenAt + 12 * MIN * 1000,
  });
  assert.equal(vanished.levels.length, 1);
  const fired = evaluateLiqClusterAlerts({
    symbol: "BTCUSDT",
    prev: 48273,
    price: 48300,
    high: 48545,
    low: 48273,
    levels: vanished.levels,
    fired: {},
    now: seenAt + 12 * MIN * 1000,
  });
  assert.equal(fired.fires.length, 1);
  assert.equal(fired.fires[0].direction, "sweep");
  assert.equal(fired.fires[0].price, 48455);
  const expired = mergeSeenLiqLevels({
    symbol: "BTCUSDT",
    current: [],
    seen: remembered.seen,
    now: seenAt + 16 * MIN * 1000,
  });
  assert.deepEqual(expired.levels, []);
});
