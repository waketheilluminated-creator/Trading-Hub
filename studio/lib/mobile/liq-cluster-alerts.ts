/**
 * First-touch alerts for liquidation-cluster prices from /api/key-levels.
 * A level fires once per symbol. The fired price is stored locally, so a reload
 * does not fire it again. A later refresh only fires a price that is outside the
 * match tolerance of every price already stored for that symbol.
 * The check runs in the open page: foreground, and for a short time after the
 * phone backgrounds the web view. It stops when iOS suspends the view. Delivery
 * after that needs APNs, a device token, and a server watching price.
 */
import { formatAlertPrice } from "./touch.ts";

export const LIQ_CLUSTER_ALERT_ENABLED_KEY = "th-mobile-liq-cluster-alert";
export const LIQ_CLUSTER_FIRED_KEY = "th-mobile-liq-cluster-fired";
export const LIQ_CLUSTER_SEEN_KEY = "th-mobile-liq-cluster-seen";
/** Keep a vanished cluster long enough for the sweep that removed it to still alert. */
export const LIQ_CLUSTER_SEEN_LOOKBACK_MS = 15 * 60 * 1000;
/** Relative match. 0.2% keeps a 0.5% cluster bin distinct and absorbs quote jitter. */
export const LIQ_CLUSTER_MATCH_RATIO = 0.002;

export type LiqClusterAlertSide = "long" | "short";
export type LiqClusterAlertDirection = "up" | "down" | "touch" | "sweep";

export type LiqClusterAlertLevel = {
  price: number;
  side: LiqClusterAlertSide;
};

export type FiredLiqLevels = Record<string, number[]>;

export type SeenLiqLevel = {
  price: number;
  side: LiqClusterAlertSide;
  seenAt: number;
};

export type SeenLiqLevels = Record<string, SeenLiqLevel[]>;

export type LiqClusterAlertFire = {
  id: string;
  symbol: string;
  price: number;
  side: LiqClusterAlertSide;
  direction: LiqClusterAlertDirection;
  message: string;
};

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function sameLiqLevel(a: number, b: number, ratio = LIQ_CLUSTER_MATCH_RATIO): boolean {
  if (!finite(a) || !finite(b)) return false;
  return Math.abs(a - b) / Math.max(a, b) <= ratio;
}

export function liqClusterAlertMessage(input: {
  symbol: string;
  price: number;
  side: LiqClusterAlertSide;
  direction: LiqClusterAlertDirection;
}): string {
  return `${input.symbol} ${input.direction} ${input.side} @ $${formatAlertPrice(input.price)}`;
}

export function liqClusterAlertLevels(snapshot: {
  clusters: {
    long: { side: LiqClusterAlertSide; price: number } | null;
    short: { side: LiqClusterAlertSide; price: number } | null;
    longTop?: readonly { side: LiqClusterAlertSide; price: number }[];
    shortTop?: readonly { side: LiqClusterAlertSide; price: number }[];
  };
}): LiqClusterAlertLevel[] {
  const out: LiqClusterAlertLevel[] = [];
  const push = (cluster: { side: LiqClusterAlertSide; price: number } | null | undefined) => {
    if (!cluster || !finite(cluster.price)) return;
    const side: LiqClusterAlertSide = cluster.side === "short" ? "short" : "long";
    if (out.some((item) => item.side === side && sameLiqLevel(item.price, cluster.price))) return;
    out.push({ price: cluster.price, side });
  };
  push(snapshot.clusters.long);
  push(snapshot.clusters.short);
  for (const cluster of snapshot.clusters.longTop ?? []) push(cluster);
  for (const cluster of snapshot.clusters.shortTop ?? []) push(cluster);
  return out;
}

/**
 * Close-to-close crosses are up or down. A wick that trades through a level and closes
 * back on the same side is a sweep. A kiss of the level that does not pass it is a touch.
 */
export function hitDirection(prev: number, close: number, low: number, high: number, level: number): LiqClusterAlertDirection | null {
  if (!finite(prev) || !finite(close) || !finite(level)) return null;
  const wickLow = finite(low) ? low : Math.min(prev, close);
  const wickHigh = finite(high) ? high : Math.max(prev, close);
  const bandLow = Math.min(wickLow, wickHigh);
  const bandHigh = Math.max(wickLow, wickHigh);
  if (prev < level && close > level) return "up";
  if (prev > level && close < level) return "down";
  const through = bandLow < level && bandHigh > level;
  const sameSide = (prev - level) * (close - level) > 0;
  if (through && sameSide) return "sweep";
  const closeTouches = level >= Math.min(prev, close) && level <= Math.max(prev, close);
  const wickTouches = level >= bandLow && level <= bandHigh;
  if (closeTouches || wickTouches) return "touch";
  return null;
}

function alreadyFired(fired: FiredLiqLevels, symbol: string, price: number): boolean {
  const list = fired[symbol] ?? [];
  return list.some((saved) => sameLiqLevel(saved, price));
}

export function evaluateLiqClusterAlerts(input: {
  symbol: string;
  prev: number | null;
  price: number;
  high?: number;
  low?: number;
  levels: readonly LiqClusterAlertLevel[];
  fired: FiredLiqLevels;
  now: number;
}): { fires: LiqClusterAlertFire[]; fired: FiredLiqLevels } {
  const fired: FiredLiqLevels = { ...input.fired, [input.symbol]: [...(input.fired[input.symbol] ?? [])] };
  if (input.prev == null || !finite(input.prev) || !finite(input.price)) return { fires: [], fired: input.fired };
  const fires: LiqClusterAlertFire[] = [];
  for (const level of input.levels) {
    if (!finite(level.price) || alreadyFired(fired, input.symbol, level.price)) continue;
    const direction = hitDirection(input.prev, input.price, input.low ?? Number.NaN, input.high ?? Number.NaN, level.price);
    if (!direction) continue;
    fired[input.symbol].push(level.price);
    fires.push({
      id: `${input.symbol}:${level.side}:${level.price}:${input.now}`,
      symbol: input.symbol,
      price: level.price,
      side: level.side,
      direction,
      message: liqClusterAlertMessage({
        symbol: input.symbol,
        price: level.price,
        side: level.side,
        direction,
      }),
    });
  }
  return { fires, fired };
}

export function mergeSeenLiqLevels(input: {
  symbol: string;
  current: readonly LiqClusterAlertLevel[];
  seen: SeenLiqLevels;
  now: number;
  lookbackMs?: number;
}): { levels: LiqClusterAlertLevel[]; seen: SeenLiqLevels } {
  const cutoff = input.now - (input.lookbackMs ?? LIQ_CLUSTER_SEEN_LOOKBACK_MS);
  const next: SeenLiqLevels = {};
  for (const [symbol, rows] of Object.entries(input.seen)) {
    if (symbol === input.symbol || !/^[A-Z0-9]{2,20}USDT$/.test(symbol) || !Array.isArray(rows)) continue;
    const kept = rows.filter((row) => finite(row.price) && finite(row.seenAt) && row.seenAt >= cutoff);
    if (kept.length > 0) next[symbol] = kept.slice(-100);
  }
  const combined: SeenLiqLevel[] = (input.seen[input.symbol] ?? []).filter((row) => finite(row.price) && finite(row.seenAt) && row.seenAt >= cutoff);
  for (const level of input.current) {
    if (!finite(level.price)) continue;
    const side: LiqClusterAlertSide = level.side === "short" ? "short" : "long";
    const match = combined.find((row) => row.side === side && sameLiqLevel(row.price, level.price));
    if (match) {
      match.price = level.price;
      match.seenAt = input.now;
    } else {
      combined.push({ price: level.price, side, seenAt: input.now });
    }
  }
  if (combined.length > 0) next[input.symbol] = combined.slice(-100);
  return { levels: combined.map((row) => ({ price: row.price, side: row.side })), seen: next };
}

export function readSeenLiqLevels(storage: StorageLike | null | undefined): SeenLiqLevels {
  try {
    const raw = storage?.getItem(LIQ_CLUSTER_SEEN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const book: SeenLiqLevels = {};
    for (const [symbol, rows] of Object.entries(parsed)) {
      if (!/^[A-Z0-9]{2,20}USDT$/.test(symbol) || !Array.isArray(rows)) continue;
      const kept: SeenLiqLevel[] = [];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const item = row as { price?: unknown; side?: unknown; seenAt?: unknown };
        if (!finite(item.price) || !finite(item.seenAt)) continue;
        kept.push({ price: item.price, side: item.side === "short" ? "short" : "long", seenAt: item.seenAt });
      }
      if (kept.length > 0) book[symbol] = kept.slice(-100);
    }
    return book;
  } catch {
    return {};
  }
}

export function writeSeenLiqLevels(storage: StorageLike | null | undefined, seen: SeenLiqLevels): void {
  try {
    storage?.setItem(LIQ_CLUSTER_SEEN_KEY, JSON.stringify(seen));
  } catch {
    /* private mode */
  }
}

export function readFiredLiqLevels(storage: StorageLike | null | undefined): FiredLiqLevels {
  try {
    const raw = storage?.getItem(LIQ_CLUSTER_FIRED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const book: FiredLiqLevels = {};
    for (const [symbol, prices] of Object.entries(parsed)) {
      if (!/^[A-Z0-9]{2,20}USDT$/.test(symbol) || !Array.isArray(prices)) continue;
      const kept = prices.filter(finite).slice(-500);
      if (kept.length > 0) book[symbol] = kept;
    }
    return book;
  } catch {
    return {};
  }
}

export function writeFiredLiqLevels(storage: StorageLike | null | undefined, fired: FiredLiqLevels): void {
  try {
    storage?.setItem(LIQ_CLUSTER_FIRED_KEY, JSON.stringify(fired));
  } catch {
    /* private mode */
  }
}

export function readLiqClusterAlertsEnabled(storage: { getItem(key: string): string | null } | null | undefined): boolean {
  try {
    const raw = storage?.getItem(LIQ_CLUSTER_ALERT_ENABLED_KEY);
    if (raw == null || raw === "") return true;
    return raw !== "0" && raw !== "false";
  } catch {
    return true;
  }
}

export function writeLiqClusterAlertsEnabled(storage: StorageLike | null | undefined, enabled: boolean): void {
  try {
    storage?.setItem(LIQ_CLUSTER_ALERT_ENABLED_KEY, enabled ? "1" : "0");
  } catch {
    /* private mode */
  }
}
