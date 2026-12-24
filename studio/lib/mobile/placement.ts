/**
 * Crosshair placement state machine. No DOM. A tap commits the crosshair, not the finger.
 */
import { applyTap, type MobileDrawing, type MobilePoint, type MobileTool } from "./drawings.ts";

export type PaneBox = { left: number; top: number; width: number; height: number };
export type Crosshair = { x: number; y: number };
export type PlacingTool = Exclude<MobileTool, "select" | "crosshair">;
export type PointerKind = "touch" | "mouse" | "pen";

export type Placement =
  | { mode: "idle" }
  | { mode: "cursor"; crosshair: Crosshair }
  | { mode: "armed"; tool: PlacingTool; placed: MobilePoint[]; crosshair: Crosshair };

export type TapResult = {
  placement: Placement;
  drawings: MobileDrawing[];
  committed: boolean;
  selectedId: string | null;
};

export const TAP_MAX_MS = 300;
export const TAP_MAX_PX = 8;
export const COMPAT_MOUSE_MS = 700;
/** Touch taps on drawing tools activate on pointerup. Chromium sometimes drops the synthesized click. */
export const TOOL_CLICK_SUPPRESS_MS = 500;

export function shouldActivateToolOnPointerUp(input: { pointerType: string; movedPx: number }): boolean {
  return input.pointerType !== "mouse" && input.movedPx <= TAP_MAX_PX;
}

export function shouldIgnoreToolClick(now: number, suppressUntil: number): boolean {
  return suppressUntil > 0 && now < suppressUntil;
}

export function clampCrosshair(point: Crosshair, pane: PaneBox): Crosshair {
  return {
    x: Math.min(pane.left + pane.width, Math.max(pane.left, point.x)),
    y: Math.min(pane.top + pane.height, Math.max(pane.top, point.y)),
  };
}

/** Horizontal centre of the pane, vertical at the last close. Clamped, never scrolled into view. */
export function defaultCrosshair(pane: PaneBox, priceY: number): Crosshair {
  return clampCrosshair({ x: pane.left + pane.width / 2, y: priceY }, pane);
}

export function moveCrosshairBy(crosshair: Crosshair, dx: number, dy: number, pane: PaneBox): Crosshair {
  return clampCrosshair({ x: crosshair.x + dx, y: crosshair.y + dy }, pane);
}

/** Touch and pen drag relatively so the finger does not cover the target. Mouse follows the pointer. */
export function crosshairAfterMove(
  origin: Crosshair,
  start: Crosshair,
  current: Crosshair,
  pane: PaneBox,
  kind: PointerKind,
): Crosshair {
  if (kind === "mouse") return clampCrosshair(current, pane);
  return moveCrosshairBy(origin, current.x - start.x, current.y - start.y, pane);
}

export function classifyPointerGesture(input: {
  durationMs: number;
  movementPx: number;
  pointerCount: number;
}): "tap" | "not-tap" | "cancelled" {
  if (input.pointerCount >= 2) return "cancelled";
  if (input.durationMs < TAP_MAX_MS && input.movementPx < TAP_MAX_PX) return "tap";
  return "not-tap";
}

export function shouldIgnoreCompatMouse(pointerType: string, msSinceTouch: number): boolean {
  return pointerType === "mouse" && msSinceTouch >= 0 && msSinceTouch < COMPAT_MOUSE_MS;
}

function insidePane(point: { x: number; y: number }, pane: PaneBox): boolean {
  return point.x >= pane.left && point.x <= pane.left + pane.width && point.y >= pane.top && point.y <= pane.top + pane.height;
}

function isPlacing(tool: MobileTool): tool is PlacingTool {
  return tool !== "select" && tool !== "crosshair";
}

/** Same icon again clears a half-placed draft. Crosshair toggles back to select. Switching tools drops the draft. */
export function activateTool(current: Placement, tool: MobileTool, pane: PaneBox, priceY: number): Placement {
  const crosshair = defaultCrosshair(pane, priceY);
  const same = (current.mode === "cursor" && tool === "crosshair") || (current.mode === "armed" && current.tool === tool);
  if (same) {
    if (current.mode === "armed" && current.placed.length > 0) return { ...current, placed: [] };
    return { mode: "idle" };
  }
  if (tool === "crosshair") return { mode: "cursor", crosshair };
  if (!isPlacing(tool)) return { mode: "idle" };
  return { mode: "armed", tool, placed: [], crosshair };
}

export function commitTap(input: {
  placement: Placement;
  drawings: readonly MobileDrawing[];
  finger: { x: number; y: number };
  pane: PaneBox;
  resolve: (crosshair: Crosshair) => MobilePoint | null;
  now: number;
  id: string;
}): TapResult {
  const unchanged: TapResult = {
    placement: input.placement,
    drawings: [...input.drawings],
    committed: false,
    selectedId: null,
  };
  if (!insidePane(input.finger, input.pane) || input.placement.mode !== "armed") return unchanged;
  const point = input.resolve(input.placement.crosshair);
  if (!point) return unchanged;
  const draft = input.placement.placed.length > 0
    ? { tool: input.placement.tool, start: input.placement.placed[0] }
    : null;
  const placed = applyTap(input.placement.tool, draft, input.drawings, point, input.now, input.id);
  if (!placed.committed) {
    return {
      placement: {
        mode: "armed",
        tool: input.placement.tool,
        placed: placed.draft ? [placed.draft.start] : [],
        crosshair: input.placement.crosshair,
      },
      drawings: placed.drawings,
      committed: false,
      selectedId: null,
    };
  }
  return {
    placement: { mode: "idle" },
    drawings: placed.drawings,
    committed: true,
    selectedId: placed.drawings[placed.drawings.length - 1]?.id ?? null,
  };
}
