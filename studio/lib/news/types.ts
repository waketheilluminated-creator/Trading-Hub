export type NewsMarket = "crypto" | "equity";

export type NewsTicker = {
  symbol: string;
  market: NewsMarket;
};

export type NewsItem = {
  id: string;
  title: string;
  source: string;
  sourceId: string;
  publishedAt: number;
  url: string;
  market: NewsMarket;
  tickers: NewsTicker[];
};

export type NewsSourceHealth = {
  id: string;
  label: string;
  market: NewsMarket;
  ok: boolean;
  stale: boolean;
  itemCount: number;
  error: string | null;
  fetchedAt: number | null;
};

export type NewsPayload = {
  items: NewsItem[];
  sources: NewsSourceHealth[];
  updatedAt: number;
  partial: boolean;
};

export type ParsedFeedItem = {
  title: string;
  url: string;
  publishedAt: number | null;
};

export type NewsAlertKind = "keyword" | "ticker";

export type NewsAlertRule = {
  id: string;
  kind: NewsAlertKind;
  value: string;
  enabled: boolean;
};

export type NewsFilter = {
  market?: "all" | NewsMarket;
  symbol?: string;
  sources?: string[];
  query?: string;
};
