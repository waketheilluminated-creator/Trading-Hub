/**
 * On-demand H2 liquidation snapshot for serverless hosts (Vercel Node, fra1).
 *
 * The desktop refresher shells out to a local Python estimator and reads a file cache. That process
 * is not available on Vercel, and fapi.binance.com often returns 451 from fra1. This module fetches
 * public OI and 1h bars from hosts that answer there (www.binance.com mirror, then OKX, Bitget; Bybit
 * when it is not CloudFront-blocked), runs the same H2 math as bar replay, and keeps the result in
 * memory. No secrets, no child process, no client-supplied candles.
 */
import { isLiqSymbol, type LiqHeatmapSnapshot } from "./liq-heatmap.ts";
import { toOkxSwapInstId } from "./market-venues.ts";
import { computeReplayLiq, type OiPoint, type PriceBar } from "./replay/liq-replay.ts";

export const BINANCE_LIQ_HOSTS = ["https://fapi.binance.com", "https://www.binance.com"] as const;
export const LIQ_LIVE_TTL_MS = 5 * 60 * 1000;
/** Bands stay cached; the mark is refreshed on its own so it cannot sit on an hour-old close. */
export const LIQ_MARK_TTL_MS = 15_000;
export const LIQ_LIVE_FETCH_MS = 2_000;
const MARK_BAR_GAP = 0.15;
const LIQ_LIVE_BARS = 180;
const LIQ_LIVE_MAX_CACHED = 40;

export type LiveLiqCache = {
  values: Map<string, { at: number; markAt: number; snapshot: LiqHeatmapSnapshot }>;
  inflight: Map<string, Promise<LiqHeatmapSnapshot | null>>;
};

export function createLiveLiqCache(): LiveLiqCache {
  return { values: new Map(), inflight: new Map() };
}

const CACHE_KEY = Symbol.for("tradinghub.liq.liveCache");
type GlobalWithCache = typeof globalThis & { [CACHE_KEY]?: LiveLiqCache };

export function sharedLiveLiqCache(): LiveLiqCache {
  const g = globalThis as GlobalWithCache;
  g[CACHE_KEY] ??= createLiveLiqCache();
  return g[CACHE_KEY];
}

type FetchLike = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

export type LiveLiqDeps = {
  fetchImpl?: FetchLike;
  now?: () => number;
  cache?: LiveLiqCache;
  /** Test/override: alt tier scale. Production fetches BTC OI when this is omitted. */
  btcOiUsd?: number;
  timeoutMs?: number;
};

type VenueName = "binance" | "okx" | "bitget" | "bybit";

export function chooseLiqSource<T>(input: {
  restored: T | null;
  live: T | null;
  bundled: { raw: unknown } | null;
}): { kind: "snapshot"; snapshot: T } | { kind: "bundled"; raw: unknown } | { kind: "none" } {
  if (input.restored) return { kind: "snapshot", snapshot: input.restored };
  if (input.live) return { kind: "snapshot", snapshot: input.live };
  if (input.bundled) return { kind: "bundled", raw: input.bundled.raw };
  return { kind: "none" };
}

export function liqPriceBarUrls(symbol: string): string[] {
  if (!isLiqSymbol(symbol)) return [];
  return BINANCE_LIQ_HOSTS.map((host) => `${host}/fapi/v1/klines?symbol=${symbol}&interval=1h&limit=${LIQ_LIVE_BARS}`);
}

function finite(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

function bar(time: number | null, open: number | null, high: number | null, low: number | null, close: number | null, volume: number | null): PriceBar | null {
  if (time == null || open == null || high == null || low == null || close == null) return null;
  if (!(open > 0) || !(high >= low) || !(close > 0) || !(low > 0)) return null;
  return { time, open, high, low, close, volume: volume != null && volume > 0 ? volume : 0 };
}

export function parseBinanceHourlyKlines(payload: unknown): PriceBar[] {
  if (!Array.isArray(payload)) return [];
  const bars: PriceBar[] = [];
  for (const row of payload) {
    if (!Array.isArray(row)) continue;
    const next = bar(finite(row[0]), finite(row[1]), finite(row[2]), finite(row[3]), finite(row[4]), finite(row[5]));
    if (next) bars.push(next);
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

export function parseOkxCandles(payload: unknown): PriceBar[] {
  if (!payload || typeof payload !== "object" || String((payload as { code?: unknown }).code ?? "0") !== "0") return [];
  const rows = (payload as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  const bars: PriceBar[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const next = bar(finite(row[0]), finite(row[1]), finite(row[2]), finite(row[3]), finite(row[4]), finite(row[6]));
    if (next) bars.push(next);
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

function parseBitgetCandles(payload: unknown): PriceBar[] {
  if (!payload || typeof payload !== "object") return [];
  const code = (payload as { code?: unknown }).code;
  if (code != null && String(code) !== "00000") return [];
  const rows = (payload as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  const bars: PriceBar[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const next = bar(finite(row[0]), finite(row[1]), finite(row[2]), finite(row[3]), finite(row[4]), finite(row[5]));
    if (next) bars.push(next);
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

export function parseBinanceOiUsd(payload: unknown): number | null {
  if (!Array.isArray(payload)) return null;
  let best: { ts: number; usd: number } | null = null;
  for (const row of payload) {
    if (!row || typeof row !== "object") continue;
    const usd = finite((row as { sumOpenInterestValue?: unknown }).sumOpenInterestValue);
    const ts = finite((row as { timestamp?: unknown }).timestamp) ?? 0;
    if (usd == null || !(usd > 0)) continue;
    if (!best || ts >= best.ts) best = { ts, usd };
  }
  return best ? best.usd : null;
}

export function parseOkxOiUsd(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const code = (payload as { code?: unknown }).code;
  if (code != null && String(code) !== "0") return null;
  const row = Array.isArray((payload as { data?: unknown }).data) ? (payload as { data: unknown[] }).data[0] : null;
  if (!row || typeof row !== "object") return null;
  const usd = finite((row as { oiUsd?: unknown }).oiUsd);
  return usd != null && usd > 0 ? usd : null;
}

export function parseBybitOiUsd(payload: unknown): number | null {
  const list = (payload as { result?: { list?: unknown } } | null)?.result?.list;
  const row = Array.isArray(list) ? list[0] : null;
  if (!row || typeof row !== "object") return null;
  const single = finite((row as { singleOpenInterestValue?: unknown }).singleOpenInterestValue);
  if (single != null && single > 0) return single;
  const twoSided = finite((row as { openInterestValue?: unknown }).openInterestValue);
  return twoSided != null && twoSided > 0 ? twoSided / 2 : null;
}

function positivePrice(value: unknown): number | null {
  const n = finite(value);
  return n != null && n > 0 ? n : null;
}

/** Binance premium index: `{ markPrice }` or a one-row array. */
export function parseBinancePremiumIndex(payload: unknown): number | null {
  const row = Array.isArray(payload) ? payload[0] : payload;
  if (!row || typeof row !== "object") return null;
  return positivePrice((row as { markPrice?: unknown }).markPrice);
}

export function parseOkxMarkPrice(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const code = (payload as { code?: unknown }).code;
  if (code != null && String(code) !== "0") return null;
  const row = Array.isArray((payload as { data?: unknown }).data) ? (payload as { data: unknown[] }).data[0] : null;
  if (!row || typeof row !== "object") return null;
  return positivePrice((row as { markPx?: unknown }).markPx);
}

export function parseBybitMarkPrice(payload: unknown): number | null {
  const list = (payload as { result?: { list?: unknown } } | null)?.result?.list;
  const row = Array.isArray(list) ? list[0] : null;
  if (!row || typeof row !== "object") return null;
  return positivePrice((row as { markPrice?: unknown }).markPrice);
}

export function parseBitgetMarkPrice(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const code = (payload as { code?: unknown }).code;
  if (code != null && String(code) !== "00000") return null;
  const data = (payload as { data?: unknown }).data;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  return positivePrice((row as { markPrice?: unknown }).markPrice);
}

/**
 * Prefer a live mark. Reject a ticker more than 15% from the latest bar close so a bad
 * payload cannot drag the heatmap to a nonsense price. A missing ticker keeps the bar close.
 */
export function acceptLiveMark(ticker: number | null, barClose: number): number {
  const close = Number.isFinite(barClose) && barClose > 0 ? barClose : null;
  const tick = ticker != null && Number.isFinite(ticker) && ticker > 0 ? ticker : null;
  if (tick == null) return close ?? barClose;
  if (close == null) return tick;
  if (Math.abs(tick - close) / close > MARK_BAR_GAP) return close;
  return tick;
}

/** Bitget `size` is base-coin open interest. USD = size × mark. */
export function parseBitgetOiUsd(payload: unknown, mark: number): number | null {
  if (!(mark > 0) || !payload || typeof payload !== "object") return null;
  const code = (payload as { code?: unknown }).code;
  if (code != null && String(code) !== "00000") return null;
  const list = (payload as { data?: { openInterestList?: unknown } }).data?.openInterestList;
  const row = Array.isArray(list) ? list[0] : null;
  if (!row || typeof row !== "object") return null;
  const size = finite((row as { size?: unknown }).size);
  if (size == null || !(size > 0)) return null;
  return size * mark;
}

async function readJson(fetchImpl: FetchLike, url: string, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
    const text = await response.text();
    if (!text) return { status: response.status, body: null };
    try {
      return { status: response.status, body: JSON.parse(text) as unknown };
    } catch {
      return { status: response.status, body: null };
    }
  } catch {
    return { status: 0, body: null };
  }
}

function unlisted(status: number, body: unknown): boolean {
  if (body && typeof body === "object" && String((body as { code?: unknown }).code) === "51001") return true;
  if (status === 400 && body && typeof body === "object" && String((body as { code?: unknown; msg?: unknown }).msg ?? "").includes("-1121")) return true;
  if (status === 400 && body && typeof body === "object" && (body as { code?: unknown }).code === -1121) return true;
  return false;
}

async function firstBinance(fetchImpl: FetchLike, path: string, timeoutMs: number): Promise<unknown | null> {
  for (const host of BINANCE_LIQ_HOSTS) {
    const res = await readJson(fetchImpl, `${host}${path}`, timeoutMs);
    if (res.status === 200 && res.body != null) return res.body;
    if (unlisted(res.status, res.body)) return null;
  }
  return null;
}

async function loadBars(symbol: string, fetchImpl: FetchLike, timeoutMs: number): Promise<PriceBar[]> {
  const binance = await firstBinance(fetchImpl, `/fapi/v1/klines?symbol=${symbol}&interval=1h&limit=${LIQ_LIVE_BARS}`, timeoutMs);
  const fromBinance = parseBinanceHourlyKlines(binance);
  if (fromBinance.length >= 60) return fromBinance;
  const inst = toOkxSwapInstId(symbol);
  const okx = await readJson(fetchImpl, `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(inst)}&bar=1H&limit=${LIQ_LIVE_BARS}`, timeoutMs);
  const fromOkx = okx.status === 200 ? parseOkxCandles(okx.body) : [];
  if (fromOkx.length >= 60) return fromOkx;
  const bitget = await readJson(fetchImpl, `https://api.bitget.com/api/v2/mix/market/candles?symbol=${symbol}&granularity=1H&limit=${LIQ_LIVE_BARS}&productType=USDT-FUTURES`, timeoutMs);
  const fromBitget = bitget.status === 200 ? parseBitgetCandles(bitget.body) : [];
  return fromBitget.length >= 60 ? fromBitget : [];
}

async function loadVenueOi(symbol: string, fetchImpl: FetchLike, timeoutMs: number, mark: number | null): Promise<Record<VenueName, number | null>> {
  const inst = toOkxSwapInstId(symbol);
  const [binance, okx, bitget, bybit] = await Promise.all([
    firstBinance(fetchImpl, `/futures/data/openInterestHist?symbol=${symbol}&period=5m&limit=2`, timeoutMs),
    readJson(fetchImpl, `https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${encodeURIComponent(inst)}`, timeoutMs),
    readJson(fetchImpl, `https://api.bitget.com/api/v2/mix/market/open-interest?symbol=${symbol}&productType=USDT-FUTURES`, timeoutMs),
    readJson(fetchImpl, `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${symbol}`, timeoutMs),
  ]);
  return {
    binance: parseBinanceOiUsd(binance),
    okx: okx.status === 200 ? parseOkxOiUsd(okx.body) : null,
    bitget: mark != null && bitget.status === 200 ? parseBitgetOiUsd(bitget.body, mark) : null,
    bybit: bybit.status === 200 ? parseBybitOiUsd(bybit.body) : null,
  };
}

function oiMap(usd: Record<VenueName, number | null>, now: number): Record<string, OiPoint[]> {
  const out: Record<string, OiPoint[]> = {};
  const venues: VenueName[] = ["binance", "okx", "bitget", "bybit"];
  for (const venue of venues) {
    const value = usd[venue];
    out[venue] = value != null && value > 0 ? [{ ts: now, oiUsd: value }] : [];
  }
  return out;
}

export async function fetchLiveMark(symbol: string, fetchImpl: FetchLike, timeoutMs: number): Promise<number | null> {
  if (!isLiqSymbol(symbol)) return null;
  const premium = await firstBinance(fetchImpl, `/fapi/v1/premiumIndex?symbol=${symbol}`, timeoutMs);
  const fromBinance = parseBinancePremiumIndex(premium);
  if (fromBinance) return fromBinance;
  const inst = toOkxSwapInstId(symbol);
  const okx = await readJson(fetchImpl, `https://www.okx.com/api/v5/public/mark-price?instId=${encodeURIComponent(inst)}`, timeoutMs);
  if (okx.status === 200) {
    const px = parseOkxMarkPrice(okx.body);
    if (px) return px;
  }
  const bybit = await readJson(fetchImpl, `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${symbol}`, timeoutMs);
  if (bybit.status === 200) {
    const px = parseBybitMarkPrice(bybit.body);
    if (px) return px;
  }
  const bitget = await readJson(fetchImpl, `https://api.bitget.com/api/v2/mix/market/ticker?symbol=${symbol}&productType=USDT-FUTURES`, timeoutMs);
  if (bitget.status === 200) {
    const px = parseBitgetMarkPrice(bitget.body);
    if (px) return px;
  }
  return null;
}

async function computeUncached(symbol: string, deps: LiveLiqDeps, now: number): Promise<LiqHeatmapSnapshot | null> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? LIQ_LIVE_FETCH_MS;
  const needBtc = !symbol.startsWith("BTC") && !(deps.btcOiUsd != null && deps.btcOiUsd > 0);
  // Bitget BTC OI is base-coin and needs a BTC mark we don't have here; binance/okx/bybit are already USD.
  const [bars, ticker, btcUsd] = await Promise.all([
    loadBars(symbol, fetchImpl, timeoutMs),
    fetchLiveMark(symbol, fetchImpl, timeoutMs),
    needBtc ? loadVenueOi("BTCUSDT", fetchImpl, timeoutMs, null) : Promise.resolve(null),
  ]);
  if (bars.length < 60) return null;
  const mark = acceptLiveMark(ticker, bars[bars.length - 1].close);
  const usd = await loadVenueOi(symbol, fetchImpl, timeoutMs, mark);
  const oi = oiMap(usd, now);
  if (!Object.values(oi).some((points) => points.length > 0)) return null;
  const result = computeReplayLiq({
    symbol,
    cutoff: now,
    bars,
    oi,
    barMs: 3_600_000,
    markPrice: mark,
    ...(deps.btcOiUsd != null && deps.btcOiUsd > 0 ? { btcOiUsd: deps.btcOiUsd } : {}),
    ...(btcUsd ? { btcOi: oiMap(btcUsd, now) } : {}),
  });
  if (!result.ok) return null;
  // The sanitizer reads venues_failed; H2 records unreachable venues separately. Keep only our venue names.
  const venues: VenueName[] = ["binance", "okx", "bitget", "bybit"];
  const venuesFailed = venues.filter((venue) => !(usd[venue] != null && usd[venue] > 0));
  return { ...result.snapshot, venuesFailed };
}

export async function computeLiveLiqSnapshot(symbol: string, deps: LiveLiqDeps = {}): Promise<LiqHeatmapSnapshot | null> {
  if (!isLiqSymbol(symbol)) return null;
  const cache = deps.cache ?? sharedLiveLiqCache();
  const now = (deps.now ?? (() => Date.now()))();
  const hit = cache.values.get(symbol);
  if (hit && now - hit.at < LIQ_LIVE_TTL_MS) {
    if (now - hit.markAt < LIQ_MARK_TTL_MS) return hit.snapshot;
    const fetchImpl = deps.fetchImpl ?? fetch;
    const timeoutMs = deps.timeoutMs ?? LIQ_LIVE_FETCH_MS;
    const ticker = await fetchLiveMark(symbol, fetchImpl, timeoutMs);
    hit.markAt = now;
    if (ticker != null && ticker > 0 && ticker !== hit.snapshot.markPrice) {
      hit.snapshot = { ...hit.snapshot, mid: ticker, markPrice: ticker };
    }
    return hit.snapshot;
  }
  const pending = cache.inflight.get(symbol);
  if (pending) return pending;
  const run = computeUncached(symbol, deps, now).then((snapshot) => {
    if (snapshot) {
      cache.values.delete(symbol);
      cache.values.set(symbol, { at: now, markAt: now, snapshot });
      while (cache.values.size > LIQ_LIVE_MAX_CACHED) {
        const oldest = cache.values.keys().next().value;
        if (oldest == null) break;
        cache.values.delete(oldest);
      }
    }
    return snapshot;
  }).finally(() => {
    cache.inflight.delete(symbol);
  });
  cache.inflight.set(symbol, run);
  return run;
}
