import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const moduleUrl = new URL("../lib/mobile/symbol-long-press.ts", import.meta.url);
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("compatibility click after a chip long-press is swallowed once", async () => {
  const { createSymbolLongPressGuard, SYMBOL_LONG_PRESS_MS } = await import(moduleUrl.href);
  const guard = createSymbolLongPressGuard();
  assert.equal(SYMBOL_LONG_PRESS_MS, 500);
  guard.pressStart(0);
  assert.equal(guard.hold(499).fired, false);
  assert.equal(guard.hold(500).fired, true);
  assert.equal(guard.release(650, { cancelable: true }), "prevent-click");
  assert.equal(guard.consumeClick(), true);
  // only once: a later, separate click is a real tap
  assert.equal(guard.consumeClick(), false);
});

test("a short tap on a chip is never swallowed", async () => {
  const { createSymbolLongPressGuard } = await import(moduleUrl.href);
  const guard = createSymbolLongPressGuard();
  guard.pressStart(0);
  assert.equal(guard.release(120, { cancelable: true }), "none");
  assert.equal(guard.consumeClick(), false);
});

test("a swipe that scrolls the chip row cancels the pending long-press", async () => {
  const { createSymbolLongPressGuard } = await import(moduleUrl.href);
  const guard = createSymbolLongPressGuard();
  guard.pressStart(0, { x: 100, y: 500 });
  guard.move({ x: 130, y: 500 });
  assert.equal(guard.hold(600).fired, false);
  assert.equal(guard.release(700, { cancelable: true }), "none");
  assert.equal(guard.consumeClick(), false);
});

test("small finger jitter does not cancel the long-press", async () => {
  const { createSymbolLongPressGuard } = await import(moduleUrl.href);
  const guard = createSymbolLongPressGuard();
  guard.pressStart(0, { x: 100, y: 500 });
  guard.move({ x: 104, y: 503 });
  assert.equal(guard.hold(600).fired, true);
});

test("a cancelled touch (pointercancel) never leaves a swallow armed for the next tap", async () => {
  const { createSymbolLongPressGuard } = await import(moduleUrl.href);
  const guard = createSymbolLongPressGuard();
  guard.pressStart(0);
  guard.hold(600);
  guard.cancel();
  assert.equal(guard.release(700, { cancelable: true }), "none");
  assert.equal(guard.consumeClick(), false);
});

test("a non-cancelable release falls back to swallowing the click event itself", async () => {
  const { createSymbolLongPressGuard } = await import(moduleUrl.href);
  const guard = createSymbolLongPressGuard();
  guard.pressStart(0);
  guard.hold(600);
  assert.equal(guard.release(700, { cancelable: false }), "swallow-click");
  assert.equal(guard.consumeClick(), true);
});

test("an armed swallow expires so a later real tap is not lost", async () => {
  const { createSymbolLongPressGuard, SYMBOL_STRAY_CLICK_WINDOW_MS } = await import(moduleUrl.href);
  const guard = createSymbolLongPressGuard();
  guard.pressStart(0);
  guard.hold(600);
  guard.release(700, { cancelable: true });
  assert.equal(guard.consumeClick(700 + SYMBOL_STRAY_CLICK_WINDOW_MS + 1), false);
  guard.pressStart(2000);
  guard.hold(2600);
  guard.release(2700, { cancelable: true });
  assert.equal(guard.consumeClick(2710), true);
});

test("mobile chart wires the long-press guard to a non-passive touchend listener", () => {
  const chart = read("../app/mobile/mobile-chart.tsx");
  assert.match(chart, /createSymbolLongPressGuard/);
  assert.match(chart, /addEventListener\("touchend",[^)]*\{\s*passive:\s*false\s*\}/s);
  assert.match(chart, /addEventListener\("click",[^)]*,\s*true\)/s);
});

test("symbol sheet keeps a stable height so the search box does not jump while typing", () => {
  const css = read("../app/mobile/mobile.css");
  const card = css.match(/\.m-sheet-card\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(card, /(^|[^-])height:\s*min\(/m);
  assert.match(css, /\.m-sheet-list\s*\{[^}]*flex:\s*1/s);
  const sheet = read("../app/mobile/symbol-sheet.tsx");
  assert.match(sheet, /No symbols match/);
});
