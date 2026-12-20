import type { NewsMarket } from "./types.ts";

export type NewsFeedKind = "rss" | "atom" | "sec-atom" | "binance" | "upbit";

export type NewsFeedSource = {
  id: string;
  label: string;
  market: NewsMarket;
  kind: NewsFeedKind;
  url: string;
  ttlMs: number;
};

export const SEC_EDGAR_USER_AGENT = "Trading Hub Research AdminContact@tradinghub.local";
export const NEWS_FETCH_USER_AGENT = "Trading Hub NewsFlow/1.0 (+https://github.com/waketheilluminated-creator/Trading-Hub)";
export const NEWS_SOURCE_TIMEOUT_MS = 8_000;
export const NEWS_DEFAULT_TTL_MS = 45_000;
export const NEWS_SEC_TTL_MS = 60_000;
export const BWE_NEWS_WS_URL = "wss://bwenews-api.bwe-ws.com/ws";

export const NEWS_FEED_ALLOWLIST: readonly NewsFeedSource[] = [
  { id: "coindesk", label: "CoinDesk", market: "crypto", kind: "rss", url: "https://www.coindesk.com/arc/outboundfeeds/rss/", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "cointelegraph", label: "Cointelegraph", market: "crypto", kind: "rss", url: "https://cointelegraph.com/rss", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "theblock", label: "The Block", market: "crypto", kind: "rss", url: "https://www.theblock.co/rss.xml", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "decrypt", label: "Decrypt", market: "crypto", kind: "rss", url: "https://decrypt.co/feed", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "dlnews", label: "DL News", market: "crypto", kind: "rss", url: "https://www.dlnews.com/arc/outboundfeeds/rss/", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "bwe", label: "BWEnews", market: "crypto", kind: "rss", url: "https://rss-public.bwe-ws.com/", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "binance", label: "Binance", market: "crypto", kind: "binance", url: "https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=20", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "upbit", label: "Upbit", market: "crypto", kind: "upbit", url: "https://api-manager.upbit.com/api/v1/announcements?os=web&page=1&per_page=20&category=all", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "sec-edgar", label: "SEC EDGAR", market: "equity", kind: "sec-atom", url: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&start=0&count=40&output=atom", ttlMs: NEWS_SEC_TTL_MS },
  { id: "prnewswire", label: "PR Newswire", market: "equity", kind: "rss", url: "https://www.prnewswire.com/rss/news-releases-list.rss", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "yahoo", label: "Yahoo Finance", market: "equity", kind: "rss", url: "https://feeds.finance.yahoo.com/rss/2.0/headline?s=AAPL,MSFT,NVDA,TSLA,META,AMZN,GOOGL,COIN,MSTR,SPY,QQQ&region=US&lang=en-US", ttlMs: NEWS_DEFAULT_TTL_MS },
  { id: "googlenews", label: "Google News", market: "equity", kind: "rss", url: "https://news.google.com/rss/search?q=stock+market+when:1d&hl=en-US&gl=US&ceid=US:en", ttlMs: NEWS_DEFAULT_TTL_MS },
];

const ALLOWED_URLS = new Set(NEWS_FEED_ALLOWLIST.map((feed) => feed.url));

export function isAllowlistedNewsUrl(url: string): boolean {
  return ALLOWED_URLS.has(url);
}

export function assertAllowlistedFetchUrl(url: string): string {
  if (!isAllowlistedNewsUrl(url)) {
    throw new Error("News fetch URL is not on the allowlist");
  }
  return url;
}

export function newsFeedById(id: string): NewsFeedSource | undefined {
  return NEWS_FEED_ALLOWLIST.find((feed) => feed.id === id);
}
