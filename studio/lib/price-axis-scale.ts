/**
 * TH-FEAT-33: price-axis zoom math.
 *
 * lightweight-charts already scales the price axis on mouse drag when
 * `handleScale.axisPressedMouseMove.price` is set, and a double-click calls
 * `axisDoubleClickReset`. That path does not run for touch while
 * `handleScroll.vertTouchDrag` is false: the price-axis widget treats a
 * vertical finger drag as a page scroll (`treatVertTouchDragAsPageScroll`),
 * including in the Capacitor iOS WKWebView. A two-finger pinch is not wired
 * to the price axis at all (pane pinch zooms time), and the chart wheel
 * handler always zooms time, even over the price labels.
 *
 * These helpers own the scale decision. The gesture adapter applies the
 * result with `priceScale.setVisibleRange`, which turns auto-scale off, and
 * restores it on double-tap / double-click. Series primitives read
 * `priceToCoordinate`, so overlays stay on the same scale as the candles.
 */

export type PriceRange = { min: number; max: number };
export type RangeClamp = { minRange: number; maxRange: number };

export const PRICE_AXIS_MIN_SCALE = 0.1;
export const PRICE_AXIS_MAX_PINCH_SCALE = 10;
export const PRICE_AXIS_DRAG_SLOP = 5;
export const PRICE_AXIS_DOUBLE_TAP_MS = 300;
export const PRICE_AXIS_DOUBLE_TAP_DISTANCE = 30;
export const PRICE_AXIS_COMPAT_MOUSE_MS = 700;
export const PRICE_AXIS_WHEEL_DIVISOR = 400;

export type AxisContact = {
  onAxis: boolean;
  pane: number;
  localY: number;
  axisHeight: number;
  x: number;
  y: number;
};

export type AxisSession =
  | { mode: "idle" }
  | {
      mode: "drag";
      pane: number;
      startLocalY: number;
      origin: PriceRange;
      moved: boolean;
      x: number;
      y: number;
      axisHeight: number;
    }
  | { mode: "pinch"; pane: number; startDistance: number; origin: PriceRange };

export type AxisTap = { time: number; pane: number; x: number; y: number };

export type PriceAxisGestureResult = {
  session: AxisSession;
  tap: AxisTap | null;
  prevent: boolean;
  manual: { pane: number; range: PriceRange } | null;
  resetPane: number | null;
};

export type PriceAxisContactsInput = {
  phase: "start" | "move" | "end" | "cancel";
  contacts: readonly AxisContact[];
  origin: PriceRange | null;
  now: number;
  enabled: boolean;
};

export type AxisCellBox = { left: number; right: number; top: number; bottom: number };

function unreachable(value: never): never {
  throw new Error(`Unhandled price-axis case: ${String(value)}`);
}

export function normalizeRange(range: PriceRange): PriceRange | null {
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max)) return null;
  return range.min <= range.max ? { min: range.min, max: range.max } : { min: range.max, max: range.min };
}

export function defaultRangeClamp(range: PriceRange): RangeClamp {
  const center = Math.abs((range.min + range.max) / 2);
  const anchor = Math.max(center, Math.abs(range.max), Math.abs(range.min), 1e-12);
  return { minRange: anchor * 1e-6, maxRange: anchor * 100 };
}

export function clampPriceRange(range: PriceRange, clamp: RangeClamp): PriceRange {
  const normalized = normalizeRange(range);
  if (!normalized) return range;
  const limitsOk = clamp.minRange > 0 && clamp.maxRange >= clamp.minRange && Number.isFinite(clamp.minRange) && Number.isFinite(clamp.maxRange);
  if (!limitsOk) return normalized;
  const span = normalized.max - normalized.min;
  if (span === 0 || (span >= clamp.minRange && span <= clamp.maxRange)) return normalized;
  const nextSpan = Math.min(clamp.maxRange, Math.max(clamp.minRange, span));
  const center = (normalized.min + normalized.max) / 2;
  return { min: center - nextSpan / 2, max: center + nextSpan / 2 };
}

function scaleAroundCenter(range: PriceRange, coeff: number): PriceRange {
  const center = (range.min + range.max) / 2;
  const half = ((range.max - range.min) / 2) * coeff;
  return { min: center - half, max: center + half };
}

function applyCoeff(origin: PriceRange, coeff: number, clamp?: RangeClamp): PriceRange {
  const normalized = normalizeRange(origin);
  if (!normalized || normalized.max === normalized.min || !Number.isFinite(coeff)) return origin;
  const scaled = scaleAroundCenter(normalized, coeff);
  return clampPriceRange(scaled, clamp ?? defaultRangeClamp(normalized));
}

export function priceRangeForDrag(
  origin: PriceRange,
  startY: number,
  currentY: number,
  axisHeight: number,
  clamp?: RangeClamp,
): PriceRange {
  const normalized = normalizeRange(origin);
  if (!normalized || normalized.max === normalized.min) return origin;
  if (!Number.isFinite(startY) || !Number.isFinite(currentY) || !Number.isFinite(axisHeight) || axisHeight <= 1) return origin;
  const pad = (axisHeight - 1) * 0.2;
  const start = axisHeight - startY;
  let current = axisHeight - currentY;
  if (current < 0) current = 0;
  const denom = current + pad;
  if (!(denom > 0) || !Number.isFinite(start)) return origin;
  const coeff = Math.max((start + pad) / denom, PRICE_AXIS_MIN_SCALE);
  if (!Number.isFinite(coeff)) return origin;
  return applyCoeff(normalized, coeff, clamp);
}

export function priceRangeForPinch(
  origin: PriceRange,
  startDistance: number,
  currentDistance: number,
  clamp?: RangeClamp,
): PriceRange {
  const normalized = normalizeRange(origin);
  if (!normalized || normalized.max === normalized.min) return origin;
  if (!Number.isFinite(startDistance) || !Number.isFinite(currentDistance) || startDistance <= 0 || currentDistance <= 0) return origin;
  const coeff = Math.min(PRICE_AXIS_MAX_PINCH_SCALE, Math.max(PRICE_AXIS_MIN_SCALE, startDistance / currentDistance));
  return applyCoeff(normalized, coeff, clamp);
}

export function priceRangeForWheel(origin: PriceRange, deltaY: number, clamp?: RangeClamp): PriceRange {
  const normalized = normalizeRange(origin);
  if (!normalized || normalized.max === normalized.min) return origin;
  if (!Number.isFinite(deltaY) || deltaY === 0) return origin;
  const exponent = Math.max(-4, Math.min(4, deltaY / PRICE_AXIS_WHEEL_DIVISOR));
  return applyCoeff(normalized, Math.exp(exponent), clamp);
}

export function priceAxisDragAllowed(handleScale: unknown): boolean {
  if (handleScale === true) return true;
  if (handleScale === false || handleScale == null || typeof handleScale !== "object") return false;
  const axis = (handleScale as { axisPressedMouseMove?: unknown }).axisPressedMouseMove;
  if (axis === false) return false;
  if (axis && typeof axis === "object" && (axis as { price?: boolean }).price === false) return false;
  return true;
}

export function priceAxisWheelAllowed(handleScale: unknown): boolean {
  if (handleScale === true || handleScale == null) return true;
  if (handleScale === false || typeof handleScale !== "object") return false;
  return (handleScale as { mouseWheel?: boolean }).mouseWheel !== false;
}

export function shouldIgnoreCompatMouse(lastTouchAt: number | null, now: number): boolean {
  if (lastTouchAt == null || !Number.isFinite(lastTouchAt) || !Number.isFinite(now)) return false;
  const elapsed = now - lastTouchAt;
  return elapsed >= 0 && elapsed < PRICE_AXIS_COMPAT_MOUSE_MS;
}

export function hitPriceAxisCell(
  x: number,
  y: number,
  cells: readonly AxisCellBox[],
): { pane: number; localY: number; axisHeight: number } | null {
  for (let pane = 0; pane < cells.length; pane += 1) {
    const cell = cells[pane];
    const axisHeight = cell.bottom - cell.top;
    const width = cell.right - cell.left;
    if (width <= 0 || axisHeight <= 0) continue;
    if (x >= cell.left && x <= cell.right && y >= cell.top && y <= cell.bottom) {
      return { pane, localY: y - cell.top, axisHeight };
    }
  }
  return null;
}

/** Pane rows are table rows with a left axis, a plot, and a right axis. The last row is the time axis. */
export function rightAxisPaneRows(rowCellCounts: readonly number[]): number[] {
  const indexes: number[] = [];
  for (let index = 0; index < rowCellCounts.length - 1; index += 1) {
    if (rowCellCounts[index] >= 3) indexes.push(index);
  }
  return indexes;
}

function idleResult(tap: AxisTap | null): PriceAxisGestureResult {
  return { session: { mode: "idle" }, tap, prevent: false, manual: null, resetPane: null };
}

function samePaneContacts(contacts: readonly AxisContact[]): { pane: number; contacts: AxisContact[] } | null {
  const onAxis = contacts.filter((contact) => contact.onAxis);
  if (onAxis.length < 2) return null;
  const pane = onAxis[0].pane;
  const pair = onAxis.filter((contact) => contact.pane === pane);
  if (pair.length < 2) return null;
  return { pane, contacts: pair };
}

function verticalDistance(first: AxisContact, second: AxisContact): number {
  return Math.abs(first.y - second.y);
}

function reduceStart(tap: AxisTap | null, input: PriceAxisContactsInput): PriceAxisGestureResult {
  if (!input.enabled || !input.origin) return idleResult(tap);
  const pinched = samePaneContacts(input.contacts);
  if (pinched && verticalDistance(pinched.contacts[0], pinched.contacts[1]) >= 1) {
    return {
      session: {
        mode: "pinch",
        pane: pinched.pane,
        startDistance: verticalDistance(pinched.contacts[0], pinched.contacts[1]),
        origin: input.origin,
      },
      tap: null,
      prevent: true,
      manual: null,
      resetPane: null,
    };
  }
  const point = input.contacts.find((contact) => contact.onAxis);
  if (!point) return idleResult(tap);
  return {
    session: {
      mode: "drag",
      pane: point.pane,
      startLocalY: point.localY,
      origin: input.origin,
      moved: false,
      x: point.x,
      y: point.y,
      axisHeight: point.axisHeight,
    },
    tap,
    prevent: true,
    manual: null,
    resetPane: null,
  };
}

function reduceMove(session: AxisSession, tap: AxisTap | null, input: PriceAxisContactsInput): PriceAxisGestureResult {
  if (!input.enabled) return idleResult(tap);
  let current = session;
  if (current.mode === "drag") {
    const pinched = samePaneContacts(input.contacts);
    if (pinched && pinched.pane === current.pane && verticalDistance(pinched.contacts[0], pinched.contacts[1]) >= 1) {
      current = {
        mode: "pinch",
        pane: current.pane,
        startDistance: verticalDistance(pinched.contacts[0], pinched.contacts[1]),
        origin: input.origin ?? current.origin,
      };
    }
  }
  if (current.mode === "pinch") {
    const pinched = samePaneContacts(input.contacts);
    if (!pinched || pinched.pane !== current.pane) {
      return { session: current, tap, prevent: true, manual: null, resetPane: null };
    }
    const distance = verticalDistance(pinched.contacts[0], pinched.contacts[1]);
    if (distance < 1) return { session: current, tap, prevent: true, manual: null, resetPane: null };
    return {
      session: current,
      tap: null,
      prevent: true,
      manual: { pane: current.pane, range: priceRangeForPinch(current.origin, current.startDistance, distance) },
      resetPane: null,
    };
  }
  if (current.mode === "drag") {
    const point = input.contacts.find((contact) => contact.pane === current.pane) ?? null;
    if (!point) return { session: current, tap, prevent: true, manual: null, resetPane: null };
    const moved = current.moved || Math.abs(point.localY - current.startLocalY) >= PRICE_AXIS_DRAG_SLOP;
    const next: AxisSession = {
      ...current,
      moved,
      x: moved ? point.x : current.x,
      y: moved ? point.y : current.y,
    };
    if (!moved) return { session: next, tap, prevent: true, manual: null, resetPane: null };
    return {
      session: next,
      tap,
      prevent: true,
      manual: {
        pane: current.pane,
        range: priceRangeForDrag(current.origin, current.startLocalY, point.localY, current.axisHeight),
      },
      resetPane: null,
    };
  }
  return idleResult(tap);
}

function reduceEnd(session: AxisSession, tap: AxisTap | null, input: PriceAxisContactsInput): PriceAxisGestureResult {
  if (session.mode === "pinch") {
    return { session: { mode: "idle" }, tap: null, prevent: true, manual: null, resetPane: null };
  }
  if (session.mode === "drag") {
    if (!session.moved) {
      const mark: AxisTap = { time: input.now, pane: session.pane, x: session.x, y: session.y };
      const distance = tap ? Math.abs(session.x - tap.x) + Math.abs(session.y - tap.y) : Number.POSITIVE_INFINITY;
      if (tap && tap.pane === session.pane && input.now - tap.time >= 0 && input.now - tap.time <= PRICE_AXIS_DOUBLE_TAP_MS && distance <= PRICE_AXIS_DOUBLE_TAP_DISTANCE) {
        return { session: { mode: "idle" }, tap: null, prevent: true, manual: null, resetPane: session.pane };
      }
      return { session: { mode: "idle" }, tap: mark, prevent: true, manual: null, resetPane: null };
    }
    return { session: { mode: "idle" }, tap: null, prevent: true, manual: null, resetPane: null };
  }
  return idleResult(tap);
}

export function reducePriceAxisContacts(
  session: AxisSession,
  tap: AxisTap | null,
  input: PriceAxisContactsInput,
): PriceAxisGestureResult {
  if (!input.enabled) return idleResult(tap);
  switch (input.phase) {
    case "cancel":
      return { session: { mode: "idle" }, tap, prevent: false, manual: null, resetPane: null };
    case "start":
      return session.mode === "idle" ? reduceStart(tap, input) : reduceMove(session, tap, input);
    case "move":
      return reduceMove(session, tap, input);
    case "end":
      return reduceEnd(session, tap, input);
    default: {
      const neverPhase: never = input.phase;
      return unreachable(neverPhase);
    }
  }
}
