import { compactSymbol } from "../market-venues.ts";
import { isUsCashSymbol } from "../symbol-search-nav.ts";
import { isCryptoNewsSymbol } from "./tickers.ts";

export function cryptoTickerToChartSymbol(ticker: string): string | null {
  const raw = ticker.trim().toUpperCase().replace(/^\$/, "");
  if (!raw) return null;
  if (raw.endsWith("USDT") && isCryptoNewsSymbol(raw.slice(0, -4))) return compactSymbol(raw);
  if (isCryptoNewsSymbol(raw)) return `${raw}USDT`;
  return null;
}

export function subscribeWorkspaceSymbolParam(): () => void {
  return () => {};
}

export function readWorkspaceSymbolParam(): string | null {
  if (typeof window === "undefined") return null;
  return parseWorkspaceSymbolParam(new URLSearchParams(window.location.search).get("symbol"));
}

export function parseWorkspaceSymbolParam(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[^A-Za-z0-9$]/.test(trimmed.replace(/[-_/:]/g, ""))) return null;
  const mapped = cryptoTickerToChartSymbol(trimmed.replace(/^\$/, ""));
  if (mapped && /^[A-Z0-9]{5,20}$/.test(mapped)) return mapped;
  const compact = compactSymbol(trimmed);
  if (/^[A-Z0-9]{5,20}$/.test(compact) && compact.endsWith("USDT") && isCryptoNewsSymbol(compact.slice(0, -4))) {
    return compact;
  }
  if (isUsCashSymbol(compact)) return compact;
  return null;
}
