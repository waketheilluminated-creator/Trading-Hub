import assert from "node:assert/strict";
import test from "node:test";
import {
  formatAxisGex,
  netRegimeLabel,
  niceAxisTicks,
  placeCurveVlineLabels,
  stackLevelLabels,
} from "../lib/gex/chart-layout.ts";

test("stacks colliding key-level pills so they never share the same y", () => {
  const stacked = stackLevelLabels([
    { id: "spot", y: 100, label: "Spot 7378.44" },
    { id: "cw", y: 100, label: "CW 7378" },
    { id: "pw", y: 101, label: "PW 7378" },
    { id: "pin", y: 102, label: "Pin 7378" },
    { id: "flip", y: 180, label: "Flip 7296" },
  ], { minGap: 16, minY: 8, maxY: 240 });
  const ys = stacked.map((item) => item.y);
  for (let i = 1; i < ys.length; i += 1) {
    assert.ok(Math.abs(ys[i] - ys[i - 1]) >= 16, `labels ${stacked[i - 1].id} and ${stacked[i].id} overlap`);
  }
  assert.equal(stacked.find((item) => item.id === "flip")?.y, 180);
  assert.ok(stacked.every((item) => item.y >= 8 && item.y <= 240));
  const nearTop = stackLevelLabels([
    { id: "cw", y: 12, label: "CW 680" },
    { id: "pin", y: 12, label: "Pin 680" },
    { id: "spot", y: 18, label: "Spot 676.31" },
  ], { minGap: 16, minY: 10, maxY: 240 });
  const topYs = [...nearTop].sort((a, b) => a.y - b.y).map((item) => item.y);
  assert.ok(topYs[1] - topYs[0] >= 16);
  assert.ok(topYs[2] - topYs[1] >= 16);
});

test("formats GEX axis ticks and Net regime pill text", () => {
  assert.equal(formatAxisGex(0), "$0");
  assert.equal(formatAxisGex(250_000_000), "+$250M");
  assert.equal(formatAxisGex(-500_000_000), "-$500M");
  assert.equal(formatAxisGex(2_270_000_000), "+$2.27B");
  assert.deepEqual(niceAxisTicks(-500_000_000, 500_000_000, 5), [-500_000_000, -250_000_000, 0, 250_000_000, 500_000_000]);
  assert.equal(netRegimeLabel(2_270_000_000), "+$2.27B");
  assert.equal(netRegimeLabel(-1_100_000_000), "-$1.10B");
  assert.doesNotMatch(netRegimeLabel(2_270_000_000), /γ/);
});

test("places nearby Curve Spot and Flip labels on opposite anchors", () => {
  const far = placeCurveVlineLabels([
    { id: "spot", x: 80, text: "Spot" },
    { id: "flip", x: 180, text: "Flip" },
  ], { minGap: 40, baseY: 10, stagger: 12 });
  assert.equal(far.find((item) => item.id === "spot")?.align, "left");
  assert.equal(far.find((item) => item.id === "flip")?.align, "left");
  const close = placeCurveVlineLabels([
    { id: "spot", x: 120, text: "Spot" },
    { id: "flip", x: 128, text: "Flip" },
  ], { minGap: 40, baseY: 10, stagger: 12 });
  const left = close.find((item) => item.x === 120);
  const right = close.find((item) => item.x === 128);
  assert.equal(left?.align, "right");
  assert.equal(right?.align, "left");
  assert.notEqual(left?.y, right?.y);
});
