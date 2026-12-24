"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { EMPTY_NEWS_ALERTS, matchNewsAlerts, readClientNewsAlerts, subscribeNewsAlerts, writeNewsAlerts } from "@/lib/news/alerts.ts";
import { cryptoTickerToChartSymbol } from "@/lib/news/chart-symbol.ts";
import { filterNewsItems } from "@/lib/news/filter.ts";
import { parseBweNewsFrame } from "@/lib/news/parse.ts";
import { newsItemId, sanitizeNewsText, sanitizeNewsUrl } from "@/lib/news/sanitize.ts";
import { BWE_NEWS_WS_URL, NEWS_FEED_ALLOWLIST } from "@/lib/news/sources.ts";
import { extractNewsTickers } from "@/lib/news/tickers.ts";
import type { NewsAlertRule, NewsItem, NewsMarket, NewsPayload, NewsSourceHealth, NewsTicker } from "@/lib/news/types.ts";

const POLL_MS = 30_000;
const QUICK_SYMBOLS = ["BTC", "ETH", "SOL", "NVDA", "TSLA", "AAPL", "MSFT", "AMZN", "META", "COIN", "MSTR", "SPY"];
const BADGE_COLORS = ["#2962FF", "#089981", "#F23645", "#FF9800", "#9C27B0", "#00BCD4", "#5B9CF6"];

type LiveState = "connecting" | "live" | "polling" | "error";
type Popover = "feed" | "alerts" | "instrument" | "filters" | "market" | "provider" | null;

function hardNavigate(href: string) {
  return (event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number; preventDefault: () => void }) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    window.location.assign(href);
  };
}

function formatExact(ms: number): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  }).format(new Date(ms));
}

function formatRelative(ms: number, now: number): string {
  const delta = Math.max(0, now - ms);
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return "just now";
  if (minutes === 1) return "1 minute ago";
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours === 1) return "1 hour ago";
  if (hours < 48) return `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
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

function badgeColor(symbol: string): string {
  let hash = 0;
  for (let i = 0; i < symbol.length; i += 1) hash = (hash + symbol.charCodeAt(i) * (i + 1)) % BADGE_COLORS.length;
  return BADGE_COLORS[hash] ?? BADGE_COLORS[0];
}

function marketTitle(market: "all" | NewsMarket, symbol: string): string {
  if (symbol) return symbol;
  if (market === "crypto") return "Crypto";
  if (market === "equity") return "US Equities";
  return "Full feed";
}

export function NewsFlowView() {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [sources, setSources] = useState<NewsSourceHealth[]>([]);
  const [market, setMarket] = useState<"all" | NewsMarket>("all");
  const [symbol, setSymbol] = useState("");
  const [symbolDraft, setSymbolDraft] = useState("");
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [alertsOnly, setAlertsOnly] = useState(false);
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
  const [detailOpen, setDetailOpen] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rowFocused, setRowFocused] = useState(false);
  const [split, setSplit] = useState(60);
  const [popover, setPopover] = useState<Popover>(null);
  const [instrumentQuery, setInstrumentQuery] = useState("");
  const [providerQuery, setProviderQuery] = useState("");
  const seenIds = useRef(new Set<string>());
  const primed = useRef(false);
  const rulesRef = useRef<NewsAlertRule[]>(rules);
  const layoutRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!popover) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setPopover(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [popover]);

  const visible = useMemo(() => {
    const rows = filterNewsItems(items, { market, symbol, sources: sourceIds, query });
    if (!alertsOnly) return rows;
    return rows.filter((item) => matchNewsAlerts(item, rules).length > 0);
  }, [alertsOnly, items, market, query, rules, sourceIds, symbol]);

  const matchedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of visible) {
      if (matchNewsAlerts(item, rules).length) ids.add(item.id);
    }
    return ids;
  }, [rules, visible]);

  const selected = visible.find((item) => item.id === selectedId) ?? visible[0] ?? null;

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

  const resetFilters = () => {
    setMarket("all");
    setSymbol("");
    setSourceIds([]);
    setQuery("");
    setAlertsOnly(false);
    setPopover(null);
  };

  const selectRow = (id: string) => {
    setSelectedId(id);
    setRowFocused(true);
    setDetailOpen(true);
  };

  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const host = layoutRef.current;
    if (!host) return;
    event.preventDefault();
    const move = (moveEvent: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      const next = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      setSplit(Math.min(75, Math.max(35, next)));
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const appliedChips = [
    market !== "all" ? { key: "market", label: market === "crypto" ? "Crypto" : "US Equities", clear: () => setMarket("all") } : null,
    symbol ? { key: "symbol", label: symbol, clear: () => setSymbol("") } : null,
    ...sourceIds.map((id) => {
      const feed = NEWS_FEED_ALLOWLIST.find((row) => row.id === id);
      return { key: id, label: feed?.label ?? id, clear: () => setSourceIds((current) => current.filter((value) => value !== id)) };
    }),
  ].filter((chip): chip is { key: string; label: string; clear: () => void } => chip != null);

  const liveLabel = live === "live" ? "Live" : live === "polling" ? "Polling" : live === "error" ? "Offline" : "Connecting";
  const tableView = !detailOpen;

  return (
    <main className="nf-shell" data-page="news">
      <header className="nf-header">
        <div className="nf-brand"><span className="nf-mark">TH</span><span>Trading Hub</span></div>
        <label className="nf-search">
          <span className="sr-only">Search headlines</span>
          <input aria-label="Search headlines" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search headline, source, ticker" />
        </label>
        <div className="nf-header-actions">
          <span className={`nf-live nf-live-${live}`} data-live={live}>{liveLabel}</span>
          <button type="button" className="nf-icon-btn" aria-label="Refresh" onClick={() => { void refresh(true); }}>↻</button>
          <Link prefetch={false} className="nf-gex-btn" href="/?gex=1" onClick={hardNavigate("/?gex=1")}>GEX</Link>
          <Link prefetch={false} className="nf-chart-btn" href="/" onClick={hardNavigate("/")}>← Chart</Link>
        </div>
      </header>

      <div className={`nf-layout${detailOpen ? "" : " nf-layout-table"}`} ref={layoutRef}>
        <section className="nf-feed" style={detailOpen ? { width: `${split}%` } : undefined}>
          <div className="nf-feed-head">
            <p className="nf-eyebrow">News Flow</p>
            <div className="nf-title-row">
              <button type="button" className="nf-title-btn" aria-haspopup="dialog" aria-expanded={popover === "feed"} onClick={() => setPopover((current) => current === "feed" ? null : "feed")}>
                {marketTitle(market, symbol)} <span aria-hidden="true">⌄</span>
              </button>
              <button
                type="button"
                className="nf-collapse"
                aria-label={detailOpen ? "Hide story detail" : "Show story detail"}
                onClick={() => setDetailOpen((open) => !open)}
              >
                <span aria-hidden="true">{detailOpen ? "▴" : "▾"}</span>
              </button>
            </div>
          </div>

          <div className="nf-pills">
            <button type="button" className="nf-pill" aria-haspopup="dialog" onClick={() => setPopover((current) => current === "alerts" ? null : "alerts")}>
              Alerts{alertLog.length ? <em>{alertLog.length}</em> : null} <span aria-hidden="true">⌄</span>
            </button>
            <button type="button" className="nf-pill" aria-haspopup="dialog" onClick={() => setPopover((current) => current === "instrument" ? null : "instrument")}>
              Instrument <span aria-hidden="true">⌄</span>
            </button>
            {appliedChips.length === 0 ? (
              <button type="button" className="nf-pill nf-pill-add" aria-label="Add filter" aria-haspopup="dialog" onClick={() => setPopover((current) => current === "filters" ? null : "filters")}>
                + Add filter
              </button>
            ) : (
              <>
                {appliedChips.map((chip) => (
                  <button key={chip.key} type="button" className="nf-chip-applied" aria-label={`${chip.label} ×`} onClick={chip.clear}>
                    {chip.label} <span aria-hidden="true">×</span>
                  </button>
                ))}
                <button type="button" className="nf-plus" aria-label="Add filter" onClick={() => setPopover("filters")}>+</button>
              </>
            )}
          </div>

          {error ? <p className="nf-error" role="alert">{error}</p> : null}

          <div className={`nf-stream${tableView ? " nf-stream-table" : ""}`} role="list" aria-label="News stream">
            {tableView ? (
              <div className="nf-table-head" role="row">
                <span role="columnheader">Time</span>
                <span role="columnheader">Instrument</span>
                <span role="columnheader">Headline</span>
                <span role="columnheader">Provider</span>
              </div>
            ) : null}
            {visible.map((item) => (
              <FeedRow
                key={item.id}
                item={item}
                now={now}
                tableView={tableView}
                selected={selected?.id === item.id}
                focused={rowFocused && selected?.id === item.id}
                alerted={matchedIds.has(item.id)}
                onSelect={() => selectRow(item.id)}
              />
            ))}
            {!visible.length ? <p className="nf-empty">No headlines match the current filters.</p> : null}
          </div>
        </section>

        {detailOpen ? (
          <>
            <div className="nf-resizer" role="separator" aria-orientation="vertical" aria-label="Resize news panes" onPointerDown={onResizePointerDown} />
            <aside className="nf-detail" aria-label="Story detail">
              <button type="button" className="nf-detail-close" aria-label="Close story detail" onClick={() => { setDetailOpen(false); setRowFocused(false); }}>×</button>
              {selected ? (
                <StoryDetail
                  item={selected}
                  alerted={matchedIds.has(selected.id)}
                  matchedRules={matchNewsAlerts(selected, rules)}
                  onEquity={(ticker) => { setSymbol(ticker); setPopover(null); }}
                />
              ) : <p className="nf-empty">Select a headline to preview it.</p>}
            </aside>
          </>
        ) : null}
      </div>

      {popover ? <button type="button" className="nf-scrim" aria-label="Close menu" onClick={() => setPopover(null)} /> : null}

      {popover === "feed" ? (
        <div className="nf-pop nf-pop-feed" role="dialog" aria-label="Feed menu">
          <label className="nf-menu-row">
            <span>News alert</span>
            <input type="checkbox" checked={alertsOnly} onChange={() => setAlertsOnly((value) => !value)} />
          </label>
          <button type="button" className="nf-menu-row" onClick={() => setPopover("alerts")}>Manage alerts & source health…</button>
          <button type="button" className="nf-menu-row" onClick={resetFilters}>Reset filters</button>
        </div>
      ) : null}

      {popover === "instrument" ? (
        <div className="nf-pop nf-pop-instrument" role="dialog" aria-label="Instrument">
          <div className="nf-pop-head">Instrument</div>
          <input aria-label="Search instruments" value={instrumentQuery} onChange={(event) => setInstrumentQuery(event.target.value)} placeholder="Search" />
          <div className="nf-pop-list">
            {QUICK_SYMBOLS.filter((value) => value.includes(instrumentQuery.trim().toUpperCase())).map((value) => (
              <button key={value} type="button" className="nf-menu-row" aria-label={value} onClick={() => { setSymbol(value); setPopover(null); }}>
                <SymbolBadge symbol={value} /> {value}
              </button>
            ))}
          </div>
          <form className="nf-pop-foot" onSubmit={(event) => { event.preventDefault(); const next = symbolDraft.trim().toUpperCase(); if (next) setSymbol(next); setPopover(null); }}>
            <input aria-label="Ticker filter" value={symbolDraft} onChange={(event) => setSymbolDraft(event.target.value)} placeholder="Ticker" />
          </form>
        </div>
      ) : null}

      {popover === "filters" ? (
        <div className="nf-pop nf-pop-filters" role="dialog" aria-label="Filters">
          <div className="nf-pop-head">Filters</div>
          <button type="button" className="nf-menu-row" onClick={() => setPopover("market")}>Market</button>
          <button type="button" className="nf-menu-row" onClick={() => setPopover("provider")}>Provider</button>
          <button type="button" className="nf-menu-row" onClick={() => setPopover("instrument")}>Instrument</button>
        </div>
      ) : null}

      {popover === "market" ? (
        <div className="nf-pop nf-pop-market" role="dialog" aria-label="Market">
          <div className="nf-pop-head">
            <button type="button" className="nf-back" aria-label="Back to filters" onClick={() => setPopover("filters")}>‹</button>
            Market
          </div>
          <label className="nf-menu-row"><input type="checkbox" checked={market === "crypto"} onChange={() => setMarket((current) => current === "crypto" ? "all" : "crypto")} /> Crypto</label>
          <label className="nf-menu-row"><input type="checkbox" checked={market === "equity"} onChange={() => setMarket((current) => current === "equity" ? "all" : "equity")} /> US Equities</label>
          <button type="button" className="nf-menu-row" onClick={() => setMarket("all")}>Select all</button>
        </div>
      ) : null}

      {popover === "provider" ? (
        <div className="nf-pop nf-pop-provider" role="dialog" aria-label="Provider">
          <div className="nf-pop-head">
            <button type="button" className="nf-back" aria-label="Back to filters" onClick={() => setPopover("filters")}>‹</button>
            Provider
          </div>
          <input aria-label="Search providers" value={providerQuery} onChange={(event) => setProviderQuery(event.target.value)} placeholder="Search" />
          <div className="nf-pop-list">
            {NEWS_FEED_ALLOWLIST.filter((feed) => feed.label.toLowerCase().includes(providerQuery.trim().toLowerCase())).map((feed) => (
              <label key={feed.id} className="nf-menu-row">
                <input
                  type="checkbox"
                  checked={sourceIds.includes(feed.id)}
                  onChange={() => setSourceIds((current) => current.includes(feed.id) ? current.filter((id) => id !== feed.id) : [...current, feed.id])}
                />
                {feed.label}
              </label>
            ))}
          </div>
          <button type="button" className="nf-menu-row" onClick={() => setSourceIds(NEWS_FEED_ALLOWLIST.map((feed) => feed.id))}>Select all</button>
        </div>
      ) : null}

      {popover === "alerts" ? (
        <div className="nf-pop nf-pop-alerts" role="dialog" aria-label="Alerts">
          <div className="nf-pop-head">Alerts</div>
          <button type="button" className="nf-text-btn" onClick={() => { void enableNotifications(); }}>{notifyEnabled ? "Notifications on" : "Enable notifications"}</button>
          <form className="nf-alert-form" onSubmit={(event) => { event.preventDefault(); addRule(); }}>
            <select aria-label="Alert type" value={alertKind} onChange={(event) => setAlertKind(event.target.value === "ticker" ? "ticker" : "keyword")}>
              <option value="keyword">Keyword</option>
              <option value="ticker">Ticker</option>
            </select>
            <input aria-label="Alert value" value={alertValue} onChange={(event) => setAlertValue(event.target.value)} placeholder={alertKind === "ticker" ? "BTC" : "ETF"} />
            <button type="submit" className="nf-cta">Add</button>
          </form>
          <ul className="nf-alert-rules">
            {rules.map((rule) => (
              <li key={rule.id}>
                <label>
                  <input type="checkbox" checked={rule.enabled} onChange={() => persistRules(rules.map((row) => row.id === rule.id ? { ...row, enabled: !row.enabled } : row))} />
                  <span>{rule.kind}</span>
                  <strong>{rule.value}</strong>
                </label>
                <button type="button" onClick={() => persistRules(rules.filter((row) => row.id !== rule.id))}>Delete</button>
              </li>
            ))}
          </ul>
          <h3>Triggered</h3>
          <ul aria-label="Triggered alerts">
            {alertLog.map((entry) => <li key={entry.id}><strong>{entry.rule}</strong> {entry.title}</li>)}
          </ul>
          <details className="nf-health">
            <summary>Source health</summary>
            <ul>
              {sources.map((source) => (
                <li key={source.id}>{source.label}: {source.ok ? `${source.itemCount} items` : source.error ?? "unavailable"}</li>
              ))}
            </ul>
          </details>
        </div>
      ) : null}

      {toast ? <div className="nf-toast" role="status">{toast}</div> : null}
    </main>
  );
}

function SymbolBadge({ symbol }: { symbol: string }) {
  return <span className="nf-badge" style={{ background: badgeColor(symbol) }}>{symbol.slice(0, 1)}</span>;
}

function SymbolStack({ tickers }: { tickers: NewsTicker[] }) {
  if (!tickers.length) return null;
  return (
    <span className="nf-stack">
      {tickers.slice(0, 4).map((ticker, index) => (
        <span key={`${ticker.market}-${ticker.symbol}`} className="nf-badge" style={{ background: badgeColor(ticker.symbol), marginLeft: index ? -3 : 0 }}>{ticker.symbol.slice(0, 1)}</span>
      ))}
    </span>
  );
}

function FeedRow({
  item,
  now,
  tableView,
  selected,
  focused,
  alerted,
  onSelect,
}: {
  item: NewsItem;
  now: number;
  tableView: boolean;
  selected: boolean;
  focused: boolean;
  alerted: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      data-news-row=""
      data-selected={selected ? "true" : "false"}
      data-alerted={alerted ? "true" : "false"}
      className={`nf-row${tableView ? " nf-row-table" : ""}${selected ? " selected" : ""}${focused ? " focused" : ""}${alerted ? " alerted" : ""}`}
      onClick={onSelect}
    >
      {tableView ? (
        <>
          <time title={formatExact(item.publishedAt)}>{formatRelative(item.publishedAt, now)}</time>
          <SymbolStack tickers={item.tickers} />
          <span className="nf-headline">{item.title}</span>
          <span className="nf-provider">{item.source}</span>
        </>
      ) : (
        <>
          <div className="nf-row-meta">
            <SymbolStack tickers={item.tickers} />
            <time title={formatExact(item.publishedAt)}>{formatRelative(item.publishedAt, now)}</time>
            <span>·</span>
            <span>{item.source}</span>
            {alerted ? <i className="nf-alert-dot" title="Alert match" /> : null}
          </div>
          <div className="nf-headline">{item.title}</div>
        </>
      )}
    </button>
  );
}

function StoryDetail({
  item,
  alerted,
  matchedRules,
  onEquity,
}: {
  item: NewsItem;
  alerted: boolean;
  matchedRules: NewsAlertRule[];
  onEquity: (symbol: string) => void;
}) {
  const href = sanitizeNewsUrl(item.url);
  const copyLink = async () => {
    if (!href) return;
    try { await navigator.clipboard.writeText(href); } catch { /* Clipboard can be blocked; the original link remains available. */ }
  };
  return (
    <div className="nf-story">
      <div className="nf-provider-mark">{item.source}</div>
      <h2>{item.title}</h2>
      <div className="nf-story-meta">
        <span>{formatExact(item.publishedAt)} · {item.market === "crypto" ? "Crypto" : "US Equities"}</span>
        <button type="button" className="nf-icon-btn" aria-label="Copy link" onClick={() => { void copyLink(); }}>⧉</button>
      </div>
      <div className="nf-story-chips">
        {item.tickers.map((ticker) => {
          const chart = ticker.market === "crypto" ? cryptoTickerToChartSymbol(ticker.symbol) : null;
          if (chart) {
            return (
              <Link key={ticker.symbol} prefetch={false} className="nf-symbol-chip" aria-label={ticker.symbol} href={`/?symbol=${chart}`} onClick={hardNavigate(`/?symbol=${chart}`)}>
                <SymbolBadge symbol={ticker.symbol} /> {ticker.symbol}
              </Link>
            );
          }
          return (
            <button key={ticker.symbol} type="button" className="nf-symbol-chip" onClick={() => onEquity(ticker.symbol)}>
              <SymbolBadge symbol={ticker.symbol} /> {ticker.symbol}
            </button>
          );
        })}
      </div>
      <div className="nf-compliance">
        {alerted ? <p>Matched alert: {matchedRules.map((rule) => rule.value).join(", ")}</p> : null}
        <p>Headline-only feed — read the full story on {item.source}</p>
        {href ? (
          <a className="nf-cta" href={href} target="_blank" rel="noopener noreferrer">Read on {item.source} ↗</a>
        ) : null}
      </div>
      <div className="nf-tags">
        <span>{item.market === "crypto" ? "Crypto" : "US Equities"}</span>
        <span>{item.source}</span>
      </div>
    </div>
  );
}
