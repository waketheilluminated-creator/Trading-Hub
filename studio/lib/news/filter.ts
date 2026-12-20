import type { NewsFilter, NewsItem } from "./types.ts";

export function filterNewsItems(items: NewsItem[], filter: NewsFilter = {}): NewsItem[] {
  const market = filter.market && filter.market !== "all" ? filter.market : null;
  const symbol = filter.symbol?.trim().toUpperCase() ?? "";
  const sources = (filter.sources ?? []).map((value) => value.trim().toLowerCase()).filter(Boolean);
  const query = filter.query?.trim().toLowerCase() ?? "";

  return items.filter((item) => {
    if (market && item.market !== market) return false;
    if (symbol && !item.tickers.some((ticker) => ticker.symbol === symbol) && !item.title.toUpperCase().includes(symbol)) {
      return false;
    }
    if (sources.length && !sources.includes(item.sourceId.toLowerCase()) && !sources.includes(item.source.toLowerCase())) {
      return false;
    }
    if (query) {
      const haystack = `${item.title} ${item.source} ${item.tickers.map((ticker) => ticker.symbol).join(" ")}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}
