import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const chart = readFileSync(new URL("../app/mobile/mobile-chart.tsx", import.meta.url), "utf8");
const primitive = readFileSync(new URL("../lib/mobile/drawing-primitive.ts", import.meta.url), "utf8");

test("placement does not use lightweight-charts click or crosshair tracking", () => {
  assert.doesNotMatch(chart, /subscribeCrosshairMove/);
  const clickAt = chart.indexOf("subscribeClick");
  assert.ok(clickAt > 0, "select still listens for chart clicks");
  const handler = chart.slice(Math.max(0, clickAt - 700), clickAt);
  assert.match(handler, /!== "select"/);
  assert.doesNotMatch(handler, /applyTap/);
  assert.match(chart, /data-testid="m-crosshair"/);
  assert.match(chart, /showPlacementOverlay = tool !== "select"/);
});

test("the drawing primitive paints the draft anchor passed to setState", () => {
  assert.match(primitive, /anchor/);
  assert.match(chart, /setState\([\s\S]*draft/);
});
