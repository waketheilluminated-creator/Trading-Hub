import { parseGexSymbol } from "./symbol.ts";

export const YAHOO_CHART_HOST = "https://query1.finance.yahoo.com";
export const GEX_CANDLE_INTERVALS = ["1m", "5m", "15m", "1h", "4H", "1D"] as const;
export type GexCandleInterval = (typeof GEX_CANDLE_INTERVALS)[number];

const YAHOO_INDEX: Record<string, string> = {
  SPX: "^GSPC",
  NDX: "^NDX",
  VIX: "^VIX",
  RUT: "^RUT",
  XSP: "^XSP",
};

export type GexCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

const INTERVAL_QUERY: Record<GexCandleInterval, { interval: string; range: string }> = {
  "1m": { interval: "1m", range: "1d" },
  "5m": { interval: "5m", range: "5d" },
  "15m": { interval: "15m", range: "5d" },
  "1h": { interval: "1h", range: "1mo" },
  "4H": { interval: "1h", range: "1mo" },
  "1D": { interval: "1d", range: "1y" },
};

const CHART_INTERVAL_TO_GEX: Record<string, GexCandleInterval> = {
  "1": "1m",
  "5": "5m",
  "15": "15m",
  "60": "1h",
  "240": "4H",
  D: "1D",
};

export function chartIntervalToGexCandle(interval: string): GexCandleInterval | null {
  return CHART_INTERVAL_TO_GEX[interval] ?? null;
}

export function aggregateHourlyToFourHour(candles: GexCandle[]): GexCandle[] {
  const buckets = new Map<number, GexCandle>();
  for (const candle of candles) {
    const time = Math.floor(candle.time / 14_400) * 14_400;
    const current = buckets.get(time);
    if (!current) {
      buckets.set(time, { ...candle, time });
      continue;
    }
    current.high = Math.max(current.high, candle.high);
    current.low = Math.min(current.low, candle.low);
    current.close = candle.close;
    current.volume += candle.volume;
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

const FORGED_PARAMS = ["url", "host", "feed", "href", "src", "endpoint"];

export type ParsedCandleQuery =
  | { ok: true; symbol: string; yahooSymbol: string; interval: GexCandleInterval }
  | { ok: false; error: string };

export function yahooSymbolFor(symbol: string): string {
  return YAHOO_INDEX[symbol] ?? symbol;
}

export function yahooChartUrl(yahooSymbol: string, interval: GexCandleInterval): string {
  if (!/^(\^[A-Z]{1,5}|[A-Z]{1,6})$/.test(yahooSymbol)) {
    throw new Error("Yahoo symbol rejected");
  }
  const query = INTERVAL_QUERY[interval];
  return `${YAHOO_CHART_HOST}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${query.interval}&range=${query.range}`;
}

export function isAllowedYahooChartUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) return false;
  if (parsed.hostname.toLowerCase() !== "query1.finance.yahoo.com") return false;
  if (!/^\/v8\/finance\/chart\/(%5E|%5e|\^)?[A-Z]{1,6}$/i.test(parsed.pathname)) return false;
  const interval = parsed.searchParams.get("interval");
  const range = parsed.searchParams.get("range");
  if (parsed.searchParams.size !== 2) return false;
  return (
    (interval === "1m" && range === "1d") ||
    (interval === "5m" && range === "5d") ||
    (interval === "15m" && range === "5d") ||
    (interval === "1h" && range === "1mo") ||
    (interval === "1d" && range === "1y")
  );
}

export function parseGexCandleQuery(url: URL): ParsedCandleQuery {
  for (const key of FORGED_PARAMS) {
    if (url.searchParams.has(key)) return { ok: false, error: "Unsupported query parameter." };
  }
  const parsed = parseGexSymbol(url.searchParams.get("symbol"));
  if (!parsed.ok) return parsed;
  const intervalRaw = url.searchParams.get("interval") || "1h";
  if (!GEX_CANDLE_INTERVALS.includes(intervalRaw as GexCandleInterval)) {
    return { ok: false, error: "Interval must be 1m, 5m, 15m, 1h, 4H, or 1D." };
  }
  const interval = intervalRaw as GexCandleInterval;
  return { ok: true, symbol: parsed.symbol, yahooSymbol: yahooSymbolFor(parsed.symbol), interval };
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseYahooChart(payload: unknown): GexCandle[] {
  if (!payload || typeof payload !== "object") return [];
  const chart = (payload as { chart?: { result?: unknown } }).chart;
  const result = Array.isArray(chart?.result) ? chart.result[0] : null;
  if (!result || typeof result !== "object") return [];
  const row = result as {
    timestamp?: unknown;
    indicators?: { quote?: Array<{ open?: unknown; high?: unknown; low?: unknown; close?: unknown; volume?: unknown }> };
  };
  const stamps = Array.isArray(row.timestamp) ? row.timestamp : [];
  const quote = row.indicators?.quote?.[0];
  if (!quote) return [];
  const opens = Array.isArray(quote.open) ? quote.open : [];
  const highs = Array.isArray(quote.high) ? quote.high : [];
  const lows = Array.isArray(quote.low) ? quote.low : [];
  const closes = Array.isArray(quote.close) ? quote.close : [];
  const volumes = Array.isArray(quote.volume) ? quote.volume : [];
  const candles: GexCandle[] = [];
  for (let i = 0; i < stamps.length; i += 1) {
    const time = finite(stamps[i]);
    const open = finite(opens[i]);
    const high = finite(highs[i]);
    const low = finite(lows[i]);
    const close = finite(closes[i]);
    if (time == null || open == null || high == null || low == null || close == null) continue;
    candles.push({
      time,
      open,
      high,
      low,
      close,
      volume: finite(volumes[i]) ?? 0,
    });
  }
  return candles;
}
