import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  clampPriceRange,
  defaultRangeClamp,
  hitPriceAxisCell,
  priceAxisDragAllowed,
  priceAxisWheelAllowed,
  priceRangeForDrag,
  priceRangeForPinch,
  priceRangeForWheel,
  reducePriceAxisContacts,
  rightAxisPaneRows,
  shouldIgnoreCompatMouse,
} from "../lib/price-axis-scale.ts";

const origin = { min: 100, max: 200 };

test("drag up on the price axis shrinks the range around its center (zoom in)", () => {
  const next = priceRangeForDrag(origin, 200, 100, 401);
  assert.ok(next.max - next.min < origin.max - origin.min);
  assert.ok(Math.abs((next.min + next.max) / 2 - 150) < 1e-9);
  // height 401, pad 80, inverted start 201, inverted current 301 → 281/381
  assert.ok(Math.abs((next.max - next.min) - 100 * (281 / 381)) < 1e-6);
});

test("drag down on the price axis grows the range around its center (zoom out)", () => {
  const next = priceRangeForDrag(origin, 200, 300, 401);
  assert.ok(next.max - next.min > origin.max - origin.min);
  assert.ok(Math.abs((next.min + next.max) / 2 - 150) < 1e-9);
  // inverted current 101 → 281/181
  assert.ok(Math.abs((next.max - next.min) - 100 * (281 / 181)) < 1e-6);
});

test("a continued drag stays anchored to the gesture-start range", () => {
  const started = reducePriceAxisContacts({ mode: "idle" }, null, {
    phase: "start",
    contacts: [{ onAxis: true, pane: 0, localY: 200, axisHeight: 401, x: 360, y: 200 }],
    origin,
    now: 1_000,
    enabled: true,
  });
  const mid = reducePriceAxisContacts(started.session, started.tap, {
    phase: "move",
    contacts: [{ onAxis: true, pane: 0, localY: 140, axisHeight: 401, x: 360, y: 140 }],
    origin: null,
    now: 1_050,
    enabled: true,
  });
  const later = reducePriceAxisContacts(mid.session, mid.tap, {
    phase: "move",
    contacts: [{ onAxis: true, pane: 0, localY: 80, axisHeight: 401, x: 360, y: 80 }],
    origin: null,
    now: 1_100,
    enabled: true,
  });
  const direct = priceRangeForDrag(origin, 200, 80, 401);
  assert.ok(later.manual);
  assert.ok(Math.abs((later.manual.range.max - later.manual.range.min) - (direct.max - direct.min)) < 1e-6);
});

test("an extreme drag cannot shrink the start range below one tenth", () => {
  const next = priceRangeForDrag(origin, 200, -2500, 401);
  assert.ok(Math.abs((next.max - next.min) - 10) < 1e-6);
});

test("pinch apart zooms in and pinch together zooms out", () => {
  const apart = priceRangeForPinch(origin, 40, 80);
  const together = priceRangeForPinch(origin, 40, 20);
  assert.ok(Math.abs((apart.max - apart.min) - 50) < 1e-6);
  assert.ok(Math.abs((together.max - together.min) - 200) < 1e-6);
  assert.ok(Math.abs((apart.min + apart.max) / 2 - 150) < 1e-9);
  assert.ok(Math.abs((together.min + together.max) / 2 - 150) < 1e-9);
});

test("pinch distance is clamped to a tenth and ten times the start range", () => {
  const tiny = priceRangeForPinch(origin, 10, 10_000);
  const huge = priceRangeForPinch(origin, 10_000, 1);
  assert.ok(Math.abs((tiny.max - tiny.min) - 10) < 1e-6);
  assert.ok(Math.abs((huge.max - huge.min) - 1000) < 1e-6);
});

test("clamp expands a too-small range and shrinks a too-large range around the center", () => {
  const narrow = clampPriceRange({ min: 0, max: 0.001 }, { minRange: 1, maxRange: 10 });
  assert.ok(Math.abs((narrow.min + narrow.max) / 2 - 0.0005) < 1e-9);
  assert.ok(Math.abs((narrow.max - narrow.min) - 1) < 1e-9);
  const wide = clampPriceRange({ min: -1000, max: 1000 }, { minRange: 1, maxRange: 100 });
  assert.ok(Math.abs((wide.min + wide.max) / 2) < 1e-9);
  assert.ok(Math.abs((wide.max - wide.min) - 100) < 1e-9);
});

test("clamp keeps an in-range span and rejects a non-positive limit", () => {
  const same = clampPriceRange(origin, { minRange: 10, maxRange: 500 });
  assert.deepEqual(same, origin);
  const kept = clampPriceRange(origin, { minRange: 200, maxRange: 10 });
  assert.deepEqual(kept, origin);
});

test("invalid drag, pinch, and wheel inputs keep the start range", () => {
  assert.deepEqual(priceRangeForDrag(origin, Number.NaN, 10, 401), origin);
  assert.deepEqual(priceRangeForDrag(origin, 10, 20, 0), origin);
  assert.deepEqual(priceRangeForPinch(origin, 0, 40), origin);
  assert.deepEqual(priceRangeForPinch({ min: 5, max: 5 }, 10, 20), { min: 5, max: 5 });
  assert.deepEqual(priceRangeForWheel(origin, Number.NaN), origin);
});

test("wheel up zooms in and wheel down zooms out", () => {
  const up = priceRangeForWheel(origin, -100);
  const down = priceRangeForWheel(origin, 100);
  assert.ok(up.max - up.min < origin.max - origin.min);
  assert.ok(down.max - down.min > origin.max - origin.min);
  assert.ok(Math.abs((up.min + up.max) / 2 - 150) < 1e-6);
});

test("default limits scale with the price magnitude", () => {
  const btc = defaultRangeClamp({ min: 90_000, max: 110_000 });
  const penny = defaultRangeClamp({ min: 0.01, max: 0.03 });
  assert.ok(btc.minRange < 1);
  assert.ok(btc.maxRange > 110_000);
  assert.ok(penny.minRange < 0.001);
  assert.ok(penny.minRange > 0);
  assert.ok(penny.maxRange > 0.03);
});

test("a price-axis drag prevents scrolling and changes only that pane", () => {
  const started = reducePriceAxisContacts({ mode: "idle" }, null, {
    phase: "start",
    contacts: [{ onAxis: true, pane: 0, localY: 200, axisHeight: 401, x: 360, y: 200 }],
    origin,
    now: 1_000,
    enabled: true,
  });
  assert.equal(started.prevent, true);
  assert.equal(started.manual, null);
  const moved = reducePriceAxisContacts(started.session, started.tap, {
    phase: "move",
    contacts: [{ onAxis: true, pane: 0, localY: 100, axisHeight: 401, x: 360, y: 100 }],
    origin: null,
    now: 1_100,
    enabled: true,
  });
  assert.equal(moved.prevent, true);
  assert.equal(moved.manual?.pane, 0);
  assert.ok((moved.manual?.range.max ?? 0) - (moved.manual?.range.min ?? 0) < 100);
  assert.equal(moved.resetPane, null);
});

test("a gesture off the price axis does not prevent default or change the range", () => {
  const started = reducePriceAxisContacts({ mode: "idle" }, null, {
    phase: "start",
    contacts: [{ onAxis: false, pane: 0, localY: 80, axisHeight: 401, x: 40, y: 80 }],
    origin,
    now: 1_000,
    enabled: true,
  });
  assert.equal(started.prevent, false);
  assert.equal(started.session.mode, "idle");
  assert.equal(started.manual, null);
});

test("a vertical pinch on the price axis prevents default and scales that pane", () => {
  const started = reducePriceAxisContacts({ mode: "idle" }, null, {
    phase: "start",
    contacts: [
      { onAxis: true, pane: 1, localY: 40, axisHeight: 200, x: 370, y: 140 },
      { onAxis: true, pane: 1, localY: 80, axisHeight: 200, x: 372, y: 180 },
    ],
    origin,
    now: 2_000,
    enabled: true,
  });
  assert.equal(started.prevent, true);
  assert.equal(started.session.mode, "pinch");
  const moved = reducePriceAxisContacts(started.session, started.tap, {
    phase: "move",
    contacts: [
      { onAxis: true, pane: 1, localY: 20, axisHeight: 200, x: 370, y: 120 },
      { onAxis: true, pane: 1, localY: 100, axisHeight: 200, x: 372, y: 200 },
    ],
    origin: null,
    now: 2_100,
    enabled: true,
  });
  assert.equal(moved.prevent, true);
  assert.equal(moved.manual?.pane, 1);
  assert.ok((moved.manual?.range.max ?? 0) - (moved.manual?.range.min ?? 0) < 100);
});

test("double-tap on the price axis resets auto-scale and a drag does not", () => {
  const first = reducePriceAxisContacts({ mode: "idle" }, null, {
    phase: "start",
    contacts: [{ onAxis: true, pane: 0, localY: 40, axisHeight: 401, x: 360, y: 40 }],
    origin,
    now: 5_000,
    enabled: true,
  });
  const firstUp = reducePriceAxisContacts(first.session, first.tap, {
    phase: "end",
    contacts: [],
    origin: null,
    now: 5_050,
    enabled: true,
  });
  assert.equal(firstUp.resetPane, null);
  assert.ok(firstUp.tap);
  const second = reducePriceAxisContacts({ mode: "idle" }, firstUp.tap, {
    phase: "start",
    contacts: [{ onAxis: true, pane: 0, localY: 42, axisHeight: 401, x: 362, y: 42 }],
    origin,
    now: 5_200,
    enabled: true,
  });
  const secondUp = reducePriceAxisContacts(second.session, second.tap, {
    phase: "end",
    contacts: [],
    origin: null,
    now: 5_240,
    enabled: true,
  });
  assert.equal(secondUp.resetPane, 0);
  assert.equal(secondUp.manual, null);
  assert.equal(secondUp.tap, null);

  const drag = reducePriceAxisContacts({ mode: "idle" }, null, {
    phase: "start",
    contacts: [{ onAxis: true, pane: 0, localY: 200, axisHeight: 401, x: 360, y: 200 }],
    origin,
    now: 8_000,
    enabled: true,
  });
  const dragged = reducePriceAxisContacts(drag.session, drag.tap, {
    phase: "move",
    contacts: [{ onAxis: true, pane: 0, localY: 120, axisHeight: 401, x: 360, y: 120 }],
    origin: null,
    now: 8_100,
    enabled: true,
  });
  const dragUp = reducePriceAxisContacts(dragged.session, dragged.tap, {
    phase: "end",
    contacts: [],
    origin: null,
    now: 8_200,
    enabled: true,
  });
  assert.equal(dragUp.resetPane, null);
  assert.equal(dragUp.tap, null);
});

test("a disabled price axis does not take the gesture", () => {
  const started = reducePriceAxisContacts({ mode: "idle" }, null, {
    phase: "start",
    contacts: [{ onAxis: true, pane: 0, localY: 20, axisHeight: 401, x: 360, y: 20 }],
    origin,
    now: 1_000,
    enabled: false,
  });
  assert.equal(started.prevent, false);
  assert.equal(started.session.mode, "idle");
  assert.equal(priceAxisDragAllowed(false), false);
  assert.equal(priceAxisDragAllowed({ axisPressedMouseMove: false }), false);
  assert.equal(priceAxisDragAllowed({ axisPressedMouseMove: { time: true, price: false } }), false);
  assert.equal(priceAxisDragAllowed(true), true);
  assert.equal(priceAxisDragAllowed({ axisPressedMouseMove: true, mouseWheel: true }), true);
  assert.equal(priceAxisWheelAllowed(false), false);
  assert.equal(priceAxisWheelAllowed({ mouseWheel: false, axisPressedMouseMove: true }), false);
  assert.equal(priceAxisWheelAllowed({ mouseWheel: true, axisPressedMouseMove: false }), true);
});

test("a synthetic mouse event just after touch is ignored", () => {
  assert.equal(shouldIgnoreCompatMouse(1_000, 1_200), true);
  assert.equal(shouldIgnoreCompatMouse(1_000, 2_000), false);
  assert.equal(shouldIgnoreCompatMouse(null, 2_000), false);
});

test("hit testing accepts only the right price-axis cells", () => {
  const cells = [
    { left: 340, right: 390, top: 0, bottom: 280 },
    { left: 340, right: 390, top: 288, bottom: 420 },
  ];
  assert.deepEqual(hitPriceAxisCell(360, 40, cells), { pane: 0, localY: 40, axisHeight: 280 });
  assert.deepEqual(hitPriceAxisCell(360, 300, cells), { pane: 1, localY: 12, axisHeight: 132 });
  assert.equal(hitPriceAxisCell(100, 40, cells), null);
  assert.equal(hitPriceAxisCell(360, 500, cells), null);
  assert.deepEqual(rightAxisPaneRows([3, 1, 3, 3]), [0, 2]);
});

test("charts attach the gesture helper and overlays stay on the price scale", () => {
  const mobile = readFileSync(new URL("../app/mobile/mobile-chart.tsx", import.meta.url), "utf8");
  const desk = readFileSync(new URL("../app/trading-workspace.tsx", import.meta.url), "utf8");
  const gesture = readFileSync(new URL("../lib/price-axis-gesture.ts", import.meta.url), "utf8");
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(mobile, /attachPriceAxisGestures\(host, chart\)/);
  assert.match(desk, /attachPriceAxisGestures\(chartHost\.current, chart\)/);
  assert.match(gesture, /touchAction = "none"/);
  assert.match(gesture, /preventDefault\(\)/);
  assert.match(gesture, /passive: false/);
  assert.match(gesture, /setVisibleRange\(/);
  assert.match(gesture, /autoScale: true/);
  assert.match(gesture, /priceScale\("right"\)/);
  assert.doesNotMatch(gesture, /setVisibleLogicalRange|fitContent|autoscaleInfo/);
  assert.match(css, /\.th-price-axis,\s*\.th-price-axis \* \{ touch-action: none; \}/);
});
