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
 * Kraken spot Depth count=500, the public maximum. The Depth endpoint rejects
 * pair=XBT/USD; XBTUSD, ETHUSD, and SOLUSD are the accepted forms. On
 * 2026-12-06 11:40 UTC that book reached about −4.0%/+7.3% on BTC (short of
 * ±10%), −12.9%/+16.2% on ETH, and −23.3%/+24.1% on SOL.
 * Gate USDT perpetual order_book rejects limit above 300. interval=0 stays
 * near the touch (BTC about ±0.4%, ETH about ±0.5%, SOL about ±6.5% on that
 * pass). The smallest allowed interval whose 300 levels can span ±10% of the
 * contract mark is 50 for BTC (about ±33%), 0.5 for ETH (about ±10.7%), and
 * 0.05 for SOL (about ±25%). A coarser level is kept only outside the raw
 * span. quanto_multiplier converts contract size to coin, then to USD.
 * Bybit linear orderbook accepts limit 1–1000 and has no aggregation, so 1000
 * is the whole public book. A 1000-level BTC book on 2026-12-06 reached about
 * −0.55%/+0.69%. api.bybit.com and api.bytick.com both returned HTTP 403
 * (CloudFront) from this network. Those two hosts are tried in that order; if
 * neither returns a book, Bybit is skipped and recorded as bybit-futures.
 */
import { fetchLiveMark } from "./liq-live.ts";
import {
  KEY_LEVEL_WALL_BAND,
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
export const KRAKEN_BOOK_COUNT = 500;
export const GATE_BOOK_LIMIT = 300;
/** Fine enough to be a no-op at BTC's tick, coarse enough that 300 levels clear ±10%. */
export const GATE_BOOK_INTERVALS = ["0.01", "0.05", "0.1", "0.5", "1", "5", "10", "50", "100"] as const;
export const BYBIT_BOOK_LIMIT = 1000;
export const BYBIT_BOOK_LIMIT_FALLBACK = 500;
export const BYBIT_BOOK_HOSTS = ["https://api.bybit.com", "https://api.bytick.com"] as const;
const ORDER_BOOK_BASES = new Set(["BTC", "ETH", "SOL"]);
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

function klineBar(
  time: number | null,
  open: number | null,
  high: number | null,
  low: number | null,
  close: number | null,
  quoteVol: number | null,
  takerBuyQuote: number | null = null,
): ClusterBar | null {
  if (time == null || open == null || high == null || low == null || close == null) return null;
  if (!(open > 0) || !(high >= low) || !(close > 0) || !(low > 0)) return null;
  const vol = quoteVol != null && quoteVol > 0 ? quoteVol : 0;
  const ratio = vol > 0 && takerBuyQuote != null && takerBuyQuote >= 0 ? takerBuyQuote / vol : null;
  return { time, open, high, low, close, quoteVol: vol, oiUsd: null, takerBuyRatio: ratio };
}

export function parseBinanceClusterKlines(payload: unknown): ClusterBar[] {
  if (!Array.isArray(payload)) return [];
  const bars: ClusterBar[] = [];
  for (const row of payload) {
    if (!Array.isArray(row)) continue;
    const next = klineBar(finite(row[0]), finite(row[1]), finite(row[2]), finite(row[3]), finite(row[4]), finite(row[7]), finite(row[10]));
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

/** OKX taker-volume-contract rows are `[ts, sellVol, buyVol]` in contracts. The ratio is unit-free. */
export function parseOkxTakerVolume(payload: unknown): { time: number; ratio: number }[] {
  if (!payload || typeof payload !== "object" || String((payload as { code?: unknown }).code ?? "0") !== "0") return [];
  const rows = (payload as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  const out: { time: number; ratio: number }[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const time = finite(row[0]);
    const sell = finite(row[1]);
    const buy = finite(row[2]);
    if (time == null || sell == null || buy == null || sell < 0 || buy < 0 || sell + buy <= 0) continue;
    out.push({ time, ratio: buy / (buy + sell) });
  }
  return out;
}

export function attachTakerRatio(bars: ClusterBar[], ratios: readonly { time: number; ratio: number }[]): ClusterBar[] {
  const byHour = new Map<number, number>();
  for (const point of ratios) {
    if (Number.isFinite(point.ratio) && point.ratio >= 0 && point.ratio <= 1) byHour.set(Math.floor(point.time / HOUR), point.ratio);
  }
  return bars.map((bar) => {
    const ratio = byHour.get(Math.floor(bar.time / HOUR));
    return ratio == null ? bar : { ...bar, takerBuyRatio: ratio };
  });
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

function orderBookBase(symbol: string): string | null {
  const base = keyLevelBase(symbol);
  return ORDER_BOOK_BASES.has(base) ? base : null;
}

/** Kraken calls BTC XBT. Depth rejects XBT/USD; XBTUSD is the accepted pair. */
export function krakenSpotPair(symbol: string): string | null {
  const base = orderBookBase(symbol);
  if (base === "BTC") return "XBTUSD";
  if (base === "ETH") return "ETHUSD";
  if (base === "SOL") return "SOLUSD";
  return null;
}

export function krakenDepthUrl(symbol: string): string | null {
  const pair = krakenSpotPair(symbol);
  if (!pair) return null;
  return `https://api.kraken.com/0/public/Depth?pair=${pair}&count=${KRAKEN_BOOK_COUNT}`;
}

export function gateUsdtContract(symbol: string): string | null {
  const base = orderBookBase(symbol);
  return base ? `${base}_USDT` : null;
}

export function gateContractUrl(symbol: string): string | null {
  const contract = gateUsdtContract(symbol);
  if (!contract) return null;
  return `https://api.gateio.ws/api/v4/futures/usdt/contracts/${contract}`;
}

export function gateOrderBookUrl(symbol: string, interval: string): string | null {
  const contract = gateUsdtContract(symbol);
  if (!contract || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(interval)) return null;
  return `https://api.gateio.ws/api/v4/futures/usdt/order_book?contract=${contract}&limit=${GATE_BOOK_LIMIT}&interval=${interval}`;
}

/** Smallest allowed bucket whose `limit` levels can cover ±10% of mark. */
export function gateAggregationInterval(mark: number): string | null {
  if (!Number.isFinite(mark) || !(mark > 0)) return null;
  const need = (mark * KEY_LEVEL_WALL_BAND) / GATE_BOOK_LIMIT;
  for (const interval of GATE_BOOK_INTERVALS) {
    if (Number(interval) >= need) return interval;
  }
  return GATE_BOOK_INTERVALS[GATE_BOOK_INTERVALS.length - 1];
}

export function bybitLinearBookUrls(symbol: string, limit = BYBIT_BOOK_LIMIT): string[] {
  const base = orderBookBase(symbol);
  if (!base || (limit !== BYBIT_BOOK_LIMIT && limit !== BYBIT_BOOK_LIMIT_FALLBACK)) return [];
  const path = `/v5/market/orderbook?category=linear&symbol=${base}USDT&limit=${limit}`;
  return BYBIT_BOOK_HOSTS.map((host) => `${host}${path}`);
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

export function parseKrakenDepthBook(payload: unknown): DepthBook | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const errors = (payload as { error?: unknown }).error;
  if (Array.isArray(errors) && errors.length > 0) return null;
  const result = (payload as { result?: unknown }).result;
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  for (const value of Object.values(result as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const book = bookFromPairs((value as { bids?: unknown }).bids, (value as { asks?: unknown }).asks);
    if (book && book.bids.length + book.asks.length > 0) return book;
  }
  return null;
}

export function parseGateDepthBook(payload: unknown): DepthBook | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const bids = (payload as { bids?: unknown }).bids;
  const asks = (payload as { asks?: unknown }).asks;
  if (!Array.isArray(bids) && !Array.isArray(asks)) return null;
  const side = (rows: unknown) => {
    if (!Array.isArray(rows)) return [];
    const out: { price: number; size: number }[] = [];
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const price = finite((row as { p?: unknown }).p);
      const size = finite((row as { s?: unknown }).s);
      if (price == null || size == null || !(price > 0) || !(size > 0)) continue;
      out.push({ price, size });
    }
    return out;
  };
  const book = { bids: side(bids), asks: side(asks) };
  return book.bids.length + book.asks.length > 0 ? book : null;
}

export function parseGateQuantoMultiplier(payload: unknown): number | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const multiplier = finite((payload as { quanto_multiplier?: unknown }).quanto_multiplier);
  return multiplier != null && multiplier > 0 ? multiplier : null;
}

export function parseBybitDepthBook(payload: unknown): DepthBook | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const ret = (payload as { retCode?: unknown }).retCode;
  if (ret != null && Number(ret) !== 0) return null;
  const result = (payload as { result?: unknown }).result;
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  const book = bookFromPairs((result as { b?: unknown }).b, (result as { a?: unknown }).a);
  if (!book || book.bids.length + book.asks.length === 0) return null;
  return book;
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

async function loadKrakenBook(fetchImpl: FetchLike, symbol: string, timeoutMs: number): Promise<DepthBook | null> {
  const url = krakenDepthUrl(symbol);
  if (!url) return null;
  const res = await readJson(fetchImpl, url, timeoutMs);
  return res.status === 200 ? parseKrakenDepthBook(res.body) : null;
}

function bookMid(book: DepthBook | null): number | null {
  const bid = book?.bids[0]?.price;
  const ask = book?.asks[0]?.price;
  if (bid != null && ask != null) return (bid + ask) / 2;
  return bid ?? ask ?? null;
}

async function loadGateBook(fetchImpl: FetchLike, symbol: string, timeoutMs: number): Promise<{ book: DepthBook; contractSize: number } | null> {
  const specUrl = gateContractUrl(symbol);
  const rawUrl = gateOrderBookUrl(symbol, "0");
  if (!specUrl || !rawUrl) return null;
  const [specRes, fineRes] = await Promise.all([
    readJson(fetchImpl, specUrl, timeoutMs),
    readJson(fetchImpl, rawUrl, timeoutMs),
  ]);
  const quanto = specRes.status === 200 ? parseGateQuantoMultiplier(specRes.body) : null;
  if (quanto == null) return null;
  const fine = fineRes.status === 200 ? parseGateDepthBook(fineRes.body) : null;
  const mark = specRes.body && typeof specRes.body === "object" && !Array.isArray(specRes.body)
    ? finite((specRes.body as { mark_price?: unknown }).mark_price)
    : null;
  const interval = gateAggregationInterval(mark ?? bookMid(fine) ?? Number.NaN);
  const coarseUrl = interval ? gateOrderBookUrl(symbol, interval) : null;
  const coarseRes = coarseUrl ? await readJson(fetchImpl, coarseUrl, timeoutMs) : null;
  const coarse = coarseRes?.status === 200 ? parseGateDepthBook(coarseRes.body) : null;
  const book = mergeDepthBooks([fine, coarse]);
  return book ? { book, contractSize: quanto } : null;
}

function bybitLimitRejected(res: { status: number; body: unknown }): boolean {
  if (res.status === 400) return true;
  if (res.status !== 200 || !res.body || typeof res.body !== "object" || Array.isArray(res.body)) return false;
  const ret = (res.body as { retCode?: unknown }).retCode;
  if (ret == null) return false;
  const code = typeof ret === "number" ? ret : Number(ret);
  return Number.isFinite(code) && code !== 0;
}

async function loadBybitBook(fetchImpl: FetchLike, symbol: string, timeoutMs: number): Promise<DepthBook | null> {
  const primaryUrls = bybitLinearBookUrls(symbol, BYBIT_BOOK_LIMIT);
  const fallbackUrls = bybitLinearBookUrls(symbol, BYBIT_BOOK_LIMIT_FALLBACK);
  if (!primaryUrls.length) return null;
  for (let i = 0; i < primaryUrls.length; i += 1) {
    const primary = await readJson(fetchImpl, primaryUrls[i], timeoutMs);
    const book = primary.status === 200 ? parseBybitDepthBook(primary.body) : null;
    if (book) return book;
    if (!bybitLimitRejected(primary)) continue;
    const fallback = await readJson(fetchImpl, fallbackUrls[i], timeoutMs);
    const again = fallback.status === 200 ? parseBybitDepthBook(fallback.body) : null;
    if (again) return again;
  }
  return null;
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
  const krakenPair = krakenSpotPair(symbol);
  const gateContract = gateUsdtContract(symbol);
  const bybitSymbol = orderBookBase(symbol);

  const [
    ticker,
    binanceKlines,
    binanceOi,
    okxCandles,
    okxOi,
    okxTaker,
    binanceFuturesDepth,
    binanceSpotDepth,
    okxSwapBook,
    okxSpotBook,
    okxSpec,
    coinbaseBook,
    bitfinexBookRaw,
    hyperliquidRaw,
    krakenBook,
    gateBook,
    bybitBook,
    optionBook,
  ] = await Promise.all([
    fetchLiveMark(symbol, fetchImpl, timeoutMs),
    firstHost(fetchImpl, BINANCE_FAPI_HOSTS, `/fapi/v1/klines?symbol=${symbol}&interval=1h&limit=${BARS}`, timeoutMs),
    firstHost(fetchImpl, BINANCE_FAPI_HOSTS, `/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=${BARS}`, timeoutMs),
    readJson(fetchImpl, `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(swap)}&bar=1H&limit=${BARS}`, timeoutMs),
    readJson(fetchImpl, `https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-history?instId=${encodeURIComponent(swap)}&period=1H`, timeoutMs),
    readJson(fetchImpl, `https://www.okx.com/api/v5/rubik/stat/taker-volume-contract?instId=${encodeURIComponent(swap)}&period=1H`, timeoutMs),
    firstHost(fetchImpl, BINANCE_FAPI_HOSTS, binanceFuturesDepthPath(symbol), timeoutMs),
    firstHost(fetchImpl, BINANCE_SPOT_HOSTS, binanceSpotDepthPath(symbol), timeoutMs),
    loadOkxBook(fetchImpl, swap, timeoutMs),
    loadOkxBook(fetchImpl, spot, timeoutMs),
    readJson(fetchImpl, `https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${encodeURIComponent(swap)}`, timeoutMs),
    readJson(fetchImpl, `https://api.exchange.coinbase.com/products/${encodeURIComponent(`${base}-USD`)}/book?level=2`, timeoutMs),
    loadBitfinexBook(fetchImpl, base, timeoutMs),
    loadHyperliquidBook(fetchImpl, base, timeoutMs),
    krakenPair ? loadKrakenBook(fetchImpl, symbol, timeoutMs) : Promise.resolve(null),
    gateContract ? loadGateBook(fetchImpl, symbol, timeoutMs) : Promise.resolve(null),
    bybitSymbol ? loadBybitBook(fetchImpl, symbol, timeoutMs) : Promise.resolve(null),
    currency ? loadOptionLots(currency, fetchImpl, timeoutMs) : Promise.resolve(null),
  ]);

  const binanceBars = attachOi(parseBinanceClusterKlines(binanceKlines), parseBinanceOiHist(binanceOi));
  const okxParsed = okxCandles.status === 200 ? attachOi(parseOkxClusterCandles(okxCandles.body), parseOkxOiHist(okxOi.body)) : [];
  const okxBars = okxTaker.status === 200 ? attachTakerRatio(okxParsed, parseOkxTakerVolume(okxTaker.body)) : okxParsed;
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
  if (krakenPair) pushBook(books, venuesFailed, "kraken", "spot", krakenBook, "kraken");
  if (gateContract) {
    if (!gateBook) pushBook(books, venuesFailed, "gate", "futures", null, "gate-futures");
    else pushBook(books, venuesFailed, "gate", "futures", gateBook.book, "gate-futures", gateBook.contractSize);
  }
  if (bybitSymbol) pushBook(books, venuesFailed, "bybit", "futures", bybitBook, "bybit-futures");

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
