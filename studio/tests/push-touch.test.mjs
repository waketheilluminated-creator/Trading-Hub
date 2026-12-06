import assert from "node:assert/strict";
import test from "node:test";
import { LIQ_CLUSTER_MATCH_RATIO } from "../lib/mobile/liq-cluster-alerts.ts";
import { levelsFromKeyLevelsPayload, parseWatchedSymbols, planSymbolTouches } from "../lib/push/touch.ts";

const level = (price, side = "long") => ({ price, side });

test("first touch fires once and a later cross of that level does not", () => {
  assert.equal(LIQ_CLUSTER_MATCH_RATIO, 0.002);
  const first = planSymbolTouches({
    symbol: "BTCUSDT",
    prev: 90,
    price: 100,
    levels: [level(100, "long")],
    firedPrices: [],
    now: 1_000,
  });
  assert.equal(first.fires.length, 1);
  assert.equal(first.fires[0].direction, "touch");
  assert.equal(first.fires[0].side, "long");
  assert.equal(first.fires[0].scope, "global");
  assert.match(first.fires[0].message, /BTCUSDT/);
  assert.match(first.fires[0].message, /\$100/);
  const again = planSymbolTouches({
    symbol: "BTCUSDT",
    prev: 110,
    price: 90,
    levels: [level(100, "long")],
    firedPrices: first.firedPrices,
    now: 2_000,
  });
  assert.deepEqual(again.fires, []);
});

test("a level within 0.2% of a fired price is the same level, and a new price is eligible", () => {
  const first = planSymbolTouches({
    symbol: "ETHUSDT",
    prev: 90,
    price: 110,
    levels: [level(100, "short")],
    firedPrices: [],
    now: 1,
  });
  assert.equal(first.fires[0].direction, "up");
  const jitter = planSymbolTouches({
    symbol: "ETHUSDT",
    prev: 99,
    price: 100.15,
    levels: [level(100.15, "short")],
    firedPrices: first.firedPrices,
    now: 2,
  });
  assert.deepEqual(jitter.fires, []);
  const fresh = planSymbolTouches({
    symbol: "ETHUSDT",
    prev: 100,
    price: 105,
    levels: [level(100, "short"), level(104, "long")],
    firedPrices: jitter.firedPrices,
    now: 3,
  });
  assert.equal(fresh.fires.length, 1);
  assert.equal(fresh.fires[0].price, 104);
  assert.equal(fresh.fires[0].side, "long");
  assert.equal(fresh.fires[0].direction, "up");
});

test("missing previous price, a non-cross, and a non-positive level do not fire", () => {
  const noPrev = planSymbolTouches({
    symbol: "SOLUSDT",
    prev: null,
    price: 100,
    levels: [level(100)],
    firedPrices: [],
    now: 1,
  });
  assert.deepEqual(noPrev.fires, []);
  const aside = planSymbolTouches({
    symbol: "SOLUSDT",
    prev: 90,
    price: 95,
    levels: [level(100)],
    firedPrices: [],
    now: 2,
  });
  assert.deepEqual(aside.fires, []);
  const gap = planSymbolTouches({
    symbol: "SOLUSDT",
    prev: 50,
    price: 200,
    levels: [level(100, "long"), level(150, "short")],
    firedPrices: [],
    now: 3,
  });
  assert.deepEqual(gap.fires.map((fire) => fire.price), [100, 150]);
});

test("cluster payload keeps liquidation prices only, and the watched list falls back to the five defaults", () => {
  const levels = levelsFromKeyLevelsPayload({
    clusters: {
      long: { side: "long", price: 90 },
      short: { side: "short", price: 110 },
      longTop: [{ side: "long", price: 80 }],
      shortTop: [{ side: "short", price: 0 }],
    },
    walls: [{ price: 70 }],
    maxPain: { price: 95 },
  });
  assert.deepEqual(levels.map((item) => [item.side, item.price]), [["long", 90], ["short", 110], ["long", 80]]);
  assert.deepEqual(levelsFromKeyLevelsPayload(null), []);
  assert.deepEqual(parseWatchedSymbols(undefined), ["BTCUSDT", "ETHUSDT", "SOLUSDT", "PYTHUSDT", "ZECUSDT"]);
  assert.deepEqual(parseWatchedSymbols("  ethusdt, nope, SOLUSDT, BTCUSDT "), ["ETHUSDT", "SOLUSDT", "BTCUSDT"]);
  assert.deepEqual(parseWatchedSymbols(""), ["BTCUSDT", "ETHUSDT", "SOLUSDT", "PYTHUSDT", "ZECUSDT"]);
});
