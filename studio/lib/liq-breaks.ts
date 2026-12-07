/**
 * Liquidation-break planning. A cluster often disappears from /api/key-levels the minute it is swept,
 * so candidates are the union of snapshots inside the lookback window and the current response.
 * Pushes still use fired_levels. Break rows do not.
 */
import { LIQ_DISPLAY_PARSE_CAP, selectDisplayedLiqLevels } from "./key-levels.ts";
import {
  hitDirection,
  liqClusterAlertMessage,
  sameLiqLevel,
  type LiqClusterAlertDirection,
  type LiqClusterAlertSide,
} from "./mobile/liq-cluster-alerts.ts";

export const DEFAULT_BREAK_SYMBOLS = ["BTCUSDT", "PENGUUSDT", "ANTUSDT"] as const;
export const DEFAULT_LOOKBACK_MINUTES = 15;
export const MAX_LOOKBACK_MINUTES = 180;

const SYMBOL = /^[A-Z0-9]{2,20}USDT$/;

export type BreakSide = LiqClusterAlertSide;
export type BreakDirection = LiqClusterAlertDirection;

export type BreakLevel = {
  price: number;
  side: BreakSide;
  intensityUsd: number | null;
};

export type MinuteCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

export type PriorSnapshot = {
  id: number;
  klineTsMs: number;
  clusters: BreakLevel[];
};

export type PlannedBreak = {
  symbol: string;
  levelPrice: number;
  side: BreakSide;
  direction: BreakDirection;
  triggerPrice: number;
  klineTs: string;
  nearestShortPrice: number | null;
  nearestShortIntensityUsd: number | null;
  nearestLongPrice: number | null;
  nearestLongIntensityUsd: number | null;
  snapshotId: number | null;
};

export type PlannedPush = {
  symbol: string;
  price: number;
  side: BreakSide;
  direction: BreakDirection;
  message: string;
};

export type PlannedSnapshot = {
  symbol: string;
  asOf: string;
  markPrice: number;
  prevClose: number;
  triggerPrice: number;
  klineTs: string;
  clusters: BreakLevel[];
};

export function parseBreakSymbols(raw: string | undefined): string[] {
  if (raw == null || raw.trim() === "") return [...DEFAULT_BREAK_SYMBOLS];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const symbol = part.trim().toUpperCase();
    if (!SYMBOL.test(symbol) || out.includes(symbol)) continue;
    out.push(symbol);
  }
  return out;
}

/** How many strongest clusters on a side were pushed before the chart set grew past the top three. */
export const LIQ_PUSH_RANK = 3;

/**
 * Absolute push floor. Unset or invalid keeps the previous policy: push a level only when its
 * intensity is at least the third-largest cluster on that side (or the smallest, when fewer than three exist).
 * `0` pushes every logged level. A positive value replaces the rank rule.
 */
export function parsePushMinUsd(raw: string | undefined): number | null {
  if (raw == null || raw.trim() === "") return null;
  const text = raw.trim();
  if (!/^\d{1,15}(\.\d{1,4})?$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

export function pushIntensityFloor(levels: readonly BreakLevel[], side: BreakSide, configured: number | null): number {
  if (configured != null) return configured;
  const ranked = levels
    .filter((level) => level.side === side && level.intensityUsd != null && level.intensityUsd > 0)
    .map((level) => level.intensityUsd ?? 0)
    .sort((left, right) => right - left);
  if (ranked.length === 0) return Number.POSITIVE_INFINITY;
  return ranked[Math.min(LIQ_PUSH_RANK - 1, ranked.length - 1)];
}

export function parseLookbackMinutes(raw: string | undefined): number {
  if (raw == null || raw.trim() === "") return DEFAULT_LOOKBACK_MINUTES;
  const text = raw.trim();
  if (!/^\d{1,4}$/.test(text)) return DEFAULT_LOOKBACK_MINUTES;
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) return DEFAULT_LOOKBACK_MINUTES;
  return Math.min(MAX_LOOKBACK_MINUTES, value);
}

function finitePrice(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function asLevel(value: unknown, fallback: BreakSide): BreakLevel | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { side?: unknown; price?: unknown; intensityUsd?: unknown };
  const price = finitePrice(row.price);
  if (price == null || price >= 1_000_000_000_000) return null;
  const side: BreakSide = row.side === "short" ? "short" : row.side === "long" ? "long" : fallback;
  const intensityUsd = typeof row.intensityUsd === "number" && Number.isFinite(row.intensityUsd) && row.intensityUsd >= 0 ? row.intensityUsd : null;
  return { price, side, intensityUsd };
}

export function clustersFromKeyLevels(body: unknown): BreakLevel[] {
  if (!body || typeof body !== "object") return [];
  const record = body as { clusters?: unknown; markPrice?: unknown };
  const mark = finitePrice(record.markPrice);
  const clusters = record.clusters;
  if (!clusters || typeof clusters !== "object" || Array.isArray(clusters) || mark == null) return [];
  const row = clusters as { long?: unknown; short?: unknown; longTop?: unknown; shortTop?: unknown };
  const raw: BreakLevel[] = [];
  const take = (value: unknown, fallback: BreakSide) => {
    const level = asLevel(value, fallback);
    if (level && level.intensityUsd != null && level.intensityUsd > 0) raw.push(level);
  };
  take(row.long, "long");
  take(row.short, "short");
  if (Array.isArray(row.longTop)) for (const item of row.longTop.slice(0, LIQ_DISPLAY_PARSE_CAP)) take(item, "long");
  if (Array.isArray(row.shortTop)) for (const item of row.shortTop.slice(0, LIQ_DISPLAY_PARSE_CAP)) take(item, "short");
  return selectDisplayedLiqLevels(raw, mark).map((level) => ({ price: level.price, side: level.side, intensityUsd: level.intensityUsd }));
}

export function candlesFromKlines(body: unknown): MinuteCandle[] {
  if (!body || typeof body !== "object") return [];
  const candles = (body as { candles?: unknown }).candles;
  if (!Array.isArray(candles)) return [];
  const byTime = new Map<number, MinuteCandle>();
  for (const candle of candles) {
    if (!candle || typeof candle !== "object") continue;
    const row = candle as { time?: unknown; open?: unknown; high?: unknown; low?: unknown; close?: unknown };
    const close = finitePrice(row.close);
    if (close == null) continue;
    const rawTime = typeof row.time === "number" && Number.isFinite(row.time) ? row.time : Number.NaN;
    if (!Number.isFinite(rawTime) || rawTime <= 0) continue;
    const time = rawTime > 1e12 ? Math.floor(rawTime / 1000) : Math.floor(rawTime);
    byTime.set(time, {
      time,
      open: finitePrice(row.open) ?? close,
      high: finitePrice(row.high) ?? close,
      low: finitePrice(row.low) ?? close,
      close,
    });
  }
  return [...byTime.values()].sort((left, right) => left.time - right.time);
}

type Seen = BreakLevel & { seenAt: number };

function unionLevels(groups: { seenAt: number; levels: readonly BreakLevel[] }[], cutoff: number): Seen[] {
  const out: Seen[] = [];
  const ordered = [...groups].filter((group) => group.seenAt >= cutoff).sort((left, right) => left.seenAt - right.seenAt);
  for (const group of ordered) {
    for (const level of group.levels) {
      if (!(level.price > 0)) continue;
      const match = out.find((item) => item.side === level.side && sameLiqLevel(item.price, level.price));
      if (!match) {
        out.push({ ...level, seenAt: group.seenAt });
        continue;
      }
      if (group.seenAt >= match.seenAt) {
        match.price = level.price;
        match.side = level.side;
        match.intensityUsd = level.intensityUsd;
        match.seenAt = group.seenAt;
      }
    }
  }
  return out;
}

export function nearestAround(levels: readonly BreakLevel[], trigger: number): Pick<PlannedBreak, "nearestShortPrice" | "nearestShortIntensityUsd" | "nearestLongPrice" | "nearestLongIntensityUsd"> {
  let short: BreakLevel | null = null;
  let long: BreakLevel | null = null;
  for (const level of levels) {
    if (level.side === "short" && level.price > trigger && (!short || level.price < short.price)) short = level;
    if (level.side === "long" && level.price < trigger && (!long || level.price > long.price)) long = level;
  }
  return {
    nearestShortPrice: short?.price ?? null,
    nearestShortIntensityUsd: short ? short.intensityUsd : null,
    nearestLongPrice: long?.price ?? null,
    nearestLongIntensityUsd: long ? long.intensityUsd : null,
  };
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function planSymbolMinute(input: {
  symbol: string;
  candles: readonly MinuteCandle[];
  current: readonly BreakLevel[];
  prior: readonly PriorSnapshot[];
  nowMs: number;
  lookbackMinutes: number;
  firedPrices: readonly number[];
  markPrice?: number;
  log: boolean;
  push: boolean;
  /** null keeps the top-three intensity floor. A number is an absolute USD floor, including 0. */
  pushMinUsd?: number | null;
}): { breaks: PlannedBreak[]; pushes: PlannedPush[]; snapshot: PlannedSnapshot | null } {
  const candles = [...input.candles].filter((candle) => candle.time > 0 && candle.close > 0).sort((left, right) => left.time - right.time);
  if (!SYMBOL.test(input.symbol) || candles.length === 0) return { breaks: [], pushes: [], snapshot: null };
  const cutoff = input.nowMs - input.lookbackMinutes * 60_000;
  const prior = input.prior.filter((row) => row.klineTsMs >= cutoff);
  const levels = unionLevels([
    ...prior.map((row) => ({ seenAt: row.klineTsMs, levels: row.clusters })),
    { seenAt: input.nowMs, levels: input.current },
  ], cutoff);
  const lastProcessed = prior.reduce((max, row) => Math.max(max, row.klineTsMs), 0);
  const fresh = lastProcessed === 0 ? candles.slice(-1) : candles.filter((candle) => candle.time * 1000 > lastProcessed);
  const breaks: PlannedBreak[] = [];
  const pushes: PlannedPush[] = [];
  const fired = [...input.firedPrices];
  const configured = input.pushMinUsd === undefined ? null : input.pushMinUsd;
  const floor = {
    long: pushIntensityFloor(levels, "long", configured),
    short: pushIntensityFloor(levels, "short", configured),
  };
  for (const candle of fresh) {
    const index = candles.findIndex((item) => item.time === candle.time);
    const prev = index > 0 ? candles[index - 1] : null;
    if (!prev) continue;
    let before: PriorSnapshot | null = null;
    for (const row of prior) {
      if (row.klineTsMs < candle.time * 1000 && (!before || row.klineTsMs > before.klineTsMs)) before = row;
    }
    const nearestSource = before?.clusters ?? [];
    for (const level of levels) {
      const direction = hitDirection(prev.close, candle.close, candle.low, candle.high, level.price);
      if (!direction) continue;
      const nearest = nearestAround(nearestSource, candle.close);
      if (input.log) {
        breaks.push({
          symbol: input.symbol,
          levelPrice: level.price,
          side: level.side,
          direction,
          triggerPrice: candle.close,
          klineTs: iso(candle.time * 1000),
          ...nearest,
          snapshotId: before?.id ?? null,
        });
      }
      if (input.push && (level.intensityUsd ?? -1) >= floor[level.side] && !fired.some((price) => sameLiqLevel(price, level.price))) {
        fired.push(level.price);
        pushes.push({
          symbol: input.symbol,
          price: level.price,
          side: level.side,
          direction,
          message: liqClusterAlertMessage({ symbol: input.symbol, price: level.price, side: level.side, direction }),
        });
      }
    }
  }
  const latest = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  const mark = input.markPrice != null && input.markPrice > 0 ? input.markPrice : latest.close;
  return {
    breaks,
    pushes,
    snapshot: {
      symbol: input.symbol,
      asOf: iso(input.nowMs),
      markPrice: mark,
      prevClose: previous?.close ?? latest.close,
      triggerPrice: latest.close,
      klineTs: iso(latest.time * 1000),
      clusters: [...input.current],
    },
  };
}
