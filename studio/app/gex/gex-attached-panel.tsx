"use client";

import { useMemo, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { GexBucket, GexBucketId, GexPayload } from "@/lib/gex/calc.ts";
import { formatGexUsd, formatOi, formatStrike } from "@/lib/gex/format.ts";
import { mapGexMagnitude } from "@/lib/gex/scale.ts";
import type { PriceToY } from "./gex-candles";
import { GexCurve, GexExpiryChart, GexLadder, GexNetPill, GexScaleToggle, useGexScaleMode, type GexLadderMode } from "./gex-chart";

const EXPIRIES: Array<{ id: GexBucketId; label: string }> = [
  { id: "0dte", label: "0DTE" },
  { id: "week", label: "This Week" },
  { id: "30d", label: "30D" },
  { id: "all", label: "All" },
];

type PanelTab = "ladder" | "strikes" | "expiry" | "curve";

export function GexAttachedPanel({
  width,
  priceToY,
  chartSpot,
  storageKey,
  minWidth,
  maxRatio,
  onWidth,
  onClose,
  session,
}: {
  width: number;
  priceToY: PriceToY | null;
  chartSpot: number | null;
  storageKey: string;
  minWidth: number;
  maxRatio: number;
  onWidth: (width: number) => void;
  onClose?: () => void;
  session: {
    symbol: string;
    chartLabel: string;
    supported: boolean;
    expiry: GexBucketId;
    payload: GexPayload | null;
    error: string | null;
    setExpiry: (expiry: GexBucketId) => void;
  };
}) {
  const [tab, setTab] = useState<PanelTab>("ladder");
  const [ladderMode, setLadderMode] = useState<GexLadderMode>("net");
  const [scaleMode, setScaleMode] = useGexScaleMode();
  const [hoverStrike, setHoverStrike] = useState<number | null>(null);

  const expiry = session.expiry;
  const payload = session.payload;
  const error = session.error;
  const bucket: GexBucket | null = payload ? payload.buckets[expiry] : null;
  const syncPrices = Boolean(
    priceToY && chartSpot && bucket && Math.abs(chartSpot - bucket.spot) / bucket.spot <= 0.2,
  );

  const applyExpiry = (next: GexBucketId) => {
    session.setExpiry(next);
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
        <div className="gex-panel-header" data-gex-panel-header="true">
          <strong>GEX</strong>
          {session.supported ? <GexNetPill bucket={bucket} /> : null}
          {onClose ? <button type="button" className="gex-panel-close" aria-label="Close GEX panel" title="Close GEX panel" onClick={onClose}>×</button> : null}
        </div>
        {!session.supported ? (
          <p className="gex-unsupported" data-gex-empty="true">No GEX data for {session.chartLabel}</p>
        ) : (
          <>
            <div className="gex-attach-controls">
              <div className="gex-seg gex-attach-expiry" role="tablist" aria-label="Expiry filter">
                {EXPIRIES.map((item) => (
                  <button key={item.id} type="button" role="tab" aria-selected={expiry === item.id} className={expiry === item.id ? "is-active" : ""} onClick={() => applyExpiry(item.id)}>{item.label}</button>
                ))}
              </div>
            </div>
            <div className="gex-rail-tabs" role="tablist">
              {([
                ["ladder", "Ladder"],
                ["strikes", "Strikes"],
                ["expiry", "Expiry"],
                ["curve", "Curve"],
              ] as const).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "is-active" : ""} onClick={() => setTab(id)}>{label}</button>
              ))}
            </div>
            <div className="gex-toolbar">
              {tab === "ladder" ? (
                <div className="gex-seg" role="tablist" aria-label="Ladder mode">
                  <button type="button" className={ladderMode === "net" ? "is-active" : ""} onClick={() => setLadderMode("net")}>Net</button>
                  <button type="button" className={ladderMode === "split" ? "is-active" : ""} onClick={() => setLadderMode("split")}>Call/Put Split</button>
                </div>
              ) : null}
              {tab === "ladder" || tab === "strikes" || tab === "expiry" ? <GexScaleToggle mode={scaleMode} onChange={setScaleMode} /> : null}
            </div>
            {error ? <p className="gex-error" role="alert">{error}</p> : null}
            {tab === "ladder" && bucket ? (
              <GexLadder bucket={bucket} mode={ladderMode} scaleMode={scaleMode} highlightStrike={hoverStrike} priceToY={syncPrices ? priceToY : null} scaleTick={syncPrices ? 1 : 0} onHoverStrike={setHoverStrike} />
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
                          <td><span className="gex-inline"><b style={{ width: `${mapGexMagnitude(Math.abs(row.netGex), maxNet, scaleMode) * 100}%`, marginLeft: 0, background: row.netGex >= 0 ? "#0ECB81" : "#F6465D" }} /></span></td>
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
                <GexExpiryChart bucket={bucket} scaleMode={scaleMode} />
              </div>
            ) : null}
            {tab === "curve" && bucket ? <GexCurve bucket={bucket} /> : null}
          </>
        )}
      </aside>
    </>
  );
}
