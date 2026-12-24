"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { GexBucket, GexBucketId, GexPayload } from "@/lib/gex/calc.ts";
import { formatEtDateTime, formatEtStamp, formatGexUsd, formatOi, formatSpot, formatStrike } from "@/lib/gex/format.ts";
import type { PriceToY } from "./gex-candles";
import { GexCurve, GexLadder, type GexLadderMode } from "./gex-chart";

const PRESETS = ["SPX", "SPY", "QQQ", "NVDA", "TSLA"] as const;
const EXPIRIES: Array<{ id: GexBucketId; label: string }> = [
  { id: "0dte", label: "0DTE" },
  { id: "week", label: "This Week" },
  { id: "30d", label: "30D" },
  { id: "all", label: "All" },
];

type PanelTab = "ladder" | "strikes" | "expiry" | "curve" | "snapshots";
type SnapshotSummary = { netGex?: number; gammaFlip?: number | null };
type SnapshotRow = {
  id: number;
  symbol: string;
  captured_at: string;
  slot: string;
  spot: number;
  summary: SnapshotSummary;
};
type SnapshotDetail = SnapshotRow & { payload: GexPayload };

export function GexAttachedPanel({
  width,
  priceToY,
  chartSpot,
  storageKey,
  minWidth,
  maxRatio,
  onWidth,
  session,
}: {
  width: number;
  priceToY: PriceToY | null;
  chartSpot: number | null;
  storageKey: string;
  minWidth: number;
  maxRatio: number;
  onWidth: (width: number) => void;
  session?: {
    symbol: string;
    expiry: GexBucketId;
    payload: GexPayload | null;
    error: string | null;
    setSymbol: (symbol: string) => void;
    setExpiry: (expiry: GexBucketId) => void;
  };
}) {
  const [symbolState, setSymbolState] = useState("SPX");
  const [draft, setDraft] = useState("SPX");
  const [expiryState, setExpiryState] = useState<GexBucketId>("all");
  const [tab, setTab] = useState<PanelTab>("ladder");
  const [ladderMode, setLadderMode] = useState<GexLadderMode>("net");
  const [live, setLive] = useState<GexPayload | null>(null);
  const [replay, setReplay] = useState<SnapshotDetail | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotRow[]>([]);
  const [errorState, setErrorState] = useState<string | null>(null);
  const [hoverStrike, setHoverStrike] = useState<number | null>(null);

  const controlled = Boolean(session);
  const symbol = session?.symbol ?? symbolState;
  const expiry = session?.expiry ?? expiryState;
  const payload = replay?.payload ?? session?.payload ?? live;
  const error = session?.error ?? errorState;
  const bucket: GexBucket | null = payload ? payload.buckets[expiry] : null;
  const syncPrices = Boolean(
    priceToY && chartSpot && bucket && Math.abs(chartSpot - bucket.spot) / bucket.spot <= 0.2,
  );

  const loadLive = useCallback(async (nextSymbol: string) => {
    setErrorState(null);
    try {
      const response = await fetch(`/api/gex?symbol=${encodeURIComponent(nextSymbol)}`, { cache: "no-store" });
      const body = await response.json() as GexPayload & { error?: string };
      if (!response.ok) throw new Error(body.error || "GEX request failed");
      setLive(body);
    } catch (cause) {
      setErrorState(cause instanceof Error ? cause.message : "GEX request failed");
    }
  }, []);

  const loadSnapshots = useCallback(async (nextSymbol: string) => {
    try {
      const response = await fetch(`/api/gex/snapshots?symbol=${encodeURIComponent(nextSymbol)}&limit=40`, { cache: "no-store" });
      const body = await response.json() as { snapshots?: SnapshotRow[] };
      setSnapshots(Array.isArray(body.snapshots) ? body.snapshots : []);
    } catch {
      setSnapshots([]);
    }
  }, []);

  useEffect(() => {
    const start = window.setTimeout(() => {
      if (!controlled) void loadLive(symbol);
      void loadSnapshots(symbol);
    }, 0);
    return () => window.clearTimeout(start);
  }, [controlled, loadLive, loadSnapshots, symbol]);

  const applySymbol = (next: string) => {
    const symbolNext = next.trim().toUpperCase();
    if (!/^[A-Z]{1,6}$/.test(symbolNext)) {
      setErrorState("Symbol must be 1–6 letters.");
      return;
    }
    if (session) session.setSymbol(symbolNext);
    else setSymbolState(symbolNext);
    setDraft(symbolNext);
    setReplay(null);
  };

  const applyExpiry = (next: GexBucketId) => {
    if (session) session.setExpiry(next);
    else setExpiryState(next);
  };

  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const move = (moveEvent: PointerEvent) => {
      const max = Math.max(minWidth, Math.floor(window.innerWidth * maxRatio));
      const next = Math.min(max, Math.max(minWidth, Math.round(startWidth + (startX - moveEvent.clientX))));
      onWidth(next);
      try { window.localStorage.setItem(storageKey, String(next)); } catch { /* keep in memory */ }
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const strikeRows = useMemo(() => (bucket ? [...bucket.strikes].sort((a, b) => b.strike - a.strike) : []), [bucket]);
  const nearestStrike = useMemo(() => {
    if (!bucket || strikeRows.length === 0) return null;
    return strikeRows.reduce((best, row) => (Math.abs(row.strike - bucket.spot) < Math.abs(best - bucket.spot) ? row.strike : best), strikeRows[0].strike);
  }, [bucket, strikeRows]);

  return (
    <>
      <div
        className="gex-resizer"
        data-gex-resizer="true"
        onPointerDown={onResizePointerDown}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize GEX panel"
        aria-valuenow={width}
      />
      <aside className="gex-rail" data-gex-panel="true" data-main-gex-panel="true" style={{ width, flexBasis: width }} aria-label="Attached GEX panel">
        <div className="gex-attach-tools">
          {PRESETS.map((item) => (
            <button key={item} type="button" className={`gex-chip${symbol === item ? " is-active" : ""}`} onClick={() => applySymbol(item)}>{item}</button>
          ))}
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); applySymbol(draft); }}>
            <input aria-label="GEX ticker" className="gex-ticker-input" value={draft} maxLength={6} onChange={(event) => setDraft(event.target.value.toUpperCase())} />
          </form>
        </div>
        <div className="gex-seg gex-attach-expiry" role="tablist" aria-label="Expiry filter">
          {EXPIRIES.map((item) => (
            <button key={item.id} type="button" role="tab" aria-selected={expiry === item.id} className={expiry === item.id ? "is-active" : ""} onClick={() => applyExpiry(item.id)}>{item.label}</button>
          ))}
        </div>
        {replay ? (
          <div className="gex-replay-banner" data-gex-replay="true">
            Viewing snapshot · {formatEtDateTime(replay.captured_at)}
            <button type="button" onClick={() => setReplay(null)}>Back to Live</button>
          </div>
        ) : null}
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
        </div>
        {error ? <p className="gex-error" role="alert">{error}</p> : null}
        {tab === "ladder" && bucket ? (
          <>
            <div className="gex-toolbar">
              <div className="gex-seg" role="tablist" aria-label="Ladder mode">
                <button type="button" className={ladderMode === "net" ? "is-active" : ""} onClick={() => setLadderMode("net")}>Net</button>
                <button type="button" className={ladderMode === "split" ? "is-active" : ""} onClick={() => setLadderMode("split")}>Call/Put Split</button>
              </div>
            </div>
            <GexLadder bucket={bucket} mode={ladderMode} highlightStrike={hoverStrike} priceToY={syncPrices ? priceToY : null} scaleTick={syncPrices ? 1 : 0} onHoverStrike={setHoverStrike} />
          </>
        ) : null}
        {tab === "strikes" ? (
          <div className="gex-table-wrap">
            <table className="gex-table" aria-label="Strike ladder">
              <thead><tr><th>Strike</th><th>Net GEX</th><th>Bar</th><th>Call OI</th><th>Put OI</th></tr></thead>
              <tbody>
                {strikeRows.map((row) => {
                  const maxNet = Math.max(1, ...strikeRows.map((item) => Math.abs(item.netGex)));
                  return (
                    <tr key={row.strike} className={nearestStrike === row.strike ? "is-spot" : ""}>
                      <td>{formatStrike(row.strike)}</td>
                      <td>{formatGexUsd(row.netGex)}</td>
                      <td><span className="gex-inline"><b style={{ width: `${(Math.abs(row.netGex) / maxNet) * 50}%`, marginLeft: row.netGex >= 0 ? "50%" : `${50 - (Math.abs(row.netGex) / maxNet) * 50}%`, background: row.netGex >= 0 ? "#089981" : "#F23645" }} /></span></td>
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
            <p className="gex-expiry-note">{(bucket.byExpiry[0]?.sharePct ?? 0).toFixed(1)}% of gross gamma expiring in front expiry</p>
            {bucket.byExpiry.map((row) => (
              <div key={row.expiry} className="gex-expiry-row">
                <span>{row.expiry}</span><span>{row.dte}D</span><span>{formatGexUsd(row.netGex)}</span>
                <span className="gex-expiry-bar"><b style={{ width: `${row.sharePct}%`, background: row.netGex >= 0 ? "#089981" : "#F23645" }} /></span>
                <span>{row.sharePct.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        ) : null}
        {tab === "curve" && bucket ? <GexCurve bucket={bucket} /> : null}
        {tab === "snapshots" ? (
          <div className="gex-snaps">
            {snapshots.length === 0 ? <p className="gex-empty">No snapshots yet — snapshots are saved on trading days at 09:45, 12:00 and 16:15 ET.</p> : snapshots.map((row) => (
              <div key={row.id} className="gex-snap-row">
                <span>{formatEtStamp(row.captured_at)}</span>
                <span>{row.slot}</span>
                <span>{formatSpot(row.spot)}</span>
                <span>{formatGexUsd(row.summary?.netGex)}</span>
                <span>{row.summary?.gammaFlip != null ? Number(row.summary.gammaFlip).toFixed(0) : "—"}</span>
                <button type="button" onClick={() => {
                  void fetch(`/api/gex/snapshots?id=${row.id}`).then((response) => response.json() as Promise<{ snapshot?: SnapshotDetail }>).then((body) => {
                    if (body.snapshot?.payload) setReplay(body.snapshot);
                  });
                }}>Replay</button>
              </div>
            ))}
          </div>
        ) : null}
      </aside>
    </>
  );
}
