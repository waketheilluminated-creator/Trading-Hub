/**
 * Server-side first touch for liquidation cluster prices.
 * The 0.2% match and the cross rule are the same ones the open page uses.
 * Scope is global: a level fires once for every install, then never again.
 */
import {
  evaluateLiqClusterAlerts,
  liqClusterAlertLevels,
  type LiqClusterAlertFire,
  type LiqClusterAlertLevel,
} from "../mobile/liq-cluster-alerts.ts";

export const DEFAULT_WATCHED_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "PYTHUSDT", "ZECUSDT"] as const;

const SYMBOL = /^[A-Z0-9]{2,20}USDT$/;

export type PlannedFire = LiqClusterAlertFire & { scope: "global" };

export function parseWatchedSymbols(raw: string | undefined): string[] {
  if (raw == null || raw.trim() === "") return [...DEFAULT_WATCHED_SYMBOLS];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const symbol = part.trim().toUpperCase();
    if (!SYMBOL.test(symbol) || out.includes(symbol)) continue;
    out.push(symbol);
  }
  return out;
}

function asCluster(value: unknown): { side: "long" | "short"; price: number } | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { side?: unknown; price?: unknown };
  const price = typeof row.price === "number" ? row.price : Number.NaN;
  if (!Number.isFinite(price) || price <= 0) return null;
  return { side: row.side === "short" ? "short" : "long", price };
}

function asClusterList(value: unknown): { side: "long" | "short"; price: number }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const cluster = asCluster(item);
    return cluster ? [cluster] : [];
  });
}

export function levelsFromKeyLevelsPayload(body: unknown): LiqClusterAlertLevel[] {
  if (!body || typeof body !== "object") return [];
  const clusters = (body as { clusters?: unknown }).clusters;
  if (!clusters || typeof clusters !== "object" || Array.isArray(clusters)) return [];
  const row = clusters as { long?: unknown; short?: unknown; longTop?: unknown; shortTop?: unknown };
  return liqClusterAlertLevels({
    clusters: {
      long: asCluster(row.long),
      short: asCluster(row.short),
      longTop: asClusterList(row.longTop),
      shortTop: asClusterList(row.shortTop),
    },
  });
}

export function closesFromKlines(body: unknown): { prev: number | null; price: number | null } {
  if (!body || typeof body !== "object") return { prev: null, price: null };
  const candles = (body as { candles?: unknown }).candles;
  if (!Array.isArray(candles)) return { prev: null, price: null };
  const rows = candles.flatMap((candle) => {
    if (!candle || typeof candle !== "object") return [];
    const row = candle as { close?: unknown; time?: unknown };
    const close = typeof row.close === "number" ? row.close : Number(row.close);
    if (!Number.isFinite(close) || close <= 0) return [];
    const time = typeof row.time === "number" && Number.isFinite(row.time) ? row.time : 0;
    return [{ close, time }];
  }).sort((left, right) => left.time - right.time);
  if (rows.length < 2) return { prev: null, price: rows[0]?.close ?? null };
  return { prev: rows[rows.length - 2].close, price: rows[rows.length - 1].close };
}

export function planSymbolTouches(input: {
  symbol: string;
  prev: number | null;
  price: number;
  levels: readonly LiqClusterAlertLevel[];
  firedPrices: readonly number[];
  now: number;
}): { fires: PlannedFire[]; firedPrices: number[] } {
  const outcome = evaluateLiqClusterAlerts({
    symbol: input.symbol,
    prev: input.prev,
    price: input.price,
    levels: input.levels,
    fired: { [input.symbol]: [...input.firedPrices] },
    now: input.now,
  });
  return {
    fires: outcome.fires.map((fire) => ({ ...fire, scope: "global" as const })),
    firedPrices: outcome.fired[input.symbol] ?? [...input.firedPrices],
  };
}
