import assert from "node:assert/strict";
import test from "node:test";
import { parseRssOrAtom, parseSecEdgarAtom, parseBinanceAnnouncements, parseUpbitAnnouncements, parseBweNewsFrame } from "../lib/news/parse.ts";
import { extractNewsTickers } from "../lib/news/tickers.ts";
import { dedupeNewsItems, normalizeNewsTitle } from "../lib/news/dedupe.ts";
import { sanitizeNewsText, sanitizeNewsUrl } from "../lib/news/sanitize.ts";
import { filterNewsItems } from "../lib/news/filter.ts";
import { matchNewsAlerts, parseNewsAlertStore } from "../lib/news/alerts.ts";
import { cryptoTickerToChartSymbol, parseWorkspaceSymbolParam } from "../lib/news/chart-symbol.ts";
import { NEWS_FEED_ALLOWLIST, SEC_EDGAR_USER_AGENT, assertAllowlistedFetchUrl, isAllowlistedNewsUrl } from "../lib/news/sources.ts";
import { collectNews, newsApiResponse } from "../lib/news/aggregate.ts";

const RSS = `<?xml version="1.0"?>
<rss version="2.0">
  <channel>
    <title>CoinDesk</title>
    <item>
      <title><![CDATA[Bitcoin ETF inflows hit record as $BTC rallies]]></title>
      <link>https://www.coindesk.com/markets/2026/12/19/bitcoin-etf</link>
      <pubDate>Sat, 19 Dec 2026 12:00:00 GMT</pubDate>
      <description>FULL ARTICLE BODY MUST NEVER BE STORED</description>
    </item>
    <item>
      <title> javascript payload </title>
      <link>javascript:alert(1)</link>
      <pubDate>Sat, 19 Dec 2026 11:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>Solana outage resolved</title>
    <link href="https://decrypt.co/solana-outage" rel="alternate"/>
    <updated>2026-12-19T10:00:00Z</updated>
    <summary>Do not keep this body</summary>
  </entry>
</feed>`;

const SEC_ATOM = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>8-K - APPLE INC (0000320193) (Filer)</title>
    <link rel="alternate" type="text/html" href="https://www.sec.gov/Archives/edgar/data/320193/000032019326000001/0000320193-26-000001-index.htm"/>
    <summary type="html">&lt;b&gt;Filed:&lt;/b&gt; 2026-12-19 &lt;b&gt;AccNo:&lt;/b&gt; 0000320193-26-000001</summary>
    <updated>2026-12-19T16:05:12-05:00</updated>
    <category scheme="https://www.sec.gov/" label="form type" term="8-K"/>
    <id>urn:tag:sec.gov,2008:accession-number=0000320193-26-000001</id>
  </entry>
  <entry>
    <title>10-Q - SOME OTHER CO (0000000001) (Filer)</title>
    <link href="https://www.sec.gov/Archives/edgar/data/1/q.htm"/>
    <updated>2026-12-19T16:00:00-05:00</updated>
    <category term="10-Q"/>
  </entry>
</feed>`;

function item(overrides = {}) {
  return {
    id: "1",
    title: "Bitcoin ETF inflows",
    source: "CoinDesk",
    sourceId: "coindesk",
    publishedAt: 1_766_145_600_000,
    url: "https://www.coindesk.com/a",
    market: "crypto",
    tickers: [{ symbol: "BTC", market: "crypto" }],
    ...overrides,
  };
}

test("parses RSS items as headline, url, and timestamp without article bodies", () => {
  const items = parseRssOrAtom(RSS);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Bitcoin ETF inflows hit record as $BTC rallies");
  assert.equal(items[0].url, "https://www.coindesk.com/markets/2026/12/19/bitcoin-etf");
  assert.equal(items[0].publishedAt, Date.parse("Sat, 19 Dec 2026 12:00:00 GMT"));
  assert.equal("description" in items[0], false);
  assert.equal("body" in items[0], false);
  assert.doesNotMatch(JSON.stringify(items), /FULL ARTICLE BODY/);
});

test("parses Atom entries and drops javascript links", () => {
  const items = parseRssOrAtom(ATOM);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Solana outage resolved");
  assert.equal(items[0].url, "https://decrypt.co/solana-outage");
  assert.equal(items[0].publishedAt, Date.parse("2026-12-19T10:00:00Z"));
});

test("parses SEC EDGAR 8-K Atom filings and ignores other form types", () => {
  const items = parseSecEdgarAtom(SEC_ATOM);
  assert.equal(items.length, 1);
  assert.equal(items[0].form, "8-K");
  assert.match(items[0].title, /APPLE INC/);
  assert.equal(items[0].company, "APPLE INC");
  assert.equal(items[0].cik, "0000320193");
  assert.equal(items[0].url.startsWith("https://www.sec.gov/"), true);
  assert.doesNotMatch(JSON.stringify(items), /Filed:/);
});

test("parses Binance and Upbit announcement JSON into headline rows", () => {
  const binance = parseBinanceAnnouncements({
    data: {
      catalogs: [{
        articles: [{ id: 9, code: "abc123", title: "Binance Will List HYPE", releaseDate: 1_766_140_000_000 }],
      }],
    },
  });
  assert.equal(binance.length, 1);
  assert.equal(binance[0].title, "Binance Will List HYPE");
  assert.equal(binance[0].url, "https://www.binance.com/en/support/announcement/abc123");
  assert.equal(binance[0].publishedAt, 1_766_140_000_000);

  const upbit = parseUpbitAnnouncements({
    data: { notices: [{ id: 6916, title: "Delisting Notice (AHT)", listed_at: "2026-12-18T17:00:58+09:00" }] },
  });
  assert.equal(upbit.length, 1);
  assert.equal(upbit[0].title, "Delisting Notice (AHT)");
  assert.equal(upbit[0].url, "https://upbit.com/service_center/notice?id=6916");
});

test("parses BWEnews websocket frames and rejects pong or javascript urls", () => {
  assert.equal(parseBweNewsFrame("pong"), null);
  const parsed = parseBweNewsFrame(JSON.stringify({
    source_name: "BWENEWS",
    news_title: "ETH staking queue jumps",
    coins_included: ["ETH"],
    url: "https://www.bwenews123.com/eth-queue",
    timestamp: 1_766_140_800,
  }));
  assert.ok(parsed);
  assert.equal(parsed.title, "ETH staking queue jumps");
  assert.deepEqual(parsed.coins, ["ETH"]);
  assert.equal(parseBweNewsFrame(JSON.stringify({
    news_title: "bad",
    url: "javascript:alert(1)",
    timestamp: 1,
  })), null);
});

test("extracts crypto tickers from symbols, pairs, and full names", () => {
  const tickers = extractNewsTickers("Bitcoin and Ethereum lead as SOLUSDT and $XRP rise; Hyperliquid HYPE jumps");
  const symbols = tickers.map((row) => row.symbol).sort();
  assert.deepEqual(symbols, ["BTC", "ETH", "HYPE", "SOL", "XRP"]);
  assert.ok(tickers.every((row) => row.market === "crypto"));
});

test("extracts US equity tickers from cashtags, exchange labels, and SEC company names", () => {
  const fromTitle = extractNewsTickers("NVIDIA beats as $AAPL and (NASDAQ: NVDA) rally; (NYSE: TSLA) slips");
  assert.deepEqual(fromTitle.map((row) => row.symbol).sort(), ["AAPL", "NVDA", "TSLA"]);
  assert.ok(fromTitle.every((row) => row.market === "equity"));

  const fromSec = extractNewsTickers("8-K - MICROSOFT CORP (0000789019) (Filer)", { company: "MICROSOFT CORP" });
  assert.deepEqual(fromSec.map((row) => row.symbol), ["MSFT"]);
});

test("deduplicates syndicated headlines and keeps the earliest source", () => {
  assert.equal(normalizeNewsTitle("Bitcoin ETF Inflows!!!"), "bitcoin etf inflows");
  const kept = dedupeNewsItems([
    item({ id: "late", source: "Yahoo Finance", sourceId: "yahoo", publishedAt: 200, url: "https://finance.yahoo.com/a" }),
    item({ id: "early", source: "CoinDesk", sourceId: "coindesk", publishedAt: 100, url: "https://www.coindesk.com/a" }),
    item({ id: "url-dup", title: "Different headline", publishedAt: 150, url: "https://www.coindesk.com/a" }),
    item({ id: "other", title: "Solana outage", publishedAt: 90, url: "https://decrypt.co/b", tickers: [{ symbol: "SOL", market: "crypto" }] }),
  ]);
  assert.deepEqual(kept.map((row) => row.id), ["early", "other"]);
});

test("rejects javascript and data URLs and strips markup from headlines", () => {
  assert.equal(sanitizeNewsUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeNewsUrl("data:text/html,hi"), null);
  assert.equal(sanitizeNewsUrl("https://www.coindesk.com/ok"), "https://www.coindesk.com/ok");
  assert.equal(sanitizeNewsUrl("http://example.com/x"), "http://example.com/x");
  assert.equal(sanitizeNewsText("<b>BTC</b> &amp; ETH"), "BTC & ETH");
});

test("filters news by market, ticker, source, and keyword", () => {
  const rows = [
    item({ id: "btc", title: "Bitcoin ETF", market: "crypto", sourceId: "coindesk", tickers: [{ symbol: "BTC", market: "crypto" }] }),
    item({ id: "nvda", title: "NVIDIA 8-K filed", market: "equity", source: "SEC EDGAR", sourceId: "sec-edgar", tickers: [{ symbol: "NVDA", market: "equity" }] }),
    item({ id: "eth", title: "Ethereum upgrade", market: "crypto", sourceId: "decrypt", source: "Decrypt", tickers: [{ symbol: "ETH", market: "crypto" }] }),
  ];
  assert.deepEqual(filterNewsItems(rows, { market: "crypto" }).map((row) => row.id), ["btc", "eth"]);
  assert.deepEqual(filterNewsItems(rows, { market: "equity" }).map((row) => row.id), ["nvda"]);
  assert.deepEqual(filterNewsItems(rows, { symbol: "NVDA" }).map((row) => row.id), ["nvda"]);
  assert.deepEqual(filterNewsItems(rows, { sources: ["decrypt"] }).map((row) => row.id), ["eth"]);
  assert.deepEqual(filterNewsItems(rows, { query: "upgrade" }).map((row) => row.id), ["eth"]);
  assert.deepEqual(filterNewsItems(rows, { query: "nvidia" }).map((row) => row.id), ["nvda"]);
});

test("matches keyword and ticker alert rules and ignores disabled rules", () => {
  const rules = parseNewsAlertStore([
    { id: "k1", kind: "keyword", value: "ETF", enabled: true },
    { id: "t1", kind: "ticker", value: "btc", enabled: true },
    { id: "off", kind: "keyword", value: "Bitcoin", enabled: false },
    { id: "bad", kind: "keyword", value: "", enabled: true },
  ]);
  assert.equal(rules.length, 3);
  assert.equal(rules.find((rule) => rule.id === "off")?.enabled, false);
  const hits = matchNewsAlerts(item({ title: "Bitcoin ETF inflows" }), rules);
  assert.deepEqual(hits.map((rule) => rule.id).sort(), ["k1", "t1"]);
  assert.deepEqual(matchNewsAlerts(item({ title: "Solana outage", tickers: [{ symbol: "SOL", market: "crypto" }] }), rules), []);
});

test("maps crypto tickers to chart symbols and accepts US cash tickers on the shared chart", () => {
  assert.equal(cryptoTickerToChartSymbol("BTC"), "BTCUSDT");
  assert.equal(cryptoTickerToChartSymbol("eth"), "ETHUSDT");
  assert.equal(cryptoTickerToChartSymbol("NVDA"), null);
  assert.equal(parseWorkspaceSymbolParam("BTCUSDT"), "BTCUSDT");
  assert.equal(parseWorkspaceSymbolParam("SOL"), "SOLUSDT");
  assert.equal(parseWorkspaceSymbolParam("NVDA"), "NVDA");
  assert.equal(parseWorkspaceSymbolParam("SPX"), "SPX");
  assert.equal(parseWorkspaceSymbolParam("javascript:alert(1)"), null);
});

test("news feed allowlist is hardcoded and rejects user-supplied hosts", () => {
  assert.ok(NEWS_FEED_ALLOWLIST.length >= 12);
  assert.ok(NEWS_FEED_ALLOWLIST.every((feed) => feed.url.startsWith("https://")));
  assert.equal(isAllowlistedNewsUrl("https://www.coindesk.com/arc/outboundfeeds/rss/"), true);
  assert.equal(isAllowlistedNewsUrl("https://evil.example/rss"), false);
  assert.throws(() => assertAllowlistedFetchUrl("https://127.0.0.1/secret"), /allowlist/i);
  assert.throws(() => assertAllowlistedFetchUrl("http://www.coindesk.com/arc/outboundfeeds/rss/"), /allowlist/i);
  assert.match(SEC_EDGAR_USER_AGENT, /Trading Hub/i);
});

test("collectNews keeps remaining sources when one feed fails and never fetches off-allowlist URLs", async () => {
  const fetched = [];
  const fetchImpl = async (url, init) => {
    fetched.push({ url: String(url), headers: init?.headers ?? {} });
    if (String(url).includes("sec.gov")) {
      assert.match(String(init?.headers?.["User-Agent"] ?? init?.headers?.["user-agent"] ?? ""), /Trading Hub/i);
      return new Response(SEC_ATOM, { status: 200, headers: { "content-type": "application/atom+xml" } });
    }
    if (String(url).includes("coindesk.com")) {
      return new Response(RSS, { status: 200, headers: { "content-type": "application/rss+xml" } });
    }
    if (String(url).includes("cointelegraph.com")) {
      throw new Error("timeout");
    }
    return new Response("<rss><channel></channel></rss>", { status: 200 });
  };

  const payload = await collectNews({ fetchImpl, now: () => 1_766_150_000_000, cache: new Map() });
  assert.ok(payload.items.some((row) => row.sourceId === "coindesk"));
  assert.ok(payload.items.some((row) => row.sourceId === "sec-edgar" && row.tickers.some((ticker) => ticker.symbol === "AAPL")));
  assert.ok(payload.sources.some((source) => source.id === "cointelegraph" && source.ok === false));
  assert.ok(payload.items.every((row) => sanitizeNewsUrl(row.url)));
  assert.ok(fetched.every((row) => isAllowlistedNewsUrl(row.url)));
  assert.equal(JSON.stringify(payload).includes("FULL ARTICLE BODY"), false);
});

test("GET /api/news ignores forged feed URLs and privilege flags", async () => {
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(String(url));
    return new Response(RSS, { status: 200 });
  };
  const response = await newsApiResponse(
    new Request("http://localhost/api/news?url=https://evil.example/ssrf&feed=http://127.0.0.1/secret&admin=1&role=admin"),
    { fetchImpl, now: () => Date.now(), cache: new Map() },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(Array.isArray(body.items), true);
  assert.ok(fetched.length > 0);
  assert.ok(fetched.every((url) => isAllowlistedNewsUrl(url)));
  assert.equal(fetched.some((url) => url.includes("evil.example") || url.includes("127.0.0.1")), false);
});

test("POST /api/news is denied without fetching", async () => {
  let fetches = 0;
  const response = await newsApiResponse(
    new Request("http://localhost/api/news", { method: "POST", body: JSON.stringify({ url: "https://evil.example" }) }),
    { fetchImpl: async () => { fetches += 1; return new Response(""); }, now: () => Date.now(), cache: new Map() },
  );
  assert.equal(response.status, 405);
  assert.equal(fetches, 0);
});
