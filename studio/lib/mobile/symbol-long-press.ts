/**
 * Long-press guard for the mobile watchlist chips.
 *
 * A 500 ms press on a chip toggles edit mode and opens the symbol sheet while the finger is still
 * down. The sheet covers the chip row, so when the finger lifts the browser sends the compatibility
 * mouse events (mousedown / mouseup / click) to whatever sheet row is now under that point, e.g. a
 * result row, which switches the chart to a random symbol and closes the sheet.
 *
 * Calling preventDefault() on the touchend of that gesture stops those compatibility mouse events.
 * When the touchend is not cancelable, the guard instead arms a one-shot swallow for the click.
 */

export const SYMBOL_LONG_PRESS_MS = 500;
export const SYMBOL_LONG_PRESS_MOVE_PX = 10;
export const SYMBOL_STRAY_CLICK_WINDOW_MS = 400;

type Point = { x: number; y: number };
export type LongPressRelease = "none" | "prevent-click" | "swallow-click";

export function createSymbolLongPressGuard() {
  let pressedAt: number | null = null;
  let origin: Point | null = null;
  let moved = false;
  let fired = false;
  let cancelled = false;
  let swallowNextClick = false;
  let releasedAt: number | null = null;

  const reset = () => {
    pressedAt = null;
    origin = null;
    moved = false;
    fired = false;
    cancelled = false;
  };

  return {
    pressStart(now: number, point?: Point) {
      reset();
      releasedAt = null;
      pressedAt = now;
      origin = point ?? null;
    },
    move(point: Point) {
      if (!origin || moved) return;
      if (Math.hypot(point.x - origin.x, point.y - origin.y) > SYMBOL_LONG_PRESS_MOVE_PX) moved = true;
    },
    /** Call when the long-press timer elapses. Returns whether this press counts as a long-press. */
    hold(now: number) {
      if (pressedAt == null || moved || cancelled) return { fired: false };
      if (now - pressedAt >= SYMBOL_LONG_PRESS_MS) fired = true;
      return { fired };
    },
    /** Call on touchend / pointerup. */
    release(_now: number, options: { cancelable: boolean }): LongPressRelease {
      const wasLong = fired && !cancelled;
      reset();
      releasedAt = _now;
      if (!wasLong) return "none";
      // Arm the click fallback as well: if preventDefault on touchend did not stop the click, the
      // capture-phase click listener still drops it.
      swallowNextClick = true;
      return options.cancelable ? "prevent-click" : "swallow-click";
    },
    /** Call on pointercancel: the browser will not send a click for this gesture. */
    cancel() {
      reset();
      swallowNextClick = false;
    },
    /** Capture-phase click: true when this click is the stray one after a long-press. One-shot. */
    consumeClick(now?: number): boolean {
      if (!swallowNextClick) return false;
      swallowNextClick = false;
      // A stray click follows its touchend within milliseconds. Anything later is a new, real tap.
      if (now != null && releasedAt != null && now - releasedAt > SYMBOL_STRAY_CLICK_WINDOW_MS) return false;
      return true;
    },
  };
}
