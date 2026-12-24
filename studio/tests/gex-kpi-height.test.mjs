import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GEX_KPI_HEIGHT,
  GEX_KPI_COMPACT_BELOW,
  GEX_KPI_HEIGHT_KEY,
  clampGexKpiHeight,
  isCompactGexKpi,
  readGexKpiHeight,
  writeGexKpiHeight,
} from "../lib/gex/kpi-height.ts";

test("clamps KPI panel height between 42 and 180 and defaults to 82", () => {
  assert.equal(DEFAULT_GEX_KPI_HEIGHT, 82);
  assert.equal(GEX_KPI_HEIGHT_KEY, "th-gex-kpi-height-v1");
  assert.equal(clampGexKpiHeight(10), 42);
  assert.equal(clampGexKpiHeight(82), 82);
  assert.equal(clampGexKpiHeight(240), 180);
  assert.equal(clampGexKpiHeight(Number.NaN), 82);
});

test("compact KPI strip starts below 62px", () => {
  assert.equal(GEX_KPI_COMPACT_BELOW, 62);
  assert.equal(isCompactGexKpi(46), true);
  assert.equal(isCompactGexKpi(61), true);
  assert.equal(isCompactGexKpi(62), false);
  assert.equal(isCompactGexKpi(82), false);
});

test("persists KPI height under th-gex-kpi-height-v1", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => { store.set(key, value); },
  };
  writeGexKpiHeight(storage, 46);
  assert.equal(store.get("th-gex-kpi-height-v1"), "46");
  assert.equal(readGexKpiHeight(storage), 46);
  writeGexKpiHeight(storage, 400);
  assert.equal(readGexKpiHeight(storage), 180);
});
