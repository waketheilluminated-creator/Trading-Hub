/**
 * TH-FEAT-33: pointer, touch, and wheel gestures on the right price axis.
 * Touch math lives in `price-axis-scale.ts`. A manual range is written with
 * `setVisibleRange` (auto-scale off). Double-tap and double-click turn
 * auto-scale back on. Overlay primitives keep using `priceToCoordinate`.
 */
import {
  hitPriceAxisCell,
  priceAxisDragAllowed,
  priceAxisWheelAllowed,
  priceRangeForWheel,
  reducePriceAxisContacts,
  rightAxisPaneRows,
  shouldIgnoreCompatMouse,
  type AxisCellBox,
  type AxisContact,
  type AxisSession,
  type AxisTap,
  type PriceAxisGestureResult,
  type PriceRange,
} from "./price-axis-scale.ts";

export type PriceAxisScaleApi = {
  getVisibleRange(): { from: number; to: number } | null;
  setVisibleRange(range: { from: number; to: number }): void;
  applyOptions(options: { autoScale: boolean }): void;
};

export type PriceAxisChart = {
  panes(): readonly { priceScale(id: string): PriceAxisScaleApi }[];
  options(): { handleScale?: unknown };
};

const AXIS_CLASS = "th-price-axis";

function tableRows(host: HTMLElement): HTMLTableRowElement[] {
  const table = host.querySelector(".tv-lightweight-charts table");
  if (!table) return [];
  return [...table.querySelectorAll(":scope > tr")].filter((row): row is HTMLTableRowElement => row instanceof HTMLTableRowElement);
}

function axisCells(host: HTMLElement): HTMLElement[] {
  const rows = tableRows(host);
  return rightAxisPaneRows(rows.map((row) => row.cells.length)).map((index) => rows[index].cells[rows[index].cells.length - 1]);
}

function markPriceAxisTouchAction(host: HTMLElement): void {
  for (const cell of axisCells(host)) {
    cell.classList.add(AXIS_CLASS);
    cell.style.touchAction = "none";
    for (const node of cell.querySelectorAll<HTMLElement>("*")) node.style.touchAction = "none";
  }
}

function cellBoxes(cells: readonly HTMLElement[]): AxisCellBox[] {
  return cells.map((cell) => {
    const rect = cell.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  });
}

function scaleFor(chart: PriceAxisChart, pane: number): PriceAxisScaleApi | null {
  const target = chart.panes()[pane];
  if (!target) return null;
  try {
    return target.priceScale("right");
  } catch {
    return null;
  }
}

function readOrigin(scale: PriceAxisScaleApi): PriceRange | null {
  try {
    const visible = scale.getVisibleRange();
    if (!visible || !Number.isFinite(visible.from) || !Number.isFinite(visible.to) || visible.from === visible.to) return null;
    return { min: Math.min(visible.from, visible.to), max: Math.max(visible.from, visible.to) };
  } catch {
    return null;
  }
}

function writeRange(chart: PriceAxisChart, pane: number, range: PriceRange): void {
  const scale = scaleFor(chart, pane);
  if (!scale) return;
  const from = Math.min(range.min, range.max);
  const to = Math.max(range.min, range.max);
  if (!(to > from) || !Number.isFinite(from) || !Number.isFinite(to)) return;
  try {
    scale.setVisibleRange({ from, to });
  } catch {
    // Percentage or empty scales reject a manual range.
  }
}

function writeAutoScale(chart: PriceAxisChart, pane: number): void {
  const scale = scaleFor(chart, pane);
  if (!scale) return;
  try {
    scale.applyOptions({ autoScale: true });
  } catch {
    // The pane was removed with the chart.
  }
}

function contactAt(host: HTMLElement, clientX: number, clientY: number, lockedPane: number | null): AxisContact {
  const cells = axisCells(host);
  const hit = hitPriceAxisCell(clientX, clientY, cellBoxes(cells));
  if (hit) return { onAxis: true, pane: hit.pane, localY: hit.localY, axisHeight: hit.axisHeight, x: clientX, y: clientY };
  if (lockedPane != null && cells[lockedPane]) {
    const rect = cells[lockedPane].getBoundingClientRect();
    return { onAxis: false, pane: lockedPane, localY: clientY - rect.top, axisHeight: rect.height || 1, x: clientX, y: clientY };
  }
  return { onAxis: false, pane: 0, localY: 0, axisHeight: 1, x: clientX, y: clientY };
}

function pixelDeltaY(deltaY: number, deltaMode: number): number {
  if (deltaMode === 1) return deltaY * 16;
  if (deltaMode === 2) return deltaY * PRICE_AXIS_WHEEL_PAGE;
  return deltaY;
}

const PRICE_AXIS_WHEEL_PAGE = 400;

function commit(chart: PriceAxisChart, result: PriceAxisGestureResult, event: Event, preventDefault: boolean): void {
  if (result.manual) writeRange(chart, result.manual.pane, result.manual.range);
  if (result.resetPane != null) writeAutoScale(chart, result.resetPane);
  if (!result.prevent) return;
  event.stopPropagation();
  if (preventDefault) event.preventDefault();
}

export function attachPriceAxisGestures(host: HTMLElement, chart: PriceAxisChart): () => void {
  let session: AxisSession = { mode: "idle" };
  let tap: AxisTap | null = null;
  let lastTouchAt: number | null = null;
  let mouseDown = false;

  const applyContacts = (
    phase: "start" | "move" | "end" | "cancel",
    contacts: readonly AxisContact[],
    event: Event,
    preventDefault: boolean,
  ) => {
    const enabled = priceAxisDragAllowed(chart.options().handleScale);
    const pane = contacts.find((contact) => contact.onAxis)?.pane ?? (session.mode === "idle" ? 0 : session.pane);
    const scale = scaleFor(chart, pane);
    const result = reducePriceAxisContacts(session, tap, {
      phase,
      contacts,
      origin: scale ? readOrigin(scale) : null,
      now: Date.now(),
      enabled,
    });
    session = result.session;
    tap = result.tap;
    commit(chart, result, event, preventDefault);
  };

  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0) return;
    if (shouldIgnoreCompatMouse(lastTouchAt, Date.now())) {
      // Keep the event from starting a second scale, but let the click through
      // so iOS can still emit dblclick for a double-tap that skipped touchstart.
      event.stopPropagation();
      return;
    }
    const point = contactAt(host, event.clientX, event.clientY, null);
    if (!point.onAxis || !priceAxisDragAllowed(chart.options().handleScale)) return;
    mouseDown = true;
    applyContacts("start", [point], event, true);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const onMouseMove = (event: MouseEvent) => {
    if (!mouseDown || session.mode === "idle") return;
    const point = contactAt(host, event.clientX, event.clientY, session.pane);
    applyContacts("move", [point], event, true);
  };

  const onMouseUp = (event: MouseEvent) => {
    if (!mouseDown) return;
    mouseDown = false;
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
    if (session.mode === "idle") return;
    applyContacts("end", [], event, true);
  };

  const onDoubleClick = (event: MouseEvent) => {
    if (!priceAxisDragAllowed(chart.options().handleScale)) return;
    const point = contactAt(host, event.clientX, event.clientY, null);
    if (!point.onAxis) return;
    writeAutoScale(chart, point.pane);
    session = { mode: "idle" };
    tap = null;
    event.stopPropagation();
    event.preventDefault();
  };

  const onTouchStart = (event: TouchEvent) => {
    lastTouchAt = Date.now();
    markPriceAxisTouchAction(host);
    const locked = session.mode === "idle" ? null : session.pane;
    const contacts = [...event.touches].map((touch) => contactAt(host, touch.clientX, touch.clientY, locked));
    if (session.mode === "idle" && !contacts.some((contact) => contact.onAxis)) return;
    applyContacts(session.mode === "idle" ? "start" : "move", contacts, event, event.touches.length >= 2);
  };

  const onTouchMove = (event: TouchEvent) => {
    lastTouchAt = Date.now();
    const locked = session.mode === "idle" ? null : session.pane;
    const contacts = [...event.touches].map((touch) => contactAt(host, touch.clientX, touch.clientY, locked));
    if (session.mode === "idle") {
      if (!contacts.some((contact) => contact.onAxis)) return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    applyContacts("move", contacts, event, true);
  };

  const onTouchEnd = (event: TouchEvent) => {
    lastTouchAt = Date.now();
    if (session.mode === "idle") return;
    if (event.touches.length > 0) {
      const contacts = [...event.touches].map((touch) => contactAt(host, touch.clientX, touch.clientY, session.mode === "idle" ? null : session.pane));
      applyContacts("move", contacts, event, false);
      return;
    }
    applyContacts("end", [], event, false);
  };

  const onTouchCancel = (event: TouchEvent) => {
    lastTouchAt = Date.now();
    if (session.mode === "idle") return;
    applyContacts("cancel", [], event, false);
  };

  const onWheel = (event: WheelEvent) => {
    if (!priceAxisWheelAllowed(chart.options().handleScale)) return;
    const point = contactAt(host, event.clientX, event.clientY, null);
    if (!point.onAxis) return;
    const scale = scaleFor(chart, point.pane);
    const origin = scale ? readOrigin(scale) : null;
    if (!origin) return;
    writeRange(chart, point.pane, priceRangeForWheel(origin, pixelDeltaY(event.deltaY, event.deltaMode)));
    event.preventDefault();
    event.stopPropagation();
  };

  host.addEventListener("mousedown", onMouseDown, true);
  host.addEventListener("dblclick", onDoubleClick, true);
  host.addEventListener("touchstart", onTouchStart, { capture: true, passive: false });
  host.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
  host.addEventListener("touchend", onTouchEnd, { capture: true, passive: false });
  host.addEventListener("touchcancel", onTouchCancel, { capture: true, passive: false });
  host.addEventListener("wheel", onWheel, { capture: true, passive: false });
  const observer = new MutationObserver(() => markPriceAxisTouchAction(host));
  observer.observe(host, { childList: true, subtree: true });
  markPriceAxisTouchAction(host);

  return () => {
    observer.disconnect();
    host.removeEventListener("mousedown", onMouseDown, true);
    host.removeEventListener("dblclick", onDoubleClick, true);
    host.removeEventListener("touchstart", onTouchStart, { capture: true });
    host.removeEventListener("touchmove", onTouchMove, { capture: true });
    host.removeEventListener("touchend", onTouchEnd, { capture: true });
    host.removeEventListener("touchcancel", onTouchCancel, { capture: true });
    host.removeEventListener("wheel", onWheel, { capture: true });
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
  };
}
