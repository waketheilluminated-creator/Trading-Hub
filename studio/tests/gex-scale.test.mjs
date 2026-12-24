import assert from "node:assert/strict";
import test from "node:test";
import {
  formatAxisGexMagnitude,
  formatExpiryDteLabel,
  gexLogKnee,
  gexMagnitudeTicks,
  mapGexMagnitude,
  parseGexScaleMode,
  thinLinearTicks,
} from "../lib/gex/scale.ts";

test("linear mapGexMagnitude is 0 at zero and 1 at maxAbs", () => {
  assert.equal(mapGexMagnitude(0, 5e9, "linear"), 0);
  assert.equal(mapGexMagnitude(5e9, 5e9, "linear"), 1);
  assert.equal(mapGexMagnitude(2.5e9, 5e9, "linear"), 0.5);
});

test("log mapGexMagnitude is 0 at zero and 1 at maxAbs", () => {
  assert.equal(mapGexMagnitude(0, 5e9, "log"), 0);
  assert.equal(mapGexMagnitude(5e9, 5e9, "log"), 1);
});

test("log mapGexMagnitude is strictly monotonic", () => {
  const samples = [0, 1e6, 1e7, 5e7, 1e8, 3e8, 1e9, 5e9];
  let prev = -1;
  for (const value of samples) {
    const mapped = mapGexMagnitude(value, 5e9, "log");
    assert.ok(mapped > prev, `${value} mapped to ${mapped}, previous ${prev}`);
    prev = mapped;
  }
});

test("log scale keeps a $50M strike readable beside a $5B wall", () => {
  const logWidth = mapGexMagnitude(5e7, 5e9, "log");
  const linearWidth = mapGexMagnitude(5e7, 5e9, "linear");
  assert.ok(logWidth >= 0.35, `log width ${logWidth} should be at least 0.35`);
  assert.ok(linearWidth <= 0.02, `linear width ${linearWidth} should stay near 0.01`);
});

test("mapGexMagnitude handles empty, zero, and small maxAbs", () => {
  assert.equal(mapGexMagnitude(0, 0, "log"), 0);
  assert.equal(mapGexMagnitude(0, 0, "linear"), 0);
  assert.equal(mapGexMagnitude(10, 0, "log"), 0);
  assert.equal(mapGexMagnitude(Number.NaN, 5e9, "log"), 0);
  assert.equal(mapGexMagnitude(4e6, 5e6, "log") > 0, true);
  assert.equal(mapGexMagnitude(5e6, 5e6, "log"), 1);
  assert.ok(gexLogKnee(5e9) === 1e6);
  assert.ok(gexLogKnee(5e6) >= 1e3);
  assert.ok(gexLogKnee(5e6) < 5e6);
});

test("log ticks start at $0, increase, and never go negative", () => {
  const ticks = gexMagnitudeTicks(5e9, "log");
  assert.equal(ticks[0], 0);
  assert.ok(ticks.includes(1e7) || ticks.some((tick) => tick === 10_000_000));
  assert.ok(ticks.at(-1) === 5e9 || ticks.at(-1) >= 5e9 * 0.99);
  for (let i = 1; i < ticks.length; i += 1) {
    assert.ok(ticks[i] > ticks[i - 1], `tick ${ticks[i]} should exceed ${ticks[i - 1]}`);
    assert.ok(ticks[i] >= 0);
  }
  assert.ok(ticks.every((tick) => tick >= 0));
});

test("linear ticks start at $0 and include mid and max", () => {
  const ticks = gexMagnitudeTicks(5e9, "linear");
  assert.deepEqual(ticks, [0, 2.5e9, 5e9]);
  assert.ok(ticks.every((tick) => tick >= 0));
});

test("magnitude axis labels are unsigned compact dollars", () => {
  assert.equal(formatAxisGexMagnitude(0), "$0");
  assert.equal(formatAxisGexMagnitude(10_000_000), "$10M");
  assert.equal(formatAxisGexMagnitude(100_000_000), "$100M");
  assert.equal(formatAxisGexMagnitude(1_000_000_000), "$1B");
  assert.equal(formatAxisGexMagnitude(5_000_000_000), "$5B");
  assert.equal(formatAxisGexMagnitude(2_500_000_000), "$2.5B");
});

test("formats expiry Y labels as MM/DD · NDTE", () => {
  assert.equal(formatExpiryDteLabel("2026-12-26", 0), "12/26 · 0D");
  assert.equal(formatExpiryDteLabel("2026-12-29", 4), "12/29 · 4D");
  assert.equal(formatExpiryDteLabel("2027-01-02", 8), "01/02 · 8D");
});

test("thins linear ticks so labels keep a minimum gap", () => {
  const ticks = thinLinearTicks([6271, 6640, 7009, 7378, 7747, 8116, 8485], 6271, 8485, 180, 36);
  assert.equal(ticks[0], 6271);
  assert.equal(ticks.at(-1), 8485);
  for (let i = 1; i < ticks.length; i += 1) {
    const prevX = ((ticks[i - 1] - 6271) / (8485 - 6271)) * 180;
    const x = ((ticks[i] - 6271) / (8485 - 6271)) * 180;
    assert.ok(x - prevX >= 36 || i === ticks.length - 1, `ticks ${ticks[i - 1]} and ${ticks[i]} collide`);
  }
});

test("parseGexScaleMode defaults forged or missing values to log", () => {
  assert.equal(parseGexScaleMode("log"), "log");
  assert.equal(parseGexScaleMode("linear"), "linear");
  for (const forged of ["LIN", "Log", "", null, undefined, 1, "sqrt"]) {
    assert.equal(parseGexScaleMode(forged), "log", `forged ${String(forged)}`);
  }
});
