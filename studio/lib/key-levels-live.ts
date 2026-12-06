/**
 * Assemble key levels from public exchange data. No CoinGlass calls.
 * Binance futures (fapi) is often HTTP 451 from Vercel fra1; try it, then www.binance.com.
 * Books, OI history, and the options summary are cached together so a one-minute poll is cheap.
 * Depth: Binance futures limit 1000 (no coarser public book), spot limit 5000,
 * OKX books-full sz 5000 (falls back to books sz 400), Bitfinex aggregated P2 len 250
 * (falls back to 100). Hyperliquid is requested at nSigFigs 4, then 3, then 2.
 * A coarser level is kept only outside the finer span: 4 and 3 alone stay inside
 * about 5% of BTC (20 levels), and 2 fills the rest of ±10%.
 * Coinbase level 2 is the full aggregated book.
 */
import { fetchLiveMark } from "./liq-live.ts";
import {
  KEY_LEVELS_CACHE_MS,
  KEY_LEVELS_METHOD,
  computeLiquidationClusters,
  keyLevelBase,
  maxPainFromLots,
  parseBinanceOptionLots,
  parseBybitOptionLots,
  parseDeribitOptionLots,
  parseKeyLevelsSnapshot,
  parseOkxOptionLots,
  parseKeyLevelsSymbol,
  selectOrderWalls,
  type ClusterBar,
  type OptionLot,
  type KeyLevelsSnapshot,
  type OrderWallLevel,
  type WallBook,
  type WallMarket,
  type WallVenue,
} from "./key-levels.ts";
import { isOptionsCurrency, type OptionsCurrency } from "./options-oi.ts";
import { toOkxSpotInstId, toOkxSwapInstId } from "./market-venues.ts";

export const KEY_LEVELS_FETCH_MS = 2_500;
export const OKX_BOOK_FULL_LIMIT = 5000;
export const BITFINEX_BOOK_PRECISION = "P2";
export const BITFINEX_BOOK_LEN = 250;
/** Finest first. 2 is only the outer ring past the 4 and 3 books. */
export const HYPERLIQUID_NSIG_FIGS = [4, 3, 2] as const;
const HOUR = 3_600_000;
const BARS = 30;
const BINANCE_FAPI_HOSTS = ["https://fapi.binance.com", "https://www.binance.com"] as const;
const BINANCE_SPOT_HOSTS = ["https://api.binance.com", "https://www.binance.com"] as const;

type FetchLike = (
  input: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string>; method?: string; body?: string; redirect?: "manual" },
) => Promise<Response>;

export type KeyLevelsCache = Map<string, { at: number; snapshot: KeyLevelsSnapshot }>;

type Store = { values: KeyLevelsCache; inflight: Map<string, Promise<KeyLevelsSnapshot | null>> };

const CACHE_KEY = Symbol.for("tradinghub.keyLevels.cache");
type GlobalWithCache = typeof globalThis & { [CACHE_KEY]?: Store };

function sharedStore(): Store {
  const g = globalThis as GlobalWithCache;
  g[CACHE_KEY] ??= { values: new Map(), inflight: new Map() };
  return g[CACHE_KEY];
}

export type KeyLevelsDeps = {
  fetchImpl?: FetchLike;
  now?: () => number;
  cache?: KeyLevelsCache;
  timeoutMs?: number;
};

function finite(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(n) ? n : null;
}

async function readJson(fetchImpl: FetchLike, url: string, timeoutMs: number, init?: { method?: string; body?: string; redirect?: "manual" }): Promise<{ status: number; body: unknown }> {
  try {
    const response = await fetchImpl(url, {
      method: init?.method,
      body: init?.body,
      redirect: init?.redirect,
      headers: { accept: "application/json", ...(init?.body ? { "content-type": "application/json" } : {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status >= 300 && response.status < 400) return { status: response.status, body: null };
    const text = await response.text();
    if (!text || text.length > 3_000_000) return { status: response.status, body: null };
    try {
      return { status: response.status, body: JSON.parse(text) as unknown };
    } catch {
      return { status: response.status, body: null };
    }
  } catch {
    return { status: 0, body: null };
  }
}

async function firstHost(fetchImpl: FetchLike, hosts: readonly string[], path: string, timeoutMs: number): Promise<unknown | null> {
  for (const host of hosts) {
    const res = await readJson(fetchImpl, `${host}${path}`, timeoutMs);
    if (res.status === 200 && res.body != null) return res.body;
    if (res.status === 400) return null;
  }
  return null;
}

function klineBar(time: number | null, open: number | null, high: number | null, low: number | null, close: number | null, quoteVol: number | null): ClusterBar | null {
  if (time == null || open == null || high == null || low == null || close == null) return null;
  if (!(open > 0) || !(high >= low) || !(close > 0) || !(low > 0)) return null;
  return { time, open, high, low, close, quoteVol: quoteVol != null && quoteVol > 0 ? quoteVol : 0, oiUsd: null };
}

export function parseBinanceClusterKlines(payload: unknown): ClusterBar[] {
  if (!Array.isArray(payload)) return [];
  const bars: ClusterBar[] = [];
  for (const row of payload) {
    if (!Array.isArray(row)) continue;
    const next = klineBar(finite(row[0]), finite(row[1]), finite(row[2]), finite(row[3]), finite(row[4]), finite(row[7]));
    if (next) bars.push(next);
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

export function parseOkxClusterCandles(payload: unknown): ClusterBar[] {
  if (!payload || typeof payload !== "object" || String((payload as { code?: unknown }).code ?? "0") !== "0") return [];
  const rows = (payload as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  const bars: ClusterBar[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const quote = finite(row[7]) ?? finite(row[6]);
    const next = klineBar(finite(row[0]), finite(row[1]), finite(row[2]), finite(row[3]), finite(row[4]), quote);
    if (next) bars.push(next);
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

export function parseBinanceOiHist(payload: unknown): { time: number; oiUsd: number }[] {
  if (!Array.isArray(payload)) return [];
  const out: { time: number; oiUsd: number }[] = [];
  for (const row of payload) {
    if (!row || typeof row !== "object") continue;
    const time = finite((row as { timestamp?: unknown }).timestamp);
    const oiUsd = finite((row as { sumOpenInterestValue?: unknown }).sumOpenInterestValue);
    if (time == null || oiUsd == null || !(oiUsd > 0)) continue;
    out.push({ time, oiUsd });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

export function parseOkxOiHist(payload: unknown): { time: number; oiUsd: number }[] {
  if (!payload || typeof payload !== "object" || String((payload as { code?: unknown }).code ?? "0") !== "0") return [];
  const rows = (payload as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  const out: { time: number; oiUsd: number }[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const time = finite(row[0]);
    const oiUsd = finite(row[3]) ?? finite(row[1]);
    if (time == null || oiUsd == null || !(oiUsd > 0)) continue;
    out.push({ time, oiUsd });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

function attachOi(bars: ClusterBar[], oi: readonly { time: number; oiUsd: number }[]): ClusterBar[] {
  const byHour = new Map<number, number>();
  for (const point of oi) byHour.set(Math.floor(point.time / HOUR), point.oiUsd);
  return bars.map((bar) => ({ ...bar, oiUsd: byHour.get(Math.floor(bar.time / HOUR)) ?? null }));
}

export function binanceFuturesDepthPath(symbol: string): string {
  return `/fapi/v1/depth?symbol=${symbol}&limit=1000`;
}

export function binanceSpotDepthPath(symbol: string): string {
  return `/api/v3/depth?symbol=${symbol}&limit=5000`;
}

export function okxFullBookUrl(instId: string): string {
  return `https://www.okx.com/api/v5/market/books-full?instId=${encodeURIComponent(instId)}&sz=${OKX_BOOK_FULL_LIMIT}`;
}

function okxShallowBookUrl(instId: string): string {
  return `https://www.okx.com/api/v5/market/books?instId=${encodeURIComponent(instId)}&sz=400`;
}

export function bitfinexBookUrl(base: string, len = BITFINEX_BOOK_LEN): string {
  return `https://api-pub.bitfinex.com/v2/book/t${base}USD/${BITFINEX_BOOK_PRECISION}?len=${len}`;
}

export function hyperliquidBookBodies(base: string): string[] {
  return HYPERLIQUID_NSIG_FIGS.map((nSigFigs) => JSON.stringify({ type: "l2Book", coin: base, nSigFigs }));
}

type DepthBook = { bids: { price: number; size: number }[]; asks: { price: number; size: number }[] };

/**
 * Finest book wins. A level from a coarser book is added only when its price sits
 * outside the span already covered, so the same liquidity is not counted twice.
 */
export function mergeDepthBooks(books: readonly (DepthBook | null | undefined)[]): DepthBook | null {
  const bids: { price: number; size: number }[] = [];
  const asks: { price: number; size: number }[] = [];
  let bidLo = Number.POSITIVE_INFINITY;
  let bidHi = Number.NEGATIVE_INFINITY;
  let askLo = Number.POSITIVE_INFINITY;
  let askHi = Number.NEGATIVE_INFINITY;
  let any = false;
  const take = (
    levels: readonly { price: number; size: number }[],
    kept: { price: number; size: number }[],
    span: { lo: number; hi: number },
  ) => {
    for (const level of levels) {
      if (kept.length > 0 && level.price >= span.lo && level.price <= span.hi) continue;
      kept.push(level);
      span.lo = Math.min(span.lo, level.price);
      span.hi = Math.max(span.hi, level.price);
    }
  };
  for (const book of books) {
    if (!book) continue;
    any = true;
    const bidSpan = { lo: bidLo, hi: bidHi };
    const askSpan = { lo: askLo, hi: askHi };
    take(book.bids, bids, bidSpan);
    take(book.asks, asks, askSpan);
    bidLo = bidSpan.lo;
    bidHi = bidSpan.hi;
    askLo = askSpan.lo;
    askHi = askSpan.hi;
  }
  return any ? { bids, asks } : null;
}

function pairLevels(rows: unknown, multiplier = 1): { price: number; size: number }[] {
  if (!Array.isArray(rows)) return [];
  const out: { price: number; size: number }[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const price = finite(row[0]);
    const size = finite(row[1]);
    if (price == null || size == null || !(price > 0) || !(size > 0)) continue;
    out.push({ price, size: size * multiplier });
  }
  return out;
}

function bookFromPairs(bids: unknown, asks: unknown): DepthBook | null {
  if (!Array.isArray(bids) && !Array.isArray(asks)) return null;
  return { bids: pairLevels(bids), asks: pairLevels(asks) };
}

export function parseBinanceDepthBook(payload: unknown): DepthBook | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  return bookFromPairs((payload as { bids?: unknown }).bids, (payload as { asks?: unknown }).asks);
}

export function parseCoinbaseDepthBook(payload: unknown): DepthBook | null {
  return parseBinanceDepthBook(payload);
}

export function parseOkxDepthBook(payload: unknown): DepthBook | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const code = (payload as { code?: unknown }).code;
  if (code != null && String(code) !== "0") return null;
  const row = Array.isArray((payload as { data?: unknown }).data) ? (payload as { data: { bids?: unknown; asks?: unknown }[] }).data[0] : null;
  if (!row) return null;
  return bookFromPairs(row.bids, row.asks);
}

function readCtVal(payload: unknown): number | null {
  if (!payload || typeof payload !== "object" || String((payload as { code?: unknown }).code ?? "0") !== "0") return null;
  const row = Array.isArray((payload as { data?: unknown }).data) ? (payload as { data: { ctVal?: unknown }[] }).data[0] : null;
  const ctVal = finite(row?.ctVal);
  return ctVal != null && ctVal > 0 ? ctVal : null;
}

export function parseBitfinexDepthBook(payload: unknown): DepthBook | null {
  if (!Array.isArray(payload)) return null;
  const bids: { price: number; size: number }[] = [];
  const asks: { price: number; size: number }[] = [];
  for (const row of payload) {
    if (!Array.isArray(row)) continue;
    const price = finite(row[0]);
    const amount = finite(row[2]);
    if (price == null || amount == null || !(price > 0) || amount === 0) continue;
    (amount > 0 ? bids : asks).push({ price, size: Math.abs(amount) });
  }
  return { bids, asks };
}

export function parseHyperliquidDepthBook(payload: unknown): DepthBook | null {
  const levels = payload && typeof payload === "object" ? (payload as { levels?: unknown }).levels : null;
  if (!Array.isArray(levels) || levels.length < 2) return null;
  const side = (rows: unknown) => {
    if (!Array.isArray(rows)) return [];
    const out: { price: number; size: number }[] = [];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const price = finite((row as { px?: unknown }).px);
      const size = finite((row as { sz?: unknown }).sz);
      if (price == null || size == null || !(price > 0) || !(size > 0)) continue;
      out.push({ price, size });
    }
    return out;
  };
  return { bids: side(levels[0]), asks: side(levels[1]) };
}

async function loadOkxBook(fetchImpl: FetchLike, instId: string, timeoutMs: number): Promise<DepthBook | null> {
  const full = await readJson(fetchImpl, okxFullBookUrl(instId), timeoutMs);
  const parsed = full.status === 200 ? parseOkxDepthBook(full.body) : null;
  if (parsed && parsed.bids.length + parsed.asks.length > 0) return parsed;
  const shallow = await readJson(fetchImpl, okxShallowBookUrl(instId), timeoutMs);
  return shallow.status === 200 ? parseOkxDepthBook(shallow.body) : null;
}

async function loadOptionLots(currency: OptionsCurrency, fetchImpl: FetchLike, timeoutMs: number): Promise<{ lots: OptionLot[]; failed: string[] }> {
  const [deribit, okx, bybit] = await Promise.all([
    readJson(fetchImpl, `https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${currency}&kind=option`, timeoutMs, { redirect: "manual" }),
    readJson(fetchImpl, `https://www.okx.com/api/v5/public/open-interest?instType=OPTION&uly=${currency}-USD`, timeoutMs),
    readJson(fetchImpl, `https://api.bybit.com/v5/market/tickers?category=option&baseCoin=${currency}`, timeoutMs),
  ]);
  const lots: OptionLot[] = [];
  const failed: string[] = [];
  if (deribit.status === 200) lots.push(...parseDeribitOptionLots(deribit.body, currency));
  else failed.push("deribit");
  if (okx.status === 200) lots.push(...parseOkxOptionLots(okx.body, currency));
  else failed.push("okx-options");
  if (bybit.status === 200) {
    const parsed = parseBybitOptionLots(bybit.body, currency);
    if (parsed.length) lots.push(...parsed);
    else failed.push("bybit-options");
  } else failed.push("bybit-options");
  return { lots, failed };
}

async function withBinanceOptions(currency: OptionsCurrency, lots: OptionLot[], fetchImpl: FetchLike, timeoutMs: number, now: number, failed: string[]): Promise<OptionLot[]> {
  const draft = maxPainFromLots(lots, new Date(now), currency);
  if (!draft) {
    failed.push("binance-options");
    return lots;
  }
  const expiration = draft.expiry.slice(2).replaceAll("-", "");
  const binance = await readJson(fetchImpl, `https://www.binance.com/eapi/v1/openInterest?underlyingAsset=${currency}USDT&expiration=${expiration}`, timeoutMs);
  const parsed = binance.status === 200 ? parseBinanceOptionLots(binance.body, currency) : [];
  if (!parsed.length) failed.push("binance-options");
  return parsed.length ? [...lots, ...parsed] : lots;
}

async function loadHyperliquidBook(fetchImpl: FetchLike, base: string, timeoutMs: number): Promise<DepthBook | null> {
  const responses = await Promise.all(hyperliquidBookBodies(base).map((body) => (
    readJson(fetchImpl, "https://api.hyperliquid.xyz/info", timeoutMs, { method: "POST", body })
  )));
  return mergeDepthBooks(responses.map((response) => (response.status === 200 ? parseHyperliquidDepthBook(response.body) : null)));
}

async function loadBitfinexBook(fetchImpl: FetchLike, base: string, timeoutMs: number): Promise<DepthBook | null> {
  const primary = await readJson(fetchImpl, bitfinexBookUrl(base), timeoutMs);
  const parsed = primary.status === 200 ? parseBitfinexDepthBook(primary.body) : null;
  if (parsed && parsed.bids.length + parsed.asks.length > 0) return parsed;
  const fallback = await readJson(fetchImpl, bitfinexBookUrl(base, 100), timeoutMs);
  return fallback.status === 200 ? parseBitfinexDepthBook(fallback.body) : null;
}

function pushBook(
  books: WallBook[],
  failed: string[],
  venue: WallVenue,
  market: WallMarket,
  parsed: { bids: { price: number; size: number }[]; asks: { price: number; size: number }[] } | null,
  failName: string,
  contractSize?: number,
) {
  if (!parsed) {
    failed.push(failName);
    return;
  }
  books.push({ venue, market, bids: parsed.bids, asks: parsed.asks, ...(contractSize != null ? { contractSize } : {}) });
}

async function loadUncached(symbol: string, deps: KeyLevelsDeps, now: number): Promise<KeyLevelsSnapshot | null> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? KEY_LEVELS_FETCH_MS;
  const base = keyLevelBase(symbol);
  const swap = toOkxSwapInstId(symbol);
  const spot = toOkxSpotInstId(symbol);
  const currency = isOptionsCurrency(base) ? base : null;

  const [
    ticker,
    binanceKlines,
    binanceOi,
    okxCandles,
    okxOi,
    binanceFuturesDepth,
    binanceSpotDepth,
    okxSwapBook,
    okxSpotBook,
    okxSpec,
    coinbaseBook,
    bitfinexBookRaw,
    hyperliquidRaw,
    optionBook,
  ] = await Promise.all([
    fetchLiveMark(symbol, fetchImpl, timeoutMs),
    firstHost(fetchImpl, BINANCE_FAPI_HOSTS, `/fapi/v1/klines?symbol=${symbol}&interval=1h&limit=${BARS}`, timeoutMs),
    firstHost(fetchImpl, BINANCE_FAPI_HOSTS, `/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=${BARS}`, timeoutMs),
    readJson(fetchImpl, `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(swap)}&bar=1H&limit=${BARS}`, timeoutMs),
    readJson(fetchImpl, `https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-history?instId=${encodeURIComponent(swap)}&period=1H`, timeoutMs),
    firstHost(fetchImpl, BINANCE_FAPI_HOSTS, binanceFuturesDepthPath(symbol), timeoutMs),
    firstHost(fetchImpl, BINANCE_SPOT_HOSTS, binanceSpotDepthPath(symbol), timeoutMs),
    loadOkxBook(fetchImpl, swap, timeoutMs),
    loadOkxBook(fetchImpl, spot, timeoutMs),
    readJson(fetchImpl, `https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${encodeURIComponent(swap)}`, timeoutMs),
    readJson(fetchImpl, `https://api.exchange.coinbase.com/products/${encodeURIComponent(`${base}-USD`)}/book?level=2`, timeoutMs),
    loadBitfinexBook(fetchImpl, base, timeoutMs),
    loadHyperliquidBook(fetchImpl, base, timeoutMs),
    currency ? loadOptionLots(currency, fetchImpl, timeoutMs) : Promise.resolve(null),
  ]);

  const binanceBars = attachOi(parseBinanceClusterKlines(binanceKlines), parseBinanceOiHist(binanceOi));
  const okxBars = okxCandles.status === 200 ? attachOi(parseOkxClusterCandles(okxCandles.body), parseOkxOiHist(okxOi.body)) : [];
  const barClose = binanceBars.at(-1)?.close ?? okxBars.at(-1)?.close ?? Number.NaN;
  const markPrice = ticker != null && ticker > 0 ? ticker : barClose;
  if (!(markPrice > 0)) return null;

  const series = [binanceBars, okxBars].filter((rows) => rows.some((bar) => bar.oiUsd != null));
  const clusters = computeLiquidationClusters({ mark: markPrice, asOf: now, series });

  const books: WallBook[] = [];
  const venuesFailed: string[] = [];
  pushBook(books, venuesFailed, "binance", "futures", parseBinanceDepthBook(binanceFuturesDepth), "binance-futures");
  pushBook(books, venuesFailed, "binance", "spot", parseBinanceDepthBook(binanceSpotDepth), "binance-spot");
  const ctVal = okxSpec.status === 200 ? readCtVal(okxSpec.body) : null;
  if (ctVal == null) venuesFailed.push("okx-futures");
  else pushBook(books, venuesFailed, "okx", "futures", okxSwapBook, "okx-futures", ctVal);
  pushBook(books, venuesFailed, "okx", "spot", okxSpotBook, "okx-spot");
  const coinbase = coinbaseBook.status === 200 ? parseCoinbaseDepthBook(coinbaseBook.body) : null;
  pushBook(books, venuesFailed, "coinbase", "spot", coinbase, "coinbase");
  pushBook(books, venuesFailed, "bitfinex", "spot", bitfinexBookRaw, "bitfinex");
  pushBook(books, venuesFailed, "hyperliquid", "futures", hyperliquidRaw, "hyperliquid");

  let maxPain: KeyLevelsSnapshot["maxPain"] = null;
  if (currency && optionBook) {
    const lots = await withBinanceOptions(currency, optionBook.lots, fetchImpl, timeoutMs, now, optionBook.failed);
    venuesFailed.push(...optionBook.failed);
    maxPain = maxPainFromLots(lots, new Date(now), currency);
    if (maxPain && markPrice > 0) maxPain = { ...maxPain, openInterestUsd: maxPain.openInterest * markPrice };
  }

  if (!binanceBars.length) venuesFailed.push("binance-oi");
  if (!okxBars.length) venuesFailed.push("okx-oi");

  const walls: OrderWallLevel[] = selectOrderWalls(books, markPrice);
  const snapshot = parseKeyLevelsSnapshot({
    symbol,
    markPrice,
    asOf: new Date(now).toISOString(),
    clusters,
    maxPain,
    walls,
    venuesFailed,
    method: KEY_LEVELS_METHOD,
  });
  return snapshot;
}

export async function loadKeyLevels(symbol: string, deps: KeyLevelsDeps = {}): Promise<KeyLevelsSnapshot | null> {
  const parsed = parseKeyLevelsSymbol(symbol);
  if (!parsed) return null;
  const now = (deps.now ?? (() => Date.now()))();
  const cache = deps.cache ?? sharedStore().values;
  const inflight = deps.cache ? null : sharedStore().inflight;
  const hit = cache.get(parsed);
  if (hit && now - hit.at < KEY_LEVELS_CACHE_MS) return hit.snapshot;
  const pending = inflight?.get(parsed);
  if (pending) return pending;
  const run = loadUncached(parsed, deps, now).then((snapshot) => {
    if (snapshot) {
      cache.set(parsed, { at: now, snapshot });
      while (cache.size > 40) {
        const oldest = cache.keys().next().value;
        if (oldest == null) break;
        cache.delete(oldest);
      }
    }
    return snapshot;
  }).finally(() => {
    inflight?.delete(parsed);
  });
  inflight?.set(parsed, run);
  return run;
}
