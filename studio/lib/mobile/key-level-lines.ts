/**
 * Mobile key levels are thin price lines, not a ladder or a badge column.
 * Buy/sell walls are the order-book walls already on the key-levels snapshot.
 * There is no separate gamma-exposure feed.
 */
import type { LiqCluster, MaxPainLevel, OrderWallLevel } from "../key-levels.ts";

export type MobileKeyLevelToggles = {
  walls: boolean;
  clusters: boolean;
  maxPain: boolean;
};

/** Liquidation clusters on. Walls and max pain off until the user enables them. */
export const MOBILE_KEY_LEVEL_DEFAULTS: MobileKeyLevelToggles = {
  walls: false,
  clusters: true,
  maxPain: false,
};

export const MOBILE_KEY_LEVEL_STORAGE_KEY = "th-mobile-key-levels";

export type MobileKeyLevelKind = "wall-buy" | "wall-sell" | "liq-long" | "liq-short" | "pain";

export type MobileKeyLevelLine = {
  price: number;
  kind: MobileKeyLevelKind;
  color: string;
  width: number;
  alpha: number;
};

export type MobileKeyLevelInput = {
  clusters: {
    long: LiqCluster | null;
    short: LiqCluster | null;
    longTop?: readonly LiqCluster[];
    shortTop?: readonly LiqCluster[];
  };
  maxPain: Pick<MaxPainLevel, "price"> | null;
  walls: readonly Pick<OrderWallLevel, "side" | "price" | "notionalUsd">[];
};

const COLOR: Record<MobileKeyLevelKind, string> = {
  "wall-buy": "#0f8f55",
  "wall-sell": "#e05460",
  "liq-long": "#089981",
  "liq-short": "#f23645",
  pain: "#7c5cbf",
};

type RawLine = { price: number; kind: MobileKeyLevelKind; magnitude: number };

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function paint(kind: MobileKeyLevelKind, strength: number): Pick<MobileKeyLevelLine, "color" | "width" | "alpha"> {
  const t = Math.min(1, Math.max(0, strength));
  return { color: COLOR[kind], width: 1 + t * 1.25, alpha: 0.4 + t * 0.55 };
}

function pushCluster(out: RawLine[], cluster: LiqCluster | null | undefined): void {
  if (!cluster || !(cluster.price > 0) || !(cluster.intensityUsd >= 0)) return;
  out.push({
    price: cluster.price,
    kind: cluster.side === "long" ? "liq-long" : "liq-short",
    magnitude: cluster.intensityUsd,
  });
}

/** Lines for the enabled categories. Strength scales width and opacity within a kind. */
export function mobileKeyLevelLines(input: MobileKeyLevelInput, toggles: MobileKeyLevelToggles): MobileKeyLevelLine[] {
  const raw: RawLine[] = [];
  if (toggles.clusters) {
    pushCluster(raw, input.clusters.long);
    pushCluster(raw, input.clusters.short);
    for (const cluster of input.clusters.longTop ?? []) pushCluster(raw, cluster);
    for (const cluster of input.clusters.shortTop ?? []) pushCluster(raw, cluster);
  }
  if (toggles.walls) {
    for (const wall of input.walls) {
      if (!(wall.price > 0) || !(wall.notionalUsd > 0)) continue;
      raw.push({
        price: wall.price,
        kind: wall.side === "buy" ? "wall-buy" : "wall-sell",
        magnitude: wall.notionalUsd,
      });
    }
  }
  if (toggles.maxPain && input.maxPain && input.maxPain.price > 0) {
    raw.push({ price: input.maxPain.price, kind: "pain", magnitude: 1 });
  }
  const best = new Map<string, RawLine>();
  for (const line of raw) {
    const key = `${line.kind}:${line.price}`;
    const prev = best.get(key);
    if (!prev || line.magnitude > prev.magnitude) best.set(key, line);
  }
  const grouped = new Map<MobileKeyLevelKind, RawLine[]>();
  for (const line of best.values()) {
    const list = grouped.get(line.kind) ?? [];
    list.push(line);
    grouped.set(line.kind, list);
  }
  const painted: MobileKeyLevelLine[] = [];
  for (const list of grouped.values()) {
    const peak = Math.max(...list.map((line) => line.magnitude), 0);
    for (const line of list) {
      const strength = peak > 0 ? line.magnitude / peak : 1;
      painted.push({ price: line.price, kind: line.kind, ...paint(line.kind, strength) });
    }
  }
  painted.sort((a, b) => b.price - a.price);
  return painted;
}

/**
 * Pane-only span. A stroke at the last-price Y stops short of the right edge so it
 * does not run into the price tag. Other lines use the full pane, which ends before the scale.
 */
export function keyLevelLineSpan(paneWidth: number, y: number, markY: number | null): { x1: number; x2: number } | null {
  if (!(paneWidth > 0) || !finite(y)) return null;
  const clear = markY != null && finite(markY) && Math.abs(y - markY) < 10;
  if (!clear) return { x1: 0, x2: paneWidth };
  const x2 = paneWidth - 28;
  if (!(x2 > 8)) return null;
  return { x1: 0, x2 };
}

export function readMobileKeyLevelToggles(storage: { getItem(key: string): string | null } | null | undefined): MobileKeyLevelToggles {
  const defaults = { ...MOBILE_KEY_LEVEL_DEFAULTS };
  try {
    const raw = storage?.getItem(MOBILE_KEY_LEVEL_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<MobileKeyLevelToggles> | null;
    if (!parsed || typeof parsed !== "object") return defaults;
    return {
      walls: typeof parsed.walls === "boolean" ? parsed.walls : defaults.walls,
      clusters: typeof parsed.clusters === "boolean" ? parsed.clusters : defaults.clusters,
      maxPain: typeof parsed.maxPain === "boolean" ? parsed.maxPain : defaults.maxPain,
    };
  } catch {
    return defaults;
  }
}

export function writeMobileKeyLevelToggles(
  storage: { setItem(key: string, value: string): void } | null | undefined,
  toggles: MobileKeyLevelToggles,
): void {
  try {
    storage?.setItem(MOBILE_KEY_LEVEL_STORAGE_KEY, JSON.stringify({
      walls: toggles.walls,
      clusters: toggles.clusters,
      maxPain: toggles.maxPain,
    }));
  } catch {
    /* private mode */
  }
}
