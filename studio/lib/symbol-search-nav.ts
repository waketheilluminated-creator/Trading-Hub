import { filterSymbolSearch } from "./market-symbols.js";
import { isMarketVenue, MARKET_VENUES, venueLabel, type MarketVenue } from "./market-venues.ts";

export const SYMBOL_ASSET_TYPES = [
  { id: "all", label: "All" },
  { id: "stocks", label: "Stocks" },
  { id: "funds", label: "Funds" },
  { id: "futures", label: "Futures" },
  { id: "forex", label: "Forex" },
  { id: "crypto", label: "Crypto" },
  { id: "currency", label: "Currency" },
  { id: "indices", label: "Indices" },
  { id: "bonds", label: "Bonds" },
  { id: "options", label: "Options" },
] as const;

export type SymbolAssetType = (typeof SYMBOL_ASSET_TYPES)[number]["id"];

export const LIVE_ASSET_TYPES: readonly SymbolAssetType[] = ["all", "crypto", "stocks", "funds", "indices"];

export type UsAssetClass = "stocks" | "funds" | "indices";
export type UsCashKind = "us-equity" | "us-etf" | "us-index";

export type UsSearchMarket = {
  symbol: string;
  base: string;
  quote: "USD";
  venue: "yahoo";
  kind: UsCashKind;
  assetType: UsAssetClass;
  name: string;
};

const US_INDICES: UsSearchMarket[] = [
  { symbol: "SPX", base: "SPX", quote: "USD", venue: "yahoo", kind: "us-index", assetType: "indices", name: "S&P 500" },
  { symbol: "NDX", base: "NDX", quote: "USD", venue: "yahoo", kind: "us-index", assetType: "indices", name: "Nasdaq 100" },
  { symbol: "RUT", base: "RUT", quote: "USD", venue: "yahoo", kind: "us-index", assetType: "indices", name: "Russell 2000" },
  { symbol: "VIX", base: "VIX", quote: "USD", venue: "yahoo", kind: "us-index", assetType: "indices", name: "CBOE Volatility Index" },
];

const US_FUNDS: UsSearchMarket[] = [
  { symbol: "SPY", base: "SPY", quote: "USD", venue: "yahoo", kind: "us-etf", assetType: "funds", name: "SPDR S&P 500 ETF" },
  { symbol: "QQQ", base: "QQQ", quote: "USD", venue: "yahoo", kind: "us-etf", assetType: "funds", name: "Invesco QQQ" },
  { symbol: "IWM", base: "IWM", quote: "USD", venue: "yahoo", kind: "us-etf", assetType: "funds", name: "iShares Russell 2000 ETF" },
  { symbol: "DIA", base: "DIA", quote: "USD", venue: "yahoo", kind: "us-etf", assetType: "funds", name: "SPDR Dow Jones ETF" },
  { symbol: "TLT", base: "TLT", quote: "USD", venue: "yahoo", kind: "us-etf", assetType: "funds", name: "iShares 20+ Year Treasury" },
  { symbol: "GLD", base: "GLD", quote: "USD", venue: "yahoo", kind: "us-etf", assetType: "funds", name: "SPDR Gold Shares" },
  { symbol: "SLV", base: "SLV", quote: "USD", venue: "yahoo", kind: "us-etf", assetType: "funds", name: "iShares Silver Trust" },
  { symbol: "XLF", base: "XLF", quote: "USD", venue: "yahoo", kind: "us-etf", assetType: "funds", name: "Financial Select Sector SPDR" },
  { symbol: "SMH", base: "SMH", quote: "USD", venue: "yahoo", kind: "us-etf", assetType: "funds", name: "VanEck Semiconductor ETF" },
];

const US_STOCKS: UsSearchMarket[] = [
  { symbol: "NVDA", base: "NVDA", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "NVIDIA" },
  { symbol: "TSLA", base: "TSLA", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "Tesla" },
  { symbol: "AAPL", base: "AAPL", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "Apple" },
  { symbol: "MSFT", base: "MSFT", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "Microsoft" },
  { symbol: "AMZN", base: "AMZN", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "Amazon" },
  { symbol: "META", base: "META", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "Meta Platforms" },
  { symbol: "GOOGL", base: "GOOGL", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "Alphabet" },
  { symbol: "AMD", base: "AMD", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "Advanced Micro Devices" },
  { symbol: "PLTR", base: "PLTR", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "Palantir" },
  { symbol: "COIN", base: "COIN", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "Coinbase" },
  { symbol: "MSTR", base: "MSTR", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "MicroStrategy" },
  { symbol: "ANT", base: "ANT", quote: "USD", venue: "yahoo", kind: "us-equity", assetType: "stocks", name: "ANT" },
];

export const US_CASH_CATALOG: readonly UsSearchMarket[] = [...US_INDICES, ...US_FUNDS, ...US_STOCKS];

export function isUsCashSymbol(raw: string): boolean {
  const compact = String(raw || "").trim().toUpperCase().replace(/[-_/]/g, "");
  if (!compact || compact.endsWith("USDT") || compact.endsWith("USDC") || compact.endsWith("USD")) return false;
  return /^[A-Z]{1,6}$/.test(compact);
}

export function usCatalogForType(type: string): UsSearchMarket[] {
  if (type === "indices") return [...US_INDICES];
  if (type === "funds") return [...US_FUNDS];
  if (type === "stocks") return [...US_STOCKS];
  if (type === "all") return [...US_CASH_CATALOG];
  return [];
}

function customUsMarket(query: string, type: string): UsSearchMarket | null {
  const compact = query.trim().toUpperCase().replace(/[-_/]/g, "");
  if (!isUsCashSymbol(compact)) return null;
  if (type !== "all" && type !== "stocks" && type !== "funds" && type !== "indices") return null;
  const known = US_CASH_CATALOG.find((item) => item.symbol === compact);
  if (known) return known;
  return {
    symbol: compact,
    base: compact,
    quote: "USD",
    venue: "yahoo",
    kind: "us-equity",
    assetType: "stocks",
    name: compact,
  };
}

function filterUsCatalog(type: string, query: string): UsSearchMarket[] {
  const needle = query.trim().toUpperCase();
  const rows = usCatalogForType(type).filter((item) => {
    if (!needle) return true;
    return `${item.symbol}${item.name}${item.base}`.toUpperCase().includes(needle);
  });
  const custom = customUsMarket(query, type);
  if (custom && !rows.some((item) => item.symbol === custom.symbol)) rows.push(custom);
  return rows;
}

export const SYMBOL_KINDS = [
  { id: "all", label: "All types" },
  { id: "perpetual", label: "Perpetual" },
  { id: "spot", label: "Spot" },
] as const;

export type SymbolKindFilter = (typeof SYMBOL_KINDS)[number]["id"];

export const EXCHANGE_TYPES = [
  { id: "all", label: "All exchange types" },
  { id: "cex", label: "Centralized" },
  { id: "dex", label: "Decentralized" },
] as const;

export type ExchangeTypeFilter = (typeof EXCHANGE_TYPES)[number]["id"];

export type MarketSource = {
  id: MarketVenue;
  label: string;
  subtitle: string;
  category: string;
};

export const CRYPTO_SOURCES: MarketSource[] = MARKET_VENUES
  .map((venue) => ({
    id: venue,
    label: venueLabel(venue),
    subtitle: "USDT perpetuals",
    category: "CRYPTOCURRENCY",
  }))
  .sort((left, right) => left.label.localeCompare(right.label));

export type SymbolSearchFilters = {
  query?: string;
  type?: string;
  source?: string;
  kind?: string;
  exchangeType?: string;
};

export type SearchEmptyCopy = {
  title: string;
  detail: string;
};

export function isSymbolAssetType(value: unknown): value is SymbolAssetType {
  return SYMBOL_ASSET_TYPES.some((item) => item.id === value);
}

export function isSymbolKindFilter(value: unknown): value is SymbolKindFilter {
  return SYMBOL_KINDS.some((item) => item.id === value);
}

export function isExchangeTypeFilter(value: unknown): value is ExchangeTypeFilter {
  return EXCHANGE_TYPES.some((item) => item.id === value);
}

export function assetTypeLabel(type: string): string {
  return SYMBOL_ASSET_TYPES.find((item) => item.id === type)?.label || "All";
}

export function assetTypeHasLiveCatalog(type: string): boolean {
  return LIVE_ASSET_TYPES.includes(type as SymbolAssetType);
}

export function sourcesForAssetType(type: string): MarketSource[] {
  return type === "crypto" || type === "all" ? CRYPTO_SOURCES : [];
}

export function normalizeSourceQuery(query: string): string {
  return String(query || "").trim().toLowerCase().replace(/[\s/:_-]/g, "");
}

export function filterSources(sources: MarketSource[], query = ""): MarketSource[] {
  const normalized = normalizeSourceQuery(query);
  if (!normalized) return sources;
  return sources.filter((source) => normalizeSourceQuery(`${source.label}${source.subtitle}${source.id}${source.category}`).includes(normalized));
}

export function groupSourcesByCategory(sources: MarketSource[]): { category: string; sources: MarketSource[] }[] {
  const groups = new Map<string, MarketSource[]>();
  for (const source of sources) {
    const list = groups.get(source.category) ?? [];
    list.push(source);
    groups.set(source.category, list);
  }
  return [...groups.entries()].map(([category, items]) => ({ category, sources: items }));
}

export function resolveSourceFilter(type: string, source: string): "all" | MarketVenue {
  if (source === "all" || !isMarketVenue(source)) return "all";
  return sourcesForAssetType(type).some((item) => item.id === source) ? source : "all";
}

export function sourceTriggerLabel(source: string): string {
  if (source === "all" || !isMarketVenue(source)) return "All sources";
  return venueLabel(source);
}

export function kindTriggerLabel(kind: string): string {
  return SYMBOL_KINDS.find((item) => item.id === kind)?.label || "All types";
}

export function exchangeTypeTriggerLabel(exchangeType: string): string {
  return EXCHANGE_TYPES.find((item) => item.id === exchangeType)?.label || "All exchange types";
}

export function filterWorkspaceSymbols<T extends { venue?: string; symbol?: string; kind?: string }>(
  markets: T[],
  { query = "", type = "crypto", source = "all", kind = "all", exchangeType = "all" }: SymbolSearchFilters = {},
): Array<T | UsSearchMarket> {
  if (!assetTypeHasLiveCatalog(type)) return [];
  const usRows = type === "crypto" ? [] : filterUsCatalog(type, query);
  if (type === "stocks" || type === "funds" || type === "indices") return usRows;
  if (kind === "spot" || exchangeType === "dex") return type === "all" ? usRows : [];
  const resolved = resolveSourceFilter(type, source);
  const cryptoRows = filterSymbolSearch(markets, {
    query,
    venue: resolved === "all" ? "" : resolved,
    tab: kind === "perpetual" ? "perpetual" : "all",
  }) as T[];
  return type === "all" ? [...usRows, ...cryptoRows] : cryptoRows;
}

export function symbolSearchEmptyCopy({
  type = "crypto",
  kind = "all",
  exchangeType = "all",
  query = "",
  source = "all",
}: SymbolSearchFilters = {}): SearchEmptyCopy {
  if (!assetTypeHasLiveCatalog(type)) {
    return {
      title: `${assetTypeLabel(type)} markets are coming soon`,
      detail: "Live catalogs and chart feeds stay on Crypto. Other asset types stay empty until a real venue is wired.",
    };
  }
  if (kind === "spot") {
    return {
      title: "Spot markets are coming soon",
      detail: "This workspace currently lists USDT perpetuals from Binance, Bybit, OKX, and Bitget.",
    };
  }
  if (exchangeType === "dex") {
    return {
      title: "Decentralized venues are coming soon",
      detail: "Live sources today are Binance, Bybit, OKX, and Bitget.",
    };
  }
  if (query) {
    return {
      title: "No symbols found",
      detail: type === "stocks" || type === "funds" || type === "indices"
        ? "Try another US ticker, or type a 1–6 letter symbol to open it on the chart."
        : source === "all"
          ? "Try another ticker, coin, or source name."
          : `No matching ${sourceTriggerLabel(source)} markets. Clear search or choose All sources.`,
    };
  }
  return {
    title: "No symbols found",
    detail: "Try another ticker, or open Sources to pick an exchange.",
  };
}

export function sourcesEmptyCopy(type: string): SearchEmptyCopy {
  return {
    title: `No ${assetTypeLabel(type).toLowerCase()} sources yet`,
    detail: "Live exchange catalogs are available for Crypto. Other types stay empty until a real venue is wired.",
  };
}
