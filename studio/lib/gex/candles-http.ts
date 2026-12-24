/**
 * Trust boundary for GET /api/gex/candles.
 * Allow: GET with a 1–6 letter symbol and interval 1m|5m|15m|1h|4H|1D.
 * Deny: other methods, invalid symbols/intervals, and forged url/host/feed params.
 * Denied calls do not fetch. Upstream is only query1.finance.yahoo.com chart JSON.
 */
import {
  aggregateHourlyToFourHour,
  isAllowedYahooChartUrl,
  parseGexCandleQuery,
  parseYahooChart,
  yahooChartUrl,
  type GexCandle,
  type GexCandleInterval,
} from "./candles.ts";

export const GEX_CANDLE_CACHE_MS = 60_000;
export const GEX_CANDLE_TIMEOUT_MS = 12_000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type CandleCacheEntry = {
  at: number;
  payload: {
    symbol: string;
    yahooSymbol: string;
    interval: GexCandleInterval;
    candles: GexCandle[];
    unavailable: boolean;
  };
};

export type CandleHttpDeps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  cache?: Map<string, CandleCacheEntry>;
};

const sharedCache = new Map<string, CandleCacheEntry>();

export function clearGexCandleCache(): void {
  sharedCache.clear();
}

function json(status: number, body: Record<string, unknown>, extra?: HeadersInit): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...extra } });
}

export async function candlesApiResponse(request: Request, deps: CandleHttpDeps = {}): Promise<Response> {
  if (request.method !== "GET") {
    return json(405, { error: "Method not allowed" }, { Allow: "GET" });
  }
  const query = parseGexCandleQuery(new URL(request.url));
  if (!query.ok) return json(400, { error: query.error });

  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const cache = deps.cache ?? sharedCache;
  const key = `${query.symbol}:${query.interval}`;
  const cached = cache.get(key);
  const at = now();
  if (cached && at - cached.at < GEX_CANDLE_CACHE_MS) {
    return Response.json(cached.payload, { status: 200, headers: { "Cache-Control": "public, max-age=30, s-maxage=60" } });
  }

  const empty = {
    symbol: query.symbol,
    yahooSymbol: query.yahooSymbol,
    interval: query.interval,
    candles: [] as GexCandle[],
    unavailable: true,
  };

  try {
    const url = yahooChartUrl(query.yahooSymbol, query.interval);
    if (!isAllowedYahooChartUrl(url)) throw new Error("upstream");
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "follow",
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(GEX_CANDLE_TIMEOUT_MS),
    });
    const finalUrl = response.url || url;
    if (!isAllowedYahooChartUrl(finalUrl) || !response.ok) throw new Error("upstream");
    const parsed = parseYahooChart(JSON.parse(await response.text()) as unknown);
    const candles = query.interval === "4H" ? aggregateHourlyToFourHour(parsed) : parsed;
    const payload = { ...empty, candles, unavailable: candles.length === 0 };
    cache.set(key, { at, payload });
    return Response.json(payload, { status: 200, headers: { "Cache-Control": "public, max-age=30, s-maxage=60" } });
  } catch {
    cache.set(key, { at, payload: empty });
    return Response.json(empty, { status: 200, headers: { "Cache-Control": "no-store" } });
  }
}
