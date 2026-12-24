export const CBOE_OPTIONS_HOST = "https://cdn.cboe.com";
export const CBOE_OPTIONS_PATH = "/api/global/delayed_quotes/options";
export const CBOE_REDIRECT_HOSTS = new Set(["cdn.cboe.com", "cdn-api.cboe.com"]);

const SYMBOL = /^[A-Z]{1,6}$/;
const INDEX_MAP: Record<string, string> = {
  SPX: "_SPX",
  NDX: "_NDX",
  VIX: "_VIX",
  RUT: "_RUT",
  XSP: "_XSP",
};
const FORGED_PARAMS = ["url", "host", "feed", "href", "src", "endpoint"];

export type ParsedGexSymbol = { ok: true; symbol: string; cboeSym: string } | { ok: false; error: string };

export function parseGexSymbol(raw: unknown): ParsedGexSymbol {
  if (typeof raw !== "string") return { ok: false, error: "Symbol must be 1–6 letters." };
  const symbol = raw.trim().toUpperCase();
  if (!SYMBOL.test(symbol)) return { ok: false, error: "Symbol must be 1–6 letters." };
  return { ok: true, symbol, cboeSym: INDEX_MAP[symbol] ?? symbol };
}

export function cboeChainUrl(cboeSym: string): string {
  if (!/^_?[A-Z]{1,6}$/.test(cboeSym)) {
    throw new Error("CBOE symbol rejected");
  }
  return `${CBOE_OPTIONS_HOST}${CBOE_OPTIONS_PATH}/${cboeSym}.json`;
}

export function isAllowedCboeUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) return false;
  if (!CBOE_REDIRECT_HOSTS.has(parsed.hostname.toLowerCase())) return false;
  return /^\/api\/global\/delayed_quotes\/options\/_?[A-Z]{1,6}\.json$/.test(parsed.pathname);
}

export function parseGexQuery(url: URL): ParsedGexSymbol {
  for (const key of FORGED_PARAMS) {
    if (url.searchParams.has(key)) return { ok: false, error: "Unsupported query parameter." };
  }
  return parseGexSymbol(url.searchParams.get("symbol"));
}
