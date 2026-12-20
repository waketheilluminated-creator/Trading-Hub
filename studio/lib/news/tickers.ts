import type { NewsMarket, NewsTicker } from "./types.ts";

const CRYPTO_NAMES: Record<string, string> = {
  bitcoin: "BTC",
  ethereum: "ETH",
  solana: "SOL",
  ripple: "XRP",
  dogecoin: "DOGE",
  cardano: "ADA",
  avalanche: "AVAX",
  chainlink: "LINK",
  hyperliquid: "HYPE",
};

const CRYPTO_SYMBOLS = [
  "BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "ADA", "AVAX", "LINK", "SUI", "ARB", "OP", "HYPE", "PEPE",
] as const;

const EQUITY_SYMBOLS = [
  "AAPL", "NVDA", "MSFT", "TSLA", "META", "AMZN", "GOOGL", "GOOG", "COIN", "MSTR", "SPY", "QQQ",
] as const;

const EQUITY_COMPANIES: Array<{ pattern: RegExp; symbol: string }> = [
  { pattern: /\bAPPLE(?:\s+INC)?\b/i, symbol: "AAPL" },
  { pattern: /\bNVIDIA(?:\s+CORP(?:ORATION)?)?\b/i, symbol: "NVDA" },
  { pattern: /\bMICROSOFT(?:\s+CORP(?:ORATION)?)?\b/i, symbol: "MSFT" },
  { pattern: /\bTESLA(?:\s+INC)?\b/i, symbol: "TSLA" },
  { pattern: /\bMETA\s+PLATFORMS\b/i, symbol: "META" },
  { pattern: /\bAMAZON(?:\.COM)?(?:\s+INC)?\b/i, symbol: "AMZN" },
  { pattern: /\bALPHABET(?:\s+INC)?\b/i, symbol: "GOOGL" },
  { pattern: /\bCOINBASE(?:\s+GLOBAL)?\b/i, symbol: "COIN" },
  { pattern: /\bMICROSTRATEGY\b|\bSTRATEGY\s+INC\b/i, symbol: "MSTR" },
];

const CRYPTO_SET = new Set<string>(CRYPTO_SYMBOLS);
const EQUITY_SET = new Set<string>(EQUITY_SYMBOLS);

function addTicker(out: Map<string, NewsTicker>, symbol: string, market: NewsMarket) {
  const key = `${market}:${symbol}`;
  if (!out.has(key)) out.set(key, { symbol, market });
}

export function extractNewsTickers(
  title: string,
  extra: { coins?: string[]; company?: string } = {},
): NewsTicker[] {
  const text = `${title} ${extra.company ?? ""}`;
  const found = new Map<string, NewsTicker>();

  for (const coin of extra.coins ?? []) {
    const symbol = coin.trim().toUpperCase();
    if (CRYPTO_SET.has(symbol)) addTicker(found, symbol, "crypto");
  }

  for (const [name, symbol] of Object.entries(CRYPTO_NAMES)) {
    if (new RegExp(`\\b${name}\\b`, "i").test(text)) addTicker(found, symbol, "crypto");
  }

  for (const symbol of CRYPTO_SYMBOLS) {
    const pair = new RegExp(`\\b${symbol}(?:USDT|USD|USDC)\\b`, "i");
    const cash = new RegExp(`\\$${symbol}\\b`, "i");
    const bare = new RegExp(`(?:^|[^A-Z0-9$])${symbol}(?:[^A-Z0-9]|$)`);
    if (pair.test(text) || cash.test(text) || (symbol.length >= 3 && bare.test(text.toUpperCase()))) {
      addTicker(found, symbol, "crypto");
    }
  }

  const exchange = /\((?:NASDAQ|NYSE|AMEX):\s*([A-Z]{1,5})\)/gi;
  for (const match of text.matchAll(exchange)) {
    const symbol = match[1].toUpperCase();
    addTicker(found, symbol, "equity");
  }

  for (const symbol of EQUITY_SYMBOLS) {
    const cash = new RegExp(`\\$${symbol}\\b`, "i");
    if (cash.test(text)) addTicker(found, symbol, "equity");
  }

  for (const row of EQUITY_COMPANIES) {
    if (row.pattern.test(text)) addTicker(found, row.symbol, "equity");
  }

  if (extra.company) {
    for (const row of EQUITY_COMPANIES) {
      if (row.pattern.test(extra.company)) addTicker(found, row.symbol, "equity");
    }
  }

  return [...found.values()];
}

export function isCryptoNewsSymbol(symbol: string): boolean {
  return CRYPTO_SET.has(symbol.trim().toUpperCase());
}

export function isEquityNewsSymbol(symbol: string): boolean {
  return EQUITY_SET.has(symbol.trim().toUpperCase());
}
