"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { EMPTY_NEWS_ALERTS, matchNewsAlerts, readClientNewsAlerts, subscribeNewsAlerts, writeNewsAlerts } from "@/lib/news/alerts.ts";
import { cryptoTickerToChartSymbol } from "@/lib/news/chart-symbol.ts";
import { filterNewsItems } from "@/lib/news/filter.ts";
import { parseBweNewsFrame } from "@/lib/news/parse.ts";
import { newsItemId, sanitizeNewsText, sanitizeNewsUrl } from "@/lib/news/sanitize.ts";
import { BWE_NEWS_WS_URL, NEWS_FEED_ALLOWLIST } from "@/lib/news/sources.ts";
import { extractNewsTickers } from "@/lib/news/tickers.ts";
import type { NewsAlertRule, NewsItem, NewsMarket, NewsPayload, NewsSourceHealth, NewsTicker } from "@/lib/news/types.ts";

const POLL_MS = 30_000;
const QUICK_SYMBOLS = ["BTC", "ETH", "SOL", "NVDA", "TSLA", "AAPL"];

type LiveState = "connecting" | "live" | "polling" | "error";

function hardNavigate(href: string) {
  return (event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number; preventDefault: () => void }) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    window.location.assign(href);
  };
}

function formatExact(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

function formatRelative(ms: number, now: number): string {
  const delta = Math.max(0, now - ms);
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function mergeItems(current: NewsItem[], incoming: NewsItem[]): NewsItem[] {
  const byId = new Map<string, NewsItem>();
  for (const item of [...incoming, ...current]) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()].sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 250);
}

function bweItemFromFrame(raw: string): NewsItem | null {
  const frame = parseBweNewsFrame(raw);
  if (!frame) return null;
  const title = sanitizeNewsText(frame.title, 240);
  const url = sanitizeNewsUrl(frame.url);
  if (!title || !url) return null;
  return {
    id: newsItemId("bwe", url, title),
    title,
    source: "BWEnews",
    sourceId: "bwe",
    publishedAt: frame.publishedAt ?? Date.now(),
    url,
    market: "crypto",
    tickers: extractNewsTickers(title, { coins: frame.coins }),
  };
}

export function NewsFlowView() {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [sources, setSources] = useState<NewsSourceHealth[]>([]);
  const [market, setMarket] = useState<"all" | NewsMarket>("all");
  const [symbol, setSymbol] = useState("");
  const [symbolDraft, setSymbolDraft] = useState("");
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const rules = useSyncExternalStore(subscribeNewsAlerts, readClientNewsAlerts, () => EMPTY_NEWS_ALERTS);
  const [alertKind, setAlertKind] = useState<NewsAlertRule["kind"]>("keyword");
  const [alertValue, setAlertValue] = useState("");
  const [alertLog, setAlertLog] = useState<Array<{ id: string; title: string; rule: string; at: number }>>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [notifyEnabled, setNotifyEnabled] = useState(false);
  const [live, setLive] = useState<LiveState>("connecting");
  const [wsLive, setWsLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const seenIds = useRef(new Set<string>());
  const primed = useRef(false);
  const rulesRef = useRef<NewsAlertRule[]>(rules);

  const persistRules = useCallback((next: NewsAlertRule[]) => {
    try { writeNewsAlerts(window.localStorage, next); } catch { /* Alerts stay in memory for this session. */ }
  }, []);

  const applyPayload = useCallback((payload: NewsPayload, announce: boolean) => {
    const cleanItems = (payload.items ?? []).flatMap((item) => {
      const url = sanitizeNewsUrl(item.url);
      const title = sanitizeNewsText(item.title, 240);
      if (!url || !title) return [];
      return [{ ...item, url, title, tickers: Array.isArray(item.tickers) ? item.tickers : [] }];
    });
    setItems((current) => mergeItems(announce ? current : [], cleanItems));
    setSources(payload.sources ?? []);
    setUpdatedAt(payload.updatedAt ?? Date.now());
    setError(null);
    setLive(wsLive ? "live" : "polling");

    if (!primed.current) {
      for (const item of cleanItems) seenIds.current.add(item.id);
      primed.current = true;
      return;
    }

    const fresh = cleanItems.filter((item) => !seenIds.current.has(item.id));
    for (const item of fresh) seenIds.current.add(item.id);
    const hits = fresh.flatMap((item) => matchNewsAlerts(item, rules).map((rule) => ({ item, rule })));
    if (!hits.length) return;
    setAlertLog((current) => [
      ...hits.map(({ item, rule }) => ({ id: `${item.id}-${rule.id}`, title: item.title, rule: rule.value, at: Date.now() })),
      ...current,
    ].slice(0, 40));
    setToast(`${hits.length} news alert${hits.length === 1 ? "" : "s"} matched`);
    if (notifyEnabled && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try { new Notification("Trading Hub news alert", { body: hits[0].item.title }); } catch { /* Browser blocked the optional notice. */ }
    }
  }, [notifyEnabled, rules, wsLive]);

  const refresh = useCallback(async (announce: boolean) => {
    try {
      const response = await fetch("/api/news", { cache: "no-store" });
      if (!response.ok) throw new Error("News feed request failed");
      const payload = await response.json() as NewsPayload;
      applyPayload(payload, announce);
    } catch (cause) {
      setLive("error");
      setError(cause instanceof Error ? cause.message : "News feed request failed");
    }
  }, [applyPayload]);

  useEffect(() => {
    rulesRef.current = rules;
  }, [rules]);

  useEffect(() => {
    const start = window.setTimeout(() => { void refresh(false); }, 0);
    const poll = window.setInterval(() => { void refresh(true); }, POLL_MS);
    const clock = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(poll);
      window.clearInterval(clock);
    };
  }, [refresh]);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let ping: number | null = null;
    let closed = false;
    try {
      socket = new WebSocket(BWE_NEWS_WS_URL);
    } catch {
      return;
    }
    socket.addEventListener("open", () => {
      if (closed) return;
      setWsLive(true);
      setLive("live");
      ping = window.setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) socket.send("ping");
      }, 30_000);
    });
    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      const item = bweItemFromFrame(event.data);
      if (!item) return;
      setItems((current) => mergeItems(current, [item]));
      if (primed.current && !seenIds.current.has(item.id)) {
        seenIds.current.add(item.id);
        const hits = matchNewsAlerts(item, rulesRef.current);
        if (hits.length) {
          setAlertLog((current) => [{ id: `${item.id}-${hits[0].id}`, title: item.title, rule: hits[0].value, at: Date.now() }, ...current].slice(0, 40));
          setToast("1 news alert matched");
        }
      } else {
        seenIds.current.add(item.id);
      }
    });
    socket.addEventListener("close", () => { setWsLive(false); setLive((state) => (state === "error" ? state : "polling")); });
    socket.addEventListener("error", () => { setWsLive(false); });
    return () => {
      closed = true;
      if (ping) window.clearInterval(ping);
      socket?.close();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const visible = useMemo(
    () => filterNewsItems(items, { market, symbol, sources: sourceIds, query }),
    [items, market, query, sourceIds, symbol],
  );

  const matchedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of visible) {
      if (matchNewsAlerts(item, rules).length) ids.add(item.id);
    }
    return ids;
  }, [rules, visible]);

  const addRule = () => {
    const value = alertValue.trim();
    if (!value) return;
    const nextRule: NewsAlertRule = {
      id: `${alertKind}-${value.toLowerCase()}-${Date.now()}`,
      kind: alertKind,
      value: alertKind === "ticker" ? value.toUpperCase() : value,
      enabled: true,
    };
    persistRules([nextRule, ...rules]);
    const hits = items.filter((item) => matchNewsAlerts(item, [nextRule]).length);
    if (hits.length) {
      setAlertLog((current) => [
        ...hits.map((item) => ({ id: `${item.id}-${nextRule.id}`, title: item.title, rule: nextRule.value, at: Date.now() })),
        ...current,
      ].slice(0, 40));
      setToast(`${hits.length} news alert${hits.length === 1 ? "" : "s"} matched`);
    }
    setAlertValue("");
  };

  const enableNotifications = async () => {
    if (typeof Notification === "undefined") return;
    const permission = await Notification.requestPermission();
    setNotifyEnabled(permission === "granted");
  };

  return (
    <main className="desk-shell news-shell" data-page="news">
      <header className="desk-header news-header">
        <div className="brand"><span className="brand-mark">TH</span><span>Trading Hub</span><small>News Flow</small></div>
        <nav className="desk-nav" aria-label="News navigation">
          <span className={`news-live news-live-${live}`} data-live={live}>{live === "live" ? "Live" : live === "polling" ? "Polling" : live === "error" ? "Offline" : "Connecting"}</span>
          <button type="button" className="ghost-button" onClick={() => { void refresh(true); }}>Refresh</button>
          <Link prefetch={false} className="desk-link desk-link-accent" href="/" onClick={hardNavigate("/")}>← Chart</Link>
        </nav>
      </header>

      <div className="news-layout">
        <section className="news-main">
          <div className="news-toolbar">
            <div className="unit-toggle" role="group" aria-label="Market filter">
              {(["all", "crypto", "equity"] as const).map((value) => (
                <button key={value} type="button" aria-pressed={market === value} onClick={() => setMarket(value)}>
                  {value === "all" ? "All" : value === "crypto" ? "Crypto" : "US Equities"}
                </button>
              ))}
            </div>
            <label className="news-search">
              <span className="sr-only">Search headlines</span>
              <input aria-label="Search headlines" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search headline, source, ticker" />
            </label>
          </div>

          <div className="news-filters">
            <div className="news-chip-row" aria-label="Ticker filters">
              {QUICK_SYMBOLS.map((value) => (
                <button key={value} type="button" className={`news-chip${symbol === value ? " active" : ""}`} aria-pressed={symbol === value} onClick={() => setSymbol((current) => current === value ? "" : value)}>{value}</button>
              ))}
              <form className="news-symbol-form" onSubmit={(event) => { event.preventDefault(); setSymbol(symbolDraft.trim().toUpperCase()); }}>
                <input aria-label="Ticker filter" value={symbolDraft} onChange={(event) => setSymbolDraft(event.target.value)} placeholder="Ticker" />
              </form>
            </div>
            <div className="news-chip-row" aria-label="Source filters">
              {NEWS_FEED_ALLOWLIST.map((feed) => {
                const active = sourceIds.includes(feed.id);
                return (
                  <button
                    key={feed.id}
                    type="button"
                    className={`news-chip${active ? " active" : ""}`}
                    aria-pressed={active}
                    onClick={() => setSourceIds((current) => active ? current.filter((id) => id !== feed.id) : [...current, feed.id])}
                  >
                    {feed.label}
                  </button>
                );
              })}
            </div>
          </div>

          {error ? <p className="desk-error" role="alert">{error}</p> : null}
          <p className="desk-meta">{visible.length} headlines{updatedAt ? ` · updated ${formatRelative(updatedAt, now)}` : ""} · titles only, original links open in a new tab</p>

          <ol className="news-stream" aria-label="News stream">
            {visible.map((item) => (
              <NewsRow key={item.id} item={item} now={now} alerted={matchedIds.has(item.id)} onTicker={(ticker) => {
                if (ticker.market === "equity") setSymbol(ticker.symbol);
              }} />
            ))}
          </ol>
          {!visible.length ? <p className="desk-empty">No headlines match the current filters.</p> : null}
        </section>

        <aside className="news-alerts" aria-label="News alerts">
          <div className="news-alerts-head">
            <h2>Alerts</h2>
            <button type="button" className="ghost-button" onClick={() => { void enableNotifications(); }}>{notifyEnabled ? "Notifications on" : "Enable notifications"}</button>
          </div>
          <form className="news-alert-form" onSubmit={(event) => { event.preventDefault(); addRule(); }}>
            <select aria-label="Alert type" value={alertKind} onChange={(event) => setAlertKind(event.target.value === "ticker" ? "ticker" : "keyword")}>
              <option value="keyword">Keyword</option>
              <option value="ticker">Ticker</option>
            </select>
            <input aria-label="Alert value" value={alertValue} onChange={(event) => setAlertValue(event.target.value)} placeholder={alertKind === "ticker" ? "BTC" : "ETF"} />
            <button type="submit" className="primary-button">Add</button>
          </form>
          <ul className="news-alert-rules">
            {rules.map((rule) => (
              <li key={rule.id}>
                <label>
                  <input type="checkbox" checked={rule.enabled} onChange={() => persistRules(rules.map((row) => row.id === rule.id ? { ...row, enabled: !row.enabled } : row))} />
                  <span>{rule.kind}</span>
                  <strong>{rule.value}</strong>
                </label>
                <button type="button" className="ghost-button" onClick={() => persistRules(rules.filter((row) => row.id !== rule.id))}>Delete</button>
              </li>
            ))}
          </ul>
          <h3>Triggered</h3>
          <ul className="news-alert-log" aria-label="Triggered alerts">
            {alertLog.map((entry) => (
              <li key={entry.id}><strong>{entry.rule}</strong> {entry.title}</li>
            ))}
          </ul>
          <details className="news-health">
            <summary>Source health</summary>
            <ul>
              {sources.map((source) => (
                <li key={source.id} data-ok={source.ok ? "true" : "false"}>{source.label}: {source.ok ? `${source.itemCount} items` : source.error ?? "unavailable"}</li>
              ))}
            </ul>
          </details>
        </aside>
      </div>
      {toast ? <div className="news-toast" role="status">{toast}</div> : null}
    </main>
  );
}

function NewsRow({
  item,
  now,
  alerted,
  onTicker,
}: {
  item: NewsItem;
  now: number;
  alerted: boolean;
  onTicker: (ticker: NewsTicker) => void;
}) {
  const href = sanitizeNewsUrl(item.url);
  return (
    <li className={`news-row${alerted ? " alerted" : ""}`} data-alerted={alerted ? "true" : "false"} data-market={item.market}>
      <time className="news-time" dateTime={new Date(item.publishedAt).toISOString()} title={formatExact(item.publishedAt)}>
        <span>{formatRelative(item.publishedAt, now)}</span>
        <small>{formatExact(item.publishedAt).slice(11, 16)}</small>
      </time>
      <div className="news-copy">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer">{item.title}</a>
        ) : (
          <span>{item.title}</span>
        )}
        <div className="news-meta">
          <span className="news-source">{item.source}</span>
          <span className={`news-badge news-badge-${item.market}`}>{item.market === "crypto" ? "Crypto" : "US Equities"}</span>
          {alerted ? <span className="news-alert-badge">Alert</span> : null}
          {item.tickers.map((ticker) => {
            const chart = ticker.market === "crypto" ? cryptoTickerToChartSymbol(ticker.symbol) : null;
            if (chart) {
              return <Link key={`${item.id}-${ticker.symbol}`} prefetch={false} className="news-ticker" href={`/?symbol=${chart}`} onClick={hardNavigate(`/?symbol=${chart}`)}>{ticker.symbol}</Link>;
            }
            return (
              <button key={`${item.id}-${ticker.symbol}`} type="button" className="news-ticker equity" title="Filter this equity ticker" onClick={() => onTicker(ticker)}>
                {ticker.symbol}
              </button>
            );
          })}
        </div>
      </div>
    </li>
  );
}
