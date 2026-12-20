import { parseBinanceAnnouncements, parseRssOrAtom, parseSecEdgarAtom, parseUpbitAnnouncements } from "./parse.ts";
import { dedupeNewsItems } from "./dedupe.ts";
import { newsItemId, sanitizeNewsText, sanitizeNewsUrl } from "./sanitize.ts";
import {
  NEWS_FEED_ALLOWLIST,
  NEWS_FETCH_USER_AGENT,
  NEWS_SOURCE_TIMEOUT_MS,
  SEC_EDGAR_USER_AGENT,
  assertAllowlistedFetchUrl,
  type NewsFeedSource,
} from "./sources.ts";
import { extractNewsTickers } from "./tickers.ts";
import type { NewsItem, NewsPayload, NewsSourceHealth, ParsedFeedItem } from "./types.ts";

export type NewsCacheEntry = {
  items: NewsItem[];
  fetchedAt: number;
  expiresAt: number;
};

export type NewsCollectDeps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  cache?: Map<string, NewsCacheEntry>;
  timeoutMs?: number;
};

const sharedCache = new Map<string, NewsCacheEntry>();

function headerMap(feed: NewsFeedSource): Record<string, string> {
  return {
    Accept: feed.kind === "binance" || feed.kind === "upbit" ? "application/json" : "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
    "User-Agent": feed.kind === "sec-atom" ? SEC_EDGAR_USER_AGENT : NEWS_FETCH_USER_AGENT,
  };
}

function toNewsItems(feed: NewsFeedSource, parsed: Array<ParsedFeedItem & { company?: string; coins?: string[] }>, now: number): NewsItem[] {
  const items: NewsItem[] = [];
  for (const row of parsed) {
    const title = sanitizeNewsText(row.title, 240);
    const url = sanitizeNewsUrl(row.url);
    if (!title || !url) continue;
    const tickers = extractNewsTickers(title, { company: row.company, coins: row.coins });
    items.push({
      id: newsItemId(feed.id, url, title),
      title,
      source: feed.label,
      sourceId: feed.id,
      publishedAt: row.publishedAt ?? now,
      url,
      market: feed.market,
      tickers,
    });
  }
  return items;
}

async function readFeed(feed: NewsFeedSource, deps: Required<Pick<NewsCollectDeps, "fetchImpl" | "now" | "timeoutMs">>): Promise<NewsItem[]> {
  const url = assertAllowlistedFetchUrl(feed.url);
  const response = await deps.fetchImpl(url, {
    method: "GET",
    headers: headerMap(feed),
    redirect: "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(deps.timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (feed.kind === "binance" || feed.kind === "upbit") {
    const payload = await response.json();
    const parsed = feed.kind === "binance" ? parseBinanceAnnouncements(payload) : parseUpbitAnnouncements(payload);
    return toNewsItems(feed, parsed, deps.now());
  }
  const xml = await response.text();
  if (feed.kind === "sec-atom") {
    return toNewsItems(feed, parseSecEdgarAtom(xml), deps.now());
  }
  return toNewsItems(feed, parseRssOrAtom(xml), deps.now());
}

export async function collectNews(deps: NewsCollectDeps = {}): Promise<NewsPayload> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const cache = deps.cache ?? sharedCache;
  const timeoutMs = deps.timeoutMs ?? NEWS_SOURCE_TIMEOUT_MS;
  const stamp = now();

  const results = await Promise.all(NEWS_FEED_ALLOWLIST.map(async (feed) => {
    const cached = cache.get(feed.id);
    if (cached && cached.expiresAt > stamp) {
      return {
        items: cached.items,
        health: {
          id: feed.id,
          label: feed.label,
          market: feed.market,
          ok: true,
          stale: false,
          itemCount: cached.items.length,
          error: null,
          fetchedAt: cached.fetchedAt,
        } satisfies NewsSourceHealth,
      };
    }
    try {
      const items = await readFeed(feed, { fetchImpl, now, timeoutMs });
      cache.set(feed.id, { items, fetchedAt: stamp, expiresAt: stamp + feed.ttlMs });
      return {
        items,
        health: {
          id: feed.id,
          label: feed.label,
          market: feed.market,
          ok: true,
          stale: false,
          itemCount: items.length,
          error: null,
          fetchedAt: stamp,
        } satisfies NewsSourceHealth,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Feed request failed";
      if (cached) {
        return {
          items: cached.items,
          health: {
            id: feed.id,
            label: feed.label,
            market: feed.market,
            ok: false,
            stale: true,
            itemCount: cached.items.length,
            error: message,
            fetchedAt: cached.fetchedAt,
          } satisfies NewsSourceHealth,
        };
      }
      return {
        items: [] as NewsItem[],
        health: {
          id: feed.id,
          label: feed.label,
          market: feed.market,
          ok: false,
          stale: false,
          itemCount: 0,
          error: message,
          fetchedAt: null,
        } satisfies NewsSourceHealth,
      };
    }
  }));

  const items = dedupeNewsItems(results.flatMap((row) => row.items)).slice(0, 250);
  const sources = results.map((row) => row.health);
  return {
    items,
    sources,
    updatedAt: stamp,
    partial: sources.some((source) => !source.ok),
  };
}

export async function newsApiResponse(request: Request, deps: NewsCollectDeps = {}): Promise<Response> {
  if (request.method !== "GET") {
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "GET", "Cache-Control": "no-store" } });
  }
  const payload = await collectNews(deps);
  return Response.json(payload, {
    status: 200,
    headers: { "Cache-Control": "public, max-age=15, stale-while-revalidate=45" },
  });
}
