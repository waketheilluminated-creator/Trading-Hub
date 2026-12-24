/**
 * Trust boundary for GET /api/gex.
 * Allow: GET with a 1–6 letter symbol. Index tickers map to the CBOE underscore feed.
 * Deny: other methods, invalid symbols, and forged url/host/feed params. Denied calls do not fetch.
 * Upstream is only https://cdn.cboe.com/api/global/delayed_quotes/options/{SYM}.json
 * (redirects may land on cdn-api.cboe.com for the same path).
 */
import { computeGexPayload, type GexPayload } from "./calc.ts";
import { cboeChainUrl, isAllowedCboeUrl, parseGexQuery } from "./symbol.ts";

export const GEX_CACHE_MS = 60_000;
export const GEX_FETCH_TIMEOUT_MS = 12_000;
export const GEX_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type GexCacheEntry = { at: number; payload: GexPayload };
export type GexHttpDeps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  cache?: Map<string, GexCacheEntry>;
};

const sharedCache = new Map<string, GexCacheEntry>();

export function clearGexCache(): void {
  sharedCache.clear();
}

function json(status: number, body: Record<string, unknown>, extra?: HeadersInit): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...extra } });
}

async function fetchCboeChain(cboeSym: string, fetchImpl: typeof fetch): Promise<unknown> {
  const url = cboeChainUrl(cboeSym);
  if (!isAllowedCboeUrl(url)) throw new Error("upstream");
  const response = await fetchImpl(url, {
    method: "GET",
    redirect: "follow",
    headers: {
      "User-Agent": GEX_USER_AGENT,
      Accept: "application/json",
      Referer: "https://www.cboe.com/",
    },
    signal: AbortSignal.timeout(GEX_FETCH_TIMEOUT_MS),
  });
  const finalUrl = response.url || url;
  if (!isAllowedCboeUrl(finalUrl)) throw new Error("upstream");
  if (!response.ok) throw new Error("upstream");
  return JSON.parse(await response.text()) as unknown;
}

export async function loadGexPayload(symbol: string, cboeSym: string, deps: GexHttpDeps = {}): Promise<GexPayload> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const cache = deps.cache ?? sharedCache;
  const cached = cache.get(symbol);
  const at = now();
  if (cached && at - cached.at < GEX_CACHE_MS) return cached.payload;
  const chain = await fetchCboeChain(cboeSym, fetchImpl);
  const payload = computeGexPayload({ symbol, chain, nowMs: at });
  cache.set(symbol, { at, payload });
  return payload;
}

export async function gexApiResponse(request: Request, deps: GexHttpDeps = {}): Promise<Response> {
  if (request.method !== "GET") {
    return json(405, { error: "Method not allowed" }, { Allow: "GET" });
  }
  const query = parseGexQuery(new URL(request.url));
  if (!query.ok) return json(400, { error: query.error });
  try {
    const payload = await loadGexPayload(query.symbol, query.cboeSym, deps);
    return Response.json(payload, {
      status: 200,
      headers: { "Cache-Control": "public, max-age=30, s-maxage=60" },
    });
  } catch {
    return json(502, { error: "CBOE delayed option chain is unavailable." });
  }
}
