import { fetchVenueMarkets, type MarketCatalogOptions } from "./market-rest.ts";
import { fallbackCatalog, tagMarket } from "./market-symbols.js";
import { isMarketVenue, MARKET_VENUES, supportedExchangesMessage } from "./market-venues.ts";

const CACHE = { "Cache-Control": "public, max-age=60, s-maxage=60" };

/**
 * Allow: exchange is bybit | binance | okx | bitget | all, and include is absent or exactly "tradfi".
 * Deny: any other include value (400, no upstream call) and any other exchange (400).
 * include=tradfi only adds Binance TRADIFI_PERPETUAL rows. Upstream failures for that opt-in
 * return the static fallback catalog and do not echo exchange bodies.
 */
export function parseMarketsInclude(value: string | null): { ok: true; tradfi: boolean } | { ok: false; error: string } {
  if (value == null || value === "") return { ok: true, tradfi: false };
  if (value === "tradfi") return { ok: true, tradfi: true };
  return { ok: false, error: "Supported include values: tradfi" };
}

export async function handleMarketsGet(request: Request, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  const exchange = (url.searchParams.get("exchange") || "bybit").toLowerCase();
  const include = parseMarketsInclude(url.searchParams.get("include"));
  if (!include.ok) return Response.json({ error: include.error }, { status: 400 });

  const options: MarketCatalogOptions = { includeTradfi: include.tradfi };

  if (exchange === "all") {
    const catalogs = await Promise.all(MARKET_VENUES.map(async (venue) => {
      try {
        const result = await fetchVenueMarkets(venue, fetchImpl, options);
        return result.markets.map((market) => tagMarket(venue, market));
      } catch {
        return fallbackCatalog([venue]);
      }
    }));
    return Response.json({ exchange: "all", markets: catalogs.flat() }, { headers: CACHE });
  }

  if (!isMarketVenue(exchange)) {
    return Response.json({ error: supportedExchangesMessage() }, { status: 400 });
  }

  try {
    const result = await fetchVenueMarkets(exchange, fetchImpl, options);
    return Response.json({
      exchange: result.venue,
      source: result.source,
      markets: result.markets.map((market) => tagMarket(exchange, market)),
    }, { headers: CACHE });
  } catch (error) {
    if (include.tradfi) {
      return Response.json({
        exchange,
        source: "fallback",
        markets: fallbackCatalog([exchange]),
      }, { headers: CACHE });
    }
    const failure = error && typeof error === "object"
      ? error as { message?: string; blocked?: boolean; venue?: string }
      : {};
    return Response.json({
      error: failure.message || (error instanceof Error ? error.message : "Exchange catalog request failed"),
      exchange: failure.venue || exchange,
      blocked: Boolean(failure.blocked),
    }, { status: failure.blocked ? 403 : 502 });
  }
}
