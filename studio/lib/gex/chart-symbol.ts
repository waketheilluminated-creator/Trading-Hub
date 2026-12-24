import { parseGexSymbol } from "./symbol.ts";

export type GexChartMarket = {
  kind?: string;
  underlying?: string;
  base?: string;
};

export type ChartGexSymbol =
  | { ok: true; symbol: string; label: string }
  | { ok: false; label: string };

export function gexChartLabel(raw: string): string {
  const compact = raw.trim().toUpperCase().replace(/[-_]/g, "").replace("/", "");
  if (compact.endsWith("USDT") && compact.length > 4) return `${compact.slice(0, -4)}/USDT`;
  if (raw.includes("/")) return raw.trim().toUpperCase();
  return compact || raw.trim().toUpperCase();
}

export function chartSymbolToGex(raw: string, market?: GexChartMarket | null): ChartGexSymbol {
  const label = gexChartLabel(raw);
  if (market?.kind === "tradfi") {
    const underlying = (market.underlying || market.base || "").trim().toUpperCase();
    const parsed = parseGexSymbol(underlying);
    if (parsed.ok) return { ok: true, symbol: parsed.symbol, label: parsed.symbol };
  }
  const compact = raw.trim().toUpperCase().replace(/[-_/]/g, "");
  if (compact.endsWith("USDT") || compact.endsWith("USD") || compact.endsWith("USDC")) {
    return { ok: false, label };
  }
  const parsed = parseGexSymbol(compact);
  if (parsed.ok) return { ok: true, symbol: parsed.symbol, label: parsed.symbol };
  return { ok: false, label };
}
