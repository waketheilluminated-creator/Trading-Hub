import { normalizeSearchQuery, rankSymbolSearch, searchMarkets } from "../market-symbols.js";

export const MOBILE_WATCHLIST_KEY = "th-mobile-watchlist:v1";
export const MOBILE_LAST_SYMBOL_KEY = "th-mobile-last-symbol:v1";
export const MOBILE_RECENT_KEY = "th-mobile-recent:v1";
export const DEFAULT_MOBILE_WATCHLIST = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "PYTHUSDT", "ZECUSDT"] as const;
export const MOBILE_WATCHLIST_MAX = 30;
export const MOBILE_RECENT_MAX = 5;
export const MOBILE_LAST_SYMBOL_DEFAULT = "BTCUSDT";

const MOBILE_SYMBOL_PATTERN = /^[A-Z0-9]{2,20}USDT$/;
const POPULAR_RANK: Record<string, number> = {
  BTCUSDT: 0,
  ETHUSDT: 1,
  SOLUSDT: 2,
  XRPUSDT: 3,
};

export type MobileSymbolStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function isMobileSymbol(value: unknown): value is string {
  return typeof value === "string" && MOBILE_SYMBOL_PATTERN.test(value);
}

function sanitizeSymbols(values: readonly unknown[], limit = MOBILE_WATCHLIST_MAX): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (!isMobileSymbol(value) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
    if (out.length >= limit) break;
  }
  return out;
}

export function readWatchlist(storage: MobileSymbolStorage | null | undefined): string[] {
  try {
    const raw = storage?.getItem(MOBILE_WATCHLIST_KEY);
    if (raw == null || raw === "") return [...DEFAULT_MOBILE_WATCHLIST];
    const parsed = JSON.parse(raw) as { v?: unknown; symbols?: unknown };
    if (!parsed || typeof parsed !== "object" || parsed.v !== 1 || !Array.isArray(parsed.symbols)) {
      return [...DEFAULT_MOBILE_WATCHLIST];
    }
    return sanitizeSymbols(parsed.symbols);
  } catch {
    return [...DEFAULT_MOBILE_WATCHLIST];
  }
}

export function writeWatchlist(storage: MobileSymbolStorage | null | undefined, list: readonly string[]): void {
  try {
    const symbols = sanitizeSymbols(Array.isArray(list) ? list : []);
    storage?.setItem(MOBILE_WATCHLIST_KEY, JSON.stringify({ v: 1, symbols }));
  } catch {
    /* private mode or a denied store keeps the in-memory list */
  }
}

export function addFavorite(list: readonly string[], symbol: string): string[] {
  const next = sanitizeSymbols(list);
  if (!isMobileSymbol(symbol) || next.includes(symbol) || next.length >= MOBILE_WATCHLIST_MAX) return next;
  return [...next, symbol];
}

export function removeFavorite(list: readonly string[], symbol: string): string[] {
  return sanitizeSymbols(list).filter((item) => item !== symbol);
}

export function moveFavorite(list: readonly string[], index: number, delta: number): string[] {
  const next = sanitizeSymbols(list);
  if (!Number.isInteger(index) || !Number.isInteger(delta) || delta === 0) return next;
  const target = index + delta;
  if (index < 0 || target < 0 || index >= next.length || target >= next.length) return next;
  const copy = next.slice();
  const [item] = copy.splice(index, 1);
  copy.splice(target, 0, item);
  return copy;
}

export function readLastSymbol(storage: MobileSymbolStorage | null | undefined): string {
  try {
    const raw = storage?.getItem(MOBILE_LAST_SYMBOL_KEY);
    return isMobileSymbol(raw) ? raw : MOBILE_LAST_SYMBOL_DEFAULT;
  } catch {
    return MOBILE_LAST_SYMBOL_DEFAULT;
  }
}

export function writeLastSymbol(storage: MobileSymbolStorage | null | undefined, symbol: string): void {
  try {
    if (!isMobileSymbol(symbol)) return;
    storage?.setItem(MOBILE_LAST_SYMBOL_KEY, symbol);
  } catch {
    /* keep the previous symbol when storage is blocked */
  }
}

export function readRecent(storage: MobileSymbolStorage | null | undefined): string[] {
  try {
    const raw = storage?.getItem(MOBILE_RECENT_KEY);
    if (raw == null || raw === "") return [];
    const parsed = JSON.parse(raw) as { v?: unknown; symbols?: unknown };
    if (!parsed || typeof parsed !== "object" || parsed.v !== 1 || !Array.isArray(parsed.symbols)) return [];
    return sanitizeSymbols(parsed.symbols, MOBILE_RECENT_MAX);
  } catch {
    return [];
  }
}

export function writeRecent(storage: MobileSymbolStorage | null | undefined, list: readonly string[]): void {
  try {
    const symbols = sanitizeSymbols(Array.isArray(list) ? list : [], MOBILE_RECENT_MAX);
    storage?.setItem(MOBILE_RECENT_KEY, JSON.stringify({ v: 1, symbols }));
  } catch {
    /* recent symbols are optional */
  }
}

export function pushRecent(list: readonly string[], symbol: string): string[] {
  const current = sanitizeSymbols(list, MOBILE_RECENT_MAX);
  if (!isMobileSymbol(symbol)) return current;
  return [symbol, ...current.filter((item) => item !== symbol)].slice(0, MOBILE_RECENT_MAX);
}

function matchRank(symbol: string, normalized: string): number {
  const base = symbol.endsWith("USDT") ? symbol.slice(0, -4) : symbol;
  if (symbol === normalized || base === normalized) return 0;
  if (symbol.startsWith(normalized) || base.startsWith(normalized)) return 1;
  return 2;
}

export {
  DEFAULT_MOBILE_WATCHLIST as DEFAULT_MOBILE_SYMBOLS,
  readWatchlist as readMobileSymbols,
  writeWatchlist as writeMobileSymbols,
};

export function rankMobileSymbolSearch<T extends { symbol: string }>(markets: readonly T[], query: string): T[] {
  const eligible = markets.filter((market) => isMobileSymbol(market.symbol));
  const normalized = normalizeSearchQuery(query);
  if (!normalized) return rankSymbolSearch(eligible) as T[];
  const matched = searchMarkets(eligible, query) as T[];
  return matched.slice().sort((left, right) => {
    const rank = matchRank(left.symbol, normalized) - matchRank(right.symbol, normalized);
    if (rank) return rank;
    const popular = (POPULAR_RANK[left.symbol] ?? 50) - (POPULAR_RANK[right.symbol] ?? 50);
    if (popular) return popular;
    return left.symbol.localeCompare(right.symbol);
  });
}
