// Key levels (own model). Liquidation intensity is an estimate of positions opened
// over 24h, not an exchange-reported liquidation amount. H2 heatmap zones are a
// separate output and are not produced here.
import { sameLiqLevel } from "./mobile/liq-cluster-alerts.ts";
import { computeMaxPain, isOptionsCurrency, parseDeribitInstrument, type OptionsCurrency } from "./options-oi.ts";

export const KEY_LEVEL_WINDOW_MS = 24 * 60 * 60 * 1000;
export const KEY_LEVEL_BIN_PCT = 0.5;
/** 24h key-level map dense ladder. The 10x wing is about 9.5% from entry, outside this window. */
export const KEY_LEVEL_MAX_DISTANCE = 0.08;
/**
 * Raw bins are built out to this band so a side whose only material level sits
 * just past 8% is not erased when the mark ticks. The dense ladder stays at 8%.
 * A reserve level is displayed, and can be the key, only when that side has no
 * in-window cluster. 12% covers the 10x wing (~9.5%) without widening every chart.
 */
export const KEY_LEVEL_RESERVE_DISTANCE = 0.12;
/**
 * CoinGlass key-level ranges step from ±1% to ±8%. ±3% leaves out the PENGU
 * short that sits near 5.8% on every read so far. ±6% is the narrowest of those
 * steps that includes it, and on 13:16, 13:40, and 14:10 it did not move any
 * other reference side the wrong way. A bin still has to be half the peak.
 */
export const KEY_LEVEL_PROXIMITY = 0.06;
export const KEY_LEVEL_PROXIMITY_FLOOR = 0.5;
export const KEY_LEVEL_WALL_BAND = 0.1;
/** Sum resting size across ticks this close before ranking a wall. */
export const KEY_LEVEL_WALL_BUCKET_PCT = 0.1;
export const KEY_LEVEL_WALLS_PER_SIDE = 2;
/**
 * Chart lines, the studio ladder, and break-log snapshots share this cap.
 * 0.5% bins inside ±8% are at most 32 levels. 60 bounds the payload if the bin
 * width changes. When the cap binds, levels farthest from the mark are dropped.
 * A level is displayed only when its intensity is positive, it is on the correct
 * side of the mark, and it is within KEY_LEVEL_MAX_DISTANCE (8%), except that if
 * a side would be empty the strongest cluster within KEY_LEVEL_RESERVE_DISTANCE
 * (12%) is kept.
 */
export const LIQ_DISPLAY_LEVEL_CAP = 60;
/** Hostile or oversized key-levels arrays are cut here, then the display selector caps them at 60. */
export const LIQ_DISPLAY_PARSE_CAP = 200;
export const KEY_LEVEL_MAINT_MARGIN = 0.005;
export const KEY_LEVEL_LEVERAGE_TIERS: readonly { lev: number; weight: number }[] = [
  { lev: 10, weight: 0.3 },
  { lev: 25, weight: 0.3 },
  { lev: 50, weight: 0.25 },
  { lev: 100, weight: 0.15 },
];
export const KEY_LEVELS_POLL_MS = 60_000;
/** Short enough that the minute job cannot store a mark from the previous minute. */
export const KEY_LEVELS_CACHE_MS = 15_000;
export const KEY_LEVELS_STORAGE_KEY = "th-key-levels";
const MAX_INSTRUMENT_OI = 1e7;
const SETTLEMENT_HOUR_UTC = 8;

/** Taker-buy share is clamped here. A one-sided print still leaves the other side of a matched open. */
export const KEY_LEVEL_LONG_SHARE_MIN = 0.2;
export const KEY_LEVEL_LONG_SHARE_MAX = 0.8;
export const KEY_LEVELS_METHOD =
  "Liquidation clusters: for each hour in the last 24h, opened notional is the open-interest increase capped by that hour's quote volume. Volume with no OI increase is churn and adds nothing. " +
  "That notional is split long/short by the bar's taker-buy share, clamped to 20–80%, or 50/50 when the venue does not publish taker volume. " +
  "It is spread across leverage 10/25/50/100x at weights 0.30/0.30/0.25/0.15 with 0.5% maintenance margin. " +
  "When open interest falls, every still-open level from that venue is scaled by the fraction of open interest that remains. " +
  "Long liquidation = entry × (1 − 1/L + 0.005), short = entry × (1 + 1/L − 0.005). Levels already traded, and levels more than 12% from the mark, are dropped. Levels between 8% and 12% are kept only when that side has no cluster inside 8%. " +
  "Surviving notional is summed in arithmetic bins of 0.5% of mark, anchored at 0. Every remaining bin is shown, up to 60 levels, keeping those closest to the mark when the cap binds. Prices within 0.2% on the same side collapse to the stronger bin. " +
  "The key level on each side is the strongest cluster within 6% of the mark that is at least half that side's peak, weighted toward the nearer cluster; otherwise it is the peak. Its price is the intensity-weighted average. " +
  "Intensity is a model estimate, not an exchange-reported amount. " +
  "Order walls: levels within ±10% of mark are summed in 0.1% bins, then the two largest bins on each side are kept per venue and market. " +
  "Max pain: dollar intrinsic value, open interest times |settlement − strike|, summed across Deribit and OKX (Bybit and Binance when their public books answer) on the nearest expiry before 08:00 UTC.";

export type ClusterBar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  quoteVol: number;
  oiUsd: number | null;
  /** Taker-buy volume divided by total volume. Missing means the venue did not publish it. */
  takerBuyRatio?: number | null;
};

export type LiqCluster = {
  side: "long" | "short";
  price: number;
  intensityUsd: number;
  lo: number;
  hi: number;
};

export type WallVenue = "binance" | "okx" | "coinbase" | "bitfinex" | "hyperliquid" | "kraken" | "gate" | "bybit";
export type WallMarket = "spot" | "futures";

export type WallBook = {
  venue: WallVenue;
  market: WallMarket;
  bids: readonly { price: number; size: number }[];
  asks: readonly { price: number; size: number }[];
  contractSize?: number;
};

export type OrderWallLevel = {
  side: "buy" | "sell";
  price: number;
  notionalUsd: number;
  venue: WallVenue;
  market: WallMarket;
  label: string;
};

export type MaxPainLevel = {
  price: number;
  expiry: string;
  openInterest: number;
  /** Coin OI times the mark, when the caller has one. */
  openInterestUsd?: number;
  currency: OptionsCurrency;
};

export type OptionLot = { expiry: string; strike: number; type: "C" | "P"; oi: number };

export type KeyLevelIcon = "liq-short" | "liq-long" | "wall-sell" | "wall-buy" | "pain";

export type KeyLevelLadderRow =
  | { kind: "mark"; price: number; label: string }
  | { kind: "level"; price: number; icon: KeyLevelIcon; label: string; sizeText: string };

export type KeyLevelsSnapshot = {
  symbol: string;
  markPrice: number;
  asOf: string;
  clusters: { long: LiqCluster | null; short: LiqCluster | null; longTop: LiqCluster[]; shortTop: LiqCluster[] };
  maxPain: MaxPainLevel | null;
  walls: OrderWallLevel[];
  venuesFailed: string[];
  method: string;
};

const VENUE_LABEL: Record<WallVenue, string> = {
  binance: "Binance",
  okx: "OKX",
  coinbase: "Coinbase",
  bitfinex: "Bitfinex",
  hyperliquid: "Hyperliquid",
  kraken: "Kraken",
  gate: "Gate",
  bybit: "Bybit",
};

const VENUES = new Set<string>(Object.keys(VENUE_LABEL));

export function parseKeyLevelsSymbol(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const symbol = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,20}USDT$/.test(symbol)) return null;
  return symbol;
}

export function keyLevelBase(symbol: string): string {
  return symbol.endsWith("USDT") ? symbol.slice(0, -4) : symbol;
}

/** New positions are the OI increase, and they cannot exceed the coin that traded. Churn adds nothing. */
export function openedNotional(quoteVol: number, deltaOi: number): number {
  const vol = Number.isFinite(quoteVol) && quoteVol > 0 ? quoteVol : 0;
  const delta = Number.isFinite(deltaOi) ? deltaOi : 0;
  if (!(delta > 0) || vol === 0) return 0;
  return Math.min(vol, delta);
}

/**
 * Long share of a new open. Binance publishes taker-buy quote volume; OKX publishes
 * taker buy and sell contracts. Either becomes a ratio on the bar. No ratio → 50/50.
 * The clamp keeps a matched open from putting the whole increase on one side.
 */
export function longShareOfBar(bar: { quoteVol?: number; takerBuyRatio?: number | null }): number {
  const ratio = bar.takerBuyRatio;
  if (ratio == null || !Number.isFinite(ratio)) return 0.5;
  if (!(bar.quoteVol != null && bar.quoteVol > 0)) return 0.5;
  return Math.min(KEY_LEVEL_LONG_SHARE_MAX, Math.max(KEY_LEVEL_LONG_SHARE_MIN, ratio));
}

type Level = { side: "long" | "short"; price: number; usd: number };

function levelsFromSeries(bars: readonly ClusterBar[], mark: number, asOf: number, windowMs: number, model: "legacy" | "cohort"): Level[] {
  const sorted = bars
    .filter((bar) => bar && Number.isFinite(bar.time) && Number.isFinite(bar.close) && bar.close > 0)
    .slice()
    .sort((a, b) => a.time - b.time);
  const start = asOf - windowMs;
  const levels: Level[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const bar = sorted[i];
    if (bar.time < start || bar.time > asOf) continue;
    const prev = sorted[i - 1];
    if (!prev || prev.oiUsd == null || bar.oiUsd == null) continue;
    if (!Number.isFinite(prev.oiUsd) || !Number.isFinite(bar.oiUsd) || prev.oiUsd < 0 || bar.oiUsd < 0) continue;
    const delta = bar.oiUsd - prev.oiUsd;
    if (delta < 0 && prev.oiUsd > 0) {
      if (model === "cohort") {
        const factor = Math.max(0, bar.oiUsd / prev.oiUsd);
        for (const level of levels) level.usd *= factor;
      }
      continue;
    }
    const opened = openedNotional(bar.quoteVol, delta);
    if (!(opened > 0)) continue;
    const share = model === "legacy" ? 0.5 : longShareOfBar(bar);
    let pathMin = mark;
    let pathMax = mark;
    for (let j = i + 1; j < sorted.length; j += 1) {
      if (Number.isFinite(sorted[j].low)) pathMin = Math.min(pathMin, sorted[j].low);
      if (Number.isFinite(sorted[j].high)) pathMax = Math.max(pathMax, sorted[j].high);
    }
    for (const tier of KEY_LEVEL_LEVERAGE_TIERS) {
      if (!(tier.lev > 1) || !(tier.weight > 0)) continue;
      const longUsd = opened * share * tier.weight;
      const shortUsd = opened * (1 - share) * tier.weight;
      const longPrice = bar.close * (1 - 1 / tier.lev + KEY_LEVEL_MAINT_MARGIN);
      const shortPrice = bar.close * (1 + 1 / tier.lev - KEY_LEVEL_MAINT_MARGIN);
      if (longUsd > 0 && pathMin > longPrice && longPrice < mark && longPrice > 0 && (mark - longPrice) / mark <= KEY_LEVEL_RESERVE_DISTANCE) {
        levels.push({ side: "long", price: longPrice, usd: longUsd });
      }
      if (shortUsd > 0 && pathMax < shortPrice && shortPrice > mark && (shortPrice - mark) / mark <= KEY_LEVEL_RESERVE_DISTANCE) {
        levels.push({ side: "short", price: shortPrice, usd: shortUsd });
      }
    }
  }
  return levels;
}

/**
 * Levels the studio ladder and the mobile key-level lines draw.
 * The break log snapshots this same set so a swept bin cannot be missing from the log
 * while it is still on the chart.
 */
export function selectDisplayedLiqLevels<T extends { side: "long" | "short"; price: number; intensityUsd: number }>(
  levels: readonly T[],
  mark: number,
): T[] {
  if (!(mark > 0) || !Number.isFinite(mark)) return [];
  const kept: T[] = [];
  const usable: T[] = [];
  for (const level of levels) {
    if (level.side !== "long" && level.side !== "short") continue;
    if (!(level.price > 0) || !Number.isFinite(level.price) || !(level.intensityUsd > 0) || !Number.isFinite(level.intensityUsd)) continue;
    if (level.side === "long" && !(level.price < mark)) continue;
    if (level.side === "short" && !(level.price > mark)) continue;
    const distance = Math.abs(level.price - mark) / mark;
    if (distance > KEY_LEVEL_RESERVE_DISTANCE) continue;
    usable.push(level);
    if (distance > KEY_LEVEL_MAX_DISTANCE) continue;
    const match = kept.findIndex((item) => item.side === level.side && sameLiqLevel(item.price, level.price));
    if (match < 0) {
      kept.push(level);
      continue;
    }
    if (level.intensityUsd > kept[match].intensityUsd) kept[match] = level;
  }
  for (const side of ["long", "short"] as const) {
    if (kept.some((level) => level.side === side)) continue;
    const reserve = usable
      .filter((level) => level.side === side && Math.abs(level.price - mark) / mark > KEY_LEVEL_MAX_DISTANCE)
      .sort((a, b) => (b.intensityUsd - a.intensityUsd) || (Math.abs(a.price - mark) - Math.abs(b.price - mark)));
    if (reserve[0]) kept.push(reserve[0]);
  }
  if (kept.length > LIQ_DISPLAY_LEVEL_CAP) {
    kept.sort((a, b) => Math.abs(a.price - mark) - Math.abs(b.price - mark) || b.intensityUsd - a.intensityUsd);
    kept.length = LIQ_DISPLAY_LEVEL_CAP;
  }
  kept.sort((a, b) => (b.intensityUsd - a.intensityUsd) || (Math.abs(a.price - mark) - Math.abs(b.price - mark)));
  return kept;
}

function rankClusters(levels: readonly Level[], side: "long" | "short", mark: number): LiqCluster[] {
  const step = (mark * KEY_LEVEL_BIN_PCT) / 100;
  if (!(step > 0)) return [];
  const bins = new Map<number, { usd: number; mass: number }>();
  for (const level of levels) {
    if (level.side !== side || !(level.usd > 0) || !(level.price > 0)) continue;
    const idx = Math.floor(level.price / step);
    const bin = bins.get(idx) ?? { usd: 0, mass: 0 };
    bin.usd += level.usd;
    bin.mass += level.price * level.usd;
    bins.set(idx, bin);
  }
  const ranked: LiqCluster[] = [];
  for (const [idx, bin] of bins) {
    if (!(bin.usd > 0)) continue;
    ranked.push({ side, price: bin.mass / bin.usd, intensityUsd: bin.usd, lo: idx * step, hi: (idx + 1) * step });
  }
  ranked.sort((a, b) => (b.intensityUsd - a.intensityUsd) || (Math.abs(a.price - mark) - Math.abs(b.price - mark)));
  return ranked;
}

/**
 * Headline cluster for one side. Chart bins stay on the display selector.
 * The band is 6% of the mark. Inside it, score is intensity times the fraction of the band still left,
 * so a slightly smaller nearer cluster beats a larger one at the edge.
 * A bin below half the side's peak never displaces that peak.
 * A third-of-peak floor would catch the nearer 15:16 PENGU long and move the 14:10 ANT short off 127.8. Half stays.
 */
export function pickKeyLevel(
  clusters: readonly LiqCluster[],
  side: "long" | "short",
  mark: number,
  options?: { band?: number; floor?: number; distanceWeight?: boolean },
): LiqCluster | null {
  if (!(mark > 0) || !Number.isFinite(mark)) return null;
  const band = options?.band ?? KEY_LEVEL_PROXIMITY;
  const floor = options?.floor ?? KEY_LEVEL_PROXIMITY_FLOOR;
  const distanceWeight = options?.distanceWeight ?? true;
  const same = clusters.filter((cluster) => cluster.side === side && cluster.intensityUsd > 0 && cluster.price > 0 && Number.isFinite(cluster.price));
  if (!same.length || !(band > 0)) return null;
  const inWindow = same.filter((cluster) => Math.abs(cluster.price - mark) / mark <= KEY_LEVEL_MAX_DISTANCE);
  const reserve = same.filter((cluster) => Math.abs(cluster.price - mark) / mark <= KEY_LEVEL_RESERVE_DISTANCE);
  const material = inWindow.length ? inWindow : reserve;
  if (!material.length) return null;
  const peak = Math.max(...material.map((cluster) => cluster.intensityUsd));
  const inside = material.filter((cluster) => Math.abs(cluster.price - mark) / mark <= band && cluster.intensityUsd >= floor * peak);
  const pool = inside.length ? inside : [material.slice().sort((a, b) => b.intensityUsd - a.intensityUsd)[0]];
  const score = (cluster: LiqCluster) => {
    if (!distanceWeight || !inside.length) return cluster.intensityUsd;
    const dist = Math.abs(cluster.price - mark) / mark;
    return cluster.intensityUsd * Math.max(0, 1 - dist / band);
  };
  return pool.slice().sort((a, b) => {
    const delta = score(b) - score(a);
    if (Math.abs(delta) > peak * 1e-9) return delta;
    return b.intensityUsd - a.intensityUsd || Math.abs(a.price - mark) - Math.abs(b.price - mark);
  })[0] ?? null;
}

const EMPTY_CLUSTERS = { long: null, short: null, longTop: [] as LiqCluster[], shortTop: [] as LiqCluster[] };

export function computeLiquidationClusters(input: {
  mark: number;
  asOf: number;
  series: readonly (readonly ClusterBar[])[];
  windowMs?: number;
  /** `legacy` is the flat 50/50 model with no close-out. Production and the default are `cohort`. */
  model?: "legacy" | "cohort";
}): { long: LiqCluster | null; short: LiqCluster | null; longTop: LiqCluster[]; shortTop: LiqCluster[] } {
  if (!Number.isFinite(input.mark) || !(input.mark > 0) || !Number.isFinite(input.asOf)) return { ...EMPTY_CLUSTERS, longTop: [], shortTop: [] };
  const windowMs = input.windowMs ?? KEY_LEVEL_WINDOW_MS;
  const model = input.model ?? "cohort";
  const levels: Level[] = [];
  for (const series of input.series) levels.push(...levelsFromSeries(series, input.mark, input.asOf, windowMs, model));
  const longAll = rankClusters(levels, "long", input.mark);
  const shortAll = rankClusters(levels, "short", input.mark);
  const selected = selectDisplayedLiqLevels([...longAll, ...shortAll], input.mark);
  return {
    long: pickKeyLevel(longAll, "long", input.mark),
    short: pickKeyLevel(shortAll, "short", input.mark),
    longTop: selected.filter((row) => row.side === "long"),
    shortTop: selected.filter((row) => row.side === "short"),
  };
}

export function wallLabel(venue: WallVenue, market: WallMarket): string {
  return `${VENUE_LABEL[venue]} ${market}`;
}

export function selectOrderWalls(books: readonly WallBook[], mark: number): OrderWallLevel[] {
  if (!Number.isFinite(mark) || !(mark > 0)) return [];
  const walls: OrderWallLevel[] = [];
  for (const book of books) {
    if (!book || !VENUES.has(book.venue)) continue;
    if (book.market !== "spot" && book.market !== "futures") continue;
    const multiplier = book.contractSize == null ? 1 : book.contractSize;
    if (!Number.isFinite(multiplier) || !(multiplier > 0)) continue;
    const step = mark * (KEY_LEVEL_WALL_BUCKET_PCT / 100);
    const consider = (rows: readonly { price: number; size: number }[] | undefined, side: "buy" | "sell") => {
      const bins = new Map<number, { usd: number; mass: number }>();
      for (const row of rows ?? []) {
        if (!row || !Number.isFinite(row.price) || !Number.isFinite(row.size) || !(row.price > 0) || !(row.size > 0)) continue;
        if (Math.abs(row.price - mark) / mark > KEY_LEVEL_WALL_BAND) continue;
        const notionalUsd = row.price * row.size * multiplier;
        if (!(notionalUsd > 0) || !(step > 0)) continue;
        const idx = Math.floor(row.price / step);
        const bin = bins.get(idx) ?? { usd: 0, mass: 0 };
        bin.usd += notionalUsd;
        bin.mass += row.price * notionalUsd;
        bins.set(idx, bin);
      }
      const ranked = [...bins.values()].map((bin) => ({
        side,
        price: bin.mass / bin.usd,
        notionalUsd: bin.usd,
        venue: book.venue,
        market: book.market,
        label: wallLabel(book.venue, book.market),
      }));
      ranked.sort((a, b) => b.notionalUsd - a.notionalUsd);
      walls.push(...ranked.slice(0, KEY_LEVEL_WALLS_PER_SIDE));
    };
    consider(book.bids, "buy");
    consider(book.asks, "sell");
  }
  return walls;
}

function readOi(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isFinite(number) || number <= 0 || number > MAX_INSTRUMENT_OI) return null;
  return number;
}

function settlementMs(expiry: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expiry);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), SETTLEMENT_HOUR_UTC, 0, 0);
}

const OKX_OPTION = /^([A-Z]+)-USD-(\d{2})(\d{2})(\d{2})-(\d+(?:\.\d+)?)-([CP])$/;
const BINANCE_OPTION = /^([A-Z]+)-(\d{2})(\d{2})(\d{2})-(\d+(?:\.\d+)?)-([CP])$/;

function pushLot(lots: OptionLot[], expiry: string | null, strike: number, type: string, oi: number, currency: string): void {
  if (!expiry || !(strike > 0) || !(oi > 0) || oi > 1e12) return;
  if (type !== "C" && type !== "P") return;
  if (currency !== "BTC" && currency !== "ETH" && currency !== "SOL") return;
  lots.push({ expiry, strike, type, oi });
}

export function parseDeribitOptionLots(payload: unknown, currency: OptionsCurrency): OptionLot[] {
  const rows = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { result?: unknown }).result)
      ? (payload as { result: unknown[] }).result
      : null;
  if (!rows) return [];
  const lots: OptionLot[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const record = row as { instrument_name?: unknown; open_interest?: unknown };
    const parsed = parseDeribitInstrument(record.instrument_name);
    if (!parsed || parsed.currency !== currency) continue;
    pushLot(lots, parsed.expiry, parsed.strike, parsed.type, Number(record.open_interest), currency);
  }
  return lots;
}

export function parseOkxOptionLots(payload: unknown, currency: string): OptionLot[] {
  if (!payload || typeof payload !== "object") return [];
  const code = (payload as { code?: unknown }).code;
  if (code != null && String(code) !== "0") return [];
  const rows = (payload as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  const lots: OptionLot[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const inst = String((row as { instId?: unknown }).instId ?? "");
    const match = OKX_OPTION.exec(inst);
    if (!match || match[1] !== currency) continue;
    const oi = Number((row as { oiCcy?: unknown }).oiCcy);
    pushLot(lots, `20${match[2]}-${match[3]}-${match[4]}`, Number(match[5]), match[6], oi, currency);
  }
  return lots;
}

export function parseBinanceOptionLots(payload: unknown, currency: string): OptionLot[] {
  const rows = Array.isArray(payload) ? payload : payload && typeof payload === "object" && Array.isArray((payload as { data?: unknown }).data) ? (payload as { data: unknown[] }).data : null;
  if (!rows) return [];
  const lots: OptionLot[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const record = row as { symbol?: unknown; sumOpenInterest?: unknown; openInterest?: unknown };
    const match = BINANCE_OPTION.exec(String(record.symbol ?? ""));
    if (!match || match[1] !== currency) continue;
    const oi = Number(record.sumOpenInterest ?? record.openInterest);
    pushLot(lots, `20${match[2]}-${match[3]}-${match[4]}`, Number(match[5]), match[6], oi, currency);
  }
  return lots;
}

export function parseBybitOptionLots(payload: unknown, currency: string): OptionLot[] {
  const list = (payload as { result?: { list?: unknown } } | null)?.result?.list;
  if (!Array.isArray(list)) return [];
  const lots: OptionLot[] = [];
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    const record = row as { symbol?: unknown; openInterest?: unknown };
    const parsed = parseDeribitInstrument(record.symbol);
    if (!parsed || parsed.currency !== currency) continue;
    const oi = Number(record.openInterest);
    pushLot(lots, parsed.expiry, parsed.strike, parsed.type, oi, currency);
  }
  return lots;
}

/** Dollar intrinsic on the summed book. A later expiry with more OI does not replace a nearer one. */
export function maxPainFromLots(lots: readonly OptionLot[], now: Date, currency: OptionsCurrency): MaxPainLevel | null {
  if (!isOptionsCurrency(currency)) return null;
  const nowMs = now.getTime();
  const books = new Map<string, Map<number, { strike: number; callOi: number; putOi: number }>>();
  for (const lot of lots) {
    if (!lot || (lot.type !== "C" && lot.type !== "P")) continue;
    if (!(lot.oi > 0) || !Number.isFinite(lot.oi) || !(lot.strike > 0)) continue;
    const settle = settlementMs(lot.expiry);
    if (settle == null || nowMs >= settle) continue;
    let strikes = books.get(lot.expiry);
    if (!strikes) {
      strikes = new Map();
      books.set(lot.expiry, strikes);
    }
    const row = strikes.get(lot.strike) ?? { strike: lot.strike, callOi: 0, putOi: 0 };
    if (lot.type === "C") row.callOi += lot.oi;
    else row.putOi += lot.oi;
    strikes.set(lot.strike, row);
  }
  const expiry = [...books.keys()].sort()[0];
  if (!expiry) return null;
  const strikes = [...(books.get(expiry)?.values() ?? [])];
  const price = computeMaxPain(strikes);
  if (price == null) return null;
  const openInterest = strikes.reduce((sum, row) => sum + row.callOi + row.putOi, 0);
  if (!(openInterest > 0)) return null;
  return { price, expiry, openInterest, currency };
}

export function nearestExpiryMaxPain(input: {
  currency: OptionsCurrency;
  rows: readonly unknown[];
  now: Date;
}): MaxPainLevel | null {
  if (!isOptionsCurrency(input.currency)) return null;
  const grouped = new Map<string, Map<number, { strike: number; callOi: number; putOi: number }>>();
  for (const raw of input.rows) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as { instrument_name?: unknown; open_interest?: unknown };
    const parsed = parseDeribitInstrument(record.instrument_name);
    if (!parsed || parsed.currency !== input.currency) continue;
    const oi = readOi(record.open_interest);
    if (oi == null) continue;
    let strikes = grouped.get(parsed.expiry);
    if (!strikes) {
      strikes = new Map();
      grouped.set(parsed.expiry, strikes);
    }
    const bucket = strikes.get(parsed.strike) ?? { strike: parsed.strike, callOi: 0, putOi: 0 };
    if (parsed.type === "C") bucket.callOi += oi;
    else bucket.putOi += oi;
    strikes.set(parsed.strike, bucket);
  }
  const nowMs = input.now.getTime();
  const upcoming = [...grouped.keys()]
    .filter((expiry) => {
      const settle = settlementMs(expiry);
      return settle != null && nowMs < settle;
    })
    .sort((a, b) => a.localeCompare(b));
  const expiry = upcoming[0];
  if (!expiry) return null;
  const strikes = [...(grouped.get(expiry)?.values() ?? [])];
  const price = computeMaxPain(strikes);
  if (price == null) return null;
  const openInterest = strikes.reduce((sum, row) => sum + row.callOi + row.putOi, 0);
  if (!(openInterest > 0)) return null;
  return { price, expiry, openInterest, currency: input.currency };
}

export function formatKeyLevelUsd(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatOi(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`;
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

export function buildKeyLevelLadder(input: {
  markPrice: number;
  clusters: {
    long: LiqCluster | null;
    short: LiqCluster | null;
    longTop?: readonly LiqCluster[];
    shortTop?: readonly LiqCluster[];
  };
  maxPain: MaxPainLevel | null;
  walls: readonly OrderWallLevel[];
}): KeyLevelLadderRow[] {
  const levels: KeyLevelLadderRow[] = [];
  const liq: LiqCluster[] = [];
  const pushLiq = (cluster: LiqCluster | null | undefined) => {
    if (!cluster || !(cluster.price > 0) || !(cluster.intensityUsd > 0)) return;
    const match = liq.find((item) => item.side === cluster.side && item.price === cluster.price);
    if (!match) liq.push({ ...cluster });
    else if (cluster.intensityUsd > match.intensityUsd) match.intensityUsd = cluster.intensityUsd;
  };
  pushLiq(input.clusters.short);
  pushLiq(input.clusters.long);
  for (const cluster of input.clusters.shortTop ?? []) pushLiq(cluster);
  for (const cluster of input.clusters.longTop ?? []) pushLiq(cluster);
  for (const cluster of liq) {
    levels.push({
      kind: "level",
      price: cluster.price,
      icon: cluster.side === "short" ? "liq-short" : "liq-long",
      label: cluster.side === "short" ? "Short liq" : "Long liq",
      sizeText: formatKeyLevelUsd(cluster.intensityUsd),
    });
  }
  if (input.maxPain && input.maxPain.price > 0) {
    levels.push({
      kind: "level",
      price: input.maxPain.price,
      icon: "pain",
      label: `Max pain ${input.maxPain.expiry}`,
      sizeText: `${formatOi(input.maxPain.openInterest)} ${input.maxPain.currency}`,
    });
  }
  for (const wall of input.walls) {
    if (!(wall.price > 0)) continue;
    levels.push({
      kind: "level",
      price: wall.price,
      icon: wall.side === "sell" ? "wall-sell" : "wall-buy",
      label: wall.label,
      sizeText: formatKeyLevelUsd(wall.notionalUsd),
    });
  }
  levels.sort((a, b) => b.price - a.price);
  const rows: KeyLevelLadderRow[] = [];
  let marked = false;
  const markOk = Number.isFinite(input.markPrice) && input.markPrice > 0;
  for (const level of levels) {
    if (markOk && !marked && level.price < input.markPrice) {
      rows.push({ kind: "mark", price: input.markPrice, label: "Price" });
      marked = true;
    }
    rows.push(level);
  }
  if (markOk && !marked) rows.push({ kind: "mark", price: input.markPrice, label: "Price" });
  return rows;
}

function finitePrice(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function parseCluster(value: unknown, side: "long" | "short"): LiqCluster | null {
  if (value == null) return null;
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const price = finitePrice(row.price);
  const lo = finitePrice(row.lo);
  const hi = finitePrice(row.hi);
  const intensityUsd = typeof row.intensityUsd === "number" && Number.isFinite(row.intensityUsd) && row.intensityUsd >= 0 ? row.intensityUsd : null;
  if (price == null || lo == null || hi == null || intensityUsd == null || hi < lo) return null;
  if (row.side !== side) return null;
  return { side, price, intensityUsd, lo, hi };
}

function parseWall(value: unknown): OrderWallLevel | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.side !== "buy" && row.side !== "sell") return null;
  if (row.market !== "spot" && row.market !== "futures") return null;
  if (typeof row.venue !== "string" || !VENUES.has(row.venue)) return null;
  if (typeof row.label !== "string" || row.label.length > 40 || /https?:|<|>/.test(row.label)) return null;
  const price = finitePrice(row.price);
  const notionalUsd = typeof row.notionalUsd === "number" && Number.isFinite(row.notionalUsd) && row.notionalUsd > 0 ? row.notionalUsd : null;
  if (price == null || notionalUsd == null) return null;
  const venue = row.venue as WallVenue;
  return { side: row.side, price, notionalUsd, venue, market: row.market, label: row.label };
}

function parseMaxPain(value: unknown): MaxPainLevel | null {
  if (value == null) return null;
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (!isOptionsCurrency(row.currency)) return null;
  if (typeof row.expiry !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.expiry)) return null;
  const price = finitePrice(row.price);
  const openInterest = typeof row.openInterest === "number" && Number.isFinite(row.openInterest) && row.openInterest > 0 ? row.openInterest : null;
  if (price == null || openInterest == null) return null;
  const openInterestUsd = typeof row.openInterestUsd === "number" && Number.isFinite(row.openInterestUsd) && row.openInterestUsd >= 0 ? row.openInterestUsd : undefined;
  return { price, expiry: row.expiry, openInterest, ...(openInterestUsd != null ? { openInterestUsd } : {}), currency: row.currency };
}

/** Keep a stored key marker when it still passes the display rules. Otherwise use the strongest displayed bin. */
function headlineLevel(explicit: LiqCluster | null, displayed: readonly LiqCluster[], mark: number): LiqCluster | null {
  if (explicit && selectDisplayedLiqLevels([explicit], mark).length === 1) return explicit;
  return displayed[0] ?? null;
}

export function parseKeyLevelsSnapshot(value: unknown): KeyLevelsSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const symbol = parseKeyLevelsSymbol(row.symbol);
  const markPrice = finitePrice(row.markPrice);
  if (!symbol || markPrice == null) return null;
  if (typeof row.asOf !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(row.asOf)) return null;
  if (typeof row.method !== "string" || row.method.length > 2000 || /https?:|<|>/.test(row.method)) return null;
  const clusters = row.clusters;
  if (!clusters || typeof clusters !== "object") return null;
  const long = parseCluster((clusters as { long?: unknown }).long, "long");
  const short = parseCluster((clusters as { short?: unknown }).short, "short");
  if ((clusters as { long?: unknown }).long != null && !long) return null;
  if ((clusters as { short?: unknown }).short != null && !short) return null;
  const parsedLong = parseClusterList((clusters as { longTop?: unknown }).longTop, "long", long);
  const parsedShort = parseClusterList((clusters as { shortTop?: unknown }).shortTop, "short", short);
  const selected = selectDisplayedLiqLevels([
    ...(long ? [long] : []),
    ...(short ? [short] : []),
    ...parsedLong,
    ...parsedShort,
  ], markPrice);
  const longTop = selected.filter((row) => row.side === "long");
  const shortTop = selected.filter((row) => row.side === "short");
  const maxPain = parseMaxPain(row.maxPain);
  if (row.maxPain != null && !maxPain) return null;
  if (!Array.isArray(row.walls) || !Array.isArray(row.venuesFailed)) return null;
  const walls: OrderWallLevel[] = [];
  for (const item of row.walls.slice(0, 40)) {
    const wall = parseWall(item);
    if (wall) walls.push(wall);
  }
  const venuesFailed: string[] = [];
  for (const name of row.venuesFailed.slice(0, 16)) {
    if (typeof name === "string" && /^[a-z0-9-]{1,32}$/.test(name) && !venuesFailed.includes(name)) venuesFailed.push(name);
  }
  return {
    symbol,
    markPrice,
    asOf: row.asOf,
    clusters: {
      long: headlineLevel(long, longTop, markPrice),
      short: headlineLevel(short, shortTop, markPrice),
      longTop,
      shortTop,
    },
    maxPain,
    walls,
    venuesFailed,
    method: row.method,
  };
}

function parseClusterList(value: unknown, side: "long" | "short", fallback: LiqCluster | null): LiqCluster[] {
  if (!Array.isArray(value)) return fallback ? [fallback] : [];
  const out: LiqCluster[] = [];
  for (const item of value.slice(0, LIQ_DISPLAY_PARSE_CAP)) {
    const row = parseCluster(item, side);
    if (row) out.push(row);
  }
  return out.length ? out : (fallback ? [fallback] : []);
}
