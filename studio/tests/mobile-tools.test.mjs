import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { MOBILE_TOOLS, pointsNeeded } from "../lib/mobile/tools.ts";

const ONE_POINT = ["horizontal-line", "text"];
const TWO_POINT = ["rectangle", "long", "short", "trend-line", "horizontal-ray", "price-range"];
const ZERO_POINT = ["select", "crosshair"];

function unionTools() {
  const source = readFileSync(new URL("../lib/mobile/drawings.ts", import.meta.url), "utf8");
  const match = source.match(/export type MobileTool =\n([\s\S]*?);/);
  assert.ok(match, "MobileTool union is readable");
  return [...match[1].matchAll(/"([^"]+)"/g)].map((item) => item[1]);
}

test("MOBILE_TOOLS lists every MobileTool exactly once", () => {
  const declared = unionTools();
  const listed = MOBILE_TOOLS.map((tool) => tool.id);
  assert.deepEqual([...listed].sort(), [...declared].sort());
  assert.equal(new Set(listed).size, listed.length);
  for (const tool of MOBILE_TOOLS) {
    assert.equal(typeof tool.label, "string");
    assert.ok(tool.label.length > 0);
  }
});

test("pointsNeeded is 1, 2, or 0 for the mobile tool set", () => {
  for (const id of ONE_POINT) assert.equal(pointsNeeded(id), 1, id);
  for (const id of TWO_POINT) assert.equal(pointsNeeded(id), 2, id);
  for (const id of ZERO_POINT) assert.equal(pointsNeeded(id), 0, id);
  assert.equal(ONE_POINT.length + TWO_POINT.length + ZERO_POINT.length, MOBILE_TOOLS.length);
});
