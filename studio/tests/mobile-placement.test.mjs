import assert from "node:assert/strict";
import test from "node:test";
import {
  activateTool,
  classifyPointerGesture,
  commitTap,
  defaultCrosshair,
  moveCrosshairBy,
  shouldActivateToolOnPointerUp,
  shouldIgnoreToolClick,
  TOOL_CLICK_SUPPRESS_MS,
} from "../lib/mobile/placement.ts";

const pane = { left: 0, top: 0, width: 300, height: 400 };
const idle = { mode: "idle" };
const resolve = (crosshair) => ({ time: crosshair.x, price: crosshair.y });

function tap(placement, finger, now, id) {
  return commitTap({
    placement,
    drawings: placement.drawings ?? [],
    finger,
    pane,
    resolve,
    now,
    id,
  });
}

test("selecting a placing tool arms a crosshair at the pane centre and last-close y", () => {
  const armed = activateTool(idle, "horizontal-line", pane, 180);
  assert.equal(armed.mode, "armed");
  assert.equal(armed.tool, "horizontal-line");
  assert.deepEqual(armed.placed, []);
  assert.deepEqual(armed.crosshair, defaultCrosshair(pane, 180));
  assert.deepEqual(armed.crosshair, { x: 150, y: 180 });
});

test("relative drag adds the finger delta and clamps to the pane", () => {
  const start = { x: 20, y: 30 };
  assert.deepEqual(moveCrosshairBy(start, 15, -10, pane), { x: 35, y: 20 });
  assert.deepEqual(moveCrosshairBy(start, -100, 500, pane), { x: 0, y: 400 });
  assert.deepEqual(moveCrosshairBy({ x: 290, y: 10 }, 40, -30, pane), { x: 300, y: 0 });
});

test("a tap is under 300 ms and under 8 px; a second pointer cancels", () => {
  assert.equal(classifyPointerGesture({ durationMs: 299, movementPx: 7, pointerCount: 1 }), "tap");
  assert.equal(classifyPointerGesture({ durationMs: 301, movementPx: 0, pointerCount: 1 }), "not-tap");
  assert.equal(classifyPointerGesture({ durationMs: 10, movementPx: 9, pointerCount: 1 }), "not-tap");
  assert.equal(classifyPointerGesture({ durationMs: 10, movementPx: 0, pointerCount: 2 }), "cancelled");
});

test("a one-point tool commits the crosshair price and returns to select", () => {
  const armed = activateTool(idle, "text", pane, 220);
  const finger = { x: 12, y: 18 };
  const result = tap(armed, finger, 1_000, "m-1");
  assert.equal(result.committed, true);
  assert.equal(result.placement.mode, "idle");
  assert.equal(result.drawings.length, 1);
  assert.equal(result.drawings[0].type, "text");
  assert.equal(result.drawings[0].time, armed.crosshair.x);
  assert.equal(result.drawings[0].price, armed.crosshair.y);
  assert.notEqual(result.drawings[0].time, finger.x);
  assert.equal(result.selectedId, "m-1");
});

test("a two-point tool anchors on the first tap and commits on the second", () => {
  let placement = activateTool(idle, "trend-line", pane, 100);
  const first = tap(placement, { x: 40, y: 40 }, 2_000, "m-2");
  assert.equal(first.committed, false);
  assert.equal(first.drawings.length, 0);
  assert.equal(first.placement.mode, "armed");
  assert.deepEqual(first.placement.placed, [{ time: placement.crosshair.x, price: placement.crosshair.y }]);
  placement = {
    ...first.placement,
    crosshair: moveCrosshairBy(first.placement.crosshair, 40, 25, pane),
    drawings: first.drawings,
  };
  const second = tap(placement, { x: 80, y: 90 }, 2_050, "m-3");
  assert.equal(second.committed, true);
  assert.equal(second.placement.mode, "idle");
  assert.equal(second.drawings.length, 1);
  assert.deepEqual(second.drawings[0].a, { time: 150, price: 100 });
  assert.deepEqual(second.drawings[0].b, { time: 190, price: 125 });
});

test("the same tool icon or another tool icon clears a half-placed draft", () => {
  const armed = activateTool(idle, "rectangle", pane, 80);
  const drafted = tap(armed, { x: 30, y: 30 }, 3_000, "m-4");
  assert.equal(drafted.placement.placed.length, 1);
  const same = activateTool(drafted.placement, "rectangle", pane, 80);
  assert.equal(same.mode, "armed");
  assert.deepEqual(same.placed, []);
  const other = activateTool(drafted.placement, "long", pane, 80);
  assert.equal(other.mode, "armed");
  assert.equal(other.tool, "long");
  assert.deepEqual(other.placed, []);
  const select = activateTool(drafted.placement, "select", pane, 80);
  assert.equal(select.mode, "idle");
});

test("two taps 50 ms apart both count and an outside tap does not commit", () => {
  const armed = activateTool(idle, "horizontal-line", pane, 50);
  const first = tap(armed, { x: 10, y: 10 }, 4_000, "m-5");
  assert.equal(first.committed, true);
  const again = activateTool(first.placement, "horizontal-line", pane, 60);
  const second = commitTap({
    placement: again,
    drawings: first.drawings,
    finger: { x: 20, y: 20 },
    pane,
    resolve,
    now: 4_050,
    id: "m-6",
  });
  assert.equal(second.committed, true);
  assert.equal(second.drawings.length, 2);
  const outside = commitTap({
    placement: activateTool(idle, "horizontal-line", pane, 50),
    drawings: [],
    finger: { x: 340, y: 10 },
    pane,
    resolve,
    now: 5_000,
    id: "m-7",
  });
  assert.equal(outside.committed, false);
  assert.equal(outside.drawings.length, 0);
  assert.equal(outside.placement.mode, "armed");
});

test("a touch tap on a drawing tool activates on pointerup and swallows the optional click", () => {
  assert.equal(shouldActivateToolOnPointerUp({ pointerType: "touch", movedPx: 0 }), true);
  assert.equal(shouldActivateToolOnPointerUp({ pointerType: "pen", movedPx: 3 }), true);
  assert.equal(shouldActivateToolOnPointerUp({ pointerType: "mouse", movedPx: 0 }), false);
  assert.equal(shouldActivateToolOnPointerUp({ pointerType: "touch", movedPx: 12 }), false);
  const releasedAt = 1_000;
  assert.equal(shouldIgnoreToolClick(releasedAt + 20, releasedAt + TOOL_CLICK_SUPPRESS_MS), true);
  assert.equal(shouldIgnoreToolClick(releasedAt + TOOL_CLICK_SUPPRESS_MS, releasedAt + TOOL_CLICK_SUPPRESS_MS), false);
  assert.equal(shouldIgnoreToolClick(releasedAt + 20, 0), false);
});

test("the crosshair tool never commits a drawing", () => {
  const cursor = activateTool(idle, "crosshair", pane, 140);
  assert.equal(cursor.mode, "cursor");
  assert.deepEqual(cursor.crosshair, { x: 150, y: 140 });
  const result = tap(cursor, { x: 40, y: 40 }, 6_000, "m-8");
  assert.equal(result.committed, false);
  assert.equal(result.drawings.length, 0);
  assert.equal(result.placement.mode, "cursor");
  assert.equal(activateTool(cursor, "crosshair", pane, 140).mode, "idle");
});
