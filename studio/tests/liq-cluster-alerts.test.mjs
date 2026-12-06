import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  LIQ_CLUSTER_ALERT_ENABLED_KEY,
  LIQ_CLUSTER_FIRED_KEY,
  LIQ_CLUSTER_MATCH_RATIO,
  evaluateLiqClusterAlerts,
  liqClusterAlertLevels,
  readFiredLiqLevels,
  readLiqClusterAlertsEnabled,
  writeFiredLiqLevels,
  writeLiqClusterAlertsEnabled,
} from "../lib/mobile/liq-cluster-alerts.ts";

const level = (price, side = "long") => ({ price, side });

function memory() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
  };
}

test("first touch fires once and a second touch of that level never fires", () => {
  const levels = [level(100, "long")];
  const first = evaluateLiqClusterAlerts({
    symbol: "BTCUSDT", prev: 90, price: 100, levels, fired: {}, now: 1_000,
  });
  assert.equal(first.fires.length, 1);
  assert.equal(first.fires[0].direction, "touch");
  assert.equal(first.fires[0].side, "long");
  assert.match(first.fires[0].message, /BTCUSDT/);
  assert.match(first.fires[0].message, /\$100/);
  assert.match(first.fires[0].message, /touch/);
  const again = evaluateLiqClusterAlerts({
    symbol: "BTCUSDT", prev: 90, price: 100, levels, fired: first.fired, now: 2_000,
  });
  assert.deepEqual(again.fires, []);
  const crossBack = evaluateLiqClusterAlerts({
    symbol: "BTCUSDT", prev: 110, price: 90, levels, fired: again.fired, now: 3_000,
  });
  assert.deepEqual(crossBack.fires, []);
});

test("a cross up, a cross down, and a gap through each fire once on first hit", () => {
  const up = evaluateLiqClusterAlerts({
    symbol: "ETHUSDT", prev: 90, price: 110, levels: [level(100, "short")], fired: {}, now: 1,
  });
  assert.equal(up.fires.length, 1);
  assert.equal(up.fires[0].direction, "up");
  assert.match(up.fires[0].message, /ETHUSDT/);
  assert.match(up.fires[0].message, /up/);
  assert.match(up.fires[0].message, /\$100/);
  const down = evaluateLiqClusterAlerts({
    symbol: "ETHUSDT", prev: 130, price: 90, levels: [level(120, "short")], fired: {}, now: 2,
  });
  assert.equal(down.fires[0].direction, "down");
  const gap = evaluateLiqClusterAlerts({
    symbol: "ETHUSDT", prev: 50, price: 200, levels: [level(100, "long")], fired: {}, now: 3,
  });
  assert.equal(gap.fires.length, 1);
  assert.equal(gap.fires[0].direction, "up");
  assert.equal(gap.fires[0].price, 100);
});

test("reload does not re-fire a level that was already saved", () => {
  const storage = memory();
  const first = evaluateLiqClusterAlerts({
    symbol: "SOLUSDT", prev: 80, price: 100, levels: [level(100, "long")], fired: {}, now: 5,
  });
  assert.equal(first.fires.length, 1);
  writeFiredLiqLevels(storage, first.fired);
  const loaded = readFiredLiqLevels(storage);
  const afterReload = evaluateLiqClusterAlerts({
    symbol: "SOLUSDT", prev: 80, price: 100, levels: [level(100, "long")], fired: loaded, now: 9,
  });
  assert.deepEqual(afterReload.fires, []);
  assert.equal(storage.getItem(LIQ_CLUSTER_FIRED_KEY)?.includes("SOLUSDT"), true);
});

test("a refreshed level within tolerance is the same level, and a genuinely new price fires", () => {
  assert.equal(LIQ_CLUSTER_MATCH_RATIO, 0.002);
  const first = evaluateLiqClusterAlerts({
    symbol: "BTCUSDT", prev: 90, price: 100, levels: [level(100, "long")], fired: {}, now: 1,
  });
  const jitter = evaluateLiqClusterAlerts({
    symbol: "BTCUSDT",
    prev: 99,
    price: 100.1,
    levels: [level(100.1, "long")],
    fired: first.fired,
    now: 2,
  });
  assert.deepEqual(jitter.fires, []);
  const fresh = evaluateLiqClusterAlerts({
    symbol: "BTCUSDT",
    prev: 100,
    price: 105,
    levels: [level(100, "long"), level(104, "short")],
    fired: jitter.fired,
    now: 3,
  });
  assert.equal(fresh.fires.length, 1);
  assert.equal(fresh.fires[0].price, 104);
  assert.equal(fresh.fires[0].side, "short");
  assert.equal(fresh.fires[0].direction, "up");
  assert.match(fresh.fires[0].message, /\$104/);
});

test("cluster levels come from long and short clusters only, and the switch defaults on", () => {
  const levels = liqClusterAlertLevels({
    clusters: {
      long: { side: "long", price: 90, intensityUsd: 1, lo: 89, hi: 91 },
      short: { side: "short", price: 110, intensityUsd: 1, lo: 109, hi: 111 },
      longTop: [{ side: "long", price: 80, intensityUsd: 1, lo: 79, hi: 81 }],
      shortTop: [{ side: "short", price: 0, intensityUsd: 1, lo: 0, hi: 1 }],
    },
  });
  assert.deepEqual(levels.map((item) => [item.side, item.price]), [["long", 90], ["short", 110], ["long", 80]]);
  const storage = memory();
  assert.equal(readLiqClusterAlertsEnabled(storage), true);
  assert.equal(readLiqClusterAlertsEnabled(null), true);
  writeLiqClusterAlertsEnabled(storage, false);
  assert.equal(readLiqClusterAlertsEnabled(storage), false);
  assert.equal(storage.getItem(LIQ_CLUSTER_ALERT_ENABLED_KEY), "0");
  writeLiqClusterAlertsEnabled(storage, true);
  assert.equal(readLiqClusterAlertsEnabled(storage), true);
});

test("alerts tab shows an icon switch and the chart effect does not rescale", () => {
  const chart = readFileSync(new URL("../app/mobile/mobile-chart.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../app/mobile/alerts-panel.tsx", import.meta.url), "utf8");
  assert.match(panel, /aria-label="Liquidation level alerts"/);
  assert.match(chart, /evaluateLiqClusterAlerts\(/);
  assert.match(chart, /writeFiredLiqLevels\(/);
  const effect = chart.slice(chart.indexOf("evaluateLiqClusterAlerts(") - 400, chart.indexOf("evaluateLiqClusterAlerts(") + 700);
  assert.doesNotMatch(effect, /fitChartView|setVisibleLogicalRange|fitContent|addSeries|scrollToRealTime/);
});
