"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { GexBucket, GexBucketId, GexPayload } from "@/lib/gex/calc.ts";
import type { GexCandle, GexCandleInterval } from "@/lib/gex/candles.ts";
import { distancePct, formatEtDateTime, formatEtStamp, formatGexUsd, formatOi, formatSpot, formatStrike } from "@/lib/gex/format.ts";
import { GexCandles, type PriceToY } from "./gex-candles";
import { GexCurve, GexLadder, type GexLadderMode } from "./gex-chart";

const PRESETS = ["SPX", "SPY", "QQQ", "NVDA", "TSLA", "AAPL", "META", "AMD"] as const;
const EXPIRIES: Array<{ id: GexBucketId; label: string }> = [
  { id: "0dte", label: "0DTE" },
  { id: "week", label: "This Week" },
  { id: "30d", label: "30D" },
  { id: "all", label: "All" },
];
const INTERVALS: GexCandleInterval[] = ["5m", "15m", "1h", "1D"];
const PANEL_KEY = "th-gex-panel-width-v1";
const DEFAULT_PANEL = 380;
const MIN_PANEL = 240;

type PanelTab = "ladder" | "strikes" | "expiry" | "curve" | "snapshots";
type SnapshotSummary = {
  netGex?: number;
  gammaFlip?: number | null;
  callWall?: number | null;
  putWall?: number | null;
};
type SnapshotRow = {
  id: number;
  symbol: string;
  captured_at: string;
  slot: string;
  source_asof: string;
  spot: number;
  summary: SnapshotSummary;
};
type SnapshotDetail = SnapshotRow & { payload: GexPayload };

function hardNavigate(href: string) {
  return (event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number; preventDefault: () => void }) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    window.location.assign(href);
  };
}

function readStored(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Preference stays in memory for this session. */
  }
}

function parseExpiry(raw: string | null): GexBucketId {
  if (raw === "0dte" || raw === "week" || raw === "30d" || raw === "all") return raw;
  return "all";
}

function clampPanel(width: number): number {
  const max = Math.max(MIN_PANEL, Math.floor(window.innerWidth * 0.65));
  return Math.min(max, Math.max(MIN_PANEL, Math.round(width)));
}

export function GexView() {
  const [symbol, setSymbol] = useState("SPX");
  const [draft, setDraft] = useState("SPX");
  const [expiry, setExpiry] = useState<GexBucketId>("all");
  const [interval, setInterval] = useState<GexCandleInterval>("1h");
  const [ladderMode, setLadderMode] = useState<GexLadderMode>("net");
  const [tab, setTab] = useState<PanelTab>("ladder");
  const [panelWidth, setPanelWidth] = useState(DEFAULT_PANEL);
  const [collapsed, setCollapsed] = useState(false);
  const [live, setLive] = useState<GexPayload | null>(null);
  const [candles, setCandles] = useState<GexCandle[]>([]);
  const [replay, setReplay] = useState<SnapshotDetail | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotRow[]>([]);
  const [configured, setConfigured] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [hoverStrike, setHoverStrike] = useState<number | null>(null);
  const [priceToY, setPriceToY] = useState<PriceToY | null>(null);
  const [scaleTick, setScaleTick] = useState(0);
  const klineRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  const payload = replay?.payload ?? live;
  const bucket: GexBucket | null = payload ? payload.buckets[expiry] : null;

  const syncUrl = useCallback((nextSymbol: string, nextExpiry: GexBucketId, snap: number | null) => {
    const url = new URL(window.location.href);
    url.searchParams.set("symbol", nextSymbol);
    url.searchParams.set("exp", nextExpiry);
    if (snap) url.searchParams.set("snap", String(snap));
    else url.searchParams.delete("snap");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, []);

  const loadLive = useCallback(async (nextSymbol: string) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/gex?symbol=${encodeURIComponent(nextSymbol)}`, { cache: "no-store" });
      const body = await response.json() as GexPayload & { error?: string };
      if (!response.ok) throw new Error(body.error || "GEX request failed");
      setLive(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "GEX request failed");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCandles = useCallback(async (nextSymbol: string, nextInterval: GexCandleInterval) => {
    try {
      const response = await fetch(`/api/gex/candles?symbol=${encodeURIComponent(nextSymbol)}&interval=${encodeURIComponent(nextInterval)}`, { cache: "no-store" });
      const body = await response.json() as { candles?: GexCandle[] };
      setCandles(Array.isArray(body.candles) ? body.candles : []);
    } catch {
      setCandles([]);
    }
  }, []);

  const loadSnapshots = useCallback(async (nextSymbol: string) => {
    try {
      const response = await fetch(`/api/gex/snapshots?symbol=${encodeURIComponent(nextSymbol)}&limit=40`, { cache: "no-store" });
      const body = await response.json() as { snapshots?: SnapshotRow[]; configured?: boolean };
      setSnapshots(Array.isArray(body.snapshots) ? body.snapshots : []);
      setConfigured(body.configured === true);
    } catch {
      setSnapshots([]);
      setConfigured(false);
    }
  }, []);

  const loadReplay = useCallback(async (id: number) => {
    const response = await fetch(`/api/gex/snapshots?id=${id}`, { cache: "no-store" });
    const body = await response.json() as { snapshot?: SnapshotDetail | null; error?: string };
    if (!response.ok || !body.snapshot?.payload) throw new Error(body.error || "Snapshot is unavailable");
    setReplay(body.snapshot);
    setSymbol(body.snapshot.symbol);
    setDraft(body.snapshot.symbol);
  }, []);

  useEffect(() => {
    const start = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const nextSymbol = (params.get("symbol") || readStored("th.gex.symbol", "SPX")).toUpperCase();
      const nextExpiry = parseExpiry(params.get("exp") || readStored("th.gex.exp", "all"));
      const storedWidth = Number(readStored(PANEL_KEY, String(DEFAULT_PANEL)));
      const snap = Number(params.get("snap"));
      setSymbol(nextSymbol);
      setDraft(nextSymbol);
      setExpiry(nextExpiry);
      if (Number.isFinite(storedWidth)) setPanelWidth(clampPanel(storedWidth));
      void loadLive(nextSymbol);
      void loadCandles(nextSymbol, "1h");
      void loadSnapshots(nextSymbol);
      if (Number.isInteger(snap) && snap > 0) {
        void loadReplay(snap).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Snapshot is unavailable"));
      }
    }, 0);
    return () => window.clearTimeout(start);
  }, [loadCandles, loadLive, loadReplay, loadSnapshots]);

  const applySymbol = (next: string) => {
    const symbolNext = next.trim().toUpperCase();
    if (!/^[A-Z]{1,6}$/.test(symbolNext)) {
      setError("Symbol must be 1–6 letters.");
      return;
    }
    setSymbol(symbolNext);
    setDraft(symbolNext);
    setReplay(null);
    writeStored("th.gex.symbol", symbolNext);
    syncUrl(symbolNext, expiry, null);
    void loadLive(symbolNext);
    void loadCandles(symbolNext, interval);
    void loadSnapshots(symbolNext);
  };

  const onSubmitTicker = (event: FormEvent) => {
    event.preventDefault();
    applySymbol(draft);
  };

  const alignedPriceToY = useCallback<PriceToY>((price) => {
    const raw = priceToY?.(price);
    if (raw == null) return null;
    const chart = klineRef.current?.getBoundingClientRect();
    const panel = panelRef.current?.querySelector("[data-gex-chart]")?.getBoundingClientRect();
    if (!chart || !panel) return raw;
    return chart.top + raw - panel.top;
  }, [priceToY]);

  const onScale = useCallback((next: PriceToY | null) => {
    setPriceToY(() => next);
    setScaleTick((value) => value + 1);
  }, []);

  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panelWidth;
    const move = (moveEvent: PointerEvent) => {
      const next = clampPanel(startWidth + (startX - moveEvent.clientX));
      setPanelWidth(next);
      setCollapsed(false);
      writeStored(PANEL_KEY, String(next));
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const strikeRows = useMemo(() => {
    if (!bucket) return [];
    return [...bucket.strikes].sort((a, b) => b.strike - a.strike);
  }, [bucket]);
  const nearestStrike = useMemo(() => {
    if (!bucket || strikeRows.length === 0) return null;
    return strikeRows.reduce((best, row) => (Math.abs(row.strike - bucket.spot) < Math.abs(best - bucket.spot) ? row.strike : best), strikeRows[0].strike);
  }, [bucket, strikeRows]);

  const groupedSnapshots = useMemo(() => {
    const groups = new Map<string, SnapshotRow[]>();
    for (const row of snapshots) {
      const day = formatEtDateTime(row.captured_at).split(",")[0] ?? row.captured_at.slice(0, 10);
      const list = groups.get(day) ?? [];
      list.push(row);
      groups.set(day, list);
    }
    return [...groups.entries()];
  }, [snapshots]);

  const frontShare = bucket?.byExpiry[0]?.sharePct ?? 0;
  const attachedWidth = collapsed ? 0 : panelWidth;

  return (
    <main className="gex-shell" data-page="gex">
      <header className="gex-header">
        <div className="gex-brand">
          <span className="nf-mark">TH</span>
          <span>Trading Hub · GEX</span>
          <Link prefetch={false} className="nf-chart-btn" href="/" onClick={hardNavigate("/")}>← Chart</Link>
          <Link prefetch={false} className="gex-news-btn" href="/news" onClick={hardNavigate("/news")}>News</Link>
        </div>
        <div className="gex-tickers">
          {PRESETS.map((item) => (
            <button key={item} type="button" className={`gex-chip${symbol === item ? " is-active" : ""}`} onClick={() => applySymbol(item)}>{item}</button>
          ))}
          <form onSubmit={onSubmitTicker}>
            <input aria-label="Custom ticker" className="gex-ticker-input" value={draft} maxLength={6} onChange={(event) => setDraft(event.target.value.toUpperCase())} placeholder="Ticker" />
          </form>
        </div>
        <div className="gex-header-right">
          <div className="gex-seg" role="tablist" aria-label="Expiry filter">
            {EXPIRIES.map((item) => (
              <button key={item.id} type="button" role="tab" aria-selected={expiry === item.id} className={expiry === item.id ? "is-active" : ""} onClick={() => { setExpiry(item.id); writeStored("th.gex.exp", item.id); syncUrl(symbol, item.id, replay?.id ?? null); }}>{item.label}</button>
            ))}
          </div>
          <div className="gex-seg" role="tablist" aria-label="Timeframe">
            {INTERVALS.map((item) => (
              <button key={item} type="button" role="tab" aria-selected={interval === item} className={interval === item ? "is-active" : ""} onClick={() => { setInterval(item); void loadCandles(symbol, item); }}>{item}</button>
            ))}
          </div>
          <label className="gex-snap-select">
            <span className="sr-only">Snapshot</span>
            <select
              aria-label="Snapshot selector"
              value={replay ? String(replay.id) : "live"}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "live") {
                  setReplay(null);
                  syncUrl(symbol, expiry, null);
                  return;
                }
                void loadReplay(Number(value)).then(() => syncUrl(symbol, expiry, Number(value))).catch((cause: unknown) => {
                  setError(cause instanceof Error ? cause.message : "Snapshot is unavailable");
                });
              }}
            >
              <option value="live">Live (15m delayed)</option>
              {snapshots.map((row) => (
                <option key={row.id} value={row.id}>{formatEtStamp(row.captured_at)} · {row.slot}</option>
              ))}
            </select>
          </label>
          <span className="gex-asof">{payload ? `15m delayed · as of ${formatEtStamp(payload.sourceAsof)}` : "15m delayed"}</span>
          <button type="button" className="nf-icon-btn" aria-label="Refresh" onClick={() => { setReplay(null); void loadLive(symbol); void loadCandles(symbol, interval); void loadSnapshots(symbol); }}>↻</button>
        </div>
      </header>

      {replay ? (
        <div className="gex-replay-banner" data-gex-replay="true">
          Viewing snapshot · {formatEtDateTime(replay.captured_at)} · {replay.slot}
          <button type="button" onClick={() => { setReplay(null); syncUrl(symbol, expiry, null); }}>Back to Live</button>
        </div>
      ) : null}

      <section className="gex-kpis" aria-label="GEX key levels">
        <article className="gex-kpi"><span>Spot</span><strong>{formatSpot(bucket?.spot)}</strong><em>{payload ? formatEtStamp(payload.sourceAsof) : "—"}</em></article>
        <article className="gex-kpi">
          <span>Net GEX</span>
          <strong>{formatGexUsd(bucket?.netGex)}</strong>
          <em className={bucket?.regime === "negative" ? "is-neg" : "is-pos"}>{bucket ? (bucket.regime === "positive" ? "Positive γ" : "Negative γ") : "—"}</em>
        </article>
        <article className="gex-kpi"><span>Call Wall</span><strong className="is-pos">{formatStrike(bucket?.callWall)}</strong><em>{distancePct(bucket?.callWall, bucket?.spot ?? 0)}</em></article>
        <article className="gex-kpi"><span>Put Wall</span><strong className="is-neg">{formatStrike(bucket?.putWall)}</strong><em>{distancePct(bucket?.putWall, bucket?.spot ?? 0)}</em></article>
        <article className="gex-kpi"><span>Gamma Flip</span><strong className="is-flip">{bucket?.gammaFlip != null ? bucket.gammaFlip.toFixed(2) : "—"}</strong><em>{bucket?.gammaFlip != null && bucket.spot ? (bucket.spot >= bucket.gammaFlip ? "spot above flip" : "spot below flip") : "—"} {distancePct(bucket?.gammaFlip, bucket?.spot ?? 0)}</em></article>
        <article className="gex-kpi"><span>Max Pin</span><strong className="is-pin">{formatStrike(bucket?.pinStrike)}</strong><em>{bucket ? formatGexUsd(Math.abs(bucket.callGex) + Math.abs(bucket.putGex)) : "—"}</em></article>
      </section>

      {error ? <p className="gex-error" role="alert">{error}</p> : null}
      {loading && !payload ? <p className="gex-empty">Loading delayed chain…</p> : null}

      <div className="gex-layout">
        <section className="gex-main" ref={klineRef}>
          <GexCandles
            candles={candles}
            levels={{
              spot: bucket?.spot ?? null,
              callWall: bucket?.callWall ?? null,
              putWall: bucket?.putWall ?? null,
              gammaFlip: bucket?.gammaFlip ?? null,
            }}
            onScale={onScale}
          />
        </section>
        <div
          className="gex-resizer"
          data-gex-resizer="true"
          onPointerDown={onResizePointerDown}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize GEX panel"
          aria-valuenow={attachedWidth}
        />
        <aside
          className={`gex-rail${collapsed ? " is-collapsed" : ""}`}
          data-gex-panel="true"
          ref={panelRef}
          style={{ width: attachedWidth, flexBasis: attachedWidth }}
          aria-label="GEX summary rail"
        >
          <div className="gex-rail-tabs" role="tablist">
            {([
              ["ladder", "Ladder"],
              ["strikes", "Strikes"],
              ["expiry", "Expiry"],
              ["curve", "Curve"],
              ["snapshots", "Snapshots"],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "is-active" : ""} onClick={() => setTab(id)}>{label}</button>
            ))}
            <button type="button" className="gex-collapse" aria-label={collapsed ? "Expand GEX panel" : "Collapse GEX panel"} onClick={() => setCollapsed((value) => !value)}>{collapsed ? "⟨" : "⟩"}</button>
          </div>

          {tab === "ladder" && bucket ? (
            <>
              <div className="gex-toolbar">
                <div className="gex-seg" role="tablist" aria-label="Ladder mode">
                  <button type="button" className={ladderMode === "net" ? "is-active" : ""} onClick={() => setLadderMode("net")}>Net</button>
                  <button type="button" className={ladderMode === "split" ? "is-active" : ""} onClick={() => setLadderMode("split")}>Call/Put Split</button>
                </div>
              </div>
              <GexLadder bucket={bucket} mode={ladderMode} highlightStrike={hoverStrike} priceToY={alignedPriceToY} scaleTick={scaleTick} onHoverStrike={setHoverStrike} />
            </>
          ) : null}

          {tab === "strikes" ? (
            <div className="gex-table-wrap">
              <table className="gex-table" aria-label="Strike ladder">
                <thead>
                  <tr><th>Strike</th><th>Net GEX</th><th>Bar</th><th>Call OI</th><th>Put OI</th></tr>
                </thead>
                <tbody>
                  {strikeRows.map((row) => {
                    const maxNet = Math.max(1, ...strikeRows.map((item) => Math.abs(item.netGex)));
                    return (
                      <tr key={row.strike} className={`${nearestStrike === row.strike ? "is-spot" : ""}${hoverStrike === row.strike ? " is-hover" : ""}`} onMouseEnter={() => setHoverStrike(row.strike)} onMouseLeave={() => setHoverStrike(null)}>
                        <td>{formatStrike(row.strike)}</td>
                        <td>{formatGexUsd(row.netGex)}</td>
                        <td>
                          <span className="gex-inline">
                            <b style={{ width: `${(Math.abs(row.netGex) / maxNet) * 50}%`, marginLeft: row.netGex >= 0 ? "50%" : `${50 - (Math.abs(row.netGex) / maxNet) * 50}%`, background: row.netGex >= 0 ? "#089981" : "#F23645" }} />
                          </span>
                        </td>
                        <td>{formatOi(row.callOi)}</td>
                        <td>{formatOi(row.putOi)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          {tab === "expiry" && bucket ? (
            <div className="gex-expiry">
              <p className="gex-expiry-note">{frontShare.toFixed(1)}% of gross gamma expiring in front expiry</p>
              {bucket.byExpiry.map((row) => {
                const maxGross = Math.max(1, ...bucket.byExpiry.map((item) => item.grossGex));
                return (
                  <div key={row.expiry} className="gex-expiry-row">
                    <span>{row.expiry}</span>
                    <span>{row.dte}D</span>
                    <span>{formatGexUsd(row.netGex)}</span>
                    <span className="gex-expiry-bar"><b style={{ width: `${(row.grossGex / maxGross) * 100}%`, background: row.netGex >= 0 ? "#089981" : "#F23645" }} /></span>
                    <span>{row.sharePct.toFixed(1)}%</span>
                  </div>
                );
              })}
            </div>
          ) : null}

          {tab === "curve" && bucket ? <GexCurve bucket={bucket} /> : null}

          {tab === "snapshots" ? (
            <div className="gex-snaps">
              {snapshots.length === 0 ? (
                <p className="gex-empty">{configured ? "No snapshots yet — snapshots are saved on trading days at 09:45, 12:00 and 16:15 ET." : "No snapshots yet — snapshots are saved on trading days at 09:45, 12:00 and 16:15 ET."}</p>
              ) : groupedSnapshots.map(([day, rows]) => (
                <section key={day}>
                  <h3>{day}</h3>
                  {rows.map((row) => (
                    <div key={row.id} className="gex-snap-row">
                      <span>{formatEtStamp(row.captured_at)}</span>
                      <span>{row.slot}</span>
                      <span>{formatSpot(row.spot)}</span>
                      <span>{formatGexUsd(row.summary?.netGex)}</span>
                      <span>{row.summary?.gammaFlip != null ? Number(row.summary.gammaFlip).toFixed(0) : "—"}</span>
                      <button type="button" onClick={() => { void loadReplay(row.id).then(() => syncUrl(row.symbol, expiry, row.id)); }}>Replay</button>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          ) : null}
        </aside>
        {collapsed ? (
          <button type="button" className="gex-expand" aria-label="Expand GEX panel" onClick={() => setCollapsed(false)}>GEX</button>
        ) : null}
      </div>
    </main>
  );
}
