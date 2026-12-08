import assert from "node:assert/strict";
import test from "node:test";
import { extrapolateTime, intervalSeconds, pointFromScale } from "../lib/mobile/coords.ts";

const LAST = 1_700_000_000;

test("time in the right and left whitespace follows the bar interval", () => {
  for (const [interval, logicalShift, barsFromLast] of [
    ["1m", 4, 4],
    ["30", -3, -3],
    ["1D", 2, 2],
  ]) {
    const step = intervalSeconds(interval);
    assert.equal(step, interval === "1m" ? 60 : interval === "30" ? 1800 : 86400);
    const time = extrapolateTime({
      coordinateTime: null,
      logical: 100 + logicalShift,
      lastBarTime: LAST,
      lastLogical: 100,
      intervalSec: step,
    });
    assert.equal(time, LAST + barsFromLast * step);
  }
});

test("an in-range bar time is kept and a finite price round-trips", () => {
  const first = pointFromScale({
    price: 50123.25,
    coordinateTime: LAST + 1800,
    logical: 120,
    lastBarTime: LAST,
    lastLogical: 100,
    intervalSec: 1800,
  });
  assert.deepEqual(first, { time: LAST + 1800, price: 50123.25 });
  const again = pointFromScale({
    price: first.price,
    coordinateTime: first.time,
    logical: null,
    lastBarTime: LAST,
    lastLogical: 100,
    intervalSec: 1800,
  });
  assert.deepEqual(again, first);
  assert.equal(pointFromScale({
    price: Number.NaN,
    coordinateTime: LAST,
    logical: 1,
    lastBarTime: LAST,
    lastLogical: 1,
    intervalSec: 60,
  }), null);
});
